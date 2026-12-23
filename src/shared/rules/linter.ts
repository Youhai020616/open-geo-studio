import rawRulesSnapshot from "./platform-rules-2026.json" with { type: "json" };
import {
  type LintInput,
  type LintIssue,
  type LintResult,
  type PlatformId,
  type PlatformRule,
  type PlatformRulesDataset,
  PlatformRulesDatasetSchema,
} from "./schema.js";

export const PLATFORM_RULES_DATASET_URL = "https://freepost.io/research/platform-rules-2026.json";
export const DEFAULT_RUNTIME_RULES_RELATIVE_PATH =
  ".open-geo-studio/rules/platform-rules-2026.json";
export const MAX_MEDIA_FILE_BYTES = 10 * 1024 * 1024;
export const UTM_CAMPAIGN = "open-geo-studio";

export const MARKDOWN_NATIVE_PLATFORMS: ReadonlySet<PlatformId> = new Set([
  "zhihu",
  "xueqiu",
  "dayu",
]);

const HALF_UNIT_TITLE_PLATFORMS: ReadonlySet<PlatformId> = new Set(["dayu", "xueqiu"]);

// Match ASCII RFC 3986 URL characters only so CJK text immediately following a URL
// without whitespace (e.g. "看这里https://freepost.io很好用") is NOT swallowed into the URL.
const X_URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/gi;
const TRAILING_URL_PUNCTUATION_RE = /[.,!?;:)'"]+$/;
const HASHTAG_RE = /#[^\s#]+/g;
const X_MARKDOWN_HEADING_RE = /(?:^|\n)\s*#{1,6}\s+\S/;
const X_MARKDOWN_BOLD_RE = /\*\*[^*\n]+\*\*/;
const X_THREAD_MARKER_RE = /(?:^|\n)\s*(?:1\/\d+|1\/)\s+/;
const X_THREAD_DIVIDER_RE = /\n---+\n/;

export function parsePlatformRulesDataset(raw: unknown): PlatformRulesDataset {
  return PlatformRulesDatasetSchema.parse(raw);
}

export const DEFAULT_PLATFORM_RULES_DATASET: PlatformRulesDataset =
  parsePlatformRulesDataset(rawRulesSnapshot);

let runtimeRulesOverride: PlatformRulesDataset | null = null;

/**
 * Registers a validated runtime override dataset (e.g. loaded by CLI/server from
 * `~/.open-geo-studio/rules/platform-rules-2026.json`). Pass `null` to reset.
 */
export function setPlatformRulesOverride(dataset: PlatformRulesDataset | null): void {
  runtimeRulesOverride = dataset ? parsePlatformRulesDataset(dataset) : null;
}

export function resetPlatformRulesOverride(): void {
  runtimeRulesOverride = null;
}

export function getActiveRulesDataset(): PlatformRulesDataset {
  return runtimeRulesOverride ?? DEFAULT_PLATFORM_RULES_DATASET;
}

export type RulesOverrideSource = PlatformRulesDataset | readonly PlatformRule[];

function resolveRuleList(override?: RulesOverrideSource): readonly PlatformRule[] {
  if (!override) {
    return getActiveRulesDataset().platforms;
  }
  return "platforms" in override ? override.platforms : override;
}

export function listPlatformRules(override?: RulesOverrideSource): PlatformRule[] {
  return [...resolveRuleList(override)];
}

export function getPlatformRule(
  platform: PlatformId,
  override?: RulesOverrideSource,
): PlatformRule {
  const rules = resolveRuleList(override);
  const found = rules.find((entry) => entry.id === platform);
  if (found) {
    return found;
  }
  const fallback = DEFAULT_PLATFORM_RULES_DATASET.platforms.find((entry) => entry.id === platform);
  if (!fallback) {
    throw new Error(`Unknown platform rule: ${platform}`);
  }
  return fallback;
}

export function getPlatformContentFormat(platform: PlatformId): "markdown" | "plain" {
  return MARKDOWN_NATIVE_PLATFORMS.has(platform) ? "markdown" : "plain";
}

export function countCodePoints(input: string): number {
  let count = 0;
  for (const _ of input) {
    count += 1;
  }
  return count;
}

export function countUtf16(input: string): number {
  return input.length;
}

export function halfUnitTitleLength(title: string): number {
  let units = 0;
  for (const ch of title) {
    const cp = ch.codePointAt(0) ?? 0;
    units += cp <= 0x00ff ? 0.5 : 1;
  }
  return Math.ceil(units);
}

