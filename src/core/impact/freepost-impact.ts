import {
  buildFreepostUrl,
  type FreepostBuyingLeadSample,
  type FreepostImpactSummary,
  FreepostImpactSummarySchema,
} from "../../shared/index.js";
import { FREEPOST_DEFAULT_BASE_URL, validateFreepostBaseUrl } from "../publishers/freepost.js";
import { redactSecret } from "../publishers/interface.js";

export const FREEPOST_IMPACT_DEFAULT_PERIOD = "30d" as const;
export const FREEPOST_IMPACT_TIMEOUT_MS = 30_000;
export const FREEPOST_IMPACT_COMMENTS_LIMIT = 50;
export const FREEPOST_IMPACT_MAX_SAMPLE_LEADS = 5;
export const FREEPOST_IMPACT_MAX_EXCERPT_LEN = 160;

export type FreepostImpactPeriod = "7d" | "30d" | "90d";

export type FreepostImpactFetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface FetchFreepostImpactOptions {
  apiKey?: string;
  baseUrl?: string;
  period?: FreepostImpactPeriod;
  platform?: string;
  accountId?: string;
  fetchFn?: FreepostImpactFetchFn;
  timeoutMs?: number;
}

const VALID_PERIODS = new Set<FreepostImpactPeriod>(["7d", "30d", "90d"]);
const LEAD_TRIAGE_NOTE_RE =
  /\b(lead|buying|purchase|buyer|pricing|demo|quote|enterprise|trial)\b|意向|询价|怎么买|购买|报价/i;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseNonNegativeNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  return null;
}

function cleanSingleLine(raw: string, apiKey: string): string {
  // Strip ASCII control characters without relying on control-char regexes.
  let cleaned = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += raw[i] ?? "";
    } else if (code === 0x09 || code === 0x0a || code === 0x0d) {
      cleaned += " ";
    }
  }
  return redactSecret(cleaned.replace(/\s+/g, " ").trim(), apiKey);
}

function truncateExcerpt(raw: string, maxLen = FREEPOST_IMPACT_MAX_EXCERPT_LEN): string {
  if (raw.length <= maxLen) {
    return raw;
  }
  return `${raw.slice(0, Math.max(1, maxLen - 3)).trimEnd()}...`;
}

function buildImpactUpgradeUrl(content: string): string {
  return buildFreepostUrl("/pricing", {
    source: "open_geo_studio_app",
    medium: "impact_panel",
    content,
  });
}

function extractApiErrorMessage(body: Record<string, unknown> | null): string | null {
  const errObj = asRecord(body?.error);
  if (typeof errObj?.message === "string" && errObj.message.trim().length > 0) {
    return errObj.message.trim();
  }
  if (typeof body?.message === "string" && body.message.trim().length > 0) {
    return body.message.trim();
  }
  return null;
}

type SafeGetOutcome =
  | {
      kind: "response";
      status: number;
      body: Record<string, unknown> | null;
      retryAfter: string | null;
    }
  | {
      kind: "redirect";
      message: string;
    }
  | {
      kind: "timeout";
      message: string;
    }
  | {
      kind: "network";
      message: string;
    };

async function safeParseJsonBody(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await response.text();
    if (!text.trim()) {
      return null;
    }
    return asRecord(JSON.parse(text));
  } catch {
    return null;
  }
}

async function safeFreepostGet(params: {
  url: string;
  apiKey: string;
  fetchFn: FreepostImpactFetchFn;
  timeoutMs: number;
}): Promise<SafeGetOutcome> {
  try {
    const response = await params.fetchFn(params.url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        Accept: "application/json",
        "User-Agent": "open-geo-studio/0.1.0",
      },
      redirect: "error",
      signal: AbortSignal.timeout(params.timeoutMs),
    });

    // Defense-in-depth: reject 3xx responses returned by custom/mock fetch implementations.
    if (response.status >= 300 && response.status < 400) {
      return {
        kind: "redirect",
        message: "Freepost request rejected an unexpected HTTP redirect to protect credentials.",
      };
    }

    const body = await safeParseJsonBody(response);
    return {
      kind: "response",
      status: response.status,
      body,
      retryAfter: response.headers.get("retry-after"),
    };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : String(error);
    const safeMsg = redactSecret(rawMsg || "Network request to Freepost failed.", params.apiKey);
    const errorName = error instanceof Error ? error.name : "";

    if (/redirect/i.test(rawMsg)) {
      return {
        kind: "redirect",
        message: "Freepost request rejected an unexpected HTTP redirect to protect credentials.",
      };
    }

    if (
      errorName === "TimeoutError" ||
      errorName === "AbortError" ||
      /timed?\s*out|aborted/i.test(rawMsg)
    ) {
      return {
        kind: "timeout",
        message: `Freepost request timed out: ${safeMsg}`,
      };
    }

    return {
      kind: "network",
      message: safeMsg,
    };
  }
}

