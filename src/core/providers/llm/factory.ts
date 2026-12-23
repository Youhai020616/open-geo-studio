import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { generateObject, generateText, type LanguageModel, streamText } from "ai";
import { LlmRuntimeConfigSchema } from "../../../shared/index.js";
import {
  type LlmClient,
  type LlmGenerateObjectOptions,
  type LlmGenerateTextOptions,
  type LlmGenerateTextResult,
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
