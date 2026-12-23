import { createHash, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { MAX_MEDIA_FILE_BYTES } from "../../shared/rules/linter.js";
import type {
  AssetListQuery,
  AssetListResponse,
  AssetMimeType,
  AssetRecord,
  AssetSource,
} from "../../shared/schemas/asset.js";
import { getAssetsDir } from "../config.js";
import { generateStorageId, type SqliteStorage } from "./sqlite.js";

export const MAX_ASSET_SIZE_BYTES = MAX_MEDIA_FILE_BYTES; // 10 MiB

const ASSET_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const MIME_TO_EXT: Readonly<Record<AssetMimeType, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

const KNOWN_IMAGE_EXTENSIONS: Readonly<Record<string, AssetMimeType>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".jfif": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const FORBIDDEN_SVG_EXTENSIONS = new Set([".svg", ".svgz"]);

const DISALLOWED_NON_IMAGE_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".xhtml",
  ".xml",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".css",
  ".php",
  ".sh",
  ".exe",
  ".bat",
  ".txt",
  ".json",
  ".bmp",
  ".ico",
  ".tif",
  ".tiff",
  ".avif",
  ".heic",
  ".heif",
  ".pdf",
]);

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

export type AssetErrorCode =
  | "EMPTY_FILE"
  | "FILE_TOO_LARGE"
  | "SVG_FORBIDDEN"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "MIME_MISMATCH"
  | "EXTENSION_MISMATCH"
  | "INVALID_ASSET_ID"
  | "PATH_TRAVERSAL"
  | "ASSET_NOT_FOUND";

export class AssetValidationError extends Error {
  readonly code: AssetErrorCode;

  constructor(code: AssetErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AssetValidationError";
    this.code = code;
  }
}

export class AssetPathError extends AssetValidationError {
  constructor(code: "INVALID_ASSET_ID" | "PATH_TRAVERSAL", message: string) {
    super(code, message);
    this.name = "AssetPathError";
  }
}

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface ValidatedImageMetadata {
  mimeType: AssetMimeType;
  extension: string;
  sizeBytes: number;
  sha256: string;
  dimensions: ImageDimensions | null;
}

export interface LocalAssetStoreOptions {
  storage: SqliteStorage;
  /**
   * Directory where binary assets are stored (defaults to `<dataDir>/assets`).
   */
  assetsDir?: string;
  /**
   * Alternative to `assetsDir`: `<dataDir>/assets` will be used.
   */
  dataDir?: string;
}

export interface SaveAssetInput {
  buffer: Uint8Array | Buffer;
  name?: string;
  declaredMimeType?: string;
  tags?: string[];
  source?: AssetSource;
  id?: string;
  /**
   * When `true` and an asset with the same SHA-256 already exists, returns
   * the existing record instead of inserting a second metadata row sharing `disk_path`.
   * Defaults to `false` (disk-level dedup with reference-counted safe deletion).
   */
  deduplicateRecord?: boolean;
}

export interface ReadAssetFileResult {
  record: AssetRecord;
  buffer: Buffer;
}

export interface DeleteAssetResult {
  deleted: boolean;
  fileUnlinked: boolean;
  remainingReferences: number;
}

export interface LocalAssetReader {
  readAsset(assetRef: { assetId: string }): Promise<{
    buffer: Buffer;
    mimeType: string;
    filename: string;
  }>;
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

function toBuffer(data: Uint8Array | Buffer): Buffer {
  return Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

function looksLikeSvg(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 512);
  let start = 0;
  // Strip UTF-8 BOM if present.
  if (sampleLen >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    start = 3;
  }
  const head = Buffer.from(bytes.subarray(start, sampleLen)).toString("utf8").trimStart();
  if (/^<svg[\s>]/i.test(head)) {
    return true;
  }
  if (/^<\?xml[\s?]/i.test(head) && /<svg[\s>]/i.test(head)) {
    return true;
  }
  if (/^<!doctype\s+svg/i.test(head)) {
    return true;
  }
  return false;
}

/**
 * Inspects binary Magic Bytes to detect supported raster image formats:
 * PNG, JPEG, WebP, or GIF. Returns `null` for all other payloads (including SVG).
 */
export function detectImageMimeType(bytes: Uint8Array): AssetMimeType | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // GIF: "GIF87a" or "GIF89a"
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }

  // WebP: "RIFF" <4 bytes size> "WEBP"
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

