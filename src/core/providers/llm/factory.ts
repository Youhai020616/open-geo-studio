import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { generateObject, generateText, type LanguageModel, streamText, type ToolSet } from "ai";
import { LlmRuntimeConfigSchema } from "../../../shared/index.js";
import {
  type LlmClient,
  type LlmGenerateObjectOptions,
  type LlmGenerateTextOptions,
  type LlmGenerateTextResult,
  type LlmGroundedSource,
  LlmProviderError,
  type LlmProviderId,
  type LlmRuntimeConfig,
  type LlmStreamTextOptions,
  sanitizeLlmError,
} from "./interface.js";

export const OPENROUTER_DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";
export const OLLAMA_DEFAULT_BASE_URL = "http://localhost:11434/v1";

export interface LlmProviderPreset {
  id: LlmProviderId;
  label: string;
  defaultModel: string;
  defaultBaseURL?: string;
  requiresApiKey: boolean;
  requiresBaseURL: boolean;
}

export const LLM_PROVIDER_PRESETS: Readonly<Record<LlmProviderId, LlmProviderPreset>> = {
  openai: {
    id: "openai",
    label: "OpenAI",
    defaultModel: "gpt-4o-mini",
    requiresApiKey: true,
    requiresBaseURL: false,
  },
  "openai-compat": {
    id: "openai-compat",
    label: "OpenAI-Compatible (DeepSeek / Qwen / Kimi / vLLM)",
    defaultModel: "deepseek-chat",
    requiresApiKey: true,
    requiresBaseURL: true,
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    defaultModel: "openai/gpt-4o-mini",
    defaultBaseURL: OPENROUTER_DEFAULT_BASE_URL,
    requiresApiKey: true,
    requiresBaseURL: false,
  },
  ollama: {
    id: "ollama",
    label: "Ollama (Local)",
    defaultModel: "qwen2.5:14b",
    defaultBaseURL: OLLAMA_DEFAULT_BASE_URL,
    requiresApiKey: false,
    requiresBaseURL: false,
  },
  google: {
    id: "google",
    label: "Google Gemini",
    defaultModel: "gemini-2.5-flash",
    requiresApiKey: true,
    requiresBaseURL: false,
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic Claude",
    defaultModel: "claude-sonnet-4-5",
    requiresApiKey: true,
    requiresBaseURL: false,
  },
};

