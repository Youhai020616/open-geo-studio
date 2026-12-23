import type {
  ActionPlanRequest,
  ArticleBundle,
  ArticleGenerateInput,
  ArticleSseEvent,
  AssetListQuery,
  AssetListResponse,
  AssetRecord,
  BrandProfile,
  BrandProfileUpsertInput,
  CitationProbeReport,
  CitationProbeRequest,
  CitationSnapshot,
  CommercialValueSummary,
  CompetitorDiffReport,
  CompetitorDiffRequest,
  ContentLanguage,
  CrawlRequest,
  CrawlResponse,
  ExecutiveBrief,
  FreepostAccountsResponse,
  FreepostCredentialCheck,
  FreepostImpactSummary,
  GeoActionPlan,
  GeoAuditReport,
  GeoCampaign,
  GeoCampaignCreateInput,
  GeoCampaignUpdateInput,
  HealthResponse,
  HistoryDetail,
  HistoryListQuery,
  HistoryListResponse,
  ImpactMetricInput,
  ImpactMetricRecord,
  PromptFanoutInput,
  PromptFanoutResult,
  PublishDraft,
  PublisherPublishRequest,
  PublisherStatus,
  PublisherTestRequest,
  PublisherValidateRequest,
  PublishResult,
  RepurposeInput,
  RepurposeResult,
  SettingsResponse,
  SettingsUpdateInput,
  SnapshotComparison,
  ValidationProblem,
  VerifiableFactAudit,
  VerifiableFactAuditRequest,
  VisualCardInput,
  VisualCardResult,
} from "../../shared/index.js";

export type HealthWithCsrf = HealthResponse & { csrfToken?: string };

export interface GeoUtmLink {
  platform: string;
  label: string;
  url: string;
  utmSource: string;
  utmMedium: "geo_citation";
  utmCampaign: string;
}

export interface GeoAttributionKit {
  campaignName: string;
  campaignSlug: string;
  targetUrl: string;
  utmLinks: GeoUtmLink[];
  aiReferralRegex: string;
  aiReferralDomains: readonly string[];
  snippets: {
    ga4: {
      title: string;
      channelName: string;
      regex: string;
      instructions: string;
      snippet: string;
    };
    plausible: {
      title: string;
      instructions: string;
      snippet: string;
    };
    umami: {
      title: string;
      instructions: string;
      snippet: string;
    };
  };
}

export type FreepostImpactPeriod = "7d" | "30d" | "90d";

export interface CampaignSummaryResponse {
  campaign: GeoCampaign;
  snapshots: CitationSnapshot[];
  comparison: SnapshotComparison | null;
  metrics: ImpactMetricRecord[];
  freepostImpact: FreepostImpactSummary | null;
  commercialValue: CommercialValueSummary;
  attributionKit: GeoAttributionKit;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let cachedCsrfToken: string | null = null;
let csrfBootstrapPromise: Promise<string | null> | null = null;

function isMutatingMethod(method?: string): boolean {
  const upper = (method ?? "GET").toUpperCase();
  return upper === "POST" || upper === "PUT" || upper === "PATCH" || upper === "DELETE";
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  let code = `HTTP_${res.status}`;
  let message = res.statusText || `Request failed (${res.status})`;
  let details: unknown;

  try {
    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const body = (await res.json()) as {
        error?: { code?: string; message?: string; details?: unknown } | string;
        message?: string;
        code?: string;
      };
      if (body.error && typeof body.error === "object") {
        code = body.error.code ?? code;
        message = body.error.message ?? message;
        details = body.error.details;
      } else if (typeof body.error === "string") {
        message = body.error;
      } else if (body.message) {
        message = body.message;
        code = body.code ?? code;
      }
    } else {
      const text = await res.text();
      if (text.trim().length > 0 && text.length < 400) {
        message = text.trim();
      }
    }
  } catch {
    // Keep default error message
  }

  return new ApiError(res.status, code, message, details);
}

