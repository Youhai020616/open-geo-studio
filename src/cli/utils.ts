import { promises as fs } from "node:fs";
import path from "node:path";
import type { compareCompetitors } from "../core/audit/competitor-diff.js";
import type { auditVerifiableFacts } from "../core/audit/fact-auditor.js";
import type { AuditUrlOptions } from "../core/audit/url-auditor.js";
import type { loadConfig, loadRuntimePlatformRules } from "../core/config.js";
import { redactSecret } from "../core/config.js";
import type { generateGeoActionPlan } from "../core/engine/action-plan.js";
import type { generateGeoArticle } from "../core/engine/article-gen.js";
import type { extractBrandDna } from "../core/engine/brand-dna.js";
import type { probeAiCitations } from "../core/engine/citation-probe.js";
import type { repurposeArticle } from "../core/engine/repurpose.js";
import type { generateVisualCard } from "../core/engine/visual-card.js";
import type { fetchFreepostImpact } from "../core/impact/freepost-impact.js";
import type { createSatoriImageProvider } from "../core/providers/image/satori-renderer.js";
import type { LlmClient } from "../core/providers/llm/interface.js";
import type { FreepostAdapter, FreepostAdapterOptions } from "../core/publishers/freepost.js";
import type { ScrapeOptions, ScrapeResult } from "../core/scraper/html-scraper.js";
import {
  buildFreepostUrl,
  type GeoAuditReport,
  type LlmRuntimeConfig,
  PLATFORM_IDS,
  type PlatformId,
  PlatformIdSchema,
} from "../shared/index.js";

export const EXIT_OK = 0;
export const EXIT_THRESHOLD_FAIL = 1;
export const EXIT_INVALID_ARGS = 2;

export interface StudioServerOptions {
  host?: string;
  port?: number;
  dataDir?: string;
  open?: boolean;
}

export interface StudioServerHandle {
  url: string;
  host: string;
  port: number;
  csrfToken: string;
  close: () => Promise<void>;
}

export type StartStudioServerFn = (opts?: StudioServerOptions) => Promise<StudioServerHandle>;

export interface CliDeps {
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
  exit: (code: number) => void;
  stdin: NodeJS.ReadableStream;
  env: NodeJS.ProcessEnv;
  cwd: () => string;
  homeDir?: string;
  fetch: typeof globalThis.fetch;
  auditUrl?: (url: string, opts?: AuditUrlOptions) => Promise<GeoAuditReport>;
  auditVerifiableFacts?: typeof auditVerifiableFacts;
  compareCompetitors?: typeof compareCompetitors;
  probeAiCitations?: typeof probeAiCitations;
  generateGeoActionPlan?: typeof generateGeoActionPlan;
  fetchFreepostImpact?: typeof fetchFreepostImpact;
  scrapeUrl?: (url: string, opts?: ScrapeOptions) => Promise<ScrapeResult>;
  createLlmClient?: (config: LlmRuntimeConfig) => LlmClient;
  extractBrandDna?: typeof extractBrandDna;
  generateGeoArticle?: typeof generateGeoArticle;
  repurposeArticle?: typeof repurposeArticle;
  generateVisualCard?: typeof generateVisualCard;
  createSatoriImageProvider?: typeof createSatoriImageProvider;
  startStudioServer?: StartStudioServerFn;
  createFreepostAdapter?: (opts: FreepostAdapterOptions) => FreepostAdapter;
  loadConfig?: typeof loadConfig;
  loadRuntimePlatformRules?: typeof loadRuntimePlatformRules;
}

export interface CliRuntime {
  readonly deps: CliDeps;
  readonly env: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly isCustomExit: boolean;
  exitCode: number;
  cwd: () => string;
  writeStdout: (chunk: string) => void;
  writeStdoutLine: (line?: string) => void;
  writeJson: (value: unknown) => void;
  writeStderr: (chunk: string) => void;
  writeStderrLine: (line?: string) => void;
  setExit: (code: number) => void;
  fail: (code: number, message: string) => void;
  supportsColor: () => boolean;
}