export function resolveLanguageModel(rawConfig: LlmRuntimeConfig): LanguageModel {
  const parsed = LlmRuntimeConfigSchema.safeParse(rawConfig);
  if (!parsed.success) {
    throw new LlmProviderError({
      code: "LLM_CONFIG_INVALID",
      provider: rawConfig.provider,
      message: `Invalid LLM configuration: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
    });
  }

  const config = parsed.data;
  const preset = LLM_PROVIDER_PRESETS[config.provider];

  if (preset.requiresApiKey && (!config.apiKey || config.apiKey.trim().length === 0)) {
    throw new LlmProviderError({
      code: "LLM_CONFIG_INVALID",
      provider: config.provider,
      message: `Provider '${config.provider}' requires an API key.`,
    });
  }

  if (preset.requiresBaseURL && (!config.baseURL || config.baseURL.trim().length === 0)) {
    throw new LlmProviderError({
      code: "LLM_CONFIG_INVALID",
      provider: config.provider,
      message: `Provider '${config.provider}' requires a baseURL (e.g. https://api.deepseek.com/v1).`,
    });
  }

  switch (config.provider) {
    case "openai": {
      const provider = createOpenAI({
        apiKey: config.apiKey,
        ...(config.baseURL ? { baseURL: config.baseURL } : {}),
      });
      return config.baseURL ? provider.chat(config.model) : provider(config.model);
    }
    case "openai-compat": {
      const provider = createOpenAI({
        apiKey: config.apiKey,
        baseURL: config.baseURL,
        name: "openai-compat",
      });
      return provider.chat(config.model);
    }
    case "openrouter": {
      const provider = createOpenAI({
        apiKey: config.apiKey,
        baseURL: config.baseURL ?? OPENROUTER_DEFAULT_BASE_URL,
        name: "openrouter",
        headers: {
          "HTTP-Referer": "https://github.com/Youhai020616/open-geo-studio",
          "X-Title": "OpenGEO Studio",
        },
      });
      return provider.chat(config.model);
    }
    case "ollama": {
      const provider = createOpenAI({
        apiKey: config.apiKey?.trim() || "ollama",
        baseURL: config.baseURL ?? OLLAMA_DEFAULT_BASE_URL,
        name: "ollama",
      });
      return provider.chat(config.model);
    }
    case "google": {
      const provider = createGoogleGenerativeAI({
        apiKey: config.apiKey,
        ...(config.baseURL ? { baseURL: config.baseURL } : {}),
      });
      return provider(config.model);
    }
    case "anthropic": {
      const provider = createAnthropic({
        apiKey: config.apiKey,
        ...(config.baseURL ? { baseURL: config.baseURL } : {}),
      });
      return provider(config.model);
    }
  }
}

export function extractJsonFromText(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error("Empty response text; expected JSON object.");
  }

  // Try direct parse first.
  try {
    return JSON.parse(trimmed);
  } catch {
    // Continue to fenced / brace extraction.
  }

  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenceMatch?.[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // Fall through to balanced brace scan.
    }
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
  }

  const firstBracket = trimmed.indexOf("[");
  const lastBracket = trimmed.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    return JSON.parse(trimmed.slice(firstBracket, lastBracket + 1));
  }

  throw new Error("Could not locate valid JSON payload in LLM output.");
}

const TRAILING_URL_PUNCT_RE = /[.,;:!?)\]}>"'`。，；：！？）】》]+$/;

