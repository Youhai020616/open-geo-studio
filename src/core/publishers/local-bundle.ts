import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import {
  getPlatformContentFormat,
  getPlatformRule,
  type PlatformId,
  PlatformIdSchema,
  type PublishAssetRef,
  type PublishDraft,
  type PublishResult,
} from "../../shared/index.js";
import {
  type AssetReaderLike,
  extensionForImageMime,
  type PublisherAdapter,
  type PublisherAdapterCapabilities,
  type PublisherPublishOptions,
  resolveAssetReader,
} from "./interface.js";

export const LOCAL_ZIP_ADAPTER_ID = "local-zip";

export interface FormatFreepostJsonOptions {
  accountId?: string;
  mediaIds?: readonly string[];
  subreddit?: string;
}

export interface FreepostPostPayload {
  platform?: PlatformId;
  title?: string;
  content: string;
  contentFormat: "markdown" | "plain";
  targetAccounts?: [string];
  mediaIds?: string[];
  targetSettings?: Record<string, unknown>;
}

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const SAFE_ASSET_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function sanitizeZipFilename(rawFilename: string, fallbackId: string, mimeType: string): string {
  const base = path.posix.basename(rawFilename.replaceAll("\\", "/")).trim();
  const cleaned = base
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .replace(/^\.+/, "")
    .replace(/-{2,}/g, "-");
  if (cleaned.length > 0 && cleaned !== "." && cleaned !== "..") {
    return cleaned;
  }
  const safeId = fallbackId.replace(/[^a-zA-Z0-9_-]/g, "-") || "asset";
  return `${safeId}.${extensionForImageMime(mimeType)}`;
}

function makeUniqueFilename(candidate: string, used: Set<string>): string {
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  const ext = path.posix.extname(candidate);
  const stem = ext.length > 0 ? candidate.slice(0, -ext.length) : candidate;
  let counter = 2;
  while (true) {
    const next = `${stem}-${counter}${ext}`;
    if (!used.has(next)) {
      used.add(next);
      return next;
    }
    counter += 1;
  }
}

function replaceAssetUrlsOutsideInlineCode(
  line: string,
  replacements: ReadonlyMap<string, string>,
): string {
  if (replacements.size === 0 || !line.includes("/api/assets/")) {
    return line;
  }

  let out = "";
  let i = 0;

  const rewriteSegment = (segment: string): string => {
    let rewritten = segment;
    for (const [sourceUrl, relativePath] of replacements.entries()) {
      if (rewritten.includes(sourceUrl)) {
        rewritten = rewritten.split(sourceUrl).join(relativePath);
      }
    }
    return rewritten;
  };

  let plainStart = 0;
  while (i < line.length) {
    if (line[i] === "`") {
      let ticks = 1;
      while (i + ticks < line.length && line[i + ticks] === "`") {
        ticks += 1;
      }
      // Find matching closing backtick run of exact same length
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
        out += rewriteSegment(line.slice(plainStart, i));
        out += line.slice(i, closingStart + ticks);
        i = closingStart + ticks;
        plainStart = i;
        continue;
      }
      i += ticks;
      continue;
    }
    i += 1;
  }

  out += rewriteSegment(line.slice(plainStart));
  return out;
}

function rewriteBundleMarkdown(
  markdown: string,
  replacements: ReadonlyMap<string, string>,
): string {
  if (replacements.size === 0) {
    return markdown;
  }

  const lines = markdown.split(/\r?\n/);
  const result: string[] = [];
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
          result.push(line);
          continue;
        }
      }
      result.push(replaceAssetUrlsOutsideInlineCode(line, replacements));
    } else {
      result.push(line);
      const trimmed = line.replace(/^ {0,3}/, "");
      if (trimmed.startsWith(fenceChar.repeat(fenceLen))) {
        const rest = trimmed.replace(new RegExp(`^\\${fenceChar}+`), "");
        if (/^[ \t]*$/.test(rest)) {
          inFence = false;
          fenceChar = "";
          fenceLen = 0;
        }
      }
    }
  }

  return result.join("\n");
}

function extractUndeclaredApiAssetIds(markdown: string, knownIds: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const seen = new Set<string>(knownIds);
  const re = /\/api\/assets\/([a-zA-Z0-9_-]{1,128})/g;
  for (const match of markdown.matchAll(re)) {
    const id = match[1];
    if (id && SAFE_ASSET_ID_RE.test(id) && !seen.has(id)) {
      seen.add(id);
      found.push(id);
    }
  }
  return found;
}

interface BundleAssetMeta {
  assetId: string;
  filename: string;
  zipPath: string;
  mimeType: string;
  sizeBytes: number;
  alt?: string;
}

/**
 * Builds a portable, self-contained ZIP archive containing:
 * - `article.md` (with `/api/assets/:id` rewritten to `./assets/<filename>`)
 * - `assets/<filename>` for each attached asset
 * - `schema.jsonld` (optional, when `draft.metadata?.jsonLd` is present)
 * - `llms.txt` (optional, when `draft.metadata?.llmsTxt` is present)
 * - `metadata.json`
 */
