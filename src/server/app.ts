import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import {
  type AuditUrlOptions,
  type AuditVerifiableFactsOptions,
  auditUrl,
  auditVerifiableFacts,
  type CompareCompetitorsOptions,
  collectActiveSecrets,
  compareCompetitors,
  createBuiltinScraper,
  createDefaultPublisherRegistry,
  createLlmClient,
  createSatoriImageProvider,
  type FetchFreepostImpactOptions,
  type FreepostImpactFetchFn,
  fetchFreepostImpact,
  type GenerateActionPlanOptions,
  generateGeoActionPlan,
  type ImageProvider,
  type LlmClient,
  type LoadConfigOptions,
  LocalAssetStore,
  loadConfig,
  loadRuntimePlatformRules,
  openSqliteStorage,
  type ProbeAiCitationsOptions,
  type PublisherRegistry,
  probeAiCitations,
  type ResolvedConfig,
  type SafeFetcher,
  type SafeFetchLike,
  type ScraperProvider,
  type SqliteStorage,
  ssrfSafeFetch,
  toLlmRuntimeConfig,
  updateConfig,
  type WebhookSafeFetchLike,
} from "../core/index.js";
import type {
  ActionPlanRequest,
  AppMode,
  CitationProbeReport,
  CitationProbeRequest,
  CompetitorDiffReport,
  CompetitorDiffRequest,
  FreepostImpactSummary,
  GeoActionPlan,
  GeoAuditReport,
  LlmRuntimeConfig,
  SettingsResponse,
  SettingsUpdateInput,
  VerifiableFactAudit,
  VerifiableFactAuditRequest,
} from "../shared/index.js";
import { AppHttpError, createErrorHandler } from "./middleware/error-handler.js";
import {
  createAuthAndCsrfMiddleware,
  createBodyLimitMiddleware,
  createCorsMiddleware,
  createHostValidationMiddleware,
  createRateLimitMiddleware,
  createSecurityHeadersMiddleware,
  parseCsvEnvList,
} from "./middleware/security.js";
import { createArticlesRoutes } from "./routes/articles.js";
import { createAssetsRoutes } from "./routes/assets.js";
import { createAuditRoutes } from "./routes/audit.js";
import { createBrandsRoutes } from "./routes/brands.js";
import { createCardsRoutes } from "./routes/cards.js";
import { createCrawlRoutes } from "./routes/crawl.js";
import { createDiagnosticsRoutes } from "./routes/diagnostics.js";
import { createHealthRoutes } from "./routes/health.js";
import { createHistoryRoutes } from "./routes/history.js";
import { createImpactRoutes } from "./routes/impact.js";
import { createLintRoutes } from "./routes/lint.js";
import { createPublishersRoutes } from "./routes/publishers.js";
import { createRepurposeRoutes } from "./routes/repurpose.js";
import { createSettingsRoutes } from "./routes/settings.js";

export const APP_VERSION = "0.1.0";

export interface ServerAppDeps {
  storage?: SqliteStorage;
  assetStore?: LocalAssetStore;
  config?: ResolvedConfig;
  configOptions?: LoadConfigOptions;
  llmClientFactory?: (config: LlmRuntimeConfig) => LlmClient;
  scraper?: ScraperProvider;
  auditor?: (url: string, opts?: AuditUrlOptions) => Promise<GeoAuditReport>;
  diagnosticFetcher?: SafeFetcher;
  factAuditor?: (
    input: VerifiableFactAuditRequest,
    opts?: AuditVerifiableFactsOptions,
  ) => Promise<VerifiableFactAudit>;
  competitorComparator?: (
    input: CompetitorDiffRequest,
    opts?: CompareCompetitorsOptions,
  ) => Promise<CompetitorDiffReport>;
  citationProber?: (
    llm: LlmClient,
    input: CitationProbeRequest,
    opts?: ProbeAiCitationsOptions,
  ) => Promise<CitationProbeReport>;
  actionPlanGenerator?: (
    input: ActionPlanRequest,
    opts?: GenerateActionPlanOptions,
  ) => Promise<GeoActionPlan>;
  imageProvider?: ImageProvider;
  publishers?: PublisherRegistry;
  freepostFetch?: SafeFetchLike;
  freepostImpactFetch?: FreepostImpactFetchFn;
  freepostImpactFetcher?: (opts?: FetchFreepostImpactOptions) => Promise<FreepostImpactSummary>;
  webhookSafeFetch?: WebhookSafeFetchLike;
  mode?: AppMode;
  dataDir?: string;
  configPath?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  host?: string;
  corsOrigins?: string[];
  allowedHosts?: string[];
  webDistDir?: string;
  accessToken?: string;
  csrfToken?: string;
  version?: string;
  rateLimit?: {
    windowMs?: number;
    maxRequests?: number;
  };
  skipRuntimeRules?: boolean;
}

