import { createHash } from "node:crypto";
import path from "node:path";
import {
  type FreepostAccount,
  type FreepostAccountsResponse,
  type FreepostCredentialCheck,
  getPlatformContentFormat,
  getPlatformRule,
  MARKDOWN_NATIVE_PLATFORMS,
  type PlatformId,
  PlatformIdSchema,
  type PublishAccountResult,
  type PublishAssetRef,
  type PublishDraft,
  type PublishErrorCode,
  type PublishResult,
  type ValidationProblem,
} from "../../shared/index.js";
import {
  type AssetReaderLike,
  detectImageMimeFromMagicBytes,
  extensionForImageMime,
  isLoopbackHost,
  type PublisherAdapter,
  type PublisherAdapterCapabilities,
  type PublisherMediaCache,
  type PublisherPublishOptions,
  type PublisherTestOptions,
  type PublisherValidateOptions,
  redactSecret,
  resolveAssetReader,
  type SafeFetchLike,
} from "./interface.js";
import { type FreepostPostPayload, formatFreepostJsonPayload } from "./local-bundle.js";

export const FREEPOST_ADAPTER_ID = "freepost";
export const FREEPOST_DEFAULT_BASE_URL = "https://freepost.io";
export const FREEPOST_IDEMPOTENCY_PREFIX = "open-geo-studio-v1-";
export const FREEPOST_MAX_MEDIA_BYTES = 10 * 1024 * 1024;
export const FREEPOST_REQUEST_TIMEOUT_MS = 30_000;
export const FREEPOST_UPLOAD_TIMEOUT_MS = 120_000;
export const FREEPOST_MEDIA_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
export const FREEPOST_REQUIRED_BASE_SCOPES = ["accounts:read", "posts:write"] as const;
export const FREEPOST_MEDIA_SCOPE = "media:write";
export const FREEPOST_OVERPRIVILEGED_SCOPES = ["publish:write", "schedules:write"] as const;

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const SAFE_ASSET_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export class FreepostAdapterError extends Error {
  readonly errorCode: PublishErrorCode;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  readonly missingScopes?: string[];
  readonly problems?: ValidationProblem[];

  constructor(
    errorCode: PublishErrorCode,
    message: string,
    details?: {
      status?: number;
      retryAfterSeconds?: number;
      missingScopes?: string[];
      problems?: ValidationProblem[];
    },
  ) {
    super(message);
    this.name = "FreepostAdapterError";
    this.errorCode = errorCode;
    this.status = details?.status;
    this.retryAfterSeconds = details?.retryAfterSeconds;
    this.missingScopes = details?.missingScopes;
    this.problems = details?.problems;
  }
}

/**
 * Validates and normalizes a Freepost base URL.
 * Enforces `https:` except loopback (`http://localhost`, `127.0.0.1`, `[::1]`),
 * and rejects embedded credentials, query parameters, and hash fragments.
 */
export function validateFreepostBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new FreepostAdapterError("VALIDATION_FAILED", "Freepost base URL cannot be empty.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new FreepostAdapterError("VALIDATION_FAILED", "Freepost base URL is not a valid URL.");
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new FreepostAdapterError(
      "VALIDATION_FAILED",
      "Freepost base URL must not contain embedded credentials.",
    );
  }

  if (parsed.search !== "" || parsed.hash !== "") {
    throw new FreepostAdapterError(
      "VALIDATION_FAILED",
      "Freepost base URL must not contain query parameters or hash fragments.",
    );
  }

  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp = parsed.protocol === "http:" && isLoopbackHost(parsed.hostname);
  if (!isHttps && !isLoopbackHttp) {
    throw new FreepostAdapterError(
      "VALIDATION_FAILED",
      "Freepost base URL must use https: (http: is only allowed for localhost, 127.0.0.1, or [::1]).",
    );
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${normalizedPath}`;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  const pairs = keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${pairs.join(",")}}`;
}

export function buildFreepostIdempotencyKey(params: {
  accountId: string;
  title?: string;
  contentFormat: "markdown" | "plain";
  content: string;
  mediaIds: readonly string[];
  targetSettings?: Record<string, unknown>;
}): string {
  const material = [
    params.accountId,
    params.title ?? "",
    params.contentFormat,
    params.content,
    params.mediaIds.join(","),
    canonicalJson(params.targetSettings ?? {}),
  ].join("\0");
  const digest = createHash("sha256").update(material, "utf8").digest("hex").slice(0, 24);
  return `${FREEPOST_IDEMPOTENCY_PREFIX}${digest}`;
}

export function computeFreepostMediaFingerprint(
  baseUrl: string,
  apiKey: string,
  fileBuffer: Buffer,
): string {
  const workspaceFingerprint = createHash("sha256")
    .update(`${baseUrl}\n${apiKey}`, "utf8")
    .digest("hex");
  return createHash("sha256")
    .update(workspaceFingerprint, "utf8")
    .update("\0", "utf8")
    .update(fileBuffer)
    .digest("hex");
}

export interface ResolvedImageTarget {
  kind: "api-asset" | "relative-image" | "declared-asset";
  rawUrl: string;
  assetId?: string;
  relativePath?: string;
  assetRef?: PublishAssetRef;
}

export interface RewriteMarkdownImagesOptions {
  content: string;
  platform?: string;
  assets?: readonly PublishAssetRef[];
  resolveAndUpload: (
    target: ResolvedImageTarget,
  ) => Promise<{ mediaId: string; fingerprint?: string; cached?: boolean }>;
}

export interface RewriteMarkdownImagesResult {
  content: string;
  contentFormat: "markdown" | "plain";
  mediaIds: string[];
  fingerprints: string[];
  hadCachedMedia: boolean;
  notes: ValidationProblem[];
}

function assertSafeLocalAssetPath(rawUrl: string): void {
  if (rawUrl.includes("\0") || rawUrl.includes("\\")) {
    throw new FreepostAdapterError(
      "VALIDATION_FAILED",
      `Unsafe local asset path rejected: ${rawUrl}`,
    );
  }
  if (rawUrl.startsWith("/api/assets/")) {
    const id = rawUrl.slice("/api/assets/".length);
    if (!SAFE_ASSET_ID_RE.test(id)) {
      throw new FreepostAdapterError("VALIDATION_FAILED", `Invalid asset ID in path: ${rawUrl}`);
    }
    return;
  }
  if (rawUrl.startsWith("./images/") || rawUrl.startsWith("images/")) {
    const normalized = path.posix.normalize(rawUrl);
    if (
      normalized.startsWith("..") ||
      normalized.startsWith("/") ||
      !normalized.startsWith("images/") ||
      normalized.split("/").includes("..")
    ) {
      throw new FreepostAdapterError("VALIDATION_FAILED", `Path traversal rejected: ${rawUrl}`);
    }
  }
}

function classifyLocalImageTarget(
  rawUrl: string,
  assetsByUrl: ReadonlyMap<string, PublishAssetRef>,
  assetsById: ReadonlyMap<string, PublishAssetRef>,
): ResolvedImageTarget | { kind: "freepost-media"; mediaId: string } | null {
  const trimmed = rawUrl.trim().replace(/^<|>$/g, "");
  if (!trimmed) {
    return null;
  }

  if (trimmed.startsWith("freepost-media://")) {
    const mediaId = trimmed.slice("freepost-media://".length).trim();
    if (FREEPOST_MEDIA_ID_RE.test(mediaId)) {
      return { kind: "freepost-media", mediaId };
    }
    return null;
  }

  if (trimmed.startsWith("/api/assets/")) {
    assertSafeLocalAssetPath(trimmed);
    const assetId = trimmed.slice("/api/assets/".length);
    const matched = assetsById.get(assetId) ?? assetsByUrl.get(trimmed);
    return {
      kind: "api-asset",
      rawUrl: trimmed,
      assetId,
      assetRef: matched,
    };
  }

  if (trimmed.startsWith("./images/") || trimmed.startsWith("images/")) {
    assertSafeLocalAssetPath(trimmed);
    const normalized = path.posix.normalize(trimmed);
    const matched = assetsByUrl.get(trimmed) ?? assetsByUrl.get(normalized);
    return {
      kind: "relative-image",
      rawUrl: trimmed,
      relativePath: normalized,
      assetRef: matched,
    };
  }

  const declared = assetsByUrl.get(trimmed);
  if (declared) {
    return {
      kind: "declared-asset",
      rawUrl: trimmed,
      assetId: declared.assetId,
      assetRef: declared,
    };
  }

  return null;
}