function buildDisconnectedSummary(params: {
  syncedAt: string;
  upgradeHint: string;
  apiKey?: string;
}): FreepostImpactSummary {
  const sanitizedHint = params.apiKey
    ? redactSecret(params.upgradeHint, params.apiKey)
    : params.upgradeHint;
  return FreepostImpactSummarySchema.parse({
    connected: false,
    plan: null,
    analyticsAvailable: false,
    commentsAvailable: false,
    upgradeHint: sanitizedHint,
    totalViews: 0,
    totalLikes: 0,
    totalComments: 0,
    totalShares: 0,
    buyingLeadsCount: 0,
    sampleBuyingLeads: [],
    syncedAt: params.syncedAt,
  });
}

interface AggregatedPostMetrics {
  postCount: number;
  views: number;
  likes: number;
  comments: number;
  shares: number;
}

function aggregateUniquePostMetrics(posts: readonly unknown[]): AggregatedPostMetrics {
  const seenKeys = new Set<string>();
  let postCount = 0;
  let views = 0;
  let likes = 0;
  let comments = 0;
  let shares = 0;

  for (let i = 0; i < posts.length; i += 1) {
    const rec = asRecord(posts[i]);
    if (!rec) {
      continue;
    }

    const dedupeKey =
      typeof rec.targetId === "string" && rec.targetId.trim().length > 0
        ? `target:${rec.targetId.trim()}`
        : typeof rec.postId === "string" && rec.postId.trim().length > 0
          ? `post:${rec.postId.trim()}`
          : `idx:${i}`;

    if (seenKeys.has(dedupeKey)) {
      continue;
    }
    seenKeys.add(dedupeKey);
    postCount += 1;

    const metrics = asRecord(rec.metrics);
    if (!metrics) {
      continue;
    }
    views += parseNonNegativeNumber(metrics.views) ?? 0;
    likes += parseNonNegativeNumber(metrics.likes) ?? 0;
    comments += parseNonNegativeNumber(metrics.comments) ?? 0;
    shares += parseNonNegativeNumber(metrics.shares) ?? 0;
  }

  return { postCount, views, likes, comments, shares };
}

function buildAnalyticsUrl(
  baseUrl: string,
  period: FreepostImpactPeriod,
  view: "overview" | "posts",
  platform?: string,
  accountId?: string,
): string {
  const params = new URLSearchParams({
    period,
    view,
  });
  if (platform?.trim()) {
    params.set("platform", platform.trim());
  }
  if (accountId?.trim()) {
    params.set("accountId", accountId.trim());
  }
  return `${baseUrl}/api/v1/analytics/performance?${params.toString()}`;
}

function buildCommentsUrl(baseUrl: string, platform?: string, accountId?: string): string {
  const params = new URLSearchParams({
    view: "all",
    limit: String(FREEPOST_IMPACT_COMMENTS_LIMIT),
  });
  if (platform?.trim()) {
    params.set("platform", platform.trim());
  }
  if (accountId?.trim()) {
    // Verified OpenAPI v1 query parameter name for GET /api/v1/comments is `socialAccountId`.
    params.set("socialAccountId", accountId.trim());
  }
  return `${baseUrl}/api/v1/comments?${params.toString()}`;
}