function normalizeExtractedUrl(raw: string): string | null {
  const cleaned = raw.trim().replace(TRAILING_URL_PUNCT_RE, "");
  if (!/^https?:\/\//i.test(cleaned)) {
    return null;
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function addSource(map: Map<string, LlmGroundedSource>, rawUrl: unknown, rawTitle?: unknown): void {
  if (typeof rawUrl !== "string") return;
  const url = normalizeExtractedUrl(rawUrl);
  if (!url) return;
  const title =
    typeof rawTitle === "string" && rawTitle.trim().length > 0 ? rawTitle.trim() : undefined;
  const existing = map.get(url);
  if (!existing) {
    map.set(url, title ? { url, title } : { url });
  } else if (!existing.title && title) {
    map.set(url, { url, title });
  }
}

/**
 * Extracts deduplicated `http(s)` URLs from free-form text or Markdown links.
 */
export function extractInlineUrls(text: string): LlmGroundedSource[] {
  const sources = new Map<string, LlmGroundedSource>();

  // First capture Markdown links so link labels are preserved as titles.
  const mdLinkRe = /\[([^\]\n]{1,160})\]\((https?:\/\/[^\s)<>]+)\)/gi;
  for (const match of text.matchAll(mdLinkRe)) {
    const label = match[1]?.trim();
    const rawUrl = match[2];
    if (rawUrl) {
      addSource(sources, rawUrl, label);
    }
  }

  // Then capture bare inline URLs.
  const bareUrlRe = /https?:\/\/[^\s<>()"'`\u3000-\u303f\uff00-\uffef]+/gi;
  for (const match of text.matchAll(bareUrlRe)) {
    const rawUrl = match[0];
    if (rawUrl) {
      addSource(sources, rawUrl);
    }
  }

  return Array.from(sources.values());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectGoogleGroundingChunks(
  groundingMetadata: unknown,
  map: Map<string, LlmGroundedSource>,
): void {
  if (!isRecord(groundingMetadata)) return;
  const chunks = groundingMetadata.groundingChunks;
  if (!Array.isArray(chunks)) return;

  for (const chunk of chunks) {
    if (!isRecord(chunk)) continue;
    if (isRecord(chunk.web)) {
      addSource(map, chunk.web.uri, chunk.web.title);
    }
    if (isRecord(chunk.retrievedContext)) {
      addSource(map, chunk.retrievedContext.uri, chunk.retrievedContext.title);
    }
    if (isRecord(chunk.maps)) {
      addSource(map, chunk.maps.uri, chunk.maps.title);
    }
  }
}

function collectToolResultSources(
  toolResults: readonly unknown[] | undefined,
  map: Map<string, LlmGroundedSource>,
): void {
  if (!Array.isArray(toolResults)) return;

  for (const entry of toolResults) {
    if (!isRecord(entry)) continue;
    const payload = entry.output ?? entry.result;

    // Anthropic web_search_20250305 returns an array of web_search_result items.
    if (Array.isArray(payload)) {
      for (const item of payload) {
        if (!isRecord(item)) continue;
        addSource(map, item.url, item.title);
      }
      continue;
    }

    // OpenAI web_search tool result may carry `{ sources: [{ type: "url", url }] }`.
    if (isRecord(payload) && Array.isArray(payload.sources)) {
      for (const src of payload.sources) {
        if (!isRecord(src)) continue;
        addSource(map, src.url, src.title);
      }
    }
  }
}

export interface RawGroundedGenerationLike {
  text: string;
  sources?: readonly unknown[];
  providerMetadata?: unknown;
  toolResults?: readonly unknown[];
}

/**
 * Extracts real citation URLs from AI SDK `sources`, Google `groundingChunks`,
 * OpenAI/Anthropic web-search `toolResults`, and falls back to inline text URLs
 * only when the provider returned no structured sources.
 */
export function extractGroundedSources(result: RawGroundedGenerationLike): LlmGroundedSource[] {
  const providerSources = new Map<string, LlmGroundedSource>();

  if (Array.isArray(result.sources)) {
    for (const src of result.sources) {
      if (!isRecord(src)) continue;
      if (src.sourceType === "url" || typeof src.url === "string") {
        addSource(providerSources, src.url, src.title);
      }
    }
  }

  if (isRecord(result.providerMetadata) && isRecord(result.providerMetadata.google)) {
    const googleMeta = result.providerMetadata.google;
    collectGoogleGroundingChunks(googleMeta.groundingMetadata, providerSources);
    if (Array.isArray(googleMeta.groundingMetadataPerRequest)) {
      for (const meta of googleMeta.groundingMetadataPerRequest) {
        collectGoogleGroundingChunks(meta, providerSources);
      }
    }
  }

  collectToolResultSources(result.toolResults, providerSources);

  if (providerSources.size > 0) {
    return Array.from(providerSources.values());
  }

  return extractInlineUrls(result.text);
}

function shouldFallbackFromGroundingError(
  error: unknown,
  provider: LlmProviderId,
  secrets?: readonly (string | undefined)[],
): boolean {
  const sanitized = sanitizeLlmError(error, provider, secrets);
  if (
    sanitized.code === "LLM_UNAUTHORIZED" ||
    sanitized.code === "LLM_RATE_LIMITED" ||
    sanitized.code === "LLM_TIMEOUT"
  ) {
    return false;
  }
  if (sanitized.retryable) {
    return false;
  }
  return true;
}

function buildGroundedConfig(config: LlmRuntimeConfig): {
  groundedModel: LanguageModel | null;
  fallbackChatModel: LanguageModel | null;
  tools: ToolSet | null;
  staticUsedWebSearch: boolean;
} {
  switch (config.provider) {
    case "google": {
      const googleProvider = createGoogleGenerativeAI({
        apiKey: config.apiKey,
        ...(config.baseURL ? { baseURL: config.baseURL } : {}),
      });
      const googleSearchTool = googleProvider.tools?.googleSearch?.({});
      if (!googleSearchTool) {
        return {
          groundedModel: null,
          fallbackChatModel: null,
          tools: null,
          staticUsedWebSearch: false,
        };
      }
      return {
        groundedModel: googleProvider(config.model),
        fallbackChatModel: googleProvider(config.model),
        tools: { google_search: googleSearchTool } as ToolSet,
        staticUsedWebSearch: false,
      };
    }
    case "openai": {
      if (config.baseURL) {
        return {
          groundedModel: null,
          fallbackChatModel: null,
          tools: null,
          staticUsedWebSearch: false,
        };
      }
      const openaiProvider = createOpenAI({ apiKey: config.apiKey });
      const webSearchTool = openaiProvider.tools?.webSearch?.({});
      if (!webSearchTool) {
        return {
          groundedModel: null,
          fallbackChatModel: null,
          tools: null,
          staticUsedWebSearch: false,
        };
      }
      return {
        groundedModel: openaiProvider.responses(config.model),
        fallbackChatModel: openaiProvider.chat(config.model),
        tools: { web_search: webSearchTool } as ToolSet,
        staticUsedWebSearch: false,
      };
    }
    case "anthropic": {
      const anthropicProvider = createAnthropic({
        apiKey: config.apiKey,
        ...(config.baseURL ? { baseURL: config.baseURL } : {}),
      });
      const webSearchTool = anthropicProvider.tools?.webSearch_20250305?.({});
      if (!webSearchTool) {
        return {
          groundedModel: null,
          fallbackChatModel: null,
          tools: null,
          staticUsedWebSearch: false,
        };
      }
      return {
        groundedModel: anthropicProvider(config.model),
        fallbackChatModel: anthropicProvider(config.model),
        tools: { web_search: webSearchTool } as ToolSet,
        staticUsedWebSearch: false,
      };
    }
    case "openrouter": {
      const isOnlineModel = config.model.trim().toLowerCase().endsWith(":online");
      return {
        groundedModel: null,
        fallbackChatModel: null,
        tools: null,
        staticUsedWebSearch: isOnlineModel,
      };
    }
    case "openai-compat":
    case "ollama":
      return {
        groundedModel: null,
        fallbackChatModel: null,
        tools: null,
        staticUsedWebSearch: false,
      };
  }
}

export function createLlmClient(config: LlmRuntimeConfig): LlmClient {
  const model = resolveLanguageModel(config);
  const secrets = config.apiKey ? [config.apiKey] : undefined;
  const defaultTemperature = config.temperature;
  const providerId = config.provider;
  const modelName = config.model;

  return {
    provider: providerId,
    model: modelName,

    async generateText(opts: LlmGenerateTextOptions): Promise<LlmGenerateTextResult> {
      try {
        if (!opts.grounding) {
          const result = await generateText({
            model,
            system: opts.system,
            prompt: opts.prompt,
            temperature: opts.temperature ?? defaultTemperature,
            maxOutputTokens: opts.maxOutputTokens,
            abortSignal: opts.signal,
          });
          return {
            text: result.text,
            usage: result.usage
              ? {
                  inputTokens: result.usage.inputTokens,
                  outputTokens: result.usage.outputTokens,
                  totalTokens: result.usage.totalTokens,
                }
              : undefined,
          };
        }

        const grounded = buildGroundedConfig(config);

        if (grounded.groundedModel && grounded.tools) {
          try {
            const groundedResult = await generateText({
              model: grounded.groundedModel,
              system: opts.system,
              prompt: opts.prompt,
              tools: grounded.tools,
              temperature: opts.temperature ?? defaultTemperature,
              maxOutputTokens: opts.maxOutputTokens,
              abortSignal: opts.signal,
            });
            const sources = extractGroundedSources(groundedResult);
            return {
              text: groundedResult.text,
              usage: groundedResult.usage
                ? {
                    inputTokens: groundedResult.usage.inputTokens,
                    outputTokens: groundedResult.usage.outputTokens,
                    totalTokens: groundedResult.usage.totalTokens,
                  }
                : undefined,
              sources,
              usedWebSearch: true,
            };
          } catch (groundingError) {
            if (!shouldFallbackFromGroundingError(groundingError, providerId, secrets)) {
              throw groundingError;
            }
            // Fall back cleanly to standard ungrounded chat and report usedWebSearch: false honestly.
            const fallbackResult = await generateText({
              model: grounded.fallbackChatModel ?? model,
              system: opts.system,
              prompt: opts.prompt,
              temperature: opts.temperature ?? defaultTemperature,
              maxOutputTokens: opts.maxOutputTokens,
              abortSignal: opts.signal,
            });
            return {
              text: fallbackResult.text,
              usage: fallbackResult.usage
                ? {
                    inputTokens: fallbackResult.usage.inputTokens,
                    outputTokens: fallbackResult.usage.outputTokens,
                    totalTokens: fallbackResult.usage.totalTokens,
                  }
                : undefined,
              sources: extractGroundedSources(fallbackResult),
              usedWebSearch: false,
            };
          }
        }

        const ungroundedResult = await generateText({
          model,
          system: opts.system,
          prompt: opts.prompt,
          temperature: opts.temperature ?? defaultTemperature,
          maxOutputTokens: opts.maxOutputTokens,
          abortSignal: opts.signal,
        });
        return {
          text: ungroundedResult.text,
          usage: ungroundedResult.usage
            ? {
                inputTokens: ungroundedResult.usage.inputTokens,
                outputTokens: ungroundedResult.usage.outputTokens,
                totalTokens: ungroundedResult.usage.totalTokens,
              }
            : undefined,
          sources: extractGroundedSources(ungroundedResult),
          usedWebSearch: grounded.staticUsedWebSearch,
        };
      } catch (error) {
        throw sanitizeLlmError(error, providerId, secrets);
      }
    },

    async generateObject<T>(opts: LlmGenerateObjectOptions<T>): Promise<T> {
      try {
        const result = await generateObject({
          model,
          system: opts.system,
          prompt: opts.prompt,
          schema: opts.schema,
          schemaName: opts.schemaName,
          schemaDescription: opts.schemaDescription,
          temperature: opts.temperature ?? defaultTemperature,
          maxOutputTokens: opts.maxOutputTokens,
          abortSignal: opts.signal,
        });
        return result.object;
      } catch (error) {
        const sanitized = sanitizeLlmError(error, providerId, secrets);
        const allowJsonFallback =
          (providerId === "openai-compat" ||
            providerId === "ollama" ||
            providerId === "openrouter") &&
          sanitized.code === "LLM_INVALID_OUTPUT";

        if (!allowJsonFallback) {
          throw sanitized;
        }

        // Fallback for OpenAI-compatible gateways that do not support strict JSON schema mode.
        try {
          const fallback = await generateText({
            model,
            system: `${opts.system}\n\nReturn ONLY a single valid JSON object matching the requested schema. Do not wrap in commentary.`,
            prompt: opts.prompt,
            temperature: opts.temperature ?? defaultTemperature ?? 0.2,
            maxOutputTokens: opts.maxOutputTokens,
            abortSignal: opts.signal,
          });
          const rawParsed = extractJsonFromText(fallback.text);
          return opts.schema.parse(rawParsed);
        } catch (fallbackError) {
          throw sanitizeLlmError(fallbackError, providerId, secrets);
        }
      }
    },

    async *streamText(opts: LlmStreamTextOptions): AsyncIterable<string> {
      try {
        const result = streamText({
          model,
          system: opts.system,
          prompt: opts.prompt,
          temperature: opts.temperature ?? defaultTemperature,
          maxOutputTokens: opts.maxOutputTokens,
          abortSignal: opts.signal,
        });
        for await (const chunk of result.textStream) {
          if (chunk.length > 0) {
            yield chunk;
          }
        }
      } catch (error) {
        throw sanitizeLlmError(error, providerId, secrets);
      }
    },
  };
}