interface ParsedMarkdownImage {
  fullMatch: string;
  start: number;
  end: number;
  alt: string;
  rawUrl: string;
  titlePart: string;
}

function parseMarkdownImageAt(segment: string, start: number): ParsedMarkdownImage | null {
  if (segment[start] !== "!" || segment[start + 1] !== "[") {
    return null;
  }

  let cursor = start + 2;
  let alt = "";
  let foundCloseBracket = false;
  while (cursor < segment.length) {
    const ch = segment[cursor];
    if (ch === "\\" && cursor + 1 < segment.length) {
      alt += segment.slice(cursor, cursor + 2);
      cursor += 2;
      continue;
    }
    if (ch === "]") {
      foundCloseBracket = true;
      cursor += 1;
      break;
    }
    alt += ch ?? "";
    cursor += 1;
  }

  if (!foundCloseBracket || segment[cursor] !== "(") {
    return null;
  }

  cursor += 1; // skip '('
  let depth = 1;
  const innerStart = cursor;
  while (cursor < segment.length && depth > 0) {
    const ch = segment[cursor];
    if (ch === "\\" && cursor + 1 < segment.length) {
      cursor += 2;
      continue;
    }
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        break;
      }
    }
    cursor += 1;
  }

  if (depth !== 0) {
    return null;
  }

  const inner = segment.slice(innerStart, cursor).trim();
  const end = cursor + 1;
  if (!inner) {
    return null;
  }

  // Split destination URL and optional title (e.g. `/api/assets/1 "Caption"`).
  let rawUrl = inner;
  let titlePart = "";
  if (inner.startsWith("<")) {
    const closeAngle = inner.indexOf(">");
    if (closeAngle !== -1) {
      rawUrl = inner.slice(1, closeAngle).trim();
      titlePart = inner.slice(closeAngle + 1).trim();
    }
  } else {
    const wsIndex = inner.search(/\s/);
    if (wsIndex !== -1) {
      rawUrl = inner.slice(0, wsIndex);
      titlePart = inner.slice(wsIndex).trim();
    }
  }

  return {
    fullMatch: segment.slice(start, end),
    start,
    end,
    alt,
    rawUrl,
    titlePart,
  };
}

interface ParsedHtmlImage {
  fullMatch: string;
  start: number;
  end: number;
  alt: string;
  rawUrl: string;
}

const HTML_IMG_SRC_RE = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
const HTML_IMG_ALT_RE = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;