export function createCliRuntime(overrides?: Partial<CliDeps>): CliRuntime {
  const isCustomExit = typeof overrides?.exit === "function";
  const deps: CliDeps = {
    stdout:
      overrides?.stdout ??
      ((chunk: string) => {
        process.stdout.write(chunk);
      }),
    stderr:
      overrides?.stderr ??
      ((chunk: string) => {
        process.stderr.write(chunk);
      }),
    exit:
      overrides?.exit ??
      ((code: number) => {
        process.exitCode = code;
      }),
    stdin: overrides?.stdin ?? process.stdin,
    env: overrides?.env ?? process.env,
    cwd: overrides?.cwd ?? (() => process.cwd()),
    homeDir: overrides?.homeDir,
    fetch: overrides?.fetch ?? globalThis.fetch.bind(globalThis),
    auditUrl: overrides?.auditUrl,
    auditVerifiableFacts: overrides?.auditVerifiableFacts,
    compareCompetitors: overrides?.compareCompetitors,
    probeAiCitations: overrides?.probeAiCitations,
    generateGeoActionPlan: overrides?.generateGeoActionPlan,
    fetchFreepostImpact: overrides?.fetchFreepostImpact,
    scrapeUrl: overrides?.scrapeUrl,
    createLlmClient: overrides?.createLlmClient,
    extractBrandDna: overrides?.extractBrandDna,
    generateGeoArticle: overrides?.generateGeoArticle,
    repurposeArticle: overrides?.repurposeArticle,
    generateVisualCard: overrides?.generateVisualCard,
    createSatoriImageProvider: overrides?.createSatoriImageProvider,
    startStudioServer: overrides?.startStudioServer,
    createFreepostAdapter: overrides?.createFreepostAdapter,
    loadConfig: overrides?.loadConfig,
    loadRuntimePlatformRules: overrides?.loadRuntimePlatformRules,
  };

  const runtime: CliRuntime = {
    deps,
    env: deps.env,
    homeDir: deps.homeDir,
    isCustomExit,
    exitCode: EXIT_OK,
    cwd: () => deps.cwd(),
    writeStdout: (chunk: string) => {
      deps.stdout(chunk);
    },
    writeStdoutLine: (line = "") => {
      deps.stdout(`${line}\n`);
    },
    writeJson: (value: unknown) => {
      deps.stdout(`${JSON.stringify(value, null, 2)}\n`);
    },
    writeStderr: (chunk: string) => {
      deps.stderr(chunk);
    },
    writeStderrLine: (line = "") => {
      deps.stderr(`${line}\n`);
    },
    setExit: (code: number) => {
      runtime.exitCode = code;
      deps.exit(code);
    },
    fail: (code: number, message: string) => {
      deps.stderr(`Error: ${message}\n`);
      runtime.exitCode = code;
      deps.exit(code);
    },
    supportsColor: () => {
      if (overrides?.stdout) {
        return false;
      }
      if (deps.env.NO_COLOR !== undefined && deps.env.NO_COLOR !== "") {
        return false;
      }
      if (deps.env.FORCE_COLOR === "1" || deps.env.FORCE_COLOR === "true") {
        return true;
      }
      return Boolean(process.stdout.isTTY);
    },
  };

  return runtime;
}

export interface AnsiStyle {
  bold: (text: string) => string;
  dim: (text: string) => string;
  green: (text: string) => string;
  yellow: (text: string) => string;
  red: (text: string) => string;
  cyan: (text: string) => string;
}

export function createAnsi(enabled: boolean): AnsiStyle {
  if (!enabled) {
    const id = (text: string): string => text;
    return { bold: id, dim: id, green: id, yellow: id, red: id, cyan: id };
  }
  return {
    bold: (t) => `\x1b[1m${t}\x1b[0m`,
    dim: (t) => `\x1b[2m${t}\x1b[0m`,
    green: (t) => `\x1b[32m${t}\x1b[0m`,
    yellow: (t) => `\x1b[33m${t}\x1b[0m`,
    red: (t) => `\x1b[31m${t}\x1b[0m`,
    cyan: (t) => `\x1b[36m${t}\x1b[0m`,
  };
}

