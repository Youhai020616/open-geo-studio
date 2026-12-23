import { z } from "zod";

export const LLM_PROVIDER_IDS = [
  "openai",
  "openai-compat",
  "google",
  "anthropic",
  "openrouter",
  "ollama",
] as const;

export const LlmProviderIdSchema = z.enum(LLM_PROVIDER_IDS);
export type LlmProviderId = z.infer<typeof LlmProviderIdSchema>;

export const LlmRuntimeConfigSchema = z.object({
  provider: LlmProviderIdSchema,
  model: z.string().min(1),
  apiKey: z.string().optional(),
  baseURL: z.string().url().optional(),
  temperature: z.number().min(0).max(2).optional(),
});
export type LlmRuntimeConfig = z.infer<typeof LlmRuntimeConfigSchema>;

export const SecretSourceSchema = z.enum(["config", "env", "none"]);
export type SecretSource = z.infer<typeof SecretSourceSchema>;

export const MaskedSecretSchema = z.object({
  configured: z.boolean(),
  hint: z.string().nullable(),
  source: SecretSourceSchema,
});
export type MaskedSecret = z.infer<typeof MaskedSecretSchema>;

export const AppModeSchema = z.enum(["local", "hosted"]);
export type AppMode = z.infer<typeof AppModeSchema>;

export const SettingsResponseSchema = z.object({
  mode: AppModeSchema,
  writable: z.boolean(),
  configPath: z.string().nullable(),
  dataDir: z.string(),
  llm: z.object({
    provider: LlmProviderIdSchema,
    model: z.string(),
    baseURL: z.string().nullable(),
    temperature: z.number().min(0).max(2).nullable(),
    apiKey: MaskedSecretSchema,
  }),
  publishers: z.object({
    freepost: z.object({
      apiKey: MaskedSecretSchema,
      baseUrl: z.string(),
    }),
    webhook: z.object({
      url: z.string().nullable(),
      secret: MaskedSecretSchema,
    }),
  }),
});
export type SettingsResponse = z.infer<typeof SettingsResponseSchema>;

// Omitted (`undefined`) keeps the existing persisted value; `null` explicitly clears it.
export const SecretUpdateFieldSchema = z.union([z.string().min(1), z.null()]).optional();

export const SettingsUpdateInputSchema = z.object({
  llm: z
    .object({
      provider: LlmProviderIdSchema.optional(),
      model: z.string().min(1).optional(),
      baseURL: z.union([z.string().url(), z.null()]).optional(),
      temperature: z.union([z.number().min(0).max(2), z.null()]).optional(),
      apiKey: SecretUpdateFieldSchema,
    })
    .optional(),
  publishers: z
    .object({
      freepost: z
        .object({
          apiKey: SecretUpdateFieldSchema,
          baseUrl: z.union([z.string().url(), z.null()]).optional(),
        })
        .optional(),
      webhook: z
        .object({
          url: z.union([z.string().url(), z.null()]).optional(),
          secret: SecretUpdateFieldSchema,
        })
        .optional(),
    })
    .optional(),
});
export type SettingsUpdateInput = z.infer<typeof SettingsUpdateInputSchema>;

export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  version: z.string(),
  mode: AppModeSchema,
  capabilities: z.object({
    llmConfigured: z.boolean(),
    provider: LlmProviderIdSchema.nullable(),
    model: z.string().nullable(),
    imageProvider: z.enum(["satori", "noop"]),
    freepostConfigured: z.boolean(),
    webhookConfigured: z.boolean(),
    storage: z.literal("sqlite"),
  }),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