export async function fetchHealth(): Promise<HealthWithCsrf> {
  const res = await fetch("/api/health", {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  const data = (await res.json()) as HealthWithCsrf;
  if (typeof data.csrfToken === "string" && data.csrfToken.length > 0) {
    cachedCsrfToken = data.csrfToken;
  }
  return data;
}

export async function ensureCsrfToken(forceRefresh = false): Promise<string | null> {
  if (cachedCsrfToken && !forceRefresh) {
    return cachedCsrfToken;
  }
  if (!csrfBootstrapPromise || forceRefresh) {
    csrfBootstrapPromise = fetchHealth()
      .then((health) => health.csrfToken ?? cachedCsrfToken)
      .catch(() => cachedCsrfToken)
      .finally(() => {
        csrfBootstrapPromise = null;
      });
  }
  return csrfBootstrapPromise;
}

async function apiFetch(
  path: string,
  init: RequestInit = {},
  allowCsrfRetry = true,
): Promise<Response> {
  const method = init.method ?? "GET";
  const headers = new Headers(init.headers);

  if (isMutatingMethod(method)) {
    const token = await ensureCsrfToken();
    if (token) {
      headers.set("X-OpenGEO-Token", token);
    }
  }

  const res = await fetch(path, {
    ...init,
    headers,
  });

  // If the local server restarted and rotated its CSRF token, refresh once and retry.
  if (res.status === 403 && isMutatingMethod(method) && allowCsrfRetry) {
    const refreshed = await ensureCsrfToken(true);
    if (refreshed) {
      return apiFetch(path, init, false);
    }
  }

  return res;
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body !== undefined && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await apiFetch(path, { ...init, headers });
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  return (await res.json()) as T;
}

function toQueryString(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && String(value).trim().length > 0) {
      sp.set(key, String(value));
    }
  }
  const encoded = sp.toString();
  return encoded.length > 0 ? `?${encoded}` : "";
}