export async function buildLocalZipBundle(
  draft: PublishDraft,
  readAsset?: AssetReaderLike,
): Promise<Buffer> {
  const zip = new JSZip();
  const readFn = readAsset ? resolveAssetReader(readAsset) : null;
  const usedFilenames = new Set<string>();
  const urlReplacements = new Map<string, string>();
  const bundleAssets: BundleAssetMeta[] = [];
  const knownIds = new Set<string>();

  for (const asset of draft.assets) {
    knownIds.add(asset.assetId);
    if (!readFn) {
      continue;
    }
    const loaded = await readFn(asset);
    const mimeType = loaded.mimeType || asset.mimeType;
    const sanitized = sanitizeZipFilename(loaded.filename, asset.assetId, mimeType);
    const uniqueFilename = makeUniqueFilename(sanitized, usedFilenames);
    const zipPath = `assets/${uniqueFilename}`;
    const relativeMarkdownPath = `./assets/${uniqueFilename}`;

    zip.file(zipPath, loaded.buffer);
    urlReplacements.set(asset.apiUrl, relativeMarkdownPath);
    urlReplacements.set(`/api/assets/${asset.assetId}`, relativeMarkdownPath);

    const meta: BundleAssetMeta = {
      assetId: asset.assetId,
      filename: uniqueFilename,
      zipPath,
      mimeType,
      sizeBytes: loaded.buffer.byteLength,
    };
    if (asset.alt !== undefined) {
      meta.alt = asset.alt;
    }
    bundleAssets.push(meta);
  }

  // Also resolve any `/api/assets/:id` inline references not explicitly listed in `draft.assets`.
  if (readFn) {
    const undeclaredIds = extractUndeclaredApiAssetIds(draft.content, knownIds);
    for (const assetId of undeclaredIds) {
      const synthesizedRef: PublishAssetRef = {
        assetId,
        apiUrl: `/api/assets/${assetId}`,
        mimeType: "application/octet-stream",
        sizeBytes: 0,
      };
      try {
        const loaded = await readFn(synthesizedRef);
        const sanitized = sanitizeZipFilename(loaded.filename, assetId, loaded.mimeType);
        const uniqueFilename = makeUniqueFilename(sanitized, usedFilenames);
        const zipPath = `assets/${uniqueFilename}`;
        const relativeMarkdownPath = `./assets/${uniqueFilename}`;

        zip.file(zipPath, loaded.buffer);
        urlReplacements.set(`/api/assets/${assetId}`, relativeMarkdownPath);
        bundleAssets.push({
          assetId,
          filename: uniqueFilename,
          zipPath,
          mimeType: loaded.mimeType,
          sizeBytes: loaded.buffer.byteLength,
        });
      } catch {
        // Leave unresolved undeclared reference untouched
      }
    }
  }

  // Sort replacement keys longest-first to avoid prefix collisions (e.g. `ast_1` vs `ast_10`).
  const sortedReplacements = new Map(
    [...urlReplacements.entries()].sort((a, b) => b[0].length - a[0].length),
  );
  const rewrittenMarkdown = rewriteBundleMarkdown(draft.content, sortedReplacements);
  zip.file("article.md", rewrittenMarkdown);

  let hasSchemaJsonLd = false;
  if (draft.metadata?.jsonLd !== undefined) {
    zip.file("schema.jsonld", `${JSON.stringify(draft.metadata.jsonLd, null, 2)}\n`);
    hasSchemaJsonLd = true;
  }

  let hasLlmsTxt = false;
  if (draft.metadata?.llmsTxt !== undefined && draft.metadata.llmsTxt.trim().length > 0) {
    zip.file("llms.txt", draft.metadata.llmsTxt);
    hasLlmsTxt = true;
  }

  const metadata: Record<string, unknown> = {
    generator: "OpenGEO Studio",
    version: "0.1.0",
    draftId: draft.draftId,
    contentFormat: draft.contentFormat,
    tags: draft.tags ?? [],
    assets: bundleAssets,
    hasSchemaJsonLd,
    hasLlmsTxt,
    exportedAt: new Date().toISOString(),
  };
  if (draft.historyItemId !== undefined) {
    metadata.historyItemId = draft.historyItemId;
  }
  if (draft.title !== undefined) {
    metadata.title = draft.title;
  }
  if (draft.platform !== undefined) {
    metadata.platform = draft.platform;
  }
  if (draft.metadata?.geoScore !== undefined) {
    metadata.geoScore = draft.metadata.geoScore;
  }

  zip.file("metadata.json", `${JSON.stringify(metadata, null, 2)}\n`);

  return zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}

