import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError, type z } from "zod";
import {
  AssetPathError,
  AssetValidationError,
  Base64PayloadRejectedError,
  CjkFontUnavailableError,
  ConfigError,
  DuplicateIdempotencyKeyError,
  FreepostAdapterError,
  ImageProviderUnavailableError,
  LlmProviderError,
  redactSecret,
  redactSecrets,
  SsrfBlockedError,
  StorageError,
} from "../../core/index.js";

export interface SanitizedErrorBody {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

export interface MappedHttpError {
  status: ContentfulStatusCode;
  body: SanitizedErrorBody;
}

export class AppHttpError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: ContentfulStatusCode,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppHttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const FORBIDDEN_DETAIL_KEYS = new Set([
  "stack",
  "cause",
  "apikey",
  "api_key",
  "secret",
  "token",
  "accesstoken",
  "access_token",
  "password",
  "authorization",
  "cookie",
  "cookies",
  "headers",
  "diskpath",
  "disk_path",
  "configpath",
  "config_path",
]);

const MAX_ERROR_MESSAGE_LENGTH = 500;
const MAX_DETAIL_DEPTH = 5;

export function sanitizeErrorText(raw: string, secrets: readonly string[] = []): string {
  // Strip any accidental stack trace frames and normalize whitespace.
  const withoutStack = raw.split(/\r?\n\s+at\s+/)[0] ?? raw;
  const singleLine = withoutStack.replace(/[\r\n\t]+/g, " ").trim();
  const afterExplicit = redactSecret(singleLine, secrets);
  const afterPatterns = redactSecrets(afterExplicit, secrets);
  if (afterPatterns.length <= MAX_ERROR_MESSAGE_LENGTH) {
    return afterPatterns;
  }
  return `${afterPatterns.slice(0, MAX_ERROR_MESSAGE_LENGTH - 3)}...`;
}

function sanitizeValue(value: unknown, secrets: readonly string[], depth: number): unknown {
  if (depth > MAX_DETAIL_DEPTH) {
    return undefined;
  }
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string") {
    return sanitizeErrorText(value, secrets);
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, 50)
      .map((item) => sanitizeValue(item, secrets, depth + 1))
      .filter((item) => item !== undefined);
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_DETAIL_KEYS.has(key.toLowerCase())) {
        continue;
      }
      const sanitized = sanitizeValue(entry, secrets, depth + 1);
      if (sanitized !== undefined) {
        out[key] = sanitized;
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  return undefined;
}

export function sanitizeErrorDetails(
  details: Record<string, unknown> | undefined,
  secrets: readonly string[] = [],
): Record<string, unknown> | undefined {
  if (!details) {
    return undefined;
  }
  const sanitized = sanitizeValue(details, secrets, 0);
  if (sanitized && typeof sanitized === "object" && !Array.isArray(sanitized)) {
    return sanitized as Record<string, unknown>;
  }
  return undefined;
}

function makePayload(
  status: ContentfulStatusCode,
  code: string,
  message: string,
  secrets: readonly string[],
  details?: Record<string, unknown>,
): MappedHttpError {
  const safeMessage = sanitizeErrorText(message, secrets) || "Request failed.";
  const safeDetails = sanitizeErrorDetails(details, secrets);
  return {
    status,
    body: {
      error: {
        code,
        message: safeMessage,
        ...(safeDetails ? { details: safeDetails } : {}),
      },
    },
  };
}

function mapFreepostStatus(err: FreepostAdapterError): ContentfulStatusCode {
  if (err.status && err.status >= 400 && err.status <= 599) {
    return err.status as ContentfulStatusCode;
  }
  switch (err.errorCode) {
    case "UNAUTHORIZED":
      return 401;
    case "QUOTA_EXCEEDED":
      return 402;
    case "FORBIDDEN_SCOPE":
      return 403;
    case "NOT_FOUND":
      return 404;
    case "CONFLICT":
      return 409;
    case "GONE":
      return 410;
    case "VALIDATION_FAILED":
      return 422;
    case "RATE_LIMITED":
      return 429;
    case "NETWORK_ERROR":
      return 502;
  }
}

function mapLlmStatus(err: LlmProviderError): ContentfulStatusCode {
  switch (err.code) {
    case "LLM_CONFIG_INVALID":
      return 400;
    case "LLM_UNAUTHORIZED":
      return 401;
    case "LLM_RATE_LIMITED":
      return 429;
    case "LLM_TIMEOUT":
      return 504;
    case "LLM_INVALID_OUTPUT":
      return 502;
    case "LLM_PROVIDER_ERROR":
      if (err.statusCode && err.statusCode >= 400 && err.statusCode <= 599) {
        return err.statusCode as ContentfulStatusCode;
      }
      return 502;
  }
}

/**
 * Strictly maps any thrown error to a whitelisted `{ error: { code, message, details? } }` payload.
 * NEVER serializes `err.cause`, `err.stack`, or raw secrets.
 */