export async function readStreamUtf8(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    if (typeof chunk === "string") {
      chunks.push(Buffer.from(chunk, "utf8"));
    } else if (Buffer.isBuffer(chunk)) {
      chunks.push(chunk);
    } else {
      chunks.push(Buffer.from(chunk as Uint8Array));
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

export interface TextInputResult {
  content: string;
  sourcePath?: string;
  fromStdin: boolean;
}

export async function readTextInput(
  fileArg: string | undefined,
  runtime: CliRuntime,
): Promise<TextInputResult> {
  const trimmed = fileArg?.trim();
  if (!trimmed || trimmed === "-") {
    const stdinWithTty = runtime.deps.stdin as NodeJS.ReadableStream & { isTTY?: boolean };
    if (!trimmed && stdinWithTty.isTTY) {
      throw new Error(
        "No input file provided and stdin is interactive. Pass a file path or pipe content via stdin (`-`).",
      );
    }
    const content = await readStreamUtf8(runtime.deps.stdin);
    return { content, fromStdin: true };
  }

  const resolvedPath = path.resolve(runtime.cwd(), trimmed);
  let stats: Awaited<ReturnType<typeof fs.stat>>;
  try {
    stats = await fs.stat(resolvedPath);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot read input path '${trimmed}': ${msg}`);
  }

  if (stats.isDirectory()) {
    const articlePath = path.join(resolvedPath, "article.md");
    try {
      const content = await fs.readFile(articlePath, "utf8");
      return { content, sourcePath: articlePath, fromStdin: false };
    } catch {
      throw new Error(`Input directory '${trimmed}' does not contain an 'article.md' file.`);
    }
  }

  const content = await fs.readFile(resolvedPath, "utf8");
  return { content, sourcePath: resolvedPath, fromStdin: false };
}

export function parsePlatformList(raw: string): {
  platforms: PlatformId[];
  invalid: string[];
} {
  const platforms: PlatformId[] = [];
  const invalid: string[] = [];
  const seen = new Set<PlatformId>();

  for (const part of raw.split(",")) {
    const normalized = part.trim().toLowerCase();
    if (!normalized) {
      continue;
    }
    const parsed = PlatformIdSchema.safeParse(normalized);
    if (!parsed.success) {
      invalid.push(normalized);
      continue;
    }
    if (!seen.has(parsed.data)) {
      seen.add(parsed.data);
      platforms.push(parsed.data);
    }
  }

  return { platforms, invalid };
}

export function formatValidPlatformList(): string {
  return PLATFORM_IDS.join(", ");
}

export function parseCsvList(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  const values: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const cleaned = part.trim();
    if (cleaned.length > 0 && !seen.has(cleaned)) {
      seen.add(cleaned);
      values.push(cleaned);
    }
  }
  return values;
}

export function normalizeSubreddit(raw: string): string {
  return raw
    .trim()
    .replace(/^\/?r\//i, "")
    .trim();
}

export function parseNonNegativeInt(raw: string, label: string): number | null {
  if (!/^\d+$/.test(raw.trim())) {
    return null;
  }
  const value = Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  void label;
  return value;
}

export function parsePort(raw: string): number | null {
  if (!/^\d+$/.test(raw.trim())) {
    return null;
  }
  const port = Number.parseInt(raw.trim(), 10);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    return null;
  }
  return port;
}

export function parseScoreThreshold(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return null;
  }
  const score = Number.parseFloat(trimmed);
  if (!Number.isFinite(score) || score < 0 || score > 100) {
    return null;
  }
  return score;
}

export function parseNonNegativeNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return null;
  }
  const value = Number.parseFloat(trimmed);
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }
  return value;
}

export function parseUnitInterval(raw: string): number | null {
  const value = parseNonNegativeNumber(raw);
  if (value === null || value > 1) {
    return null;
  }
  return value;
}

export function isValidIsoDate(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return false;
  }
  const parsed = new Date(`${trimmed}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(trimmed);
}

export function parseBrandTargetList(raw: string | undefined): Array<{
  name: string;
  domain?: string;
}> {
  const items = parseCsvList(raw);
  return items
    .map((entry) => {
      const eqIdx = entry.indexOf("=");
      if (eqIdx > 0 && eqIdx < entry.length - 1) {
        const name = entry.slice(0, eqIdx).trim();
        const domain = entry.slice(eqIdx + 1).trim();
        return domain ? { name, domain } : { name };
      }
      return { name: entry };
    })
    .filter((item) => item.name.length > 0);
}

export function validateHttpUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface ParsedFrontmatter {
  frontmatter: Record<string, string>;
  body: string;
  title?: string;
}

export function parseMarkdownFrontmatter(raw: string): ParsedFrontmatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) {
    return { frontmatter: {}, body: raw };
  }
  const yamlBlock = match[1] ?? "";
  const body = match[2] ?? "";
  const frontmatter: Record<string, string> = {};

  for (const line of yamlBlock.split(/\r?\n/)) {
    const kv = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim());
    if (!kv) {
      continue;
    }
    const key = kv[1]?.toLowerCase();
    let val = kv[2]?.trim() ?? "";
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key) {
      frontmatter[key] = val;
    }
  }

  const title = frontmatter.title?.trim() || undefined;
  return { frontmatter, body, title };
}