function isXWeightOne(cp: number): boolean {
  return (
    (cp >= 0x0000 && cp <= 0x10ff) ||
    (cp >= 0x2000 && cp <= 0x200d) ||
    (cp >= 0x2010 && cp <= 0x201f) ||
    (cp >= 0x2032 && cp <= 0x2037)
  );
}

function countXWeightedSegment(segment: string): number {
  let total = 0;
  for (const ch of segment) {
    const cp = ch.codePointAt(0) ?? 0;
    total += isXWeightOne(cp) ? 1 : 2;
  }
  return total;
}

export function xTextLength(input: string): number {
  const nfc = input.normalize("NFC");
  let total = 0;
  let last = 0;
  for (const match of nfc.matchAll(X_URL_RE)) {
    const start = match.index ?? 0;
    const raw = match[0].replace(TRAILING_URL_PUNCTUATION_RE, "");
    const withoutScheme = raw.replace(/^https?:\/\//i, "");
    if (withoutScheme.length === 0) {
      continue;
    }
    total += countXWeightedSegment(nfc.slice(last, start));
    total += 23;
    last = start + raw.length;
  }
  return total + countXWeightedSegment(nfc.slice(last));
}

function measureTitle(title: string, rule: PlatformRule): number {
  if (HALF_UNIT_TITLE_PLATFORMS.has(rule.id)) {
    return halfUnitTitleLength(title);
  }
  if (rule.counting === "utf16") {
    return countUtf16(title);
  }
  return countCodePoints(title);
}

function measureBody(content: string, rule: PlatformRule): number {
  if (rule.counting === "x-weighted") {
    return xTextLength(content);
  }
  if (rule.counting === "utf16") {
    return countUtf16(content);
  }
  return countCodePoints(content);
}

function extractFirstNonEmptyLine(content: string): string {
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return "";
}

function countTopics(content: string, tags?: readonly string[]): number {
  const inlineMatches = content.match(HASHTAG_RE) ?? [];
  if (!tags || tags.length === 0) {
    return inlineMatches.length;
  }
  const seen = new Set(inlineMatches.map((tag) => tag.toLowerCase()));
  let extra = 0;
  for (const rawTag of tags) {
    const cleaned = rawTag.trim();
    if (!cleaned) {
      continue;
    }
    const normalized = (cleaned.startsWith("#") ? cleaned : `#${cleaned}`).toLowerCase();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      extra += 1;
    }
  }
  return inlineMatches.length + extra;
}

export interface LintOptions {
  rulesOverride?: RulesOverrideSource;
}