export function mapErrorToHttpPayload(
  err: unknown,
  secrets: readonly string[] = [],
): MappedHttpError {
  if (err instanceof AppHttpError) {
    return makePayload(err.status, err.code, err.message, secrets, err.details);
  }

  if (err instanceof ZodError) {
    const issues = err.issues.slice(0, 10).map((issue) => ({
      path: issue.path.join(".") || "root",
      message: issue.message,
    }));
    const first = issues[0];
    const summary = first
      ? `Validation failed at "${first.path}": ${first.message}`
      : "Request validation failed.";
    return makePayload(400, "VALIDATION_ERROR", summary, secrets, { issues });
  }

  if (err instanceof ConfigError) {
    // Strictly ignore `err.cause` (which may carry raw JSON parse fragments).
    const status: ContentfulStatusCode =
      err.code === "HOSTED_MODE_READ_ONLY" ? 403 : err.code === "INVALID_CONFIG" ? 400 : 500;
    return makePayload(status, err.code, err.message, secrets);
  }

  if (err instanceof AssetPathError) {
    return makePayload(400, err.code, err.message, secrets);
  }

  if (err instanceof AssetValidationError) {
    const status: ContentfulStatusCode =
      err.code === "FILE_TOO_LARGE" ? 413 : err.code === "ASSET_NOT_FOUND" ? 404 : 400;
    return makePayload(status, err.code, err.message, secrets);
  }

  if (err instanceof Base64PayloadRejectedError) {
    return makePayload(400, err.code, err.message, secrets);
  }

  if (err instanceof DuplicateIdempotencyKeyError) {
    return makePayload(409, err.code, err.message, secrets);
  }

  if (err instanceof StorageError) {
    const status: ContentfulStatusCode =
      err.code === "VALIDATION_ERROR" || err.code === "INVALID_CURSOR"
        ? 400
        : err.code === "STORAGE_CLOSED"
          ? 503
          : 500;
    return makePayload(status, err.code, err.message, secrets);
  }

  if (err instanceof SsrfBlockedError) {
    const status: ContentfulStatusCode =
      err.code === "RESPONSE_TOO_LARGE"
        ? 413
        : err.code === "DNS_RESOLUTION_FAILED" || err.code === "TOO_MANY_REDIRECTS"
          ? 502
          : 400;
    return makePayload(status, `SSRF_${err.code}`, err.message, secrets);
  }

  if (err instanceof LlmProviderError) {
    return makePayload(mapLlmStatus(err), err.code, err.message, secrets, {
      provider: err.provider,
      retryable: err.retryable,
    });
  }

  if (err instanceof ImageProviderUnavailableError) {
    return makePayload(503, err.code, err.message, secrets);
  }

  if (err instanceof CjkFontUnavailableError) {
    return makePayload(503, err.code, err.message, secrets);
  }

  if (err instanceof FreepostAdapterError) {
    const details: Record<string, unknown> = {};
    if (err.retryAfterSeconds !== undefined) {
      details.retryAfterSeconds = err.retryAfterSeconds;
    }
    if (err.missingScopes && err.missingScopes.length > 0) {
      details.missingScopes = err.missingScopes;
    }
    if (err.problems && err.problems.length > 0) {
      details.problems = err.problems;
    }
    return makePayload(
      mapFreepostStatus(err),
      err.errorCode,
      err.message,
      secrets,
      Object.keys(details).length > 0 ? details : undefined,
    );
  }

  if (err instanceof HTTPException) {
    const status = (
      err.status >= 400 && err.status <= 599 ? err.status : 500
    ) as ContentfulStatusCode;
    return makePayload(status, `HTTP_${status}`, err.message || "Request failed.", secrets);
  }

  if (err instanceof SyntaxError) {
    // Do not echo raw SyntaxError message (can include user/body snippets).
    return makePayload(400, "INVALID_JSON", "Request body must be valid JSON.", secrets);
  }

  if (err instanceof Error) {
    return makePayload(500, "INTERNAL_ERROR", err.message || "Internal server error.", secrets);
  }

  return makePayload(500, "INTERNAL_ERROR", "Internal server error.", secrets);
}

/**
 * Parses and validates a JSON request body cleanly without leaking V8 `SyntaxError` snippets.
 */
export async function parseJsonBody<S extends z.ZodTypeAny>(
  c: Context,
  schema: S,
): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppHttpError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  return schema.parse(raw) as z.output<S>;
}

/**
 * Parses an optional JSON request body (treats empty body as `{}`).
 */
export async function parseOptionalJsonBody<S extends z.ZodTypeAny>(
  c: Context,
  schema: S,
): Promise<z.output<S>> {
  const text = await c.req.text();
  if (text.trim().length === 0) {
    return schema.parse({}) as z.output<S>;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    throw new AppHttpError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  return schema.parse(raw) as z.output<S>;
}

export function createErrorHandler(getSecrets: () => readonly string[]) {
  return (err: Error, c: Context): Response => {
    const mapped = mapErrorToHttpPayload(err, getSecrets());
    return c.json(mapped.body, mapped.status);
  };
}
