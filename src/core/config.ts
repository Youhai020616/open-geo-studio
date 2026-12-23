import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  DEFAULT_RUNTIME_RULES_RELATIVE_PATH,
  parsePlatformRulesDataset,
  setPlatformRulesOverride,
} from "../shared/rules/linter.js";
import {
  type AppMode,
  type LlmProviderId,
  LlmProviderIdSchema,
  type LlmRuntimeConfig,
  type MaskedSecret,
  type SecretSource,
  type SettingsResponse,
  SettingsResponseSchema,
  type SettingsUpdateInput,
  SettingsUpdateInputSchema,
} from "../shared/schemas/settings.js";

export const DEFAULT_FREEPOST_BASE_URL = "https://freepost.io";
export const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434/v1";
export const DEFAULT_SERVER_HOST = "127.0.0.1";
export const DEFAULT_SERVER_PORT = 3001;

export const DEFAULT_LLM_MODELS: Readonly<Record<LlmProviderId, string>> = {
  openai: "gpt-4o-mini",
  "openai-compat": "gpt-4o-mini",
  google: "gemini-2.5-flash",
  anthropic: "claude-sonnet-4-20250514",
  openrouter: "openai/gpt-4o-mini",
  ollama: "qwen2.5:14b",
};

export type ConfigErrorCode = "HOSTED_MODE_READ_ONLY" | "INVALID_CONFIG" | "CONFIG_IO_ERROR";

export class ConfigError extends Error {
  readonly code: ConfigErrorCode;

  constructor(code: ConfigErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ConfigError";
    this.code = code;
  }
}

export const PersistedConfigSchema = z.object({
  version: z.literal(1).default(1),
  llm: z
    .object({
      provider: LlmProviderIdSchema.optional(),
      model: z.string().min(1).optional(),
      apiKey: z.string().min(1).optional(),
      baseURL: z.string().url().optional(),
      temperature: z.number().min(0).max(2).optional(),
    })
    .optional(),
  publishers: z
    .object({
      freepost: z
        .object({
          apiKey: z.string().min(1).optional(),
          baseUrl: z.string().url().optional(),
        })
        .optional(),
      webhook: z
        .object({
          url: z.string().url().optional(),
          secret: z.string().min(1).optional(),
        })
        .optional(),
    })
    .optional(),
});

export type PersistedConfig = z.infer<typeof PersistedConfigSchema>;

export interface ConfigPathOptions {
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  configPath?: string;
  dataDir?: string;
}

export interface ConfigOverrides {
  llm?: {
    provider?: LlmProviderId;
    model?: string;
    apiKey?: string;
    baseURL?: string;
    temperature?: number;
  };
  publishers?: {
    freepost?: {
      apiKey?: string;
      baseUrl?: string;
    };
    webhook?: {
      url?: string;
      secret?: string;
    };
  };
  host?: string;
  port?: number;
  dataDir?: string;
  configPath?: string;
}

export interface LoadConfigOptions extends ConfigPathOptions {
  overrides?: ConfigOverrides;
}

export interface ResolvedSecret {
  value: string | undefined;
  source: SecretSource;
}

export interface ResolvedConfig {
  mode: AppMode;
  writable: boolean;
  homeDir: string;
  dataDir: string;
  configPath: string | null;
  databasePath: string;
  assetsDir: string;
  rulesOverridePath: string;
  fontsCacheDir: string;
  host: string;
  port: number;
  accessToken: string | undefined;
  cjkFontPath: string | undefined;
  llm: {
    provider: LlmProviderId;
    model: string;
    baseURL: string | undefined;
    temperature: number | undefined;
    apiKey: ResolvedSecret;
  };
  publishers: {
    freepost: {
      apiKey: ResolvedSecret;
      baseUrl: string;
    };
    webhook: {
      url: string | undefined;
      secret: ResolvedSecret;
    };
  };
}

export interface RuntimeRulesLoadResult {
  loaded: boolean;
  path: string;
  platformCount?: number;
  error?: string;
}