export interface ServerRuntimeContext {
  readonly mode: AppMode;
  readonly version: string;
  readonly csrfToken: string;
  readonly hasCustomLlmFactory: boolean;
  readonly storage: SqliteStorage;
  readonly assetStore: LocalAssetStore;
  readonly scraper: ScraperProvider;
  readonly auditor: (url: string, opts?: AuditUrlOptions) => Promise<GeoAuditReport>;
  readonly factAuditor: (
    input: VerifiableFactAuditRequest,
    opts?: AuditVerifiableFactsOptions,
  ) => Promise<VerifiableFactAudit>;
  readonly competitorComparator: (
    input: CompetitorDiffRequest,
    opts?: CompareCompetitorsOptions,
  ) => Promise<CompetitorDiffReport>;
  readonly citationProber: (
    llm: LlmClient,
    input: CitationProbeRequest,
    opts?: ProbeAiCitationsOptions,
  ) => Promise<CitationProbeReport>;
  readonly actionPlanGenerator: (
    input: ActionPlanRequest,
    opts?: GenerateActionPlanOptions,
  ) => Promise<GeoActionPlan>;
  readonly fetchFreepostImpact: (
    opts?: FetchFreepostImpactOptions,
  ) => Promise<FreepostImpactSummary>;
  readonly imageProvider: ImageProvider;
  getConfig(): ResolvedConfig;
  getActiveSecrets(): string[];
  getPublishers(): PublisherRegistry;
  tryCreateLlmClient(): LlmClient | null;
  requireLlmClient(): LlmClient;
  updateSettings(patch: SettingsUpdateInput): Promise<SettingsResponse>;
}

export interface ServerAppInstance {
  app: Hono;
  csrfToken: string;
  close: () => Promise<void>;
}

const STATIC_MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

function getMimeTypeForStaticFile(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return STATIC_MIME_TYPES[ext] ?? "application/octet-stream";
}