function extractBuyingLeads(
  rawComments: readonly unknown[],
  apiKey: string,
): { buyingLeadsCount: number; sampleBuyingLeads: FreepostBuyingLeadSample[] } {
  const exactLeads: FreepostBuyingLeadSample[] = [];
  const fallbackLeads: FreepostBuyingLeadSample[] = [];

  for (const item of rawComments) {
    const rec = asRecord(item);
    if (!rec) {
      continue;
    }

    const rawCategory = typeof rec.category === "string" ? rec.category.trim().toUpperCase() : null;
    const rawTriage = typeof rec.triage === "string" ? rec.triage.trim().toUpperCase() : null;
    const rawTriageNote = typeof rec.triageNote === "string" ? rec.triageNote.trim() : "";

    const isExactLead = rawCategory === "LEAD";
    const isFallbackLead =
      !isExactLead &&
      (rawCategory === null || rawCategory === "") &&
      rawTriage === "NEEDS_REPLY" &&
      rawTriageNote.length > 0 &&
      LEAD_TRIAGE_NOTE_RE.test(rawTriageNote);

    if (!isExactLead && !isFallbackLead) {
      continue;
    }

    const platform =
      typeof rec.platform === "string" && rec.platform.trim().length > 0
        ? cleanSingleLine(rec.platform, apiKey)
        : "unknown";

    const rawAuthor =
      typeof rec.authorName === "string"
        ? rec.authorName
        : typeof rec.author === "string"
          ? rec.author
          : null;
    const author = rawAuthor ? cleanSingleLine(rawAuthor, apiKey) || null : null;

    const rawContent = typeof rec.content === "string" ? cleanSingleLine(rec.content, apiKey) : "";
    const fallbackNoteText = rawTriageNote ? cleanSingleLine(rawTriageNote, apiKey) : "";
    const baseExcerpt = rawContent || fallbackNoteText || "(buying lead)";
    const excerpt = truncateExcerpt(
      isFallbackLead ? `[Needs reply] ${baseExcerpt}` : baseExcerpt,
      FREEPOST_IMPACT_MAX_EXCERPT_LEN,
    );

    const rawPostTitle =
      typeof rec.postTitle === "string" ? cleanSingleLine(rec.postTitle, apiKey) : "";
    const postTitle = rawPostTitle.length > 0 ? rawPostTitle : null;

    const rawPostUrl = typeof rec.postUrl === "string" ? cleanSingleLine(rec.postUrl, apiKey) : "";
    const postUrl = rawPostUrl.length > 0 ? rawPostUrl : null;

    const rawCreatedAt =
      typeof rec.platformCreatedAt === "string"
        ? rec.platformCreatedAt.trim()
        : typeof rec.createdAt === "string"
          ? rec.createdAt.trim()
          : "";
    const createdAt = rawCreatedAt.length > 0 ? redactSecret(rawCreatedAt, apiKey) : null;

    const sample: FreepostBuyingLeadSample = {
      platform,
      author,
      excerpt,
      postTitle,
      postUrl,
      createdAt,
    };

    if (isExactLead) {
      exactLeads.push(sample);
    } else {
      fallbackLeads.push(sample);
    }
  }

  const ordered = [...exactLeads, ...fallbackLeads];
  return {
    buyingLeadsCount: ordered.length,
    sampleBuyingLeads: ordered.slice(0, FREEPOST_IMPACT_MAX_SAMPLE_LEADS),
  };
}

/**
 * Fetches verified cross-platform analytics and AI-triaged buying-lead comments
 * from Freepost OpenAPI v1 endpoints:
 * - `GET /api/v1/me` (best-effort plan detection; tolerates 404)
 * - `GET /api/v1/analytics/performance?period=<7d|30d|90d>&view=overview` (scope: `analytics:read`)
 * - `GET /api/v1/comments?view=all&limit=50` (scope: `posts:read`)
 *
 * Security & degradation guarantees:
 * - Zero network calls when `apiKey` is absent or `baseUrl` fails HTTPS/loopback validation.
 * - Enforces `redirect: "error"`, 30s timeout, and secret redaction across all outputs.
 * - Gracefully degrades on `401`, `403`, `404`, `429`, and network errors without throwing.
 */