export function lintPlatformPost(input: LintInput, opts?: LintOptions): LintResult {
  const rule = getPlatformRule(input.platform, opts?.rulesOverride);
  const issues: LintIssue[] = [];

  const trimmedTitle = (input.title ?? "").trim();
  const effectiveTitle =
    rule.titleRule === "first-line"
      ? trimmedTitle || extractFirstNonEmptyLine(input.content)
      : trimmedTitle;
  const titleLength = effectiveTitle.length > 0 ? measureTitle(effectiveTitle, rule) : 0;

  // 1. Title rules
  if (rule.titleRule === "required") {
    if (trimmedTitle.length === 0) {
      issues.push({
        severity: "error",
        code: "TITLE_REQUIRED",
        field: "title",
        messageKey: "lint.title.required",
        message: `${rule.name} requires a dedicated title.`,
        actual: 0,
        limit: rule.titleMin ?? 1,
      });
    } else {
      if (rule.titleMin !== null && titleLength < rule.titleMin) {
        issues.push({
          severity: "error",
          code: "TITLE_TOO_SHORT",
          field: "title",
          messageKey: "lint.title.tooShort",
          message: `Title length ${titleLength} is below ${rule.name}'s minimum of ${rule.titleMin}.`,
          actual: titleLength,
          limit: rule.titleMin,
        });
      }
      if (rule.titleMax !== null && titleLength > rule.titleMax) {
        issues.push({
          severity: "error",
          code: "TITLE_TOO_LONG",
          field: "title",
          messageKey: "lint.title.tooLong",
          message: `Title length ${titleLength} exceeds ${rule.name}'s limit of ${rule.titleMax}.`,
          actual: titleLength,
          limit: rule.titleMax,
        });
      }
    }
  } else if (rule.titleRule === "first-line") {
    if (effectiveTitle.length === 0) {
      issues.push({
        severity: "error",
        code: "TITLE_REQUIRED",
        field: "title",
        messageKey: "lint.title.required",
        message: `${rule.name} requires a title or a non-empty first line.`,
        actual: 0,
        limit: rule.titleMin ?? 1,
      });
    } else {
      if (rule.titleMin !== null && titleLength < rule.titleMin) {
        issues.push({
          severity: "error",
          code: "TITLE_TOO_SHORT",
          field: "title",
          messageKey: "lint.title.tooShort",
          message: `Title length ${titleLength} is below ${rule.name}'s minimum of ${rule.titleMin}.`,
          actual: titleLength,
          limit: rule.titleMin,
        });
      }
      if (rule.titleMax !== null && titleLength > rule.titleMax) {
        issues.push({
          severity: "error",
          code: "TITLE_TOO_LONG",
          field: "title",
          messageKey: "lint.title.tooLong",
          message: `Title length ${titleLength} exceeds ${rule.name}'s limit of ${rule.titleMax}.`,
          actual: titleLength,
          limit: rule.titleMax,
        });
      }
    }
  } else if (rule.titleRule === "none" && trimmedTitle.length > 0) {
    issues.push({
      severity: "warning",
      code: "TITLE_UNSUPPORTED",
      field: "title",
      messageKey: "lint.title.unsupported",
      message: `${rule.name} ignores separate titles; merge the title into the post body.`,
      actual: titleLength,
    });
  }

  // 2. Body length & formatting checks
  const bodyLength = measureBody(input.content, rule);
  const bodyUtf16Length = countUtf16(input.content);
  const mediaKinds = input.mediaKinds ?? [];
  const mediaCount = Math.max(input.mediaCount ?? 0, mediaKinds.length);

  if (input.content.trim().length === 0 && mediaCount === 0) {
    issues.push({
      severity: "error",
      code: "CONTENT_EMPTY",
      field: "content",
      messageKey: "lint.content.empty",
      message: "Post content cannot be empty when no media is attached.",
      actual: 0,
      limit: 1,
    });
  }

  if (bodyLength > rule.bodyMax) {
    issues.push({
      severity: "error",
      code: "BODY_TOO_LONG",
      field: "content",
      messageKey: "lint.content.tooLong",
      message: `Body length ${bodyLength} exceeds ${rule.name}'s limit of ${rule.bodyMax} (${rule.counting}).`,
      actual: bodyLength,
      limit: rule.bodyMax,
    });
  } else if (MARKDOWN_NATIVE_PLATFORMS.has(rule.id) && bodyUtf16Length > rule.bodyMax) {
    issues.push({
      severity: "error",
      code: "BODY_UTF16_TOO_LONG",
      field: "content",
      messageKey: "lint.content.utf16TooLong",
      message: `UTF-16 body length ${bodyUtf16Length} exceeds ${rule.name}'s safe boundary of ${rule.bodyMax}.`,
      actual: bodyUtf16Length,
      limit: rule.bodyMax,
    });
  }

  if (rule.id === "twitter") {
    if (X_MARKDOWN_HEADING_RE.test(input.content) || X_MARKDOWN_BOLD_RE.test(input.content)) {
      issues.push({
        severity: "warning",
        code: "X_MARKDOWN_UNSUPPORTED",
        field: "content",
        messageKey: "lint.x.markdownUnsupported",
        message: "X does not render Markdown headings or **bold** syntax; convert to plain text.",
      });
    }
    if (X_THREAD_MARKER_RE.test(input.content) || X_THREAD_DIVIDER_RE.test(input.content)) {
      issues.push({
        severity: "info",
        code: "X_THREAD_MANUAL",
        field: "content",
        messageKey: "lint.x.threadManual",
        message:
          "Thread markers detected; Freepost publishes one tweet per draft without automatic threading.",
      });
    }
  }

  // 3. Topic & bare '#' validation
  const topicCount = countTopics(input.content, input.tags);
  if (rule.measuredTopicMax !== null && topicCount > rule.measuredTopicMax) {
    issues.push({
      severity: "error",
      code: "TOPICS_TOO_MANY",
      field: "topics",
      messageKey: "lint.topics.tooMany",
      message: `${rule.name} allows at most ${rule.measuredTopicMax} #topics (found ${topicCount}).`,
      actual: topicCount,
      limit: rule.measuredTopicMax,
    });
  }

  const hashCount = (input.content.match(/#/g) ?? []).length;
  if (rule.hashWarning && hashCount >= 2) {
    issues.push({
      severity: "error",
      code: "XUEQIU_HASH_FORBIDDEN",
      field: "content",
      messageKey: "lint.xueqiu.hashForbidden",
      message: `Xueqiu turns text between two '#' characters into broken topics (found ${hashCount} '#' characters).`,
      actual: hashCount,
      limit: 1,
    });
  }

  // 4. Media rules
  const hasImage = mediaKinds.includes("image");
  const hasVideo = mediaKinds.includes("video");
  const isVideoOnly = rule.mediaKinds.length === 1 && rule.mediaKinds[0] === "video";
  const isImageOnly = rule.mediaKinds.length === 1 && rule.mediaKinds[0] === "image";

  if (rule.mediaMax === 0 && mediaCount > 0) {
    issues.push({
      severity: "error",
      code: "MEDIA_UNSUPPORTED_PLATFORM",
      field: "media",
      messageKey: "lint.media.unsupportedPlatform",
      message: `${rule.name} currently accepts text-only posts (mediaMax: 0); omit media attachments.`,
      actual: mediaCount,
      limit: 0,
    });
  }

  if (rule.mediaRule === "required" && mediaCount === 0) {
    issues.push({
      severity: "error",
      code: "MEDIA_REQUIRED",
      field: "media",
      messageKey: "lint.media.required",
      message: `${rule.name} requires at least 1 media attachment (${rule.mediaKinds.join("/")}).`,
      actual: 0,
      limit: 1,
    });
  }

  if (hasImage && hasVideo && !input.hasExplicitVideoCover) {
    issues.push({
      severity: "error",
      code: "MEDIA_MIXED_TYPES",
      field: "media",
      messageKey: "lint.media.mixedTypes",
      message:
        "Mixing images and videos in a single post is rejected; choose images or video only.",
    });
  }

  if (isVideoOnly && hasImage && !hasVideo) {
    issues.push({
      severity: "warning",
      code: "MEDIA_VIDEO_ONLY_PLATFORM",
      field: "media",
      messageKey: "lint.media.videoOnlyPlatform",
      message: `${rule.name} is a video-only platform; attach a video file (images can be exported as a cover card).`,
    });
  } else if (isImageOnly && hasVideo && !hasImage) {
    issues.push({
      severity: "error",
      code: "MEDIA_KIND_UNSUPPORTED",
      field: "media",
      messageKey: "lint.media.kindUnsupported",
      message: `${rule.name} only accepts image attachments; videos are not supported.`,
    });
  }

  if (rule.mediaMax > 0 && mediaCount > rule.mediaMax) {
    issues.push({
      severity: "error",
      code: "MEDIA_TOO_MANY",
      field: "media",
      messageKey: "lint.media.tooMany",
      message: `${rule.name} allows at most ${rule.mediaMax} media items (found ${mediaCount}).`,
      actual: mediaCount,
      limit: rule.mediaMax,
    });
  }

  if (input.mediaSizes && input.mediaSizes.length > 0) {
    const largest = Math.max(...input.mediaSizes);
    if (largest > MAX_MEDIA_FILE_BYTES) {
      issues.push({
        severity: "error",
        code: "MEDIA_FILE_TOO_LARGE",
        field: "media",
        messageKey: "lint.media.fileTooLarge",
        message: `Media file size (${largest} bytes) exceeds the 10 MiB limit.`,
        actual: largest,
        limit: MAX_MEDIA_FILE_BYTES,
      });
    }
  }

  // 5. Platform-specific targetSettings validation
  if (rule.id === "reddit") {
    const settings = input.targetSettings ?? {};
    const targetType = settings.targetType;
    const community = settings.community;
    const hasCommunity = typeof community === "string" && community.trim().length > 0;
    if (targetType !== "profile" && !hasCommunity) {
      issues.push({
        severity: "warning",
        code: "REDDIT_COMMUNITY_REQUIRED",
        field: "settings",
        messageKey: "lint.reddit.communityRequired",
        message:
          "Specify targetSettings.community (e.g. 'SideProject') unless posting to your Reddit profile.",
      });
    }
  }

  let errorCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  for (const issue of issues) {
    if (issue.severity === "error") {
      errorCount += 1;
    } else if (issue.severity === "warning") {
      warningCount += 1;
    } else {
      infoCount += 1;
    }
  }

  const status = errorCount > 0 ? "error" : warningCount > 0 ? "warning" : "ready";

  return {
    valid: errorCount === 0,
    status,
    platform: rule.id,
    rule,
    metrics: {
      titleLength,
      titleLimitMin: rule.titleMin,
      titleLimitMax: rule.titleMax,
      bodyLength,
      bodyUtf16Length,
      bodyLimit: rule.bodyMax,
      counting: rule.counting,
      topicCount,
      topicLimit: rule.measuredTopicMax,
      hashCount,
      mediaCount,
      mediaLimit: rule.mediaMax,
    },
    issues,
    errorCount,
    warningCount,
    infoCount,
  };
}

export type FreepostUtmSource =
  "github" | "open_geo_studio_app" | "open_geo_studio_cli" | "open_geo_studio_docs";

export interface FreepostUtmOptions {
  source: FreepostUtmSource;
  medium: string;
  content: string;
  locale?: "en" | "zh";
  baseUrl?: string;
}

export function buildFreepostUrl(pathname: string, opts: FreepostUtmOptions): string {
  const origin = (opts.baseUrl ?? "https://freepost.io").replace(/\/+$/, "");
  const normalizedPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const localizedPath =
    opts.locale === "zh" && normalizedPath.startsWith("/tools/")
      ? `/zh${normalizedPath}`
      : normalizedPath;
  const params = new URLSearchParams({
    utm_source: opts.source,
    utm_medium: opts.medium,
    utm_campaign: UTM_CAMPAIGN,
    utm_content: opts.content,
  });
  return `${origin}${localizedPath}?${params.toString()}`;
}

export interface PlatformFreeToolLink {
  toolId:
    | "platform-checker"
    | "xiaohongshu-title-preview"
    | "x-character-counter"
    | "cover-preview"
    | "post-similarity-checker";
  url: string;
  labelEn: string;
  labelZh: string;
}

export interface PlatformFreeToolOptions {
  locale?: "en" | "zh";
  source?: FreepostUtmSource;
  medium?: string;
  context?: "linter" | "cover" | "similarity";
  baseUrl?: string;
}

export function getPlatformFreeToolLink(
  platform: PlatformId,
  opts?: PlatformFreeToolOptions,
): PlatformFreeToolLink {
  const source = opts?.source ?? "open_geo_studio_app";
  const medium = opts?.medium ?? "linter_tool_link";
  const locale = opts?.locale ?? "en";
  const baseUrl = opts?.baseUrl;

  if (opts?.context === "cover") {
    return {
      toolId: "cover-preview",
      url: buildFreepostUrl("/tools/cover-preview", {
        source,
        medium,
        content: "cover_preview",
        locale,
        baseUrl,
      }),
      labelEn: "Check cover safe-zone",
      labelZh: "检测封面安全区裁切",
    };
  }

  if (opts?.context === "similarity") {
    return {
      toolId: "post-similarity-checker",
      url: buildFreepostUrl("/tools/post-similarity-checker", {
        source,
        medium,
        content: "similarity_check",
        locale,
        baseUrl,
      }),
      labelEn: "Check matrix post similarity",
      labelZh: "多号文案防查重检测",
    };
  }

  if (platform === "xiaohongshu") {
    return {
      toolId: "xiaohongshu-title-preview",
      url: buildFreepostUrl("/tools/xiaohongshu-title-preview", {
        source,
        medium,
        content: "xhs_preview",
        locale,
        baseUrl,
      }),
      labelEn: "Preview 20-char XHS feed card",
      labelZh: "预览小红书 20 字瀑布流卡片",
    };
  }

  if (platform === "twitter") {
    return {
      toolId: "x-character-counter",
      url: buildFreepostUrl("/tools/x-character-counter", {
        source,
        medium,
        content: "x_counter",
        locale,
        baseUrl,
      }),
      labelEn: "Split into X thread",
      labelZh: "拆分 X 长推文串",
    };
  }

  return {
    toolId: "platform-checker",
    url: buildFreepostUrl("/tools/platform-checker", {
      source,
      medium,
      content: "platform_checker",
      locale,
      baseUrl,
    }),
    labelEn: "Compare all 22 rules online",
    labelZh: "在线查看 22 平台实测规则",
  };
}

export * from "./schema.js";
