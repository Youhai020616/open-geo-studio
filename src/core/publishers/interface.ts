import type {
  FreepostAccountsResponse,
  FreepostCredentialCheck,
  PublishAssetRef,
  PublishDraft,
  PublisherCapabilities,
  PublishResult,
  ValidationProblem,
} from "../../shared/index.js";

export type MaybePromise<T> = T | Promise<T>;

export interface PublisherAdapterCapabilities extends PublisherCapabilities {
  supportsMultiAccount: boolean;
}

export interface PublisherTestOptions {
  requireMediaScope?: boolean;
}

export interface PublisherValidateOptions {
  accountIds?: string[];
  apiKey?: string;
  baseUrl?: string;
}

export interface PublisherPublishOptions {
  accountId?: string;
  accountIds?: string[];
  dryRun?: boolean;
  outputDir?: string;
  apiKey?: string;
  baseUrl?: string;
}

export interface PublisherAdapter {
  readonly id: string;
  readonly name: string;
  readonly capabilities: PublisherAdapterCapabilities;
  isConfigured(): boolean;
  getConfigSource?(): "config" | "env" | "none";
  getBaseUrl?(): string | undefined;
  testConnection?(
    overrideKey?: string,
    overrideBaseUrl?: string,
    opts?: PublisherTestOptions,
  ): Promise<FreepostCredentialCheck>;
  listAccounts?(overrideKey?: string, overrideBaseUrl?: string): Promise<FreepostAccountsResponse>;
  validate?(draft: PublishDraft, opts?: PublisherValidateOptions): Promise<ValidationProblem[]>;
  publish(draft: PublishDraft, opts?: PublisherPublishOptions): Promise<PublishResult>;
}

export interface PublisherMediaCacheEntry {
  adapterId: string;
  fingerprint: string;
  externalMediaId: string;
  mimeType: string;
  createdAt?: string;
}

export interface PublisherMediaCache {
  get(
    adapterId: string,
    fingerprint: string,
  ): MaybePromise<PublisherMediaCacheEntry | null | undefined>;
  set(entry: PublisherMediaCacheEntry): MaybePromise<unknown>;
  delete(adapterId: string, fingerprint: string): MaybePromise<unknown>;
}

export class InMemoryPublisherMediaCache implements PublisherMediaCache {
  private readonly store = new Map<string, PublisherMediaCacheEntry>();

  private key(adapterId: string, fingerprint: string): string {
    return `${adapterId}\0${fingerprint}`;
  }

  get(adapterId: string, fingerprint: string): PublisherMediaCacheEntry | null {
    return this.store.get(this.key(adapterId, fingerprint)) ?? null;
  }

  set(entry: PublisherMediaCacheEntry): PublisherMediaCacheEntry {
    const stored: PublisherMediaCacheEntry = {
      ...entry,
      createdAt: entry.createdAt ?? new Date().toISOString(),
    };
    this.store.set(this.key(entry.adapterId, entry.fingerprint), stored);
    return stored;
  }

  delete(adapterId: string, fingerprint: string): boolean {
    return this.store.delete(this.key(adapterId, fingerprint));
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}

export interface ReadAssetResult {
  buffer: Buffer;
  mimeType: string;
  filename: string;
}

export interface AssetReader {
  readAsset(assetRef: PublishAssetRef): Promise<ReadAssetResult>;
}

export type AssetReadFn = (assetRef: PublishAssetRef) => Promise<ReadAssetResult>;

export type AssetReaderLike = AssetReader | AssetReadFn;

export type SafeFetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface SsrfFetchResultLike {
  status: number;
  headers: Record<string, string>;
  text: string;
}

export interface WebhookFetchInitLike {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  redirect?: RequestInit["redirect"];
  maxRedirects?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type WebhookSafeFetchLike = (
  input: string,
  init?: WebhookFetchInitLike,
) => Promise<Response | SsrfFetchResultLike>;

export function resolveAssetReader(reader: AssetReaderLike): AssetReadFn {
  if (typeof reader === "function") {
    return reader;
  }
  return (assetRef) => reader.readAsset(assetRef);
}

export function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "[::1]" ||
    normalized === "::1"
  );
}

export function redactSecret(
  message: string,
  secrets: readonly (string | null | undefined)[] | string | null | undefined,
): string {
  if (!message || !secrets) {
    return message;
  }
  const secretList = Array.isArray(secrets) ? secrets : [secrets];
  let sanitized = message;
  for (const raw of secretList) {
    if (typeof raw !== "string" || raw.length === 0) {
      continue;
    }
    const candidates = new Set<string>([raw, raw.trim()]);
    try {
      candidates.add(encodeURIComponent(raw));
    } catch {
      // Ignore malformed URI sequence
    }
    for (const candidate of candidates) {
      if (candidate.length > 0 && sanitized.includes(candidate)) {
        sanitized = sanitized.split(candidate).join("[REDACTED]");
      }
    }
  }
  return sanitized;
}

export type AllowedImageMime = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

export function detectImageMimeFromMagicBytes(buffer: Buffer): AllowedImageMime | null {
  if (buffer.byteLength >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    ) {
      return "image/png";
    }
  }

  if (buffer.byteLength >= 3) {
    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return "image/jpeg";
    }
  }

  if (buffer.byteLength >= 6) {
    // GIF: GIF87a or GIF89a
    const header = buffer.subarray(0, 6).toString("ascii");
    if (header === "GIF87a" || header === "GIF89a") {
      return "image/gif";
    }
  }

  if (buffer.byteLength >= 12) {
    // WebP: RIFF....WEBP
    const riff = buffer.subarray(0, 4).toString("ascii");
    const webp = buffer.subarray(8, 12).toString("ascii");
    if (riff === "RIFF" && webp === "WEBP") {
      return "image/webp";
    }
  }

  return null;
}

export function extensionForImageMime(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case "image/png":
      return "png";
    case "image/jpeg":
    case "image/jpg":
      return "jpg";
    case "image/gif":
      return "gif";
    case "image/webp":
      return "webp";
    default:
      return "bin";
  }
}