function parseHtmlImageAt(segment: string, start: number): ParsedHtmlImage | null {
  if (!/^<img\b/i.test(segment.slice(start))) {
    return null;
  }

  let cursor = start + 4;
  let quote: string | null = null;
  while (cursor < segment.length) {
    const ch = segment[cursor];
    if (quote) {
      if (ch === quote) {
        quote = null;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      const end = cursor + 1;
      const fullMatch = segment.slice(start, end);
      const srcMatch = HTML_IMG_SRC_RE.exec(fullMatch);
      if (!srcMatch) {
        return null;
      }
      const rawUrl = (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? "").trim();
      const altMatch = HTML_IMG_ALT_RE.exec(fullMatch);
      const alt = (altMatch?.[1] ?? altMatch?.[2] ?? altMatch?.[3] ?? "").trim();
      return {
        fullMatch,
        start,
        end,
        alt,
        rawUrl,
      };
    }
    cursor += 1;
  }

  return null;
}

interface InlineSegment {
  isCode: boolean;
  text: string;
}

function splitLineByInlineCode(line: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  let plainStart = 0;
  let i = 0;

  while (i < line.length) {
    if (line[i] === "`") {
      let ticks = 1;
      while (i + ticks < line.length && line[i + ticks] === "`") {
        ticks += 1;
      }
      let j = i + ticks;
      let closingStart = -1;
      while (j < line.length) {
        if (line[j] === "`") {
          let run = 1;
          while (j + run < line.length && line[j + run] === "`") {
            run += 1;
          }
          if (run === ticks) {
            closingStart = j;
            break;
          }
          j += run;
        } else {
          j += 1;
        }
      }

      if (closingStart !== -1) {
        if (i > plainStart) {
          segments.push({ isCode: false, text: line.slice(plainStart, i) });
        }
        segments.push({ isCode: true, text: line.slice(i, closingStart + ticks) });
        i = closingStart + ticks;
        plainStart = i;
        continue;
      }
      i += ticks;
      continue;
    }
    i += 1;
  }

  if (plainStart < line.length || segments.length === 0) {
    segments.push({ isCode: false, text: line.slice(plainStart) });
  }

  return segments;
}

/**
 * Line-by-line Markdown image scanner & rewriter that skips fenced code blocks
 * (``` / ~~~) and inline backtick code spans (`...`).
 *
 * - For `zhihu | xueqiu | dayu`: uploads inline images and rewrites local paths
 *   to `freepost-media://<mediaId>`, sets `contentFormat: "markdown"`, and populates
 *   ordered deduplicated `mediaIds`.
 * - For `linkedin` (`mediaMax === 0`): strips local image references, skips upload,
 *   omits `mediaIds`, and attaches an `"info"` note.
 * - For short social platforms (`xiaohongshu`, `douyin`, `twitter`, `instagram`, `reddit`, etc.):
 *   strips local image references from body text, uploads images, populates `mediaIds`,
 *   and sets `contentFormat: "plain"`.
 */
export async function rewriteMarkdownImages(
  opts: RewriteMarkdownImagesOptions,
): Promise<RewriteMarkdownImagesResult> {
  const parsedPlatform = opts.platform ? PlatformIdSchema.safeParse(opts.platform) : null;
  const platformId: PlatformId | undefined = parsedPlatform?.success
    ? parsedPlatform.data
    : undefined;
  const rule = platformId ? getPlatformRule(platformId) : undefined;
  const isMarkdownNative = platformId ? MARKDOWN_NATIVE_PLATFORMS.has(platformId) : false;
  const isTextOnlyPlatform = rule ? rule.mediaMax === 0 : false;
  const contentFormat: "markdown" | "plain" = platformId
    ? getPlatformContentFormat(platformId)
    : "plain";

  const assets = opts.assets ?? [];
  const assetsByUrl = new Map<string, PublishAssetRef>();
  const assetsById = new Map<string, PublishAssetRef>();
  for (const asset of assets) {
    assetsById.set(asset.assetId, asset);
    assetsByUrl.set(asset.apiUrl, asset);
    assetsByUrl.set(`/api/assets/${asset.assetId}`, asset);
    if (asset.diskPath) {
      assetsByUrl.set(asset.diskPath, asset);
    }
  }

  const uploadedBySource = new Map<string, string>();
  const uploadedAssetIds = new Set<string>();
  const mediaIds: string[] = [];
  const mediaIdSet = new Set<string>();
  const fingerprints: string[] = [];
  const fingerprintSet = new Set<string>();
  const notes: ValidationProblem[] = [];
  let hadCachedMedia = false;
  let omittedMediaForTextOnly = false;

  const pushMediaId = (id: string): void => {
    if (!mediaIdSet.has(id)) {
      mediaIdSet.add(id);
      mediaIds.push(id);
    }
  };

  const resolveMediaId = async (target: ResolvedImageTarget): Promise<string> => {
    const cacheKey = target.assetId ? `id:${target.assetId}` : `url:${target.rawUrl}`;
    const existing = uploadedBySource.get(cacheKey);
    if (existing) {
      return existing;
    }

    const uploaded = await opts.resolveAndUpload(target);
    uploadedBySource.set(cacheKey, uploaded.mediaId);
    if (target.assetId) {
      uploadedAssetIds.add(target.assetId);
    }
    if (target.assetRef?.assetId) {
      uploadedAssetIds.add(target.assetRef.assetId);
    }
    if (uploaded.fingerprint && !fingerprintSet.has(uploaded.fingerprint)) {
      fingerprintSet.add(uploaded.fingerprint);
      fingerprints.push(uploaded.fingerprint);
    }
    if (uploaded.cached) {
      hadCachedMedia = true;
    }
    pushMediaId(uploaded.mediaId);
    return uploaded.mediaId;
  };

  const lines = opts.content.split(/\r?\n/);
  const outputLines: { text: string; inFence: boolean; strippedOnlyImage: boolean }[] = [];

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (const line of lines) {
    if (!inFence) {
      const openMatch = FENCE_OPEN_RE.exec(line);
      if (openMatch) {
        const marker = openMatch[1] ?? "";
        const info = openMatch[2] ?? "";
        const char = marker[0] ?? "";
        if (!(char === "`" && info.includes("`"))) {
          inFence = true;
          fenceChar = char;
          fenceLen = marker.length;
          outputLines.push({ text: line, inFence: true, strippedOnlyImage: false });
          continue;
        }
      }
    } else {
      outputLines.push({ text: line, inFence: true, strippedOnlyImage: false });
      const trimmed = line.replace(/^ {0,3}/, "");
      if (trimmed.startsWith(fenceChar.repeat(fenceLen))) {
        const rest = trimmed.replace(new RegExp(`^\\${fenceChar}+`), "");
        if (/^[ \t]*$/.test(rest)) {
          inFence = false;
          fenceChar = "";
          fenceLen = 0;
        }
      }
      continue;
    }

    const segments = splitLineByInlineCode(line);
    let rewrittenLine = "";
    let strippedAny = false;

    for (const segment of segments) {
      if (segment.isCode) {
        rewrittenLine += segment.text;
        continue;
      }

      const text = segment.text;
      let cursor = 0;
      let segOut = "";

      while (cursor < text.length) {
        const ch = text[cursor];

        if (ch === "!" && text[cursor + 1] === "[") {
          const mdImg = parseMarkdownImageAt(text, cursor);
          if (mdImg) {
            const classified = classifyLocalImageTarget(mdImg.rawUrl, assetsByUrl, assetsById);
            if (classified !== null) {
              if (isTextOnlyPlatform) {
                omittedMediaForTextOnly = true;
                strippedAny = true;
              } else if (classified.kind === "freepost-media") {
                pushMediaId(classified.mediaId);
                if (isMarkdownNative) {
                  segOut += mdImg.fullMatch;
                } else {
                  strippedAny = true;
                }
              } else {
                const mediaId = await resolveMediaId(classified);
                if (isMarkdownNative) {
                  const titleSuffix = mdImg.titlePart ? ` ${mdImg.titlePart}` : "";
                  segOut += `![${mdImg.alt}](freepost-media://${mediaId}${titleSuffix})`;
                } else {
                  strippedAny = true;
                }
              }
              cursor = mdImg.end;
              continue;
            }
          }
        }

        if (ch === "<") {
          const htmlImg = parseHtmlImageAt(text, cursor);
          if (htmlImg) {
            const classified = classifyLocalImageTarget(htmlImg.rawUrl, assetsByUrl, assetsById);
            if (classified !== null) {
              if (isTextOnlyPlatform) {
                omittedMediaForTextOnly = true;
                strippedAny = true;
              } else if (classified.kind === "freepost-media") {
                pushMediaId(classified.mediaId);
                if (isMarkdownNative) {
                  segOut += `![${htmlImg.alt}](freepost-media://${classified.mediaId})`;
                } else {
                  strippedAny = true;
                }
              } else {
                const mediaId = await resolveMediaId(classified);
                if (isMarkdownNative) {
                  segOut += `![${htmlImg.alt}](freepost-media://${mediaId})`;
                } else {
                  strippedAny = true;
                }
              }
              cursor = htmlImg.end;
              continue;
            }
          }
        }

        segOut += ch ?? "";
        cursor += 1;
      }

      rewrittenLine += segOut;
    }

    const strippedOnlyImage = strippedAny && rewrittenLine.trim().length === 0;
    if (strippedAny && !strippedOnlyImage) {
      rewrittenLine = rewrittenLine.replace(/[ \t]{2,}/g, " ").trimEnd();
    }
    outputLines.push({ text: rewrittenLine, inFence: false, strippedOnlyImage });
  }

  // Upload any attached assets not already referenced inline in markdown.
  if (isTextOnlyPlatform) {
    if (assets.length > 0) {
      omittedMediaForTextOnly = true;
    }
  } else {
    for (const asset of assets) {
      if (uploadedAssetIds.has(asset.assetId)) {
        continue;
      }
      await resolveMediaId({
        kind: "declared-asset",
        rawUrl: asset.apiUrl,
        assetId: asset.assetId,
        assetRef: asset,
      });
    }
  }

  if (isTextOnlyPlatform && omittedMediaForTextOnly) {
    const label = rule?.name ?? platformId ?? "This platform";
    notes.push({
      code: "PLATFORM_MEDIA_OMITTED",
      field: "media",
      severity: "info",
      message: `${label} currently accepts text-only posts on Freepost (mediaMax: 0); media attachments were omitted.`,
    });
  }

  // Collapse blank placeholder lines created solely by stripping standalone images.
  const finalLines: string[] = [];
  for (let idx = 0; idx < outputLines.length; idx += 1) {
    const entry = outputLines[idx];
    if (!entry) {
      continue;
    }
    if (entry.strippedOnlyImage) {
      const prev = finalLines[finalLines.length - 1];
      const next = outputLines[idx + 1];
      // Drop standalone stripped image line if adjacent to blank line or boundary
      if (
        prev === undefined ||
        prev.trim() === "" ||
        next === undefined ||
        next.text.trim() === "" ||
        next.strippedOnlyImage
      ) {
        continue;
      }
    }
    finalLines.push(entry.text);
  }

  return {
    content: finalLines.join("\n"),
    contentFormat,
    mediaIds: isTextOnlyPlatform ? [] : mediaIds,
    fingerprints,
    hadCachedMedia,
    notes,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseRetryAfterHeader(headerValue: string | null): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.max(0, Number.parseInt(trimmed, 10));
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, Math.ceil((parsedDate - Date.now()) / 1000));
  }
  return undefined;
}

function parseProblemsArray(raw: unknown): ValidationProblem[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const problems: ValidationProblem[] = [];
  for (const item of raw) {
    const rec = asRecord(item);
    if (!rec) {
      continue;
    }
    const code = typeof rec.code === "string" && rec.code.trim() ? rec.code.trim() : "INVALID";
    const field = typeof rec.field === "string" && rec.field.trim() ? rec.field.trim() : "content";
    const message =
      typeof rec.message === "string" && rec.message.trim()
        ? rec.message.trim()
        : "Validation failed.";
    const rawSeverity = rec.severity;
    const severity: "error" | "warning" | "info" =
      rawSeverity === "warning" || rawSeverity === "info" ? rawSeverity : "error";
    problems.push({ code, field, message, severity });
  }
  return problems;
}

