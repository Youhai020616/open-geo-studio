import { timingSafeEqual } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import type { AppMode } from "../../shared/index.js";

export const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_ASSET_UPLOAD_BODY_BYTES = 10 * 1024 * 1024 + 256 * 1024; // 10 MiB file + multipart overhead
export const CSRF_HEADER_NAME = "X-OpenGEO-Token";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const LOCALHOST_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const VALID_HOSTNAME_RE = /^(?:\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]{1,253})$/;
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface SecurityMiddlewareOptions {
  mode: AppMode;
  bindHost: string;
  csrfToken: string;
  accessToken?: string;
  allowedHosts?: readonly string[];
  corsOrigins?: readonly string[];
  rateLimit?: {
    windowMs?: number;
    maxRequests?: number;
  };
}

export function isLoopbackBindHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return LOOPBACK_HOSTS.has(normalized);
}

export function parseCsvEnvList(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

/**
 * Extracts normalized hostname (without port) from an HTTP `Host` header value.
 * Returns `null` if the header is malformed (whitespace, credentials, paths, invalid port).
 */
export function parseHostHeaderHostname(rawHost: string): string | null {
  const trimmed = rawHost.trim();
  if (trimmed.length === 0 || /[\s/@\\]/.test(trimmed)) {
    return null;
  }

  // Bracketed IPv6 literal, e.g. `[::1]` or `[::1]:3001`
  if (trimmed.startsWith("[")) {
    const closeIdx = trimmed.indexOf("]");
    if (closeIdx === -1) {
      return null;
    }
    const ipv6Host = trimmed.slice(0, closeIdx + 1).toLowerCase();
    const rest = trimmed.slice(closeIdx + 1);
    if (rest.length > 0) {
      if (!/^:\d{1,5}$/.test(rest)) {
        return null;
      }
      const port = Number(rest.slice(1));
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return null;
      }
    }
    return VALID_HOSTNAME_RE.test(ipv6Host) ? ipv6Host : null;
  }

  const colonIndex = trimmed.indexOf(":");
  let hostname = trimmed;
  if (colonIndex !== -1) {
    // Reject multiple colons outside brackets (unbracketed IPv6 or malformed Host).
    if (trimmed.indexOf(":", colonIndex + 1) !== -1) {
      return null;
    }
    hostname = trimmed.slice(0, colonIndex);
    const portStr = trimmed.slice(colonIndex + 1);
    if (!/^\d{1,5}$/.test(portStr)) {
      return null;
    }
    const port = Number(portStr);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return null;
    }
  }

  const normalized = hostname.toLowerCase().replace(/\.$/, "");
  if (normalized.length === 0 || !VALID_HOSTNAME_RE.test(normalized)) {
    return null;
  }
  return normalized;
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) {
    // Compare equal-length dummy buffers to avoid timing leaks on length mismatch.
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/**
 * Baseline hardening headers applied to every response.
 */
export function createSecurityHeadersMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "DENY");
  };
}

/**
 * Anti-DNS-Rebinding `Host` header validation middleware.
 *
 * - In local mode bound to loopback (`127.0.0.1` / `localhost` / `::1`), ONLY
 *   `localhost`, `127.0.0.1`, `[::1]` (plus any explicitly configured `allowedHosts`) are allowed.
 * - When bound to `0.0.0.0` (Docker) or in hosted mode, configured `allowedHosts`
 *   (from `OPEN_GEO_ALLOWED_HOSTS`) are enforced when provided.
 */
