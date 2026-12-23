import { createHash, createHmac } from "node:crypto";
import type { PublishDraft, PublishErrorCode, PublishResult } from "../../shared/index.js";
import {
  isLoopbackHost,
  type PublisherAdapter,
  type PublisherAdapterCapabilities,
  type PublisherPublishOptions,
  redactSecret,
  type SsrfFetchResultLike,
  type WebhookSafeFetchLike,
} from "./interface.js";

export const WEBHOOK_ADAPTER_ID = "webhook";
export const WEBHOOK_DEFAULT_TIMEOUT_MS = 30_000;
export const WEBHOOK_SIGNATURE_HEADER = "X-OpenGEO-Signature";

export function validateWebhookUrl(rawUrl: string, allowLocalhost = true): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Webhook URL is required.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Webhook URL is not a valid URL.");
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Webhook URL must not contain embedded credentials.");
  }

  if (parsed.protocol === "https:") {
    return parsed.toString();
  }

  if (parsed.protocol === "http:" && allowLocalhost && isLoopbackHost(parsed.hostname)) {
    return parsed.toString();
  }

  if (parsed.protocol === "http:") {
    throw new Error(
      allowLocalhost
        ? "Webhook URL must use https: (http: is only permitted for localhost in development)."
        : "Webhook URL must use https:.",
    );
  }

  throw new Error(`Unsupported webhook URL protocol: ${parsed.protocol}`);
}