function parseMissingScopesFromBody(
  body: Record<string, unknown> | null,
  fallbackScopes: readonly string[],
): string[] {
  const errObj = asRecord(body?.error);
  const details = asRecord(errObj?.details) ?? asRecord(body?.details);
  const fromDetails =
    details?.missingScopes ??
    details?.requiredScopes ??
    body?.missingScopes ??
    errObj?.missingScopes;
  if (Array.isArray(fromDetails)) {
    const parsed = fromDetails.filter(
      (item): item is string => typeof item === "string" && item.trim().length > 0,
    );
    if (parsed.length > 0) {
      return parsed;
    }
  }
  const message =
    (typeof errObj?.message === "string" ? errObj.message : undefined) ??
    (typeof body?.message === "string" ? body.message : "");
  const matchedScopes: string[] = [];
  for (const scope of ["accounts:read", "media:write", "posts:write"]) {
    if (message.includes(scope)) {
      matchedScopes.push(scope);
    }
  }
  return matchedScopes.length > 0 ? matchedScopes : [...fallbackScopes];
}

function extractErrorMessage(body: Record<string, unknown> | null, fallback: string): string {
  const errObj = asRecord(body?.error);
  if (typeof errObj?.message === "string" && errObj.message.trim().length > 0) {
    return errObj.message.trim();
  }
  if (typeof body?.message === "string" && body.message.trim().length > 0) {
    return body.message.trim();
  }
  return fallback;
}

function extractRetryAfterSeconds(
  response: Response,
  body: Record<string, unknown> | null,
): number | undefined {
  const fromHeader = parseRetryAfterHeader(response.headers.get("retry-after"));
  if (fromHeader !== undefined) {
    return fromHeader;
  }
  const errObj = asRecord(body?.error);
  const details = asRecord(errObj?.details) ?? asRecord(body?.details);
  const raw = details?.retryAfter ?? details?.retryAfterSeconds ?? body?.retryAfter;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return Math.ceil(raw);
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    return Number.parseInt(raw.trim(), 10);
  }
  return undefined;
}

function parseFreepostAccountsPayload(
  body: Record<string, unknown> | null,
): FreepostAccountsResponse {
  const rawAccounts = Array.isArray(body?.data)
    ? body.data
    : Array.isArray(body?.accounts)
      ? body.accounts
      : [];
  const accounts: FreepostAccount[] = [];
  for (const item of rawAccounts) {
    const rec = asRecord(item);
    if (!rec || typeof rec.id !== "string" || typeof rec.platform !== "string") {
      continue;
    }
    const account: FreepostAccount = {
      id: rec.id,
      platform: rec.platform,
      status: typeof rec.status === "string" && rec.status.length > 0 ? rec.status : "active",
    };
    if (typeof rec.provider === "string") {
      account.provider = rec.provider;
    }
    if (typeof rec.externalId === "string") {
      account.externalId = rec.externalId;
    }
    if (typeof rec.name === "string") {
      account.name = rec.name;
    }
    if (typeof rec.handle === "string") {
      account.handle = rec.handle;
    }
    if (typeof rec.canPublishNow === "boolean") {
      account.canPublishNow = rec.canPublishNow;
    }
    if (
      (typeof rec.postsLeftToday === "number" && Number.isFinite(rec.postsLeftToday)) ||
      rec.postsLeftToday === null
    ) {
      account.postsLeftToday =
        rec.postsLeftToday === null ? null : Math.max(0, Math.trunc(rec.postsLeftToday));
    }
    if (typeof rec.nextAllowedPublishAt === "string" || rec.nextAllowedPublishAt === null) {
      account.nextAllowedPublishAt = rec.nextAllowedPublishAt;
    }
    const capabilities = asRecord(rec.capabilities);
    if (capabilities) {
      account.capabilities = capabilities;
    }
    accounts.push(account);
  }

  const rawSupported = body?.supported_platforms ?? body?.supportedPlatforms;
  const supportedPlatforms = Array.isArray(rawSupported)
    ? rawSupported.filter((v): v is string => typeof v === "string")
    : [];

  const rawLeft = body?.postCreationsLeftToday;
  const postCreationsLeftToday =
    typeof rawLeft === "number" && Number.isFinite(rawLeft)
      ? Math.max(0, Math.trunc(rawLeft))
      : rawLeft === null
        ? null
        : undefined;

  return {
    accounts,
    supportedPlatforms,
    postCreationsLeftToday,
  };
}

function sanitizeUploadFilename(rawName: string, mimeType: string): string {
  const base = path.posix.basename(rawName.replaceAll("\\", "/")).trim();
  const ext = extensionForImageMime(mimeType);
  if (!base) {
    return `upload.${ext}`;
  }
  const safe = base.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^\.+/, "");
  if (!safe) {
    return `upload.${ext}`;
  }
  if (!safe.includes(".")) {
    return `${safe}.${ext}`;
  }
  return safe;
}

function isExplicitAccountNotFound(body: Record<string, unknown> | null, message: string): boolean {
  const errObj = asRecord(body?.error);
  const code = typeof errObj?.code === "string" ? errObj.code.toLowerCase() : "";
  const lower = `${code} ${message.toLowerCase()}`;
  if (lower.includes("media")) {
    return false;
  }
  return lower.includes("account");
}