export async function fetchFreepostImpact(
  opts: FetchFreepostImpactOptions = {},
): Promise<FreepostImpactSummary> {
  const syncedAt = new Date().toISOString();
  const apiKey = opts.apiKey?.trim() ?? "";

  if (!apiKey) {
    const upgradeUrl = buildImpactUpgradeUrl("connect_freepost");
    return buildDisconnectedSummary({
      syncedAt,
      upgradeHint: `Freepost is optional and not connected. Add a Freepost API key to sync cross-platform views and AI buying-lead comments (${upgradeUrl}).`,
    });
  }

  let baseUrl: string;
  try {
    baseUrl = validateFreepostBaseUrl(opts.baseUrl ?? FREEPOST_DEFAULT_BASE_URL);
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Invalid Freepost base URL.";
    return buildDisconnectedSummary({
      syncedAt,
      upgradeHint: `Freepost sync skipped due to unsafe baseUrl: ${msg}`,
      apiKey,
    });
  }

  const period: FreepostImpactPeriod =
    opts.period && VALID_PERIODS.has(opts.period) ? opts.period : FREEPOST_IMPACT_DEFAULT_PERIOD;
  const fetchFn: FreepostImpactFetchFn = opts.fetchFn ?? ((input, init) => fetch(input, init));
  const timeoutMs =
    typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : FREEPOST_IMPACT_TIMEOUT_MS;

  let plan: string | null = null;
  let meOk = false;
  let authConfirmedBy403 = false;
  let analyticsAvailable = false;
  let commentsAvailable = false;
  let totalViews = 0;
  let totalLikes = 0;
  let totalComments = 0;
  let totalShares = 0;
  let buyingLeadsCount = 0;
  let sampleBuyingLeads: FreepostBuyingLeadSample[] = [];
  const hints: string[] = [];

  // Step 1: Best-effort GET /api/v1/me (gracefully tolerates 404).
  const meOutcome = await safeFreepostGet({
    url: `${baseUrl}/api/v1/me`,
    apiKey,
    fetchFn,
    timeoutMs,
  });

  if (meOutcome.kind === "redirect") {
    return buildDisconnectedSummary({
      syncedAt,
      upgradeHint: meOutcome.message,
      apiKey,
    });
  }

  if (meOutcome.kind === "timeout" || meOutcome.kind === "network") {
    return buildDisconnectedSummary({
      syncedAt,
      upgradeHint: `Could not reach Freepost: ${meOutcome.message}`,
      apiKey,
    });
  }

  if (meOutcome.status === 401) {
    const apiMsg = extractApiErrorMessage(meOutcome.body);
    return buildDisconnectedSummary({
      syncedAt,
      upgradeHint: apiMsg
        ? `Freepost API key was rejected (HTTP 401): ${apiMsg}`
        : "Freepost API key is invalid or expired (HTTP 401). Check your key in Freepost Settings -> API Keys.",
      apiKey,
    });
  }

  if (meOutcome.status >= 200 && meOutcome.status < 300) {
    meOk = true;
    const meData = asRecord(meOutcome.body?.data) ?? meOutcome.body;
    plan = typeof meData?.plan === "string" && meData.plan.trim() ? meData.plan.trim() : null;
  } else if (meOutcome.status === 404) {
    plan = null;
  } else if (meOutcome.status === 429) {
    hints.push("Freepost rate limit hit on /api/v1/me; retry shortly.");
  }

  // Step 2: GET /api/v1/analytics/performance?period=<period>&view=overview
  const overviewUrl = buildAnalyticsUrl(baseUrl, period, "overview", opts.platform, opts.accountId);
  const analyticsOutcome = await safeFreepostGet({
    url: overviewUrl,
    apiKey,
    fetchFn,
    timeoutMs,
  });

  if (analyticsOutcome.kind === "redirect") {
    return buildDisconnectedSummary({
      syncedAt,
      upgradeHint: analyticsOutcome.message,
      apiKey,
    });
  }

  if (analyticsOutcome.kind === "timeout" || analyticsOutcome.kind === "network") {
    hints.push(`Freepost analytics temporarily unavailable (${analyticsOutcome.message}).`);
  } else if (analyticsOutcome.status === 401) {
    const apiMsg = extractApiErrorMessage(analyticsOutcome.body);
    return buildDisconnectedSummary({
      syncedAt,
      upgradeHint: apiMsg
        ? `Freepost API key was rejected (HTTP 401): ${apiMsg}`
        : "Freepost API key is invalid or expired (HTTP 401).",
      apiKey,
    });
  } else if (analyticsOutcome.status === 403) {
    authConfirmedBy403 = true;
    analyticsAvailable = false;
    hints.push(
      `Cross-platform analytics unavailable (HTTP 403 — requires Starter/Pro plan and analytics:read scope): ${buildImpactUpgradeUrl("analytics_upgrade")}`,
    );
  } else if (analyticsOutcome.status === 429) {
    const retryNote = analyticsOutcome.retryAfter
      ? ` Retry after ${analyticsOutcome.retryAfter}s.`
      : "";
    hints.push(`Freepost analytics rate-limited (HTTP 429).${retryNote}`);
  } else if (analyticsOutcome.status === 404) {
    hints.push("Freepost analytics endpoint returned 404 for this workspace.");
  } else if (analyticsOutcome.status >= 200 && analyticsOutcome.status < 300) {
    analyticsAvailable = true;
    const data = asRecord(analyticsOutcome.body?.data) ?? analyticsOutcome.body;
    const overview = asRecord(data?.overview);
    const overviewTotals = asRecord(overview?.totals);
    const overviewViews = parseNonNegativeNumber(overviewTotals?.views);
    const overviewInteractions = parseNonNegativeNumber(overviewTotals?.interactions);

    let postsArray: unknown[] | null = Array.isArray(data?.posts) ? data.posts : null;

    // Only fetch `view=posts` if `view=overview` omitted per-post breakdown needed for likes/comments/shares.
    const needsPostsFallback =
      postsArray === null || (postsArray.length === 0 && (overviewInteractions ?? 0) > 0);
    if (needsPostsFallback) {
      const postsUrl = buildAnalyticsUrl(baseUrl, period, "posts", opts.platform, opts.accountId);
      const postsOutcome = await safeFreepostGet({
        url: postsUrl,
        apiKey,
        fetchFn,
        timeoutMs,
      });
      if (
        postsOutcome.kind === "response" &&
        postsOutcome.status >= 200 &&
        postsOutcome.status < 300
      ) {
        const postsData = asRecord(postsOutcome.body?.data) ?? postsOutcome.body;
        if (Array.isArray(postsData?.posts)) {
          postsArray = postsData.posts;
        }
      }
    }

    const postMetrics = aggregateUniquePostMetrics(postsArray ?? []);

    // Never double-count overview.totals.views + posts[].metrics.views.
    totalViews =
      overviewViews !== null && (overviewViews > 0 || postMetrics.views === 0)
        ? overviewViews
        : postMetrics.views;
    totalLikes =
      postMetrics.postCount > 0
        ? postMetrics.likes
        : (parseNonNegativeNumber(overviewTotals?.likes) ?? 0);
    totalComments =
      postMetrics.postCount > 0
        ? postMetrics.comments
        : (parseNonNegativeNumber(overviewTotals?.comments) ?? 0);
    totalShares =
      postMetrics.postCount > 0
        ? postMetrics.shares
        : (parseNonNegativeNumber(overviewTotals?.shares) ?? 0);
  } else {
    hints.push(`Freepost analytics returned HTTP ${analyticsOutcome.status}.`);
  }

  // Step 3: GET /api/v1/comments?view=all&limit=50 (scope: posts:read)
  const commentsUrl = buildCommentsUrl(baseUrl, opts.platform, opts.accountId);
  const commentsOutcome = await safeFreepostGet({
    url: commentsUrl,
    apiKey,
    fetchFn,
    timeoutMs,
  });

  if (commentsOutcome.kind === "redirect") {
    return buildDisconnectedSummary({
      syncedAt,
      upgradeHint: commentsOutcome.message,
      apiKey,
    });
  }

  if (commentsOutcome.kind === "timeout" || commentsOutcome.kind === "network") {
    hints.push(`Freepost comment inbox temporarily unavailable (${commentsOutcome.message}).`);
  } else if (commentsOutcome.status === 401) {
    const apiMsg = extractApiErrorMessage(commentsOutcome.body);
    return buildDisconnectedSummary({
      syncedAt,
      upgradeHint: apiMsg
        ? `Freepost API key was rejected (HTTP 401): ${apiMsg}`
        : "Freepost API key is invalid or expired (HTTP 401).",
      apiKey,
    });
  } else if (commentsOutcome.status === 403) {
    authConfirmedBy403 = true;
    commentsAvailable = false;
    hints.push(
      `Comment Inbox & AI buying-lead triage unavailable (HTTP 403 — Pro plan + posts:read scope): ${buildImpactUpgradeUrl("comments_leads_upgrade")}`,
    );
  } else if (commentsOutcome.status === 429) {
    const retryNote = commentsOutcome.retryAfter
      ? ` Retry after ${commentsOutcome.retryAfter}s.`
      : "";
    hints.push(`Freepost comment inbox rate-limited (HTTP 429).${retryNote}`);
  } else if (commentsOutcome.status === 404) {
    hints.push("Freepost comment inbox endpoint returned 404 for this workspace.");
  } else if (commentsOutcome.status >= 200 && commentsOutcome.status < 300) {
    commentsAvailable = true;
    const data = asRecord(commentsOutcome.body?.data) ?? commentsOutcome.body;
    const rawComments = Array.isArray(data?.comments) ? data.comments : [];
    const extracted = extractBuyingLeads(rawComments, apiKey);
    buyingLeadsCount = extracted.buyingLeadsCount;
    sampleBuyingLeads = extracted.sampleBuyingLeads;
  } else {
    hints.push(`Freepost comment inbox returned HTTP ${commentsOutcome.status}.`);
  }

  const connected = meOk || analyticsAvailable || commentsAvailable || authConfirmedBy403;
  const upgradeHint = hints.length > 0 ? redactSecret(hints.join(" | "), apiKey) : undefined;

  return FreepostImpactSummarySchema.parse({
    connected,
    plan,
    analyticsAvailable,
    commentsAvailable,
    ...(upgradeHint !== undefined ? { upgradeHint } : {}),
    totalViews,
    totalLikes,
    totalComments,
    totalShares,
    buyingLeadsCount,
    sampleBuyingLeads,
    syncedAt,
  });
}