function normalizeSubreddit(raw: string): string {
  return raw
    .trim()
    .replace(/^\/?r\//i, "")
    .trim();
}

/**
 * Formats a strict single-object Freepost OpenAPI v1 `POST /api/v1/posts` JSON payload
 * suitable for `npx freepost validate -` and `npx freepost draft -` stdin piping.
 *
 * Strictly enforces:
 * - `title` omitted when platform `titleRule === "none"` or title is empty.
 * - `contentFormat` is `"markdown"` for `zhihu | xueqiu | dayu`, `"plain"` otherwise.
 * - `targetAccounts` emitted ONLY when `opts.accountId` is provided (exact length 1).
 * - `mediaIds` emitted ONLY when non-empty.
 * - `targetSettings` emitted ONLY when non-empty.
 * - Never emits `idempotencyKey` or unknown fields.
 */
export function formatFreepostJsonPayload(
  draft: PublishDraft,
  opts?: FormatFreepostJsonOptions,
): FreepostPostPayload {
  const parsedPlatform = draft.platform ? PlatformIdSchema.safeParse(draft.platform) : null;
  const platformId = parsedPlatform?.success ? parsedPlatform.data : undefined;
  const rule = platformId ? getPlatformRule(platformId) : undefined;

  const contentFormat: "markdown" | "plain" = platformId
    ? getPlatformContentFormat(platformId)
    : "plain";

  const payload: FreepostPostPayload = {
    content: draft.content,
    contentFormat,
  };

  if (platformId !== undefined) {
    payload.platform = platformId;
  }

  const trimmedTitle = (draft.title ?? "").trim();
  if (trimmedTitle.length > 0 && rule?.titleRule !== "none") {
    payload.title = trimmedTitle;
  }

  const trimmedAccountId = opts?.accountId?.trim();
  if (trimmedAccountId && trimmedAccountId.length > 0) {
    payload.targetAccounts = [trimmedAccountId];
  }

  if (opts?.mediaIds && opts.mediaIds.length > 0) {
    const dedupedMediaIds: string[] = [];
    const seen = new Set<string>();
    for (const rawId of opts.mediaIds) {
      const id = rawId.trim();
      if (id.length > 0 && !seen.has(id)) {
        seen.add(id);
        dedupedMediaIds.push(id);
      }
    }
    if (dedupedMediaIds.length > 0) {
      payload.mediaIds = dedupedMediaIds;
    }
  }

  const mergedSettings: Record<string, unknown> = {};
  if (draft.metadata?.targetSettings) {
    for (const [key, value] of Object.entries(draft.metadata.targetSettings)) {
      if (value !== undefined) {
        mergedSettings[key] = value;
      }
    }
  }
  if (opts?.subreddit) {
    const community = normalizeSubreddit(opts.subreddit);
    if (community.length > 0) {
      mergedSettings.community = community;
    }
  }
  if (Object.keys(mergedSettings).length > 0) {
    payload.targetSettings = mergedSettings;
  }

  return payload;
}

export interface LocalBundleAdapterOptions {
  assetReader?: AssetReaderLike;
  defaultOutputDir?: string;
}

export class LocalBundleAdapter implements PublisherAdapter {
  readonly id = LOCAL_ZIP_ADAPTER_ID;
  readonly name = "Local ZIP Bundle";
  readonly capabilities: PublisherAdapterCapabilities = {
    supportsMarkdown: true,
    supportsMedia: true,
    supportsValidate: false,
    supportsAccounts: false,
    supportsMultiAccount: false,
    draftOnlyDefault: true,
  };

  private readonly assetReader?: AssetReaderLike;
  private readonly defaultOutputDir?: string;

  constructor(opts?: LocalBundleAdapterOptions) {
    this.assetReader = opts?.assetReader;
    this.defaultOutputDir = opts?.defaultOutputDir;
  }

  isConfigured(): boolean {
    return true;
  }

  getConfigSource(): "config" | "env" | "none" {
    return "none";
  }

  async buildBundle(draft: PublishDraft): Promise<Buffer> {
    return buildLocalZipBundle(draft, this.assetReader);
  }

  async publish(draft: PublishDraft, opts?: PublisherPublishOptions): Promise<PublishResult> {
    try {
      const zipBuffer = await this.buildBundle(draft);
      if (opts?.dryRun) {
        return {
          ok: true,
          adapterId: this.id,
          mode: "export",
        };
      }

      const outputDir = opts?.outputDir ?? this.defaultOutputDir;
      if (outputDir) {
        const resolvedDir = path.resolve(outputDir);
        await mkdir(resolvedDir, { recursive: true });
        const safeDraftName =
          draft.draftId.replace(/[^a-zA-Z0-9_-]/g, "-").replace(/^-+|-+$/g, "") || "bundle";
        const targetPath = path.resolve(resolvedDir, `${safeDraftName}.zip`);
        if (targetPath !== resolvedDir && !targetPath.startsWith(`${resolvedDir}${path.sep}`)) {
          return {
            ok: false,
            adapterId: this.id,
            mode: "export",
            errorCode: "VALIDATION_FAILED",
            errorMessage: "Invalid output path outside target directory.",
          };
        }
        await writeFile(targetPath, zipBuffer);
        return {
          ok: true,
          adapterId: this.id,
          mode: "export",
          outputPath: targetPath,
        };
      }

      return {
        ok: true,
        adapterId: this.id,
        mode: "export",
      };
    } catch (error) {
      return {
        ok: false,
        adapterId: this.id,
        mode: "export",
        errorCode: "NETWORK_ERROR",
        errorMessage: error instanceof Error ? error.message : "Failed to build local ZIP bundle.",
      };
    }
  }
}