async function fileIsReadableRegularFile(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

function registerStaticWebRoutes(app: Hono, webDistDir: string): void {
  const resolvedRoot = path.resolve(webDistDir);
  const rootPrefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  const indexHtmlPath = path.join(resolvedRoot, "index.html");

  app.on(["GET", "HEAD"], "*", async (c) => {
    if (c.req.path === "/api" || c.req.path.startsWith("/api/")) {
      return c.json(
        {
          error: {
            code: "NOT_FOUND",
            message: "API endpoint not found.",
          },
        },
        404,
      );
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(c.req.path);
    } catch {
      return c.text("Bad Request", 400);
    }

    if (decodedPath.includes("\0") || decodedPath.includes("\\")) {
      return c.text("Bad Request", 400);
    }

    const relativePath = decodedPath.replace(/^\/+/, "");
    const candidatePath = relativePath ? path.resolve(resolvedRoot, relativePath) : indexHtmlPath;

    // Enforce strict containment inside `webDistDir`.
    if (candidatePath !== resolvedRoot && !candidatePath.startsWith(rootPrefix)) {
      return c.text("Forbidden", 403);
    }

    if (await fileIsReadableRegularFile(candidatePath)) {
      const content = await fs.readFile(candidatePath);
      const mimeType = getMimeTypeForStaticFile(candidatePath);
      const isHashedAsset =
        decodedPath.startsWith("/assets/") && path.extname(candidatePath).toLowerCase() !== ".html";
      const headers: Record<string, string> = {
        "Content-Type": mimeType,
        "Content-Length": String(content.byteLength),
        "Cache-Control": isHashedAsset ? "public, max-age=31536000, immutable" : "no-cache",
      };
      return new Response(c.req.method === "HEAD" ? null : new Uint8Array(content), {
        status: 200,
        headers,
      });
    }

    // Do not serve SPA fallback for missing Vite asset bundles.
    if (decodedPath.startsWith("/assets/")) {
      return c.text("Not Found", 404);
    }

    // SPA fallback to index.html for client-side routes.
    if (await fileIsReadableRegularFile(indexHtmlPath)) {
      const html = await fs.readFile(indexHtmlPath);
      return new Response(c.req.method === "HEAD" ? null : new Uint8Array(html), {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Length": String(html.byteLength),
          "Cache-Control": "no-cache",
        },
      });
    }

    return c.text("Not Found", 404);
  });
}