function parsePngDimensions(view: DataView, bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 24) {
    return null;
  }
  // Verify IHDR chunk type at bytes 12..15.
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) {
    return null;
  }
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseGifDimensions(view: DataView, bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 10) {
    return null;
  }
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseJpegDimensions(view: DataView, bytes: Uint8Array): ImageDimensions | null {
  let offset = 2;
  const len = bytes.length;

  while (offset < len) {
    // Advance past 0xFF marker prefix / fill bytes.
    if (bytes[offset] !== 0xff) {
      return null;
    }
    while (offset < len && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= len) {
      return null;
    }

    const marker = bytes[offset];
    offset += 1;
    if (marker === undefined) {
      return null;
    }

    // Stop at End of Image (0xD9) or Start of Scan (0xDA).
    if (marker === 0xd9 || marker === 0xda) {
      return null;
    }

    // Standalone markers without length payloads (RST0..RST7, TEM, stuffed 0x00).
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }

    if (offset + 2 > len) {
      return null;
    }
    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2 || offset + segmentLength > len) {
      return null;
    }

    if (JPEG_SOF_MARKERS.has(marker)) {
      if (offset + 7 > len) {
        return null;
      }
      const height = view.getUint16(offset + 3, false);
      const width = view.getUint16(offset + 5, false);
      return width > 0 && height > 0 ? { width, height } : null;
    }

    offset += segmentLength;
  }

  return null;
}

function parseWebpDimensions(view: DataView, bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 24) {
    return null;
  }
  const b12 = bytes[12];
  const b13 = bytes[13];
  const b14 = bytes[14];
  const b15 = bytes[15];

  // Lossy WebP: "VP8 "
  if (b12 === 0x56 && b13 === 0x50 && b14 === 0x38 && b15 === 0x20) {
    if (bytes.length < 30) {
      return null;
    }
    const frameTag0 = bytes[20];
    if (frameTag0 === undefined || (frameTag0 & 0x01) !== 0) {
      return null;
    }
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return null;
    }
    const width = view.getUint16(26, true) & 0x3fff;
    const height = view.getUint16(28, true) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }

  // Lossless WebP: "VP8L"
  if (b12 === 0x56 && b13 === 0x50 && b14 === 0x38 && b15 === 0x4c) {
    if (bytes.length < 25 || bytes[20] !== 0x2f) {
      return null;
    }
    const bits = view.getUint32(21, true);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }

  // Extended WebP: "VP8X"
  if (b12 === 0x56 && b13 === 0x50 && b14 === 0x38 && b15 === 0x58) {
    if (bytes.length < 30) {
      return null;
    }
    const w0 = bytes[24] ?? 0;
    const w1 = bytes[25] ?? 0;
    const w2 = bytes[26] ?? 0;
    const h0 = bytes[27] ?? 0;
    const h1 = bytes[28] ?? 0;
    const h2 = bytes[29] ?? 0;
    const width = (w0 | (w1 << 8) | (w2 << 16)) + 1;
    const height = (h0 | (h1 << 8) | (h2 << 16)) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }

  return null;
}

/**
 * Pure-TypeScript image dimension parser for PNG, JPEG, GIF, and WebP
 * (zero native dependencies).
 */