function trimOrUndefined(value: string | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveUserHomeDir(opts?: Pick<ConfigPathOptions, "homeDir">): string {
  return opts?.homeDir ? path.resolve(opts.homeDir) : os.homedir();
}

export function expandTilde(inputPath: string, homeDir = os.homedir()): string {
  const trimmed = inputPath.trim();
  if (trimmed === "~") {
    return path.resolve(homeDir);
  }
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.resolve(homeDir, trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

/**
 * Returns the OpenGEO Studio base directory (`~/.open-geo-studio` by default,
 * or `OPEN_GEO_HOME_DIR` if explicitly configured).
 */
export function getHomeDataDir(opts?: Pick<ConfigPathOptions, "homeDir" | "env">): string {
  const env = opts?.env ?? process.env;
  const userHome = resolveUserHomeDir(opts);
  const envHome = trimOrUndefined(env.OPEN_GEO_HOME_DIR);
  if (envHome) {
    return expandTilde(envHome, userHome);
  }
  return path.join(userHome, ".open-geo-studio");
}

/**
 * Returns the data directory for SQLite and local assets
 * (`OPEN_GEO_DATA_DIR`, or `~/.open-geo-studio/data`).
 */
export function getDataDir(opts?: ConfigPathOptions): string {
  const env = opts?.env ?? process.env;
  const userHome = resolveUserHomeDir(opts);
  const explicit = trimOrUndefined(opts?.dataDir);
  if (explicit) {
    return expandTilde(explicit, userHome);
  }
  const envDataDir = trimOrUndefined(env.OPEN_GEO_DATA_DIR);
  if (envDataDir) {
    return expandTilde(envDataDir, userHome);
  }
  return path.join(getHomeDataDir(opts), "data");
}

/**
 * Returns the path to `config.json` (`OPEN_GEO_CONFIG_PATH`, or `~/.open-geo-studio/config.json`).
 */
export function getConfigPath(opts?: ConfigPathOptions): string {
  const env = opts?.env ?? process.env;
  const userHome = resolveUserHomeDir(opts);
  const explicit = trimOrUndefined(opts?.configPath);
  if (explicit) {
    return expandTilde(explicit, userHome);
  }
  const envConfigPath = trimOrUndefined(env.OPEN_GEO_CONFIG_PATH);
  if (envConfigPath) {
    return expandTilde(envConfigPath, userHome);
  }
  return path.join(getHomeDataDir(opts), "config.json");
}

/**
 * Returns the runtime platform-rules override file path
 * (`~/.open-geo-studio/rules/platform-rules-2026.json`).
 */
export function getRuntimeRulesPath(opts?: Pick<ConfigPathOptions, "homeDir" | "env">): string {
  const env = opts?.env ?? process.env;
  if (trimOrUndefined(env.OPEN_GEO_HOME_DIR)) {
    return path.join(getHomeDataDir(opts), "rules", "platform-rules-2026.json");
  }
  return path.join(resolveUserHomeDir(opts), DEFAULT_RUNTIME_RULES_RELATIVE_PATH);
}

/**
 * Returns the cached fonts directory (`~/.open-geo-studio/fonts`).
 */
export function getFontsCacheDir(opts?: Pick<ConfigPathOptions, "homeDir" | "env">): string {
  return path.join(getHomeDataDir(opts), "fonts");
}

/**
 * Returns the default SQLite database file path (`<dataDir>/open-geo-studio.db`).
 */
export function getDatabasePath(opts?: ConfigPathOptions): string {
  return path.join(getDataDir(opts), "open-geo-studio.db");
}

/**
 * Returns the local assets directory path (`<dataDir>/assets`).
 */
export function getAssetsDir(opts?: ConfigPathOptions): string {
  return path.join(getDataDir(opts), "assets");
}

export function getAppMode(env: NodeJS.ProcessEnv = process.env): AppMode {
  const raw = trimOrUndefined(env.OPEN_GEO_MODE)?.toLowerCase();
  return raw === "hosted" ? "hosted" : "local";
}

/**
 * Formats a secret into a safe masked descriptor (`{ configured: true, hint: "sk-***9f2a" }`)
 * without ever exposing the raw secret value.
 */
export function maskSecret(secret: string | null | undefined, source?: SecretSource): MaskedSecret {
  const trimmed = trimOrUndefined(secret ?? undefined);
  if (!trimmed) {
    return {
      configured: false,
      hint: null,
      source: "none",
    };
  }

  let hint: string;
  if (trimmed.length >= 10) {
    hint = `${trimmed.slice(0, 3)}***${trimmed.slice(-4)}`;
  } else if (trimmed.length >= 6) {
    hint = `***${trimmed.slice(-2)}`;
  } else {
    hint = "***";
  }

  return {
    configured: true,
    hint,
    source: source && source !== "none" ? source : "config",
  };
}

/**
 * Redacts all occurrences of any secret in `text`, including URL-encoded forms
 * for secrets containing reserved URL characters.
 */
export function redactSecret(
  text: string,
  secrets: ReadonlyArray<string | null | undefined>,
): string {
  if (!text || secrets.length === 0) {
    return text;
  }

  const candidates = new Set<string>();
  for (const item of secrets) {
    if (typeof item !== "string") {
      continue;
    }
    const trimmed = item.trim();
    if (trimmed.length === 0) {
      continue;
    }
    candidates.add(trimmed);
    if (trimmed.length >= 6) {
      const encoded = encodeURIComponent(trimmed);
      if (encoded !== trimmed) {
        candidates.add(encoded);
      }
    }
  }

  if (candidates.size === 0) {
    return text;
  }

  const ordered = [...candidates].sort((a, b) => b.length - a.length);
  let output = text;
  for (const secret of ordered) {
    output = output.replaceAll(secret, "[REDACTED]");
  }
  return output;
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

export async function readPersistedConfig(opts?: ConfigPathOptions): Promise<PersistedConfig> {
  const env = opts?.env ?? process.env;
  if (getAppMode(env) === "hosted") {
    return { version: 1 };
  }

  const configPath = getConfigPath(opts);
  let raw: string;
  try {
    raw = await fs.readFile(configPath, "utf8");
  } catch (error) {
    if (isEnoent(error)) {
      return { version: 1 };
    }
    throw new ConfigError(
      "CONFIG_IO_ERROR",
      `Failed to read configuration file at ${configPath}.`,
      { cause: error },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch (error) {
    throw new ConfigError(
      "INVALID_CONFIG",
      `Configuration file at ${configPath} contains invalid JSON.`,
      { cause: error },
    );
  }

  const result = PersistedConfigSchema.safeParse(parsedJson);
  if (!result.success) {
    throw new ConfigError(
      "INVALID_CONFIG",
      `Configuration file at ${configPath} failed schema validation: ${result.error.issues
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ")}`,
    );
  }

  return result.data;
}

/**
 * Atomically writes `config.json` with strict POSIX `0600` permissions.
 * Disabled in hosted mode (`OPEN_GEO_MODE=hosted`).
 */
export async function writePersistedConfig(
  config: PersistedConfig,
  opts?: ConfigPathOptions,
): Promise<string> {
  const env = opts?.env ?? process.env;
  if (getAppMode(env) === "hosted") {
    throw new ConfigError(
      "HOSTED_MODE_READ_ONLY",
      "Writing local config.json is disabled when OPEN_GEO_MODE=hosted.",
    );
  }

  const validated = PersistedConfigSchema.parse(config);
  const configPath = getConfigPath(opts);
  const dir = path.dirname(configPath);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });

  const serialized = `${JSON.stringify(validated, null, 2)}\n`;
  const tmpPath = `${configPath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;

  try {
    await fs.writeFile(tmpPath, serialized, { encoding: "utf8", mode: 0o600 });
    await fs.chmod(tmpPath, 0o600);
    await fs.rename(tmpPath, configPath);
    await fs.chmod(configPath, 0o600);
  } catch (error) {
    await fs.unlink(tmpPath).catch(() => undefined);
    throw new ConfigError(
      "CONFIG_IO_ERROR",
      `Failed to atomically write configuration file at ${configPath}.`,
      { cause: error },
    );
  }

  return configPath;
}

function getEnvProvider(env: NodeJS.ProcessEnv): LlmProviderId | undefined {
  const raw = trimOrUndefined(env.OPEN_GEO_LLM_PROVIDER);
  if (!raw) {
    return undefined;
  }
  const parsed = LlmProviderIdSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

function inferProviderFromEnv(env: NodeJS.ProcessEnv): LlmProviderId {
  if (trimOrUndefined(env.OPENAI_API_KEY)) {
    return "openai";
  }
  if (trimOrUndefined(env.GEMINI_API_KEY) || trimOrUndefined(env.GOOGLE_GENERATIVE_AI_API_KEY)) {
    return "google";
  }
  if (trimOrUndefined(env.ANTHROPIC_API_KEY)) {
    return "anthropic";
  }
  if (trimOrUndefined(env.OPENROUTER_API_KEY)) {
    return "openrouter";
  }
  return "openai";
}

function getEnvApiKeyForProvider(
  provider: LlmProviderId,
  env: NodeJS.ProcessEnv,
): string | undefined {
  const generic = trimOrUndefined(env.OPEN_GEO_LLM_API_KEY);
  if (generic) {
    return generic;
  }
  switch (provider) {
    case "openai":
    case "openai-compat":
      return trimOrUndefined(env.OPENAI_API_KEY);
    case "google":
      return (
        trimOrUndefined(env.GEMINI_API_KEY) ?? trimOrUndefined(env.GOOGLE_GENERATIVE_AI_API_KEY)
      );
    case "anthropic":
      return trimOrUndefined(env.ANTHROPIC_API_KEY);
    case "openrouter":
      return trimOrUndefined(env.OPENROUTER_API_KEY);
    case "ollama":
      return undefined;
  }
}

function resolveSecretValue(
  overrideVal: string | undefined,
  persistedVal: string | undefined,
  envVal: string | undefined,
): ResolvedSecret {
  const cleanedOverride = trimOrUndefined(overrideVal);
  if (cleanedOverride) {
    return { value: cleanedOverride, source: "config" };
  }
  const cleanedPersisted = trimOrUndefined(persistedVal);
  if (cleanedPersisted) {
    return { value: cleanedPersisted, source: "config" };
  }
  const cleanedEnv = trimOrUndefined(envVal);
  if (cleanedEnv) {
    return { value: cleanedEnv, source: "env" };
  }
  return { value: undefined, source: "none" };
}

function parseOptionalPort(raw: string | undefined): number | undefined {
  const trimmed = trimOrUndefined(raw);
  if (!trimmed) {
    return undefined;
  }
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    return undefined;
  }
  return num;
}

function parseOptionalTemperature(raw: string | undefined): number | undefined {
  const trimmed = trimOrUndefined(raw);
  if (!trimmed) {
    return undefined;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 2) {
    return undefined;
  }
  return num;
}

/**
 * Loads effective runtime configuration with precedence:
 * - Local mode: `explicit overrides > ~/.open-geo-studio/config.json > process.env > defaults`
 * - Hosted mode (`OPEN_GEO_MODE=hosted`): `explicit overrides > process.env > defaults`
 *   (never reads or writes `~/.open-geo-studio/config.json`).
 */
export async function loadConfig(opts?: LoadConfigOptions): Promise<ResolvedConfig> {
  const env = opts?.env ?? process.env;
  const overrides = opts?.overrides;
  const mode = getAppMode(env);
  const writable = mode === "local";

  const pathOpts: ConfigPathOptions = {
    homeDir: opts?.homeDir,
    env,
    configPath: overrides?.configPath ?? opts?.configPath,
    dataDir: overrides?.dataDir ?? opts?.dataDir,
  };

  const persisted: PersistedConfig =
    mode === "local" ? await readPersistedConfig(pathOpts) : { version: 1 };

  const homeDir = getHomeDataDir(pathOpts);
  const dataDir = getDataDir(pathOpts);
  const configPath = mode === "local" ? getConfigPath(pathOpts) : null;

  const provider: LlmProviderId =
    overrides?.llm?.provider ??
    persisted.llm?.provider ??
    getEnvProvider(env) ??
    inferProviderFromEnv(env);

  const persistedMatchesProvider =
    !overrides?.llm?.provider ||
    !persisted.llm?.provider ||
    persisted.llm.provider === overrides.llm.provider;

  const model =
    trimOrUndefined(overrides?.llm?.model) ??
    (persistedMatchesProvider ? trimOrUndefined(persisted.llm?.model) : undefined) ??
    trimOrUndefined(env.OPEN_GEO_LLM_MODEL) ??
    DEFAULT_LLM_MODELS[provider];

  const baseURL =
    trimOrUndefined(overrides?.llm?.baseURL) ??
    (persistedMatchesProvider ? trimOrUndefined(persisted.llm?.baseURL) : undefined) ??
    trimOrUndefined(env.OPEN_GEO_LLM_BASE_URL) ??
    (provider === "ollama" ? DEFAULT_OLLAMA_BASE_URL : undefined);

  const temperature =
    overrides?.llm?.temperature ??
    persisted.llm?.temperature ??
    parseOptionalTemperature(env.OPEN_GEO_LLM_TEMPERATURE);

  const llmApiKey = resolveSecretValue(
    overrides?.llm?.apiKey,
    persistedMatchesProvider ? persisted.llm?.apiKey : undefined,
    getEnvApiKeyForProvider(provider, env),
  );

  const freepostApiKey = resolveSecretValue(
    overrides?.publishers?.freepost?.apiKey,
    persisted.publishers?.freepost?.apiKey,
    trimOrUndefined(env.FREEPOST_API_KEY),
  );

  const freepostBaseUrl =
    trimOrUndefined(overrides?.publishers?.freepost?.baseUrl) ??
    trimOrUndefined(persisted.publishers?.freepost?.baseUrl) ??
    trimOrUndefined(env.FREEPOST_API_URL) ??
    trimOrUndefined(env.FREEPOST_BASE_URL) ??
    DEFAULT_FREEPOST_BASE_URL;

  const webhookUrl =
    trimOrUndefined(overrides?.publishers?.webhook?.url) ??
    trimOrUndefined(persisted.publishers?.webhook?.url) ??
    trimOrUndefined(env.OPEN_GEO_WEBHOOK_URL);

  const webhookSecret = resolveSecretValue(
    overrides?.publishers?.webhook?.secret,
    persisted.publishers?.webhook?.secret,
    trimOrUndefined(env.OPEN_GEO_WEBHOOK_SECRET),
  );

  const host =
    trimOrUndefined(overrides?.host) ?? trimOrUndefined(env.OPEN_GEO_HOST) ?? DEFAULT_SERVER_HOST;
  const port = overrides?.port ?? parseOptionalPort(env.OPEN_GEO_PORT) ?? DEFAULT_SERVER_PORT;

  return {
    mode,
    writable,
    homeDir,
    dataDir,
    configPath,
    databasePath: getDatabasePath(pathOpts),
    assetsDir: getAssetsDir(pathOpts),
    rulesOverridePath: getRuntimeRulesPath(pathOpts),
    fontsCacheDir: getFontsCacheDir(pathOpts),
    host,
    port,
    accessToken: trimOrUndefined(env.OPEN_GEO_ACCESS_TOKEN),
    cjkFontPath: trimOrUndefined(env.OPEN_GEO_CJK_FONT_PATH),
    llm: {
      provider,
      model,
      baseURL,
      temperature,
      apiKey: llmApiKey,
    },
    publishers: {
      freepost: {
        apiKey: freepostApiKey,
        baseUrl: freepostBaseUrl,
      },
      webhook: {
        url: webhookUrl,
        secret: webhookSecret,
      },
    },
  };
}

/**
 * Converts a resolved configuration into the client-safe `SettingsResponse`
 * containing ONLY masked secrets (never raw API keys).
 */
export function toSettingsResponse(config: ResolvedConfig): SettingsResponse {
  return SettingsResponseSchema.parse({
    mode: config.mode,
    writable: config.writable,
    configPath: config.configPath,
    dataDir: config.dataDir,
    llm: {
      provider: config.llm.provider,
      model: config.llm.model,
      baseURL: config.llm.baseURL ?? null,
      temperature: config.llm.temperature ?? null,
      apiKey: maskSecret(config.llm.apiKey.value, config.llm.apiKey.source),
    },
    publishers: {
      freepost: {
        apiKey: maskSecret(
          config.publishers.freepost.apiKey.value,
          config.publishers.freepost.apiKey.source,
        ),
        baseUrl: config.publishers.freepost.baseUrl,
      },
      webhook: {
        url: config.publishers.webhook.url ?? null,
        secret: maskSecret(
          config.publishers.webhook.secret.value,
          config.publishers.webhook.secret.source,
        ),
      },
    },
  });
}

export async function getSettingsResponse(opts?: LoadConfigOptions): Promise<SettingsResponse> {
  const resolved = await loadConfig(opts);
  return toSettingsResponse(resolved);
}

/**
 * Builds an `LlmRuntimeConfig` when an LLM provider is runnable
 * (either `ollama` without a key, or any provider with a configured API key).
 */
export function toLlmRuntimeConfig(config: ResolvedConfig): LlmRuntimeConfig | null {
  if (config.llm.provider !== "ollama" && !config.llm.apiKey.value) {
    return null;
  }
  return {
    provider: config.llm.provider,
    model: config.llm.model,
    apiKey: config.llm.apiKey.value,
    baseURL: config.llm.baseURL,
    temperature: config.llm.temperature,
  };
}

/**
 * Collects all active raw secret values from a `ResolvedConfig` for redaction
 * in error handlers and logs.
 */
export function collectActiveSecrets(config: ResolvedConfig): string[] {
  const secrets: string[] = [];
  if (config.llm.apiKey.value) {
    secrets.push(config.llm.apiKey.value);
  }
  if (config.publishers.freepost.apiKey.value) {
    secrets.push(config.publishers.freepost.apiKey.value);
  }
  if (config.publishers.webhook.secret.value) {
    secrets.push(config.publishers.webhook.secret.value);
  }
  if (config.accessToken) {
    secrets.push(config.accessToken);
  }
  return secrets;
}

function applyNullableField<T>(
  current: T | undefined,
  incoming: T | null | undefined,
): T | undefined {
  if (incoming === undefined) {
    return current;
  }
  if (incoming === null) {
    return undefined;
  }
  return incoming;
}

function pruneUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> | undefined {
  const entries = Object.entries(obj).filter(([, value]) => value !== undefined);
  if (entries.length === 0) {
    return undefined;
  }
  return Object.fromEntries(entries) as Partial<T>;
}

/**
 * Safely updates persisted local configuration with three-state field semantics:
 * - `undefined` (omitted): preserves existing persisted value (prevents masked-value overwrites)
 * - `null`: explicitly clears the persisted value
 * - non-empty string / value: replaces the persisted value
 *
 * Refuses writes when `OPEN_GEO_MODE=hosted`.
 */
export async function updateConfig(
  patch: SettingsUpdateInput,
  opts?: ConfigPathOptions,
): Promise<SettingsResponse> {
  const env = opts?.env ?? process.env;
  if (getAppMode(env) === "hosted") {
    throw new ConfigError(
      "HOSTED_MODE_READ_ONLY",
      "Updating configuration is disabled when OPEN_GEO_MODE=hosted.",
    );
  }

  const parsedPatch = SettingsUpdateInputSchema.parse(patch);
  const existing = await readPersistedConfig(opts);

  const nextLlm = pruneUndefined({
    provider: parsedPatch.llm?.provider ?? existing.llm?.provider,
    model: parsedPatch.llm?.model ?? existing.llm?.model,
    baseURL: applyNullableField(existing.llm?.baseURL, parsedPatch.llm?.baseURL),
    temperature: applyNullableField(existing.llm?.temperature, parsedPatch.llm?.temperature),
    apiKey: applyNullableField(existing.llm?.apiKey, parsedPatch.llm?.apiKey),
  });

  const nextFreepost = pruneUndefined({
    apiKey: applyNullableField(
      existing.publishers?.freepost?.apiKey,
      parsedPatch.publishers?.freepost?.apiKey,
    ),
    baseUrl: applyNullableField(
      existing.publishers?.freepost?.baseUrl,
      parsedPatch.publishers?.freepost?.baseUrl,
    ),
  });

  const nextWebhook = pruneUndefined({
    url: applyNullableField(
      existing.publishers?.webhook?.url,
      parsedPatch.publishers?.webhook?.url,
    ),
    secret: applyNullableField(
      existing.publishers?.webhook?.secret,
      parsedPatch.publishers?.webhook?.secret,
    ),
  });

  const nextPublishers = pruneUndefined({
    freepost: nextFreepost,
    webhook: nextWebhook,
  });

  const nextConfig: PersistedConfig = {
    version: 1,
    ...(nextLlm ? { llm: nextLlm } : {}),
    ...(nextPublishers ? { publishers: nextPublishers } : {}),
  };

  await writePersistedConfig(nextConfig, opts);
  const resolved = await loadConfig(opts);
  return toSettingsResponse(resolved);
}

/**
 * Checks `~/.open-geo-studio/rules/platform-rules-2026.json` (if present on disk)
 * and applies it via `setPlatformRulesOverride(...)` without making any network requests.
 */
export async function loadRuntimePlatformRules(
  opts?: Pick<ConfigPathOptions, "homeDir" | "env"> & { rulesPath?: string },
): Promise<RuntimeRulesLoadResult> {
  const rulesPath = opts?.rulesPath
    ? expandTilde(opts.rulesPath, resolveUserHomeDir(opts))
    : getRuntimeRulesPath(opts);

  let raw: string;
  try {
    raw = await fs.readFile(rulesPath, "utf8");
  } catch (error) {
    if (isEnoent(error)) {
      return { loaded: false, path: rulesPath };
    }
    return {
      loaded: false,
      path: rulesPath,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  try {
    const parsedJson: unknown = JSON.parse(raw);
    const dataset = parsePlatformRulesDataset(parsedJson);
    setPlatformRulesOverride(dataset);
    return {
      loaded: true,
      path: rulesPath,
      platformCount: dataset.platforms.length,
    };
  } catch (error) {
    return {
      loaded: false,
      path: rulesPath,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
