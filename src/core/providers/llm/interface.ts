import type { z } from "zod";
import type { LlmProviderId, LlmRuntimeConfig } from "../../../shared/index.js";

export type { LlmProviderId, LlmRuntimeConfig };

export interface LlmTokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface LlmGroundedSource {
  url: string;
  title?: string;
}

export interface LlmGenerateTextOptions {
  system: string;
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  grounding?: boolean;
  signal?: AbortSignal;
}

export interface LlmGenerateTextResult {
  text: string;
  usage?: LlmTokenUsage;
  sources?: LlmGroundedSource[];
  usedWebSearch?: boolean;
}

export interface LlmGenerateObjectOptions<T> {
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  schemaName?: string;
  schemaDescription?: string;
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

export interface LlmStreamTextOptions {
  system: string;
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

export interface LlmClient {
  readonly provider: LlmProviderId;
  readonly model: string;
  generateText(opts: LlmGenerateTextOptions): Promise<LlmGenerateTextResult>;
  generateObject<T>(opts: LlmGenerateObjectOptions<T>): Promise<T>;
  streamText(opts: LlmStreamTextOptions): AsyncIterable<string>;
}

export type LlmErrorCode =
  | "LLM_CONFIG_INVALID"
  | "LLM_UNAUTHORIZED"
  | "LLM_RATE_LIMITED"
  | "LLM_TIMEOUT"
  | "LLM_INVALID_OUTPUT"
  | "LLM_PROVIDER_ERROR";

export class LlmProviderError extends Error {
  readonly code: LlmErrorCode;
  readonly provider: LlmProviderId;
  readonly statusCode?: number;
  readonly retryable: boolean;

  constructor(opts: {
    code: LlmErrorCode;
    provider: LlmProviderId;
    message: string;
    statusCode?: number;
    retryable?: boolean;
  }) {
    super(opts.message);
    this.name = "LlmProviderError";
    this.code = opts.code;
    this.provider = opts.provider;
    this.statusCode = opts.statusCode;
    this.retryable = opts.retryable ?? false;
  }
}

const SECRET_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi, replacement: "Bearer [REDACTED]" },
  { pattern: /\bsk-[A-Za-z0-9_-]{8,}\b/g, replacement: "[REDACTED_KEY]" },
  { pattern: /\bsk-ant-[A-Za-z0-9_-]{8,}\b/g, replacement: "[REDACTED_KEY]" },
  { pattern: /\bsk-or-[A-Za-z0-9_-]{8,}\b/g, replacement: "[REDACTED_KEY]" },
  { pattern: /\bAIza[A-Za-z0-9_-]{16,}\b/g, replacement: "[REDACTED_KEY]" },
  { pattern: /\bfp_[A-Za-z0-9_-]{8,}\b/g, replacement: "[REDACTED_KEY]" },
  {
    pattern: /\b(x-api-key|x-goog-api-key|authorization)\s*[:=]\s*[^\s,;}"']+/gi,
    replacement: "$1: [REDACTED]",
  },
];

export function redactSecrets(input: string, secrets?: readonly (string | undefined)[]): string {
  let output = input;
  if (secrets) {
    for (const secret of secrets) {
      if (secret && secret.trim().length >= 4) {
        output = output.split(secret).join("[REDACTED]");
      }
    }
  }
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

interface ErrorLike {
  name?: unknown;
  message?: unknown;
  statusCode?: unknown;
  status?: unknown;
  code?: unknown;
}

function readNumericStatus(err: ErrorLike): number | undefined {
  if (typeof err.statusCode === "number" && Number.isFinite(err.statusCode)) {
    return err.statusCode;
  }
  if (typeof err.status === "number" && Number.isFinite(err.status)) {
    return err.status;
  }
  return undefined;
}

/**
 * Converts any raw SDK or transport error into a sanitized LlmProviderError
 * without retaining raw headers, request bodies, or API keys.
 */
export function sanitizeLlmError(
  error: unknown,
  provider: LlmProviderId,
  secrets?: readonly (string | undefined)[],
): LlmProviderError {
  if (error instanceof LlmProviderError) {
    return new LlmProviderError({
      code: error.code,
      provider: error.provider,
      message: redactSecrets(error.message, secrets),
      statusCode: error.statusCode,
      retryable: error.retryable,
    });
  }

  const errObj: ErrorLike = typeof error === "object" && error !== null ? (error as ErrorLike) : {};
  const rawName = typeof errObj.name === "string" ? errObj.name : "";
  const rawMessage =
    typeof errObj.message === "string"
      ? errObj.message
      : typeof error === "string"
        ? error
        : "LLM provider request failed.";

  const statusCode = readNumericStatus(errObj);
  const cleanMessage = redactSecrets(rawMessage.replace(/\s+/g, " ").trim(), secrets).slice(0, 400);

  if (
    rawName === "AbortError" ||
    rawName === "TimeoutError" ||
    /\b(aborted|timed?\s*out|etimedout)\b/i.test(cleanMessage)
  ) {
    return new LlmProviderError({
      code: "LLM_TIMEOUT",
      provider,
      statusCode,
      retryable: true,
      message: `LLM request timed out (${provider}): ${cleanMessage || "Request aborted"}`,
    });
  }

  if (statusCode === 401 || statusCode === 403) {
    return new LlmProviderError({
      code: "LLM_UNAUTHORIZED",
      provider,
      statusCode,
      retryable: false,
      message: `LLM authentication failed (${provider}, HTTP ${statusCode}). Check your API key and model permissions.`,
    });
  }

  if (statusCode === 429) {
    return new LlmProviderError({
      code: "LLM_RATE_LIMITED",
      provider,
      statusCode,
      retryable: true,
      message: `LLM rate limit exceeded (${provider}, HTTP 429). Please retry shortly.`,
    });
  }

  if (
    rawName.includes("NoObjectGenerated") ||
    rawName.includes("JSONParse") ||
    rawName.includes("TypeValidation") ||
    rawName === "ZodError"
  ) {
    return new LlmProviderError({
      code: "LLM_INVALID_OUTPUT",
      provider,
      statusCode,
      retryable: true,
      message: `LLM returned invalid structured output (${provider}): ${cleanMessage}`,
    });
  }

  const retryable =
    statusCode !== undefined
      ? statusCode >= 500 || statusCode === 408
      : /\b(econnreset|econnrefused|enotfound|fetch failed|network)\b/i.test(cleanMessage);

  return new LlmProviderError({
    code: "LLM_PROVIDER_ERROR",
    provider,
    statusCode,
    retryable,
    message: cleanMessage || `LLM provider error (${provider}).`,
  });
}