function parseSseBlock(block: string): ArticleSseEvent | null {
  const lines = block.split(/\r?\n/);
  let eventName = "";
  const dataLines: string[] = [];

  for (const line of lines) {
    if (line.startsWith(":")) {
      continue;
    }
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (dataLines.length === 0) {
    return null;
  }

  const rawData = dataLines.join("\n").trim();
  if (!rawData || rawData === "[DONE]") {
    return null;
  }

  try {
    const parsed = JSON.parse(rawData) as Record<string, unknown>;
    // Support both wrapped `{ event: "...", data: {...} }` and standard SSE `event: ...\ndata: {...}`
    if (typeof parsed.event === "string" && "data" in parsed) {
      return parsed as unknown as ArticleSseEvent;
    }
    if (eventName) {
      return { event: eventName, data: parsed } as unknown as ArticleSseEvent;
    }
  } catch {
    return null;
  }

  return null;
}

export const api = {
  getHealth(): Promise<HealthWithCsrf> {
    return fetchHealth();
  },

  runAudit(url: string): Promise<{ report: GeoAuditReport; historyId?: string }> {
    return requestJson("/api/audit", {
      method: "POST",
      body: JSON.stringify({ url }),
    });
  },

  crawlUrl(input: CrawlRequest): Promise<CrawlResponse> {
    return requestJson("/api/crawl", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  getCurrentBrand(): Promise<{ profile: BrandProfile | null }> {
    return requestJson("/api/brands/current");
  },

  saveCurrentBrand(input: BrandProfileUpsertInput): Promise<{ profile: BrandProfile }> {
    return requestJson("/api/brands/current", {
      method: "PUT",
      body: JSON.stringify(input),
    });
  },

  generateFanout(input: PromptFanoutInput): Promise<PromptFanoutResult> {
    return requestJson("/api/articles/fanout", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async streamArticle(
    input: ArticleGenerateInput,
    onEvent: (event: ArticleSseEvent) => void,
    signal?: AbortSignal,
  ): Promise<ArticleBundle | null> {
    const res = await apiFetch("/api/articles/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream, application/json",
      },
      body: JSON.stringify({ ...input, stream: true }),
      signal,
    });

    if (!res.ok) {
      throw await parseErrorResponse(res);
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const json = (await res.json()) as { bundle?: ArticleBundle } & Partial<ArticleBundle>;
      const bundle = json.bundle ?? (json.markdown ? (json as ArticleBundle) : null);
      if (bundle) {
        onEvent({ event: "bundle", data: bundle });
        onEvent({ event: "done", data: { historyId: bundle.historyId } });
      }
      return bundle;
    }

    if (!res.body) {
      throw new ApiError(500, "EMPTY_STREAM", "Server returned an empty response stream.");
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalBundle: ArticleBundle | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? "";
      for (const block of blocks) {
        const parsed = parseSseBlock(block);
        if (!parsed) {
          continue;
        }
        if (parsed.event === "bundle") {
          finalBundle = parsed.data;
        }
        onEvent(parsed);
      }
    }

    if (buffer.trim().length > 0) {
      const parsed = parseSseBlock(buffer);
      if (parsed) {
        if (parsed.event === "bundle") {
          finalBundle = parsed.data;
        }
        onEvent(parsed);
      }
    }

    return finalBundle;
  },

  repurposeArticle(
    input: RepurposeInput,
  ): Promise<{ result: RepurposeResult; historyId?: string }> {
    return requestJson("/api/repurpose", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  generateCard(input: VisualCardInput): Promise<{ card: VisualCardResult; historyId?: string }> {
    return requestJson("/api/cards/generate", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  listAssets(query: Partial<AssetListQuery> = {}): Promise<AssetListResponse> {
    const qs = toQueryString({
      limit: query.limit,
      cursor: query.cursor,
      tag: query.tag,
      search: query.search,
      source: query.source,
    });
    return requestJson(`/api/assets${qs}`);
  },

  uploadAsset(
    file: File,
    opts?: { name?: string; tags?: string[] },
  ): Promise<{ asset: AssetRecord }> {
    const form = new FormData();
    form.set("file", file);
    if (opts?.name) {
      form.set("name", opts.name);
    }
    if (opts?.tags && opts.tags.length > 0) {
      form.set("tags", opts.tags.join(","));
    }
    return requestJson("/api/assets", {
      method: "POST",
      body: form,
    });
  },

  deleteAsset(id: string): Promise<{ ok: true }> {
    return requestJson(`/api/assets/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  listHistory(query: Partial<HistoryListQuery> = {}): Promise<HistoryListResponse> {
    const qs = toQueryString({
      type: query.type,
      limit: query.limit,
      cursor: query.cursor,
      search: query.search,
    });
    return requestJson(`/api/history${qs}`);
  },

  getHistoryItem(id: string): Promise<{ item: HistoryDetail }> {
    return requestJson(`/api/history/${encodeURIComponent(id)}`);
  },

  deleteHistoryItem(id: string): Promise<{ ok: true }> {
    return requestJson(`/api/history/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  listPublishers(): Promise<{ publishers: PublisherStatus[] }> {
    return requestJson("/api/publishers");
  },

  testPublisher(
    id: string,
    req: PublisherTestRequest,
  ): Promise<{ check: FreepostCredentialCheck }> {
    return requestJson(`/api/publishers/${encodeURIComponent(id)}/test`, {
      method: "POST",
      body: JSON.stringify(req),
    });
  },

  getPublisherAccounts(id: string): Promise<FreepostAccountsResponse> {
    return requestJson(`/api/publishers/${encodeURIComponent(id)}/accounts`);
  },

  validatePublisher(
    id: string,
    req: PublisherValidateRequest,
  ): Promise<{ valid: boolean; problems: ValidationProblem[] }> {
    return requestJson(`/api/publishers/${encodeURIComponent(id)}/validate`, {
      method: "POST",
      body: JSON.stringify(req),
    });
  },

  publishDraft(id: string, req: PublisherPublishRequest): Promise<PublishResult> {
    return requestJson(`/api/publishers/${encodeURIComponent(id)}/publish`, {
      method: "POST",
      body: JSON.stringify(req),
    });
  },

  async downloadLocalZip(draft: PublishDraft): Promise<Blob> {
    const res = await apiFetch("/api/publishers/local-zip/download", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/zip, application/octet-stream",
      },
      body: JSON.stringify({ draft }),
    });
    if (!res.ok) {
      throw await parseErrorResponse(res);
    }
    return res.blob();
  },

  getSettings(): Promise<SettingsResponse> {
    return requestJson("/api/settings");
  },

  updateSettings(input: SettingsUpdateInput): Promise<SettingsResponse> {
    return requestJson("/api/settings", {
      method: "PUT",
      body: JSON.stringify(input),
    });
  },

  // ---------------------------------------------------------------------------
  // R2: GEO Intelligence (Q1, Q2, Q3)
  // ---------------------------------------------------------------------------

  runFactAudit(
    input: VerifiableFactAuditRequest,
  ): Promise<{ audit: VerifiableFactAudit; historyId: string }> {
    return requestJson("/api/diagnostics/facts", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  runCompetitorDiff(
    input: CompetitorDiffRequest,
  ): Promise<{ report: CompetitorDiffReport; historyId: string }> {
    return requestJson("/api/diagnostics/competitors", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  runCitationProbe(
    input: CitationProbeRequest & { snapshotLabel?: string },
  ): Promise<{ report: CitationProbeReport; historyId: string; snapshotId?: string }> {
    return requestJson("/api/diagnostics/citation-probe", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  generateActionPlan(
    input: ActionPlanRequest,
  ): Promise<{ plan: GeoActionPlan; historyId: string }> {
    return requestJson("/api/diagnostics/action-plan", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  // ---------------------------------------------------------------------------
  // R2: ROI & Impact (Q4)
  // ---------------------------------------------------------------------------

  listCampaigns(): Promise<{ campaigns: GeoCampaign[] }> {
    return requestJson("/api/impact/campaigns");
  },

  createCampaign(input: GeoCampaignCreateInput): Promise<{ campaign: GeoCampaign }> {
    return requestJson("/api/impact/campaigns", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateCampaign(id: string, input: GeoCampaignUpdateInput): Promise<{ campaign: GeoCampaign }> {
    return requestJson(`/api/impact/campaigns/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deleteCampaign(id: string): Promise<{ ok: true }> {
    return requestJson(`/api/impact/campaigns/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  getCampaignSummary(
    id: string,
    query: {
      period?: FreepostImpactPeriod;
      includeFreepost?: boolean;
      assumedCpcUsd?: number;
    } = {},
  ): Promise<CampaignSummaryResponse> {
    const qs = toQueryString({
      period: query.period ?? "30d",
      includeFreepost: query.includeFreepost ?? false,
      assumedCpcUsd: query.assumedCpcUsd,
    });
    return requestJson(`/api/impact/campaigns/${encodeURIComponent(id)}/summary${qs}`);
  },

  createCampaignSnapshot(
    id: string,
    input: {
      label: string;
      report?: CitationProbeReport;
      preferWebSearch?: boolean;
    },
  ): Promise<{ snapshot: CitationSnapshot; historyId?: string }> {
    return requestJson(`/api/impact/campaigns/${encodeURIComponent(id)}/snapshots`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  deleteCampaignSnapshot(id: string, snapshotId: string): Promise<{ ok: true }> {
    return requestJson(
      `/api/impact/campaigns/${encodeURIComponent(id)}/snapshots/${encodeURIComponent(snapshotId)}`,
      {
        method: "DELETE",
      },
    );
  },

  recordCampaignMetric(
    id: string,
    input: Omit<ImpactMetricInput, "campaignId"> & { campaignId?: string },
  ): Promise<{ metric: ImpactMetricRecord }> {
    return requestJson(`/api/impact/campaigns/${encodeURIComponent(id)}/metrics`, {
      method: "POST",
      body: JSON.stringify({ ...input, campaignId: input.campaignId ?? id }),
    });
  },

  deleteCampaignMetric(id: string, metricId: string): Promise<{ ok: true }> {
    return requestJson(
      `/api/impact/campaigns/${encodeURIComponent(id)}/metrics/${encodeURIComponent(metricId)}`,
      {
        method: "DELETE",
      },
    );
  },

  syncCampaignFreepost(
    id: string,
    input: {
      period?: FreepostImpactPeriod;
      platform?: string;
      accountId?: string;
      apiKey?: string;
      baseUrl?: string;
    } = {},
  ): Promise<{
    freepostImpact: FreepostImpactSummary;
    commercialValue?: CommercialValueSummary;
  }> {
    return requestJson(`/api/impact/campaigns/${encodeURIComponent(id)}/freepost-sync`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  generateExecutiveBrief(
    id: string,
    input: {
      language?: ContentLanguage;
      competitorDiff?: CompetitorDiffReport;
      citationProbe?: CitationProbeReport;
      factAudit?: VerifiableFactAudit;
      actionPlan?: GeoActionPlan;
      freepostImpact?: FreepostImpactSummary;
    } = {},
  ): Promise<{ brief: ExecutiveBrief }> {
    return requestJson(`/api/impact/campaigns/${encodeURIComponent(id)}/executive-brief`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },
};

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerTextDownload(
  content: string,
  filename: string,
  mimeType = "text/plain;charset=utf-8",
): void {
  const blob = new Blob([content], { type: mimeType });
  triggerBlobDownload(blob, filename);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