export function extractImageDimensions(
  bytes: Uint8Array,
  mimeType: AssetMimeType,
): ImageDimensions | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (mimeType) {
    case "image/png":
      return parsePngDimensions(view, bytes);
    case "image/gif":
      return parseGifDimensions(view, bytes);
    case "image/jpeg":
      return parseJpegDimensions(view, bytes);
    case "image/webp":
      return parseWebpDimensions(view, bytes);
  }
}

function normalizeDeclaredMime(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined;
  }
  const base = raw.split(";")[0]?.trim().toLowerCase();
  if (!base) {
    return undefined;
  }
  return base === "image/jpg" ? "image/jpeg" : base;
}

/**
 * Validates size (<= 10 MiB), rejects SVG, verifies Magic Bytes against
 * declared MIME & filename extension, computes SHA-256, and extracts dimensions.
 */
export function validateImageBuffer(
  data: Uint8Array | Buffer,
  opts?: { filename?: string; declaredMimeType?: string; maxBytes?: number },
): ValidatedImageMetadata {
  const maxBytes = opts?.maxBytes ?? MAX_ASSET_SIZE_BYTES;
  const buf = toBuffer(data);

  if (buf.byteLength === 0) {
    throw new AssetValidationError("EMPTY_FILE", "Uploaded asset file must not be empty.");
  }
  if (buf.byteLength > maxBytes) {
    throw new AssetValidationError(
      "FILE_TOO_LARGE",
      `Asset file size (${buf.byteLength} bytes) exceeds the maximum allowed limit of ${maxBytes} bytes (10 MiB).`,
    );
  }

  const normalizedMime = normalizeDeclaredMime(opts?.declaredMimeType);
  if (normalizedMime === "image/svg+xml" || normalizedMime === "application/svg+xml") {
    throw new AssetValidationError(
      "SVG_FORBIDDEN",
      "SVG uploads (image/svg+xml) are forbidden for XSS safety; upload PNG, JPEG, WebP, or GIF.",
    );
  }

  const ext = opts?.filename ? path.extname(opts.filename.trim()).toLowerCase() : "";
  if (FORBIDDEN_SVG_EXTENSIONS.has(ext)) {
    throw new AssetValidationError(
      "SVG_FORBIDDEN",
      "SVG files (.svg/.svgz) are forbidden for XSS safety; upload PNG, JPEG, WebP, or GIF.",
    );
  }

  if (looksLikeSvg(buf)) {
    throw new AssetValidationError(
      "SVG_FORBIDDEN",
      "SVG content is forbidden for XSS safety; upload PNG, JPEG, WebP, or GIF.",
    );
  }

  const detectedMime = detectImageMimeType(buf);
  if (!detectedMime) {
    throw new AssetValidationError(
      "UNSUPPORTED_MEDIA_TYPE",
      "Unsupported file content: Magic Bytes must match PNG, JPEG, WebP, or GIF.",
    );
  }

  if (
    normalizedMime &&
    normalizedMime !== "application/octet-stream" &&
    normalizedMime !== detectedMime
  ) {
    throw new AssetValidationError(
      "MIME_MISMATCH",
      `Declared MIME type "${normalizedMime}" does not match detected image bytes ("${detectedMime}").`,
    );
  }

  if (ext) {
    if (DISALLOWED_NON_IMAGE_EXTENSIONS.has(ext)) {
      throw new AssetValidationError(
        "EXTENSION_MISMATCH",
        `File extension "${ext}" is not permitted for ${detectedMime} assets.`,
      );
    }
    const expectedMime = KNOWN_IMAGE_EXTENSIONS[ext];
    if (expectedMime && expectedMime !== detectedMime) {
      throw new AssetValidationError(
        "EXTENSION_MISMATCH",
        `File extension "${ext}" does not match detected image bytes ("${detectedMime}").`,
      );
    }
  }

  const sha256 = createHash("sha256").update(buf).digest("hex");
  const dimensions = extractImageDimensions(buf, detectedMime);

  return {
    mimeType: detectedMime,
    extension: MIME_TO_EXT[detectedMime],
    sizeBytes: buf.byteLength,
    sha256,
    dimensions,
  };
}