export function formatMissingFreepostKeyHint(): string {
  const signupUrl = buildFreepostUrl("/sign-up", {
    source: "open_geo_studio_cli",
    medium: "cli_hint",
    content: "missing_api_key",
  });
  return [
    "Freepost API key not configured.",
    "Push drafts to 22 Chinese & global platforms ($0 Free: 2 accounts, 30 posts/mo, unlimited API/MCP/CLI, no card):",
    `  1. Sign up: ${signupUrl}`,
    "  2. Create a Draft-Only key (accounts:read, media:write, posts:write) or run `npx freepost setup`",
    '  3. Set FREEPOST_API_KEY="fp_..." and retry.',
    "Or export locally without an account: `open-geo-studio export --format zip` / `--format markdown`.",
  ].join("\n");
}

export function formatMissingLlmKeyHint(provider: string): string {
  return [
    `LLM API key not configured for provider '${provider}'.`,
    "Configure any BYOK provider before running AI generation:",
    '  - OpenAI:           export OPENAI_API_KEY="sk-..."',
    '  - Google Gemini:    export GEMINI_API_KEY="..." (LLM_PROVIDER=google)',
    '  - Anthropic Claude: export ANTHROPIC_API_KEY="sk-ant-..." (LLM_PROVIDER=anthropic)',
    "  - DeepSeek / Qwen / Kimi: export LLM_PROVIDER=openai-compat LLM_BASE_URL=... LLM_API_KEY=... LLM_MODEL=...",
    "  - Local Ollama (no key):  export LLM_PROVIDER=ollama LLM_MODEL=qwen2.5:14b",
    "Tip: `audit`, `facts`, `compare`, `plan`, `lint`, `card`, and `export --format zip|markdown|freepost-json` work with ZERO API keys.",
  ].join("\n");
}

export function formatRedactedError(error: unknown, secrets: readonly string[] = []): string {
  const raw = error instanceof Error ? error.message : String(error);
  return redactSecret(raw, secrets);
}

export function createStubLlmClient(
  config: Pick<LlmRuntimeConfig, "provider" | "model">,
): LlmClient {
  return {
    provider: config.provider,
    model: config.model,
    generateText: async () => {
      throw new Error("Mock LLM client not configured.");
    },
    generateObject: async () => {
      throw new Error("Mock LLM client not configured.");
    },
    streamText: () => ({
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          throw new Error("Mock LLM client not configured.");
        },
      }),
    }),
  };
}