export function createHostValidationMiddleware(opts: {
  mode: AppMode;
  bindHost: string;
  allowedHosts?: readonly string[];
}): MiddlewareHandler {
  const configuredAllowed = new Set<string>(
    (opts.allowedHosts ?? [])
      .map((entry) => parseHostHeaderHostname(entry) ?? entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0),
  );
  const allowAnyConfigured = configuredAllowed.has("*");
  const loopbackBound = isLoopbackBindHost(opts.bindHost);

  return async (c, next) => {
    const rawHost = c.req.header("host");
    let hostname: string | null = null;

    if (rawHost !== undefined && rawHost.trim().length > 0) {
      hostname = parseHostHeaderHostname(rawHost);
    } else {
      try {
        const parsed = new URL(c.req.url);
        hostname = parseHostHeaderHostname(parsed.host);
      } catch {
        hostname = null;
      }
    }

    if (!hostname) {
      return c.json(
        {
          error: {
            code: "FORBIDDEN_HOST",
            message: "Malformed or missing Host header.",
          },
        },
        403,
      );
    }

    if (allowAnyConfigured) {
      return next();
    }

    const isLoopbackHost = LOOPBACK_HOSTS.has(hostname);
    const isExplicitlyAllowed = configuredAllowed.has(hostname);

    if (opts.mode === "local") {
      if (loopbackBound) {
        if (!isLoopbackHost && !isExplicitlyAllowed) {
          return c.json(
            {
              error: {
                code: "FORBIDDEN_HOST",
                message: "Host header is not permitted in local mode.",
              },
            },
            403,
          );
        }
        return next();
      }

      // Non-loopback bind in local mode (e.g. Docker 0.0.0.0): allow loopback + configured hosts.
      if (configuredAllowed.size > 0 && !isLoopbackHost && !isExplicitlyAllowed) {
        return c.json(
          {
            error: {
              code: "FORBIDDEN_HOST",
              message: "Host header is not in OPEN_GEO_ALLOWED_HOSTS.",
            },
          },
          403,
        );
      }
      return next();
    }

    // Hosted mode: if OPEN_GEO_ALLOWED_HOSTS is specified, enforce it strictly.
    if (configuredAllowed.size > 0 && !isExplicitlyAllowed) {
      return c.json(
        {
          error: {
            code: "FORBIDDEN_HOST",
            message: "Host header is not in OPEN_GEO_ALLOWED_HOSTS.",
          },
        },
        403,
      );
    }

    return next();
  };
}

/**
 * Restricted CORS middleware for `/api/*`.
 * Allows only `http://localhost:*`, `http://127.0.0.1:*`, `http://[::1]:*`,
 * and explicitly configured `corsOrigins` (`OPEN_GEO_CORS_ORIGINS`).
 */
export function createCorsMiddleware(corsOrigins: readonly string[] = []): MiddlewareHandler {
  const exactOrigins = new Set(
    corsOrigins.map((origin) => origin.trim().replace(/\/+$/, "")).filter(Boolean),
  );

  const isAllowedOrigin = (origin: string): boolean => {
    const normalized = origin.trim().replace(/\/+$/, "");
    if (LOCALHOST_ORIGIN_RE.test(normalized)) {
      return true;
    }
    return exactOrigins.has(normalized);
  };

  return async (c, next) => {
    const origin = c.req.header("origin");

    if (c.req.method === "OPTIONS") {
      if (!origin || !isAllowedOrigin(origin)) {
        return c.json(
          {
            error: {
              code: "CORS_ORIGIN_FORBIDDEN",
              message: "Origin is not allowed by CORS policy.",
            },
          },
          403,
        );
      }
      c.header("Access-Control-Allow-Origin", origin);
      c.header("Vary", "Origin");
      c.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      c.header("Access-Control-Allow-Headers", `Content-Type, Authorization, ${CSRF_HEADER_NAME}`);
      c.header(
        "Access-Control-Expose-Headers",
        "Content-Disposition, X-RateLimit-Remaining, Retry-After",
      );
      c.header("Access-Control-Max-Age", "600");
      return c.body(null, 204);
    }

    await next();

    if (origin && isAllowedOrigin(origin)) {
      c.header("Access-Control-Allow-Origin", origin);
      c.header("Vary", "Origin");
      c.header(
        "Access-Control-Expose-Headers",
        "Content-Disposition, X-RateLimit-Remaining, Retry-After",
      );
    }
  };
}

/**
 * Enforces:
 * - Local mode: `X-OpenGEO-Token: <csrfToken>` on all mutating `/api/*` requests.
 * - Hosted mode: `Authorization: Bearer <accessToken>` on all `/api/*` routes except `/api/health`
 *   whenever `accessToken` is configured.
 */
export function createAuthAndCsrfMiddleware(opts: {
  mode: AppMode;
  csrfToken: string;
  accessToken?: string;
}): MiddlewareHandler {
  const normalizedAccessToken = opts.accessToken?.trim() || undefined;

  return async (c, next) => {
    if (c.req.method === "OPTIONS") {
      return next();
    }

    if (opts.mode === "local") {
      if (MUTATING_METHODS.has(c.req.method.toUpperCase())) {
        const provided = c.req.header(CSRF_HEADER_NAME)?.trim() ?? "";
        if (!provided || !constantTimeEquals(provided, opts.csrfToken)) {
          return c.json(
            {
              error: {
                code: "CSRF_TOKEN_INVALID",
                message: `Missing or invalid ${CSRF_HEADER_NAME} header.`,
              },
            },
            403,
          );
        }
      }
      return next();
    }

    // Hosted mode: Bearer auth on `/api/*` except `/api/health` when an access token is configured.
    if (normalizedAccessToken && c.req.path !== "/api/health") {
      const authHeader = c.req.header("authorization") ?? "";
      const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
      const provided = match?.[1] ?? "";
      if (!provided || !constantTimeEquals(provided, normalizedAccessToken)) {
        c.header("WWW-Authenticate", "Bearer");
        return c.json(
          {
            error: {
              code: "UNAUTHORIZED",
              message: "Valid Authorization Bearer token is required.",
            },
          },
          401,
        );
      }
    }

    return next();
  };
}