function delayMs(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export interface UploadMediaInput {
  buffer: Buffer;
  filename: string;
  mimeType?: string;
}

export interface UploadMediaOptions {
  apiKey?: string;
  baseUrl?: string;
  bypassCache?: boolean;
}

export interface UploadMediaResult {
  mediaId: string;
  mime: string;
  fingerprint: string;
  cached: boolean;
}

export interface FreepostAdapterOptions {
  apiKey?: string;
  baseUrl?: string;
  configSource?: "config" | "env" | "none";
  assetReader?: AssetReaderLike;
  mediaCache?: PublisherMediaCache;
  safeFetch?: SafeFetchLike;
  probeMediaCache?: boolean;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  requestTimeoutMs?: number;
  uploadTimeoutMs?: number;
}

export function resolveFreepostEnvOptions(
  env: NodeJS.ProcessEnv = process.env,
): Pick<FreepostAdapterOptions, "apiKey" | "baseUrl" | "configSource"> {
  const apiKey = env.FREEPOST_API_KEY?.trim() || undefined;
  const baseUrl =
    env.FREEPOST_API_URL?.trim() || env.FREEPOST_BASE_URL?.trim() || FREEPOST_DEFAULT_BASE_URL;
  return {
    apiKey,
    baseUrl,
    configSource: apiKey ? "env" : "none",
  };
}

/**
 * OpenGEO Studio's Draft-Only Freepost OpenAPI v1 adapter.
 *
 * Security & contract invariants:
 * - Hardcoded Draft-Only: NEVER implements or calls `/publish` or `/schedule`.
 * - Enforces HTTPS (except loopback), `redirect: "error"`, strict timeouts, and secret redaction.
 * - Deduplicates media uploads via SHA-256 workspace-scoped `PublisherMediaCache`.
 * - Performs 1:1 multi-account fan-out (`targetAccounts: maxItems: 1`) with deterministic
 *   `Idempotency-Key` headers (`open-geo-studio-v1-<sha256[0..24]>`).
 */
export class FreepostAdapter implements PublisherAdapter {
  readonly id = FREEPOST_ADAPTER_ID;
  readonly name = "Freepost (Draft-Only)";
  readonly capabilities: PublisherAdapterCapabilities = {
    supportsMarkdown: true,
    supportsMedia: true,
    supportsValidate: true,
    supportsAccounts: true,
    supportsMultiAccount: true,
    draftOnlyDefault: true,
  };

  private readonly apiKey?: string;
  private readonly baseUrl: string;
  private readonly configSource: "config" | "env" | "none";
  private readonly assetReader?: AssetReaderLike;
  private readonly mediaCache?: PublisherMediaCache;
  private readonly safeFetch: SafeFetchLike;
  private readonly probeMediaCache: boolean;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly requestTimeoutMs: number;
  private readonly uploadTimeoutMs: number;

  constructor(opts?: FreepostAdapterOptions) {
    this.apiKey = opts?.apiKey?.trim() || undefined;
    this.baseUrl = opts?.baseUrl?.trim() || FREEPOST_DEFAULT_BASE_URL;
    this.configSource = opts?.configSource ?? (this.apiKey ? "config" : "none");
    this.assetReader = opts?.assetReader;
    this.mediaCache = opts?.mediaCache;
    this.safeFetch = opts?.safeFetch ?? ((input, init) => fetch(input, init));
    this.probeMediaCache = opts?.probeMediaCache ?? true;
    this.maxRetries = Math.max(0, opts?.maxRetries ?? 2);
    this.retryBaseDelayMs = Math.max(0, opts?.retryBaseDelayMs ?? 250);
    this.requestTimeoutMs = opts?.requestTimeoutMs ?? FREEPOST_REQUEST_TIMEOUT_MS;
    this.uploadTimeoutMs = opts?.uploadTimeoutMs ?? FREEPOST_UPLOAD_TIMEOUT_MS;
  }

  isConfigured(): boolean {
    if (!this.apiKey) {
      return false;
    }
    try {
      validateFreepostBaseUrl(this.baseUrl);
      return true;
    } catch {
      return false;
    }
  }

  getConfigSource(): "config" | "env" | "none" {
    return this.isConfigured() ? this.configSource : "none";
  }

  getBaseUrl(): string | undefined {
    try {
      return validateFreepostBaseUrl(this.baseUrl);
    } catch {
      return undefined;
    }
  }

  private resolveCredentials(
    overrideKey?: string,
    overrideBaseUrl?: string,
  ): { apiKey: string; baseUrl: string } {
    const apiKey = (overrideKey ?? this.apiKey ?? "").trim();
    if (!apiKey) {
      throw new FreepostAdapterError("UNAUTHORIZED", "Freepost API key is not configured.");
    }
    const baseUrl = validateFreepostBaseUrl(overrideBaseUrl ?? this.baseUrl);
    return { apiKey, baseUrl };
  }

  private async safeParseJson(response: Response): Promise<Record<string, unknown> | null> {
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

  private async requestWithSecurity(params: {
    url: string;
    method: "GET" | "POST";
    apiKey: string;
    headers?: Record<string, string>;
    body?: RequestInit["body"];
    timeoutMs: number;
    retryOn503: boolean;
  }): Promise<Response> {
    const maxAttempts = params.retryOn503 ? this.maxRetries + 1 : 1;
    let lastError: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (attempt > 0) {
        await delayMs(this.retryBaseDelayMs * 2 ** (attempt - 1));
      }

      const headers: Record<string, string> = {
        Authorization: `Bearer ${params.apiKey}`,
        "User-Agent": "open-geo-studio/0.1.0",
        ...params.headers,
      };

      try {
        const response = await this.safeFetch(params.url, {
          method: params.method,
          headers,
          body: params.body,
          redirect: "error",
          signal: AbortSignal.timeout(params.timeoutMs),
        });

        // Defense-in-depth: also reject explicit 3xx status codes from custom fetch implementations
        if (response.status >= 300 && response.status < 400) {
          throw new FreepostAdapterError(
            "NETWORK_ERROR",
            "Freepost request rejected an unexpected HTTP redirect to protect credentials.",
            { status: response.status },
          );
        }

        if (response.status === 503 && attempt < maxAttempts - 1) {
          continue;
        }

        return response;
      } catch (error) {
        if (error instanceof FreepostAdapterError) {
          throw error;
        }
        lastError = error;
        const msg = error instanceof Error ? error.message : String(error);
        // Never retry redirect rejections
        if (/redirect/i.test(msg)) {
          throw new FreepostAdapterError("NETWORK_ERROR", redactSecret(msg, params.apiKey));
        }
        if (attempt >= maxAttempts - 1) {
          throw new FreepostAdapterError(
            "NETWORK_ERROR",
            redactSecret(msg || "Network request to Freepost failed.", params.apiKey),
          );
        }
      }
    }

    const fallbackMsg =
      lastError instanceof Error ? lastError.message : "Freepost request failed after retries.";
    throw new FreepostAdapterError("NETWORK_ERROR", redactSecret(fallbackMsg, params.apiKey));
  }

  private mapErrorResponse(
    response: Response,
    body: Record<string, unknown> | null,
    apiKey: string,
    defaultScopes: readonly string[],
  ): FreepostAdapterError {
    const status = response.status;
    const rawMessage = extractErrorMessage(body, `Freepost API responded with HTTP ${status}.`);
    const redacted = redactSecret(rawMessage, apiKey);

    switch (status) {
      case 400:
        return new FreepostAdapterError("VALIDATION_FAILED", redacted, { status });
      case 401:
        return new FreepostAdapterError(
          "UNAUTHORIZED",
          `${redacted} Check or regenerate your Draft-Only key in Freepost Settings -> API Keys.`,
          { status },
        );
      case 402:
        return new FreepostAdapterError(
          "QUOTA_EXCEEDED",
          `${redacted} Monthly external quota reached; you can still export locally as a ZIP bundle.`,
          { status },
        );
      case 403: {
        const missingScopes = parseMissingScopesFromBody(body, defaultScopes);
        return new FreepostAdapterError(
          "FORBIDDEN_SCOPE",
          `${redacted} Required Draft-Only scopes: accounts:read, media:write, posts:write.`,
          { status, missingScopes },
        );
      }
      case 404:
        return new FreepostAdapterError("NOT_FOUND", redacted, { status });
      case 409:
        return new FreepostAdapterError(
          "CONFLICT",
          `${redacted} Draft payload conflicts with an existing Idempotency-Key or state.`,
          { status },
        );
      case 410:
        return new FreepostAdapterError(
          "GONE",
          `${redacted} Previously replayed draft was deleted; save again as a new draft.`,
          { status },
        );
      case 422: {
        const errObj = asRecord(body?.error);
        const details = asRecord(errObj?.details) ?? asRecord(body?.details);
        const problems = parseProblemsArray(details?.problems ?? body?.problems);
        const firstMsg = problems[0]?.message;
        return new FreepostAdapterError(
          "VALIDATION_FAILED",
          redactSecret(firstMsg ?? rawMessage, apiKey),
          { status, problems },
        );
      }
      case 429: {
        const retryAfterSeconds = extractRetryAfterSeconds(response, body);
        return new FreepostAdapterError("RATE_LIMITED", redacted, {
          status,
          retryAfterSeconds,
        });
      }
      default:
        return new FreepostAdapterError("NETWORK_ERROR", redacted, { status });
    }
  }

  /**
   * Verifies credentials, Draft-Only scopes (`GET /api/v1/me` with graceful `404` fallback),
   * connected accounts count (`GET /api/v1/accounts`), and daily quota (`GET /api/v1/usage`).
   */
  async testConnection(
    overrideKey?: string,
    overrideBaseUrl?: string,
    opts?: PublisherTestOptions,
  ): Promise<FreepostCredentialCheck> {
    const requiredScopes: string[] = [...FREEPOST_REQUIRED_BASE_SCOPES];
    if (opts?.requireMediaScope) {
      requiredScopes.push(FREEPOST_MEDIA_SCOPE);
    }

    const rawKey = (overrideKey ?? this.apiKey ?? "").trim();
    let credentials: { apiKey: string; baseUrl: string };
    try {
      credentials = this.resolveCredentials(overrideKey, overrideBaseUrl);
    } catch (error) {
      const err =
        error instanceof FreepostAdapterError
          ? error
          : new FreepostAdapterError("VALIDATION_FAILED", String(error));
      return {
        connected: false,
        plan: null,
        scopes: null,
        missingScopes: err.errorCode === "UNAUTHORIZED" ? requiredScopes : [],
        overprivilegedScopes: [],
        postsLeftToday: null,
        accountsCount: 0,
        errorCode: err.errorCode,
        errorMessage: redactSecret(err.message, rawKey),
      };
    }

    const { apiKey, baseUrl } = credentials;
    let plan: string | null = null;
    let scopes: string[] | null = null;

    // Step 1: GET /api/v1/me (gracefully degrade on 404)
    try {
      const meRes = await this.requestWithSecurity({
        url: `${baseUrl}/api/v1/me`,
        method: "GET",
        apiKey,
        timeoutMs: this.requestTimeoutMs,
        retryOn503: true,
      });

      if (meRes.ok) {
        const body = await this.safeParseJson(meRes);
        const data = asRecord(body?.data) ?? body;
        plan = typeof data?.plan === "string" ? data.plan : null;
        scopes = Array.isArray(data?.scopes)
          ? data.scopes.filter((s): s is string => typeof s === "string")
          : null;
      } else if (meRes.status === 404) {
        plan = null;
        scopes = null;
      } else {
        const body = await this.safeParseJson(meRes);
        const mapped = this.mapErrorResponse(meRes, body, apiKey, requiredScopes);
        return {
          connected: false,
          plan: null,
          scopes: null,
          missingScopes: mapped.missingScopes ?? [],
          overprivilegedScopes: [],
          postsLeftToday: null,
          accountsCount: 0,
          errorCode: mapped.errorCode,
          errorMessage: mapped.message,
        };
      }
    } catch (error) {
      const err =
        error instanceof FreepostAdapterError
          ? error
          : new FreepostAdapterError(
              "NETWORK_ERROR",
              redactSecret(error instanceof Error ? error.message : String(error), apiKey),
            );
      return {
        connected: false,
        plan: null,
        scopes: null,
        missingScopes: [],
        overprivilegedScopes: [],
        postsLeftToday: null,
        accountsCount: 0,
        errorCode: err.errorCode,
        errorMessage: redactSecret(err.message, apiKey),
      };
    }

    // Step 2: Evaluate Draft-Only scopes if returned by /api/v1/me
    const missingScopes =
      scopes !== null ? requiredScopes.filter((scope) => !scopes.includes(scope)) : [];
    const overprivilegedScopes =
      scopes !== null
        ? FREEPOST_OVERPRIVILEGED_SCOPES.filter((scope) => scopes.includes(scope))
        : [];

    if (missingScopes.length > 0) {
      return {
        connected: false,
        plan,
        scopes,
        missingScopes,
        overprivilegedScopes,
        postsLeftToday: null,
        accountsCount: 0,
        errorCode: "FORBIDDEN_SCOPE",
        errorMessage: `Missing required Draft-Only scopes: ${missingScopes.join(", ")}.`,
      };
    }

    // Step 3: Parallel GET /api/v1/accounts + GET /api/v1/usage
    try {
      const [accountsRes, usageRes] = await Promise.all([
        this.requestWithSecurity({
          url: `${baseUrl}/api/v1/accounts`,
          method: "GET",
          apiKey,
          timeoutMs: this.requestTimeoutMs,
          retryOn503: true,
        }),
        this.requestWithSecurity({
          url: `${baseUrl}/api/v1/usage`,
          method: "GET",
          apiKey,
          timeoutMs: this.requestTimeoutMs,
          retryOn503: true,
        }).catch(() => null),
      ]);

      if (!accountsRes.ok) {
        const body = await this.safeParseJson(accountsRes);
        const mapped = this.mapErrorResponse(accountsRes, body, apiKey, ["accounts:read"]);
        return {
          connected: false,
          plan,
          scopes,
          missingScopes: mapped.missingScopes ?? [],
          overprivilegedScopes,
          postsLeftToday: null,
          accountsCount: 0,
          errorCode: mapped.errorCode,
          errorMessage: mapped.message,
        };
      }

      const accountsBody = await this.safeParseJson(accountsRes);
      const parsedAccounts = parseFreepostAccountsPayload(accountsBody);

      let postsLeftToday: number | null = parsedAccounts.postCreationsLeftToday ?? null;
      if (usageRes?.ok) {
        const usageBody = await this.safeParseJson(usageRes);
        const usageData = asRecord(usageBody?.data) ?? usageBody;
        const usageLeft = usageData?.postsLeftToday;
        if (typeof usageLeft === "number" && Number.isFinite(usageLeft)) {
          postsLeftToday = Math.max(0, Math.trunc(usageLeft));
        }
      }

      return {
        connected: true,
        plan,
        scopes,
        missingScopes: [],
        overprivilegedScopes,
        postsLeftToday,
        accountsCount: parsedAccounts.accounts.length,
      };
    } catch (error) {
      const err =
        error instanceof FreepostAdapterError
          ? error
          : new FreepostAdapterError(
              "NETWORK_ERROR",
              redactSecret(error instanceof Error ? error.message : String(error), apiKey),
            );
      return {
        connected: false,
        plan,
        scopes,
        missingScopes: [],
        overprivilegedScopes,
        postsLeftToday: null,
        accountsCount: 0,
        errorCode: err.errorCode,
        errorMessage: redactSecret(err.message, apiKey),
      };
    }
  }

  async listAccounts(
    overrideKey?: string,
    overrideBaseUrl?: string,
  ): Promise<FreepostAccountsResponse> {
    const { apiKey, baseUrl } = this.resolveCredentials(overrideKey, overrideBaseUrl);
    const response = await this.requestWithSecurity({
      url: `${baseUrl}/api/v1/accounts`,
      method: "GET",
      apiKey,
      timeoutMs: this.requestTimeoutMs,
      retryOn503: true,
    });

    const body = await this.safeParseJson(response);
    if (!response.ok) {
      throw this.mapErrorResponse(response, body, apiKey, ["accounts:read"]);
    }

    return parseFreepostAccountsPayload(body);
  }

  /**
   * Validates image size (<= 10 MiB) and magic bytes (PNG/JPEG/GIF/WebP only; rejects SVG),
   * checks `PublisherMediaCache` with optional `Range: bytes=0-0` probe, and uploads via
   * `POST /api/v1/media` multipart `FormData` field `"file"`.
   */
  async uploadMedia(
    input: UploadMediaInput,
    opts?: UploadMediaOptions,
  ): Promise<UploadMediaResult> {
    const { apiKey, baseUrl } = this.resolveCredentials(opts?.apiKey, opts?.baseUrl);

    if (input.buffer.byteLength === 0) {
      throw new FreepostAdapterError("VALIDATION_FAILED", "Media file cannot be empty.");
    }
    if (input.buffer.byteLength > FREEPOST_MAX_MEDIA_BYTES) {
      throw new FreepostAdapterError(
        "VALIDATION_FAILED",
        `Media file (${input.buffer.byteLength} bytes) exceeds the 10 MiB upload limit.`,
      );
    }
    if (input.mimeType?.toLowerCase() === "image/svg+xml") {
      throw new FreepostAdapterError(
        "VALIDATION_FAILED",
        "SVG uploads are rejected for security; only PNG, JPEG, GIF, and WebP are allowed.",
      );
    }

    const detectedMime = detectImageMimeFromMagicBytes(input.buffer);
    if (!detectedMime) {
      throw new FreepostAdapterError(
        "VALIDATION_FAILED",
        "Unsupported or invalid image magic bytes; only PNG, JPEG, GIF, and WebP are allowed.",
      );
    }

    const fingerprint = computeFreepostMediaFingerprint(baseUrl, apiKey, input.buffer);

    if (this.mediaCache && !opts?.bypassCache) {
      const cached = await this.mediaCache.get(this.id, fingerprint);
      if (cached && FREEPOST_MEDIA_ID_RE.test(cached.externalMediaId)) {
        if (!this.probeMediaCache) {
          return {
            mediaId: cached.externalMediaId,
            mime: cached.mimeType,
            fingerprint,
            cached: true,
          };
        }

        const probeRes = await this.requestWithSecurity({
          url: `${baseUrl}/api/v1/media/${encodeURIComponent(cached.externalMediaId)}/file`,
          method: "GET",
          apiKey,
          headers: { Range: "bytes=0-0" },
          timeoutMs: this.requestTimeoutMs,
          retryOn503: true,
        });

        if (
          probeRes.status === 200 ||
          probeRes.status === 206 ||
          probeRes.status === 405 ||
          probeRes.status === 501
        ) {
          return {
            mediaId: cached.externalMediaId,
            mime: cached.mimeType,
            fingerprint,
            cached: true,
          };
        }

        if (probeRes.status === 404 || probeRes.status === 410) {
          await this.mediaCache.delete(this.id, fingerprint);
        } else if (!probeRes.ok) {
          const probeBody = await this.safeParseJson(probeRes);
          throw this.mapErrorResponse(probeRes, probeBody, apiKey, [FREEPOST_MEDIA_SCOPE]);
        }
      }
    }

    const formData = new FormData();
    const filename = sanitizeUploadFilename(input.filename, detectedMime);
    const blob = new Blob([new Uint8Array(input.buffer)], { type: detectedMime });
    formData.set("file", blob, filename);

    const response = await this.requestWithSecurity({
      url: `${baseUrl}/api/v1/media`,
      method: "POST",
      apiKey,
      body: formData,
      timeoutMs: this.uploadTimeoutMs,
      retryOn503: true,
    });

    const body = await this.safeParseJson(response);
    if (!response.ok) {
      throw this.mapErrorResponse(response, body, apiKey, [FREEPOST_MEDIA_SCOPE]);
    }

    const data = asRecord(body?.data) ?? body;
    const mediaId = typeof data?.id === "string" ? data.id.trim() : "";
    const mime = typeof data?.mime === "string" ? data.mime.trim() : "";

    if (!FREEPOST_MEDIA_ID_RE.test(mediaId)) {
      throw new FreepostAdapterError(
        "VALIDATION_FAILED",
        redactSecret(`Freepost returned an invalid media ID: ${mediaId || "(empty)"}`, apiKey),
      );
    }

    if (!mime.startsWith("image/")) {
      throw new FreepostAdapterError(
        "VALIDATION_FAILED",
        redactSecret(`Freepost returned a non-image media MIME type: ${mime || "(empty)"}`, apiKey),
      );
    }

    if (this.mediaCache) {
      await this.mediaCache.set({
        adapterId: this.id,
        fingerprint,
        externalMediaId: mediaId,
        mimeType: mime,
        createdAt: new Date().toISOString(),
      });
    }

    return {
      mediaId,
      mime,
      fingerprint,
      cached: false,
    };
  }

  private async prepareDraftForFreepost(
    draft: PublishDraft,
    opts: { apiKey: string; baseUrl: string; bypassCache?: boolean },
  ): Promise<RewriteMarkdownImagesResult> {
    const readFn = this.assetReader ? resolveAssetReader(this.assetReader) : null;

    return rewriteMarkdownImages({
      content: draft.content,
      platform: draft.platform,
      assets: draft.assets,
      resolveAndUpload: async (target) => {
        if (!readFn) {
          throw new FreepostAdapterError(
            "VALIDATION_FAILED",
            "AssetReader is required to upload local assets to Freepost.",
          );
        }

        const assetRef: PublishAssetRef = target.assetRef ?? {
          assetId: target.assetId ?? path.posix.basename(target.rawUrl),
          diskPath: target.relativePath,
          apiUrl: target.rawUrl,
          mimeType: "application/octet-stream",
          sizeBytes: 0,
        };

        const loaded = await readFn(assetRef);
        const uploaded = await this.uploadMedia(
          {
            buffer: loaded.buffer,
            filename: loaded.filename,
            mimeType: loaded.mimeType,
          },
          {
            apiKey: opts.apiKey,
            baseUrl: opts.baseUrl,
            bypassCache: opts.bypassCache,
          },
        );

        return {
          mediaId: uploaded.mediaId,
          fingerprint: uploaded.fingerprint,
          cached: uploaded.cached,
        };
      },
    });
  }

  private resolveTargetAccountIds(
    draft: PublishDraft,
    opts?: { accountId?: string; accountIds?: string[] },
  ): string[] {
    const rawList =
      opts?.accountIds ??
      (opts?.accountId ? [opts.accountId] : undefined) ??
      draft.targetAccountIds ??
      (draft.metadata?.targetAccountId ? [draft.metadata.targetAccountId] : undefined) ??
      [];

    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const raw of rawList) {
      const trimmed = raw.trim();
      if (trimmed.length > 0 && !seen.has(trimmed)) {
        seen.add(trimmed);
        deduped.push(trimmed);
      }
    }
    return deduped;
  }

  /**
   * Zero-quota remote preflight validation via `POST /api/v1/posts/validate`.
   */
  async validate(
    draft: PublishDraft,
    opts?: PublisherValidateOptions,
  ): Promise<ValidationProblem[]> {
    const { apiKey, baseUrl } = this.resolveCredentials(opts?.apiKey, opts?.baseUrl);
    const prepared = await this.prepareDraftForFreepost(draft, { apiKey, baseUrl });
    const preparedDraft: PublishDraft = {
      ...draft,
      content: prepared.content,
      contentFormat: prepared.contentFormat,
    };

    const accountIds = this.resolveTargetAccountIds(draft, { accountIds: opts?.accountIds });
    const targets: (string | undefined)[] = accountIds.length > 0 ? accountIds : [undefined];
    const aggregatedProblems: ValidationProblem[] = [...prepared.notes];

    for (const accountId of targets) {
      const payload = formatFreepostJsonPayload(preparedDraft, {
        accountId,
        mediaIds: prepared.mediaIds,
      });

      const response = await this.requestWithSecurity({
        url: `${baseUrl}/api/v1/posts/validate`,
        method: "POST",
        apiKey,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        timeoutMs: this.requestTimeoutMs,
        retryOn503: true,
      });

      const body = await this.safeParseJson(response);
      if (response.ok) {
        const data = asRecord(body?.data);
        const problems = parseProblemsArray(body?.problems ?? data?.problems);
        aggregatedProblems.push(...problems);
        continue;
      }

      if (response.status === 422) {
        const errObj = asRecord(body?.error);
        const details = asRecord(errObj?.details) ?? asRecord(body?.details);
        const problems = parseProblemsArray(details?.problems ?? body?.problems);
        if (problems.length > 0) {
          aggregatedProblems.push(...problems);
          continue;
        }
      }

      throw this.mapErrorResponse(response, body, apiKey, ["posts:write"]);
    }

    return aggregatedProblems;
  }

  private async submitSingleAccountDraft(params: {
    baseUrl: string;
    apiKey: string;
    accountId?: string;
    payload: FreepostPostPayload;
    idempotencyKey: string;
    notes: readonly ValidationProblem[];
  }): Promise<
    | { ok: true; result: PublishAccountResult }
    | {
        ok: false;
        status?: number;
        body: Record<string, unknown> | null;
        result: PublishAccountResult;
      }
  > {
    const { baseUrl, apiKey, accountId, payload, idempotencyKey, notes } = params;
    const response = await this.requestWithSecurity({
      url: `${baseUrl}/api/v1/posts`,
      method: "POST",
      apiKey,
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(payload),
      timeoutMs: this.requestTimeoutMs,
      retryOn503: true,
    });

    const body = await this.safeParseJson(response);

    if (response.ok) {
      const data = asRecord(body?.data) ?? body;
      const externalId = typeof data?.id === "string" ? data.id : undefined;
      const platform = typeof data?.platform === "string" ? data.platform : payload.platform;
      const replayed = Boolean(body?.replayed);
      const responseProblems = parseProblemsArray(body?.problems ?? data?.problems);
      const allProblems = [...notes, ...responseProblems];

      return {
        ok: true,
        result: {
          accountId: accountId ?? "default",
          platform,
          ok: true,
          idempotencyKey,
          replayed,
          externalId,
          externalUrl: `${baseUrl}/posts`,
          problems: allProblems.length > 0 ? allProblems : undefined,
        },
      };
    }

    const mapped = this.mapErrorResponse(response, body, apiKey, ["posts:write"]);
    const allProblems = [...notes, ...(mapped.problems ?? [])];
    return {
      ok: false,
      status: response.status,
      body,
      result: {
        accountId: accountId ?? "default",
        platform: payload.platform,
        ok: false,
        idempotencyKey,
        problems: allProblems.length > 0 ? allProblems : undefined,
        errorCode: mapped.errorCode,
        errorMessage: mapped.message,
        retryAfterSeconds: mapped.retryAfterSeconds,
        missingScopes: mapped.missingScopes,
      },
    };
  }

  /**
   * Saves Draft-Only post(s) via `POST /api/v1/posts`.
   * Fans out 1:1 per account (`targetAccounts: maxItems: 1`) with deterministic
   * `Idempotency-Key` headers and 1-time media cache eviction retry on 404.
   */
  async publish(draft: PublishDraft, opts?: PublisherPublishOptions): Promise<PublishResult> {
    const rawKey = (opts?.apiKey ?? this.apiKey ?? "").trim();
    let credentials: { apiKey: string; baseUrl: string };
    try {
      credentials = this.resolveCredentials(opts?.apiKey, opts?.baseUrl);
    } catch (error) {
      const err =
        error instanceof FreepostAdapterError
          ? error
          : new FreepostAdapterError("VALIDATION_FAILED", String(error));
      return {
        ok: false,
        adapterId: this.id,
        mode: "draft",
        errorCode: err.errorCode,
        errorMessage: redactSecret(err.message, rawKey),
      };
    }

    const { apiKey, baseUrl } = credentials;
    const accountIds = this.resolveTargetAccountIds(draft, {
      accountId: opts?.accountId,
      accountIds: opts?.accountIds,
    });

    let prepared: RewriteMarkdownImagesResult;
    try {
      prepared = await this.prepareDraftForFreepost(draft, { apiKey, baseUrl });
    } catch (error) {
      const err =
        error instanceof FreepostAdapterError
          ? error
          : new FreepostAdapterError(
              "NETWORK_ERROR",
              redactSecret(error instanceof Error ? error.message : String(error), apiKey),
            );
      return {
        ok: false,
        adapterId: this.id,
        mode: "draft",
        errorCode: err.errorCode,
        errorMessage: redactSecret(err.message, apiKey),
        retryAfterSeconds: err.retryAfterSeconds,
        missingScopes: err.missingScopes,
        problems: err.problems,
      };
    }

    const buildAccountSubmission = (
      currentPrepared: RewriteMarkdownImagesResult,
      accountId?: string,
    ): { payload: FreepostPostPayload; idempotencyKey: string } => {
      const preparedDraft: PublishDraft = {
        ...draft,
        content: currentPrepared.content,
        contentFormat: currentPrepared.contentFormat,
      };
      const payload = formatFreepostJsonPayload(preparedDraft, {
        accountId,
        mediaIds: currentPrepared.mediaIds,
      });
      const idempotencyKey = buildFreepostIdempotencyKey({
        accountId: accountId ?? "",
        title: payload.title,
        contentFormat: payload.contentFormat,
        content: payload.content,
        mediaIds: payload.mediaIds ?? [],
        targetSettings: payload.targetSettings,
      });
      return { payload, idempotencyKey };
    };

    if (opts?.dryRun) {
      const targets: (string | undefined)[] = accountIds.length > 0 ? accountIds : [undefined];
      const dryAccountResults: PublishAccountResult[] = targets.map((accountId) => {
        const { payload, idempotencyKey } = buildAccountSubmission(prepared, accountId);
        return {
          accountId: accountId ?? "default",
          platform: payload.platform,
          ok: true,
          idempotencyKey,
          externalUrl: `${baseUrl}/posts`,
          problems: prepared.notes.length > 0 ? prepared.notes : undefined,
        };
      });
      return {
        ok: true,
        adapterId: this.id,
        mode: "draft",
        idempotencyKey: dryAccountResults[0]?.idempotencyKey,
        externalUrl: `${baseUrl}/posts`,
        problems: prepared.notes.length > 0 ? prepared.notes : undefined,
        accountResults: accountIds.length > 0 ? dryAccountResults : undefined,
      };
    }

    const targets: (string | undefined)[] = accountIds.length > 0 ? accountIds : [undefined];
    const accountResults: PublishAccountResult[] = [];
    let evictedCacheOnce = false;

    for (const accountId of targets) {
      let { payload, idempotencyKey } = buildAccountSubmission(prepared, accountId);
      try {
        let outcome = await this.submitSingleAccountDraft({
          baseUrl,
          apiKey,
          accountId,
          payload,
          idempotencyKey,
          notes: prepared.notes,
        });

        // One-time 404 media cache eviction & re-upload retry
        if (
          !outcome.ok &&
          outcome.status === 404 &&
          prepared.hadCachedMedia &&
          !evictedCacheOnce &&
          !isExplicitAccountNotFound(outcome.body, outcome.result.errorMessage ?? "")
        ) {
          evictedCacheOnce = true;
          if (this.mediaCache) {
            for (const fp of prepared.fingerprints) {
              await this.mediaCache.delete(this.id, fp);
            }
          }
          prepared = await this.prepareDraftForFreepost(draft, {
            apiKey,
            baseUrl,
            bypassCache: true,
          });
          const refreshed = buildAccountSubmission(prepared, accountId);
          payload = refreshed.payload;
          idempotencyKey = refreshed.idempotencyKey;
          outcome = await this.submitSingleAccountDraft({
            baseUrl,
            apiKey,
            accountId,
            payload,
            idempotencyKey,
            notes: prepared.notes,
          });
        }

        accountResults.push(outcome.result);
      } catch (error) {
        const err =
          error instanceof FreepostAdapterError
            ? error
            : new FreepostAdapterError(
                "NETWORK_ERROR",
                redactSecret(error instanceof Error ? error.message : String(error), apiKey),
              );
        accountResults.push({
          accountId: accountId ?? "default",
          platform: payload.platform,
          ok: false,
          idempotencyKey,
          errorCode: err.errorCode,
          errorMessage: redactSecret(err.message, apiKey),
          retryAfterSeconds: err.retryAfterSeconds,
          missingScopes: err.missingScopes,
          problems: err.problems,
        });
      }
    }

    const allOk = accountResults.every((r) => r.ok);
    const firstSuccess = accountResults.find((r) => r.ok);
    const firstFailure = accountResults.find((r) => !r.ok);
    const single = accountResults.length === 1 ? accountResults[0] : undefined;

    const aggregatedProblems: ValidationProblem[] = [];
    for (const res of accountResults) {
      if (res.problems) {
        aggregatedProblems.push(...res.problems);
      }
    }

    const maxRetryAfter = accountResults.reduce<number | undefined>((max, res) => {
      if (res.retryAfterSeconds === undefined) {
        return max;
      }
      return max === undefined ? res.retryAfterSeconds : Math.max(max, res.retryAfterSeconds);
    }, undefined);

    const missingScopeSet = new Set<string>();
    for (const res of accountResults) {
      if (res.missingScopes) {
        for (const s of res.missingScopes) {
          missingScopeSet.add(s);
        }
      }
    }
    const aggregatedMissingScopes = missingScopeSet.size > 0 ? [...missingScopeSet] : undefined;

    return {
      ok: allOk,
      adapterId: this.id,
      mode: "draft",
      idempotencyKey: single?.idempotencyKey,
      replayed: single ? single.replayed : accountResults.some((r) => r.replayed === true),
      externalId: single?.externalId ?? firstSuccess?.externalId,
      externalUrl: firstSuccess?.externalUrl,
      problems: aggregatedProblems.length > 0 ? aggregatedProblems : undefined,
      errorCode: allOk ? undefined : firstFailure?.errorCode,
      errorMessage: allOk ? undefined : firstFailure?.errorMessage,
      retryAfterSeconds: maxRetryAfter,
      missingScopes: aggregatedMissingScopes,
      accountResults: accountIds.length > 0 ? accountResults : undefined,
    };
  }
}