export function assertValidAssetId(id: string): void {
  if (!ASSET_ID_RE.test(id)) {
    throw new AssetPathError(
      "INVALID_ASSET_ID",
      "Invalid asset ID: only alphanumeric characters, '-' and '_' are permitted.",
    );
  }
}

/**
 * Resolves a relative `diskPath` inside `assetsDir` and enforces strict
 * directory prefix containment to block path traversal (`../`, absolute paths, null bytes).
 */
export function resolveSafeAssetPath(assetsDir: string, relativeDiskPath: string): string {
  if (
    !relativeDiskPath ||
    relativeDiskPath.includes("\0") ||
    path.isAbsolute(relativeDiskPath) ||
    relativeDiskPath.startsWith("\\")
  ) {
    throw new AssetPathError("PATH_TRAVERSAL", "Invalid or unsafe asset disk path.");
  }

  const baseDir = path.resolve(assetsDir);
  const resolved = path.resolve(baseDir, relativeDiskPath);
  const prefix = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`;

  if (!resolved.startsWith(prefix)) {
    throw new AssetPathError(
      "PATH_TRAVERSAL",
      "Asset disk path escapes the configured assets directory.",
    );
  }

  return resolved;
}

function sanitizeDisplayName(rawName: string | undefined, id: string, ext: string): string {
  const base = rawName ? path.basename(rawName.trim()) : "";
  const cleaned = base.replace(/[\r\n\0]/g, "").trim();
  if (cleaned.length > 0) {
    return cleaned.slice(0, 200);
  }
  return `${id}.${ext}`;
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function writeFileAtomically(targetPath: string, data: Buffer): Promise<void> {
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmpPath, data);
    await fs.rename(tmpPath, targetPath);
  } catch (error) {
    await fs.unlink(tmpPath).catch(() => undefined);
    throw error;
  }
}

/**
 * Local disk-backed asset store coordinated with `SqliteStorage`.
 *
 * - Enforces Magic Bytes validation (PNG/JPEG/WebP/GIF only; rejects SVG and >10 MiB).
 * - Deduplicates physical files by SHA-256 while maintaining per-asset metadata rows.
 * - Uses atomic reference counting (`COUNT(*) WHERE disk_path = ?`) so physical files
 *   are only unlinked once the last DB reference is deleted.
 */
export class LocalAssetStore {
  readonly assetsDir: string;
  private readonly storage: SqliteStorage;

  constructor(options: LocalAssetStoreOptions) {
    this.storage = options.storage;
    this.assetsDir = path.resolve(options.assetsDir ?? getAssetsDir({ dataDir: options.dataDir }));
  }

  async saveAsset(input: SaveAssetInput): Promise<AssetRecord> {
    const buffer = toBuffer(input.buffer);
    const meta = validateImageBuffer(buffer, {
      filename: input.name,
      declaredMimeType: input.declaredMimeType,
    });

    const existing = this.storage.findAssetBySha256(meta.sha256);

    if (input.deduplicateRecord && existing) {
      if (existing.diskPath) {
        const existingFullPath = resolveSafeAssetPath(this.assetsDir, existing.diskPath);
        if (!(await fileExists(existingFullPath))) {
          await writeFileAtomically(existingFullPath, buffer);
        }
      }
      return existing;
    }

    const id = input.id ?? generateStorageId("ast");
    assertValidAssetId(id);

    let diskPath: string;
    let wroteNewFile = false;
    let fullPath: string;

    if (existing?.diskPath) {
      diskPath = existing.diskPath;
      fullPath = resolveSafeAssetPath(this.assetsDir, diskPath);
      if (!(await fileExists(fullPath))) {
        await writeFileAtomically(fullPath, buffer);
        wroteNewFile = true;
      }
    } else {
      diskPath = `${meta.sha256.slice(0, 12)}_${id}.${meta.extension}`;
      fullPath = resolveSafeAssetPath(this.assetsDir, diskPath);
      await writeFileAtomically(fullPath, buffer);
      wroteNewFile = true;
    }

    const displayName = sanitizeDisplayName(input.name, id, meta.extension);

    try {
      return this.storage.insertAssetRecord({
        id,
        name: displayName,
        diskPath,
        mimeType: meta.mimeType,
        sizeBytes: meta.sizeBytes,
        width: meta.dimensions?.width ?? null,
        height: meta.dimensions?.height ?? null,
        sha256: meta.sha256,
        tags: input.tags ?? [],
        source: input.source ?? "upload",
      });
    } catch (error) {
      if (wroteNewFile) {
        await fs.unlink(fullPath).catch(() => undefined);
      }
      throw error;
    }
  }

  getAsset(id: string): AssetRecord | null {
    assertValidAssetId(id);
    return this.storage.getAssetById(id);
  }

  listAssets(query?: Partial<AssetListQuery>): AssetListResponse {
    return this.storage.listAssets(query);
  }

  resolveDiskPath(relativeDiskPath: string): string {
    return resolveSafeAssetPath(this.assetsDir, relativeDiskPath);
  }

  async readAssetFile(id: string): Promise<ReadAssetFileResult | null> {
    assertValidAssetId(id);
    const record = this.storage.getAssetById(id);
    if (!record?.diskPath) {
      return null;
    }

    const fullPath = resolveSafeAssetPath(this.assetsDir, record.diskPath);

    let realBaseDir: string;
    let realFilePath: string;
    try {
      [realBaseDir, realFilePath] = await Promise.all([
        fs.realpath(this.assetsDir),
        fs.realpath(fullPath),
      ]);
    } catch (error) {
      if (isEnoent(error)) {
        return null;
      }
      throw error;
    }

    const realPrefix = realBaseDir.endsWith(path.sep) ? realBaseDir : `${realBaseDir}${path.sep}`;
    if (!realFilePath.startsWith(realPrefix)) {
      throw new AssetPathError(
        "PATH_TRAVERSAL",
        "Resolved asset symlink escapes the configured assets directory.",
      );
    }

    try {
      const buffer = await fs.readFile(realFilePath);
      return { record, buffer };
    } catch (error) {
      if (isEnoent(error)) {
        return null;
      }
      throw error;
    }
  }

  async deleteAsset(id: string): Promise<DeleteAssetResult> {
    assertValidAssetId(id);
    const removal = this.storage.deleteAssetRecord(id);
    if (!removal.deleted) {
      return {
        deleted: false,
        fileUnlinked: false,
        remainingReferences: 0,
      };
    }

    let fileUnlinked = false;
    if (removal.diskPath && removal.remainingReferences === 0) {
      const fullPath = resolveSafeAssetPath(this.assetsDir, removal.diskPath);
      try {
        await fs.unlink(fullPath);
        fileUnlinked = true;
      } catch (error) {
        if (!isEnoent(error)) {
          throw error;
        }
      }
    }

    return {
      deleted: true,
      fileUnlinked,
      remainingReferences: removal.remainingReferences,
    };
  }

  /**
   * Returns an `AssetReader` adapter compatible with downstream publishers
   * (`LocalBundleAdapter`, `FreepostAdapter`).
   */
  asAssetReader(): LocalAssetReader {
    return {
      readAsset: async (assetRef) => {
        const result = await this.readAssetFile(assetRef.assetId);
        if (!result) {
          throw new AssetValidationError(
            "ASSET_NOT_FOUND",
            `Asset "${assetRef.assetId}" was not found.`,
          );
        }
        return {
          buffer: result.buffer,
          mimeType: result.record.mimeType,
          filename: result.record.name,
        };
      },
    };
  }
}