function isAssetUploadRoute(c: Context): boolean {
  return c.req.method.toUpperCase() === "POST" && c.req.path === "/api/assets";
}

function payloadTooLargeResponse(c: Context, maxBytes: number): Response {
  const limitMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
  return c.json(
    {
      error: {
        code: "PAYLOAD_TOO_LARGE",
        message: `Request body exceeds maximum allowed size of ${limitMb} MiB.`,
      },
    },
    413,
  );
}

/**
 * Enforces strict request body limits:
 * - `2 MiB` on JSON / standard API routes
 * - `10 MiB` (+ multipart envelope) on `POST /api/assets`
 *
 * Inspects both `Content-Length` AND the actual incoming stream so missing or
 * spoofed `Content-Length` headers cannot bypass the 413 limit.
 */
export function createBodyLimitMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
      return next();
    }

    const maxBytes = isAssetUploadRoute(c) ? MAX_ASSET_UPLOAD_BODY_BYTES : MAX_JSON_BODY_BYTES;

    const rawContentLength = c.req.header("content-length");
    if (rawContentLength !== undefined) {
      const parsedLength = Number(rawContentLength);
      if (!Number.isFinite(parsedLength) || parsedLength < 0) {
        return c.json(
          {
            error: {
              code: "INVALID_CONTENT_LENGTH",
              message: "Invalid Content-Length header.",
            },
          },
          400,
        );
      }
      if (parsedLength > maxBytes) {
        return payloadTooLargeResponse(c, maxBytes);
      }
    }

    const bodyStream = c.req.raw.body;
    if (!bodyStream) {
      return next();
    }

    const reader = bodyStream.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (!value || value.byteLength === 0) {
          continue;
        }
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return payloadTooLargeResponse(c, maxBytes);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const buffered = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      buffered.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const headers = new Headers(c.req.raw.headers);
    headers.delete("transfer-encoding");
    headers.set("content-length", String(totalBytes));

    c.req.raw = new Request(c.req.raw.url, {
      method: c.req.raw.method,
      headers,
      body: totalBytes > 0 ? buffered : null,
      signal: c.req.raw.signal,
    });

    return next();
  };
}

/**
 * In-memory sliding-window rate limiter for `/api/*`.
 * Generous in local mode (300 req/min), stricter in hosted mode (60 req/min).
 * Uses lazy bucket cleanup (zero background intervals).
 */
export function createRateLimitMiddleware(opts: {
  mode: AppMode;
  windowMs?: number;
  maxRequests?: number;
}): MiddlewareHandler {
  const windowMs = opts.windowMs ?? 60_000;
  const maxRequests = opts.maxRequests ?? (opts.mode === "hosted" ? 60 : 300);
  const buckets = new Map<string, number[]>();

  const pruneStaleBuckets = (now: number) => {
    if (buckets.size < 500) {
      return;
    }
    const cutoff = now - windowMs;
    for (const [key, timestamps] of buckets.entries()) {
      const recent = timestamps.filter((ts) => ts > cutoff);
      if (recent.length === 0) {
        buckets.delete(key);
      } else {
        buckets.set(key, recent);
      }
    }
  };

  return async (c, next) => {
    if (c.req.method === "OPTIONS" || c.req.path === "/api/health") {
      return next();
    }

    const now = Date.now();
    pruneStaleBuckets(now);

    const clientKey =
      (opts.mode === "hosted"
        ? c.req.header("x-forwarded-for")?.split(",")[0]?.trim()
        : undefined) ||
      c.req.header("x-real-ip")?.trim() ||
      "local";

    const cutoff = now - windowMs;
    const existing = buckets.get(clientKey) ?? [];
    const recent = existing.filter((ts) => ts > cutoff);

    if (recent.length >= maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      c.header("Retry-After", String(retryAfterSeconds));
      c.header("X-RateLimit-Remaining", "0");
      return c.json(
        {
          error: {
            code: "RATE_LIMITED",
            message: "Too many requests. Please retry shortly.",
            details: { retryAfterSeconds },
          },
        },
        429,
      );
    }

    recent.push(now);
    buckets.set(clientKey, recent);
    c.header("X-RateLimit-Remaining", String(Math.max(0, maxRequests - recent.length)));

    return next();
  };
}