export async function createServerApp(deps: ServerAppDeps = {}): Promise<ServerAppInstance> {
  const effectiveEnv: NodeJS.ProcessEnv = {
    ...(deps.env ?? process.env),
    ...(deps.mode ? { OPEN_GEO_MODE: deps.mode } : {}),
  };

  const basePathOpts = {
    homeDir: deps.homeDir ?? deps.configOptions?.homeDir,
    env: effectiveEnv,
    configPath: deps.configPath ?? deps.configOptions?.configPath,
    dataDir: deps.dataDir ?? deps.configOptions?.dataDir,
  };

  const loadEffectiveConfig = async (): Promise<ResolvedConfig> => {
    const loaded = await loadConfig({
      ...deps.configOptions,
      ...basePathOpts,
      overrides: {
        ...deps.configOptions?.overrides,
        ...(deps.host ? { host: deps.host } : {}),
        ...(deps.dataDir ? { dataDir: deps.dataDir } : {}),
        ...(deps.configPath ? { configPath: deps.configPath } : {}),
      },
    });
    if (deps.mode) {
      return {
        ...loaded,
        mode: deps.mode,
        writable: deps.mode === "local",
      };
    }
    return loaded;
  };

  let currentConfig: ResolvedConfig = deps.config
    ? {
        ...deps.config,
        ...(deps.mode ? { mode: deps.mode, writable: deps.mode === "local" } : {}),
        ...(deps.host ? { host: deps.host } : {}),
        ...(deps.dataDir ? { dataDir: deps.dataDir } : {}),
      }
    : await loadEffectiveConfig();

  const mode: AppMode = deps.mode ?? currentConfig.mode;
  const bindHost = deps.host ?? currentConfig.host;
  const version = deps.version ?? APP_VERSION;

  if (!deps.skipRuntimeRules) {
    await loadRuntimePlatformRules({
      homeDir: basePathOpts.homeDir,
      env: effectiveEnv,
    });
  }

  const ownsStorage = !deps.storage;
  const storage = deps.storage ?? (await openSqliteStorage({ dbPath: currentConfig.databasePath }));
  const assetStore =
    deps.assetStore ?? new LocalAssetStore({ storage, assetsDir: currentConfig.assetsDir });

  const scraper = deps.scraper ?? createBuiltinScraper();
  const auditor = deps.auditor ?? auditUrl;
  const factAuditor =
    deps.factAuditor ??
    ((input: VerifiableFactAuditRequest, opts?: AuditVerifiableFactsOptions) =>
      auditVerifiableFacts(input, {
        ...(deps.diagnosticFetcher ? { fetcher: deps.diagnosticFetcher } : {}),
        ...opts,
      }));
  const competitorComparator =
    deps.competitorComparator ??
    ((input: CompetitorDiffRequest, opts?: CompareCompetitorsOptions) =>
      compareCompetitors(input, {
        ...(deps.diagnosticFetcher ? { fetcher: deps.diagnosticFetcher } : {}),
        ...opts,
      }));
  const citationProber = deps.citationProber ?? probeAiCitations;
  const actionPlanGenerator = deps.actionPlanGenerator ?? generateGeoActionPlan;
  const freepostImpactFetchFn = deps.freepostImpactFetch ?? deps.freepostFetch;
  const fetchFreepostImpactBound =
    deps.freepostImpactFetcher ??
    ((opts?: FetchFreepostImpactOptions) =>
      fetchFreepostImpact({
        ...(freepostImpactFetchFn ? { fetchFn: freepostImpactFetchFn } : {}),
        ...opts,
      }));
  const imageProvider = deps.imageProvider ?? createSatoriImageProvider();

  const buildPublishersFromConfig = (cfg: ResolvedConfig): PublisherRegistry => {
    const webhookSource: "config" | "env" | "none" = !cfg.publishers.webhook.url
      ? "none"
      : cfg.publishers.webhook.secret.source !== "none"
        ? cfg.publishers.webhook.secret.source
        : effectiveEnv.OPEN_GEO_WEBHOOK_URL?.trim() === cfg.publishers.webhook.url
          ? "env"
          : "config";

    return createDefaultPublisherRegistry({
      mediaCache: storage.asMediaCache(),
      assetReader: assetStore.asAssetReader(),
      webhookSafeFetch: deps.webhookSafeFetch ?? ssrfSafeFetch,
      safeFetch: deps.freepostFetch,
      freepost: {
        apiKey: cfg.publishers.freepost.apiKey.value,
        baseUrl: cfg.publishers.freepost.baseUrl,
        configSource: cfg.publishers.freepost.apiKey.source,
      },
      webhook: {
        webhookUrl: cfg.publishers.webhook.url,
        webhookSecret: cfg.publishers.webhook.secret.value,
        configSource: webhookSource,
        allowLocalhost: mode === "local",
      },
    });
  };

  let publishers: PublisherRegistry = deps.publishers ?? buildPublishersFromConfig(currentConfig);

  const csrfToken = deps.csrfToken ?? randomBytes(32).toString("hex");
  const accessToken =
    deps.accessToken?.trim() ||
    effectiveEnv.APP_ACCESS_TOKEN?.trim() ||
    effectiveEnv.OPEN_GEO_ACCESS_TOKEN?.trim() ||
    currentConfig.accessToken;

  const allowedHosts = [
    ...(deps.allowedHosts ?? []),
    ...parseCsvEnvList(effectiveEnv.OPEN_GEO_ALLOWED_HOSTS),
  ];
  const corsOrigins = [
    ...(deps.corsOrigins ?? []),
    ...parseCsvEnvList(effectiveEnv.OPEN_GEO_CORS_ORIGINS),
  ];

  const hasCustomLlmFactory = Boolean(deps.llmClientFactory);

  const ctx: ServerRuntimeContext = {
    mode,
    version,
    csrfToken,
    hasCustomLlmFactory,
    storage,
    assetStore,
    scraper,
    auditor,
    factAuditor,
    competitorComparator,
    citationProber,
    actionPlanGenerator,
    fetchFreepostImpact: fetchFreepostImpactBound,
    imageProvider,
    getConfig: () => currentConfig,
    getActiveSecrets: () => {
      const secrets = collectActiveSecrets(currentConfig);
      if (accessToken) {
        secrets.push(accessToken);
      }
      if (csrfToken) {
        secrets.push(csrfToken);
      }
      return secrets;
    },
    getPublishers: () => publishers,
    tryCreateLlmClient: () => {
      const runtimeConfig = toLlmRuntimeConfig(currentConfig);
      if (runtimeConfig) {
        return (deps.llmClientFactory ?? createLlmClient)(runtimeConfig);
      }
      if (deps.llmClientFactory) {
        return deps.llmClientFactory({
          provider: currentConfig.llm.provider,
          model: currentConfig.llm.model,
          apiKey: currentConfig.llm.apiKey.value,
          baseURL: currentConfig.llm.baseURL,
          temperature: currentConfig.llm.temperature,
        });
      }
      return null;
    },
    requireLlmClient: () => {
      const client = ctx.tryCreateLlmClient();
      if (!client) {
        throw new AppHttpError(
          400,
          "LLM_NOT_CONFIGURED",
          "No LLM provider API key is configured. Open Settings to configure an API key or switch to Ollama.",
        );
      }
      return client;
    },
    updateSettings: async (patch: SettingsUpdateInput): Promise<SettingsResponse> => {
      const response = await updateConfig(patch, basePathOpts);
      currentConfig = await loadEffectiveConfig();
      if (!deps.publishers) {
        publishers = buildPublishersFromConfig(currentConfig);
      }
      return response;
    },
  };

  const app = new Hono();

  app.onError(createErrorHandler(() => ctx.getActiveSecrets()));

  // Global security headers & Anti-DNS-Rebinding Host check
  app.use("*", createSecurityHeadersMiddleware());
  app.use(
    "*",
    createHostValidationMiddleware({
      mode,
      bindHost,
      allowedHosts,
    }),
  );

  // API middleware stack
  app.use("/api/*", createCorsMiddleware(corsOrigins));
  app.use(
    "/api/*",
    createRateLimitMiddleware({
      mode,
      windowMs: deps.rateLimit?.windowMs,
      maxRequests: deps.rateLimit?.maxRequests,
    }),
  );
  app.use(
    "/api/*",
    createAuthAndCsrfMiddleware({
      mode,
      csrfToken,
      accessToken,
    }),
  );
  app.use("/api/*", createBodyLimitMiddleware());

  // API routes
  app.route("/api/health", createHealthRoutes(ctx));
  app.route("/api/audit", createAuditRoutes(ctx));
  app.route("/api/crawl", createCrawlRoutes(ctx));
  app.route("/api/brands", createBrandsRoutes(ctx));
  app.route("/api/articles", createArticlesRoutes(ctx));
  app.route("/api/repurpose", createRepurposeRoutes(ctx));
  app.route("/api/lint", createLintRoutes());
  app.route("/api/cards", createCardsRoutes(ctx));
  app.route("/api/assets", createAssetsRoutes(ctx));
  app.route("/api/history", createHistoryRoutes(ctx));
  app.route("/api/publishers", createPublishersRoutes(ctx));
  app.route("/api/settings", createSettingsRoutes(ctx));
  app.route("/api/diagnostics", createDiagnosticsRoutes(ctx));
  app.route("/api/impact", createImpactRoutes(ctx));

  // Explicit 404 for unknown `/api/*` paths (never fall through to SPA HTML).
  app.all("/api/*", (c) =>
    c.json(
      {
        error: {
          code: "NOT_FOUND",
          message: "API endpoint not found.",
        },
      },
      404,
    ),
  );

  // Serve static built frontend + SPA fallback when `webDistDir/index.html` exists.
  if (deps.webDistDir) {
    const hasIndex = await fileIsReadableRegularFile(path.join(deps.webDistDir, "index.html"));
    if (hasIndex) {
      registerStaticWebRoutes(app, deps.webDistDir);
    }
  }

  app.notFound((c) => {
    if (c.req.path === "/api" || c.req.path.startsWith("/api/")) {
      return c.json(
        {
          error: {
            code: "NOT_FOUND",
            message: "API endpoint not found.",
          },
        },
        404,
      );
    }
    return c.text("Not Found", 404);
  });

  const close = async (): Promise<void> => {
    if (ownsStorage && !storage.isClosed) {
      storage.close();
    }
  };

  return {
    app,
    csrfToken,
    close,
  };
}