export function computeWebhookSignature(body: string, secret: string): string {
  const digest = createHmac("sha256", secret).update(body, "utf8").digest("hex");
  return `sha256=${digest}`;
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

function mapWebhookHttpStatus(status: number): PublishErrorCode {
  switch (status) {
    case 400:
    case 422:
      return "VALIDATION_FAILED";
    case 401:
      return "UNAUTHORIZED";
    case 402:
      return "QUOTA_EXCEEDED";
    case 403:
      return "FORBIDDEN_SCOPE";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 410:
      return "GONE";
    case 429:
      return "RATE_LIMITED";
    default:
      return "NETWORK_ERROR";
  }
}

function isSsrfFetchResult(value: Response | SsrfFetchResultLike): value is SsrfFetchResultLike {
  return typeof (value as SsrfFetchResultLike).text === "string";
}

function getNormalizedRetryAfter(response: Response | SsrfFetchResultLike): string | null {
  if (isSsrfFetchResult(response)) {
    for (const [key, val] of Object.entries(response.headers)) {
      if (key.toLowerCase() === "retry-after") {
        return val;
      }
    }
    return null;
  }
  return response.headers.get("retry-after");
}

async function readNormalizedText(response: Response | SsrfFetchResultLike): Promise<string> {
  if (isSsrfFetchResult(response)) {
    return response.text;
  }
  return response.text();
}

export interface WebhookAdapterOptions {
  webhookUrl?: string;
  webhookSecret?: string;
  configSource?: "config" | "env" | "none";
  allowLocalhost?: boolean;
  timeoutMs?: number;
  safeFetch?: WebhookSafeFetchLike;
}

export class WebhookAdapter implements PublisherAdapter {
  readonly id = WEBHOOK_ADAPTER_ID;
  readonly name = "Generic Webhook";
  readonly capabilities: PublisherAdapterCapabilities = {
    supportsMarkdown: true,
    supportsMedia: false,
    supportsValidate: false,
    supportsAccounts: false,
    supportsMultiAccount: false,
    draftOnlyDefault: true,
  };

  private readonly webhookUrl?: string;
  private readonly webhookSecret?: string;
  private readonly configSource: "config" | "env" | "none";
  private readonly allowLocalhost: boolean;
  private readonly timeoutMs: number;
  private readonly safeFetch: WebhookSafeFetchLike;

  constructor(opts?: WebhookAdapterOptions) {
    this.webhookUrl = opts?.webhookUrl?.trim() || undefined;
    this.webhookSecret = opts?.webhookSecret?.trim() || undefined;
    this.configSource = opts?.configSource ?? (this.webhookUrl ? "config" : "none");
    this.allowLocalhost = opts?.allowLocalhost ?? true;
    this.timeoutMs = opts?.timeoutMs ?? WEBHOOK_DEFAULT_TIMEOUT_MS;
    this.safeFetch = opts?.safeFetch ?? ((input, init) => fetch(input, init));
  }

  isConfigured(): boolean {
    if (!this.webhookUrl) {
      return false;
    }
    try {
      validateWebhookUrl(this.webhookUrl, this.allowLocalhost);
      return true;
    } catch {
      return false;
    }
  }

  getConfigSource(): "config" | "env" | "none" {
    return this.isConfigured() ? this.configSource : "none";
  }

  getBaseUrl(): string | undefined {
    if (!this.webhookUrl) {
      return undefined;
    }
    try {
      return validateWebhookUrl(this.webhookUrl, this.allowLocalhost);
    } catch {
      return undefined;
    }
  }

  async publish(draft: PublishDraft, opts?: PublisherPublishOptions): Promise<PublishResult> {
    const rawUrl = opts?.baseUrl ?? this.webhookUrl;
    const secret = opts?.apiKey ?? this.webhookSecret;

    if (!rawUrl) {
      return {
        ok: false,
        adapterId: this.id,
        mode: "export",
        errorCode: "VALIDATION_FAILED",
        errorMessage: "Webhook URL is not configured.",
      };
    }

    let validatedUrl: string;
    try {
      validatedUrl = validateWebhookUrl(rawUrl, this.allowLocalhost);
    } catch (error) {
      return {
        ok: false,
        adapterId: this.id,
        mode: "export",
        errorCode: "VALIDATION_FAILED",
        errorMessage: redactSecret(
          error instanceof Error ? error.message : "Invalid webhook URL.",
          [secret, rawUrl],
        ),
      };
    }

    const payload = {
      event: "draft.export",
      source: "open-geo-studio",
      timestamp: new Date().toISOString(),
      draft: {
        draftId: draft.draftId,
        historyItemId: draft.historyItemId,
        title: draft.title,
        content: draft.content,
        contentFormat: draft.contentFormat,
        platform: draft.platform,
        tags: draft.tags ?? [],
        assets: draft.assets,
        metadata: draft.metadata,
      },
    };

    const body = JSON.stringify(payload);
    const idempotencyHash = createHash("sha256")
      .update(`${validatedUrl}\0${draft.draftId}\0${draft.title ?? ""}\0${draft.content}`, "utf8")
      .digest("hex")
      .slice(0, 24);
    const idempotencyKey = `open-geo-studio-webhook-${idempotencyHash}`;

    if (opts?.dryRun) {
      return {
        ok: true,
        adapterId: this.id,
        mode: "export",
        idempotencyKey,
        externalUrl: validatedUrl,
      };
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "User-Agent": "open-geo-studio/0.1.0",
      "X-OpenGEO-Event": "draft.export",
      "X-OpenGEO-Idempotency-Key": idempotencyKey,
    };

    if (secret && secret.length > 0) {
      headers[WEBHOOK_SIGNATURE_HEADER] = computeWebhookSignature(body, secret);
    }

    try {
      const response = await this.safeFetch(validatedUrl, {
        method: "POST",
        headers,
        body,
        redirect: "error",
        maxRedirects: 0,
        timeoutMs: this.timeoutMs,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (response.status >= 300 && response.status < 400) {
        return {
          ok: false,
          adapterId: this.id,
          mode: "export",
          idempotencyKey,
          errorCode: "NETWORK_ERROR",
          errorMessage: "Webhook redirects are rejected for security.",
        };
      }

      if (response.status >= 200 && response.status < 300) {
        let externalId: string | undefined;
        try {
          const text = await readNormalizedText(response);
          if (text.trim().length > 0) {
            const parsed = JSON.parse(text) as Record<string, unknown>;
            if (typeof parsed.id === "string" && parsed.id.length > 0) {
              externalId = parsed.id;
            }
          }
        } catch {
          // Non-JSON 2xx webhook response is valid
        }

        return {
          ok: true,
          adapterId: this.id,
          mode: "export",
          idempotencyKey,
          externalId,
          externalUrl: validatedUrl,
        };
      }

      const errorCode = mapWebhookHttpStatus(response.status);
      const retryAfterSeconds =
        response.status === 429
          ? parseRetryAfterHeader(getNormalizedRetryAfter(response))
          : undefined;
      let detail = `Webhook responded with HTTP ${response.status}.`;
      try {
        const errText = (await readNormalizedText(response)).trim();
        if (errText.length > 0) {
          detail = `Webhook responded with HTTP ${response.status}: ${errText.slice(0, 300)}`;
        }
      } catch {
        // Ignore unreadable body
      }

      return {
        ok: false,
        adapterId: this.id,
        mode: "export",
        idempotencyKey,
        errorCode,
        errorMessage: redactSecret(detail, secret),
        retryAfterSeconds,
      };
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : "Webhook delivery failed.";
      return {
        ok: false,
        adapterId: this.id,
        mode: "export",
        idempotencyKey,
        errorCode: "NETWORK_ERROR",
        errorMessage: redactSecret(rawMessage, secret),
      };
    }
  }
}
