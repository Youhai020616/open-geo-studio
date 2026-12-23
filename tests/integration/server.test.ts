import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConfigError,
  type LlmClient,
  LocalAssetStore,
  openSqliteStorage,
  type SafeFetchLike,
  type ScraperProvider,
  type SqliteStorage,
} from "../../src/core/index.js";
import {
  createServerApp,
  resolveDefaultWebDistDir,
  startStudioServer,
} from "../../src/server/index.js";
import {
  ArticleBundleSchema,
  ArticleSseEventSchema,
  type GeoAuditReport,
  type HistoryListResponse,
  type SettingsResponse,
} from "../../src/shared/index.js";

// Valid 1x1 PNG (67 bytes)
const VALID_PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const SAMPLE_ARTICLE_MARKDOWN = `# Generative Engine Optimization Guide for Modern Engineering Teams

Generative Engine Optimization (GEO) helps technical products earn direct citations inside AI answer engines like ChatGPT Search, Perplexity, Claude, and DeepSeek.

## Why AI Search Engines Prioritize Structured Evidence

According to 2026 citation benchmarks, 68% of cited pages provide verifiable metrics, concise definitions, and explicit structured data within the first 120 words.

| Signal | Traditional SEO | GEO Citation Readiness |
| --- | --- | --- |
| Crawler Access | Googlebot only | GPTBot, PerplexityBot, ClaudeBot |
| Machine Index | sitemap.xml | llms.txt + JSON-LD |
| Answer Format | Long preamble | Direct summary + tables |

## Core Implementation Checklist

- Allow verified AI research crawlers in robots.txt.
- Publish a concise llms.txt directory at the root domain.
- Embed Article and FAQPage JSON-LD schemas on every guide.

## Frequently Asked Questions (FAQ)

### What is Generative Engine Optimization (GEO)?
GEO is the practice of structuring factual documentation, structured data, and crawler access so AI answer engines accurately cite your brand.

### How fast can teams audit AI crawler readiness?
A zero-key URL audit checks robots.txt, llms.txt, JSON-LD, and heading hierarchy in under 3 seconds.

### Does GEO replace traditional SEO?
No. GEO complements traditional SEO by improving extractability, citation clarity, and multi-platform corroboration.

## Next Steps

Start by auditing your primary documentation URL and shipping structured JSON-LD today.
`;

function createMockLlmClient(): LlmClient {
  return {
    provider: "openai",
    model: "gpt-4o-mini",
    async generateText() {
      return {
        text: SAMPLE_ARTICLE_MARKDOWN,
        usage: { inputTokens: 100, outputTokens: 320, totalTokens: 420 },
      };
    },
    async *streamText() {
      const midpoint = Math.floor(SAMPLE_ARTICLE_MARKDOWN.length / 2);
      yield SAMPLE_ARTICLE_MARKDOWN.slice(0, midpoint);
      yield SAMPLE_ARTICLE_MARKDOWN.slice(midpoint);
    },
    async generateObject<T>(opts: {
      schemaName?: string;
      schema: { parse(v: unknown): T };
    }): Promise<T> {
      if (opts.schemaName === "BrandDna") {
        return opts.schema.parse({
          name: "Acme Cloud",
          tagline: "Fast local-first GEO tooling",
          url: "https://acme.example",
          product: "Developer GEO Studio",
          advantages: ["Zero-key audit", "Offline 22-platform linter"],
          audience: "Developer advocates and SaaS teams",
          voice: "Clear, technical, evidence-backed",
          keywords: ["GEO", "AI Search", "llms.txt"],
          language: "en",
        });
      }
      if (opts.schemaName === "PromptFanoutSuggestions") {
        return opts.schema.parse({
          suggestions: [
            {
              prompt: "How do I audit robots.txt for GPTBot and PerplexityBot?",
              articleTitle: "Complete 6-Bot AI Crawler robots.txt Audit Guide",
              intent: "informational",
              angle: "Actionable robots.txt rules with copyable snippets",
              targetKeywords: ["robots.txt", "GPTBot", "PerplexityBot"],
              citationOpportunity: "High direct-answer snippet share",
            },
            {
              prompt: "What should go into llms.txt for a developer product?",
              articleTitle: "llms.txt Specification and Examples for SaaS Docs",
              intent: "comparative",
              angle: "Before/after comparison of citation accuracy",
              targetKeywords: ["llms.txt", "GEO"],
              citationOpportunity: "Frequently cited by Perplexity",
            },
            {
              prompt: "Best open-source GEO studio tools in 2026",
              articleTitle: "Open-Source GEO Tooling Architecture Explained",
              intent: "transactional",
              angle: "Local-first BYOK architecture comparison",
              targetKeywords: ["open-source GEO", "BYOK"],
              citationOpportunity: "Product comparison queries",
            },
          ],
        });
      }
      if (opts.schemaName === "RepurposeDraftBatch") {
        return opts.schema.parse({
          drafts: [
            {
              platform: "twitter",
              content:
                "Audited 6 AI crawlers + llms.txt + JSON-LD in 3 seconds with zero API keys. Structured facts win citations.",
              tags: ["GEO", "AISearch"],
            },
            {
              platform: "zhihu",
              title: "面向 AI 搜索的 GEO 实战清单：从 robots.txt 到 JSON-LD",
              content:
                "## 为什么 AI 搜索引擎偏好结构化证据\n\n实测表明，首段给出明确结论并补充对比表与 FAQ 的文章更容易被引用。",
              tags: ["GEO", "AI搜索"],
            },
          ],
        });
      }
      throw new Error(`Unexpected schemaName: ${opts.schemaName ?? "unknown"}`);
    },
  };
}

function createMockAuditReport(url: string): GeoAuditReport {
  return {
    url,
    finalUrl: url,
    fetchedAt: "2026-12-23T06:00:00.000Z",
    httpStatus: 200,
    score: 86,
    grade: "A",
    breakdown: {
      crawlerAccess: 25,
      llmsTxt: 15,
      jsonLd: 16,
      structure: 18,
      meta: 12,
    },
    robotsTxtUrl: `${new URL(url).origin}/robots.txt`,
    robotsTxtFound: true,
    crawlerAccess: [
      { bot: "GPTBot", status: "allowed", matchedRule: "Allow: /", userAgentSection: "*" },
      { bot: "OAI-SearchBot", status: "allowed", matchedRule: "Allow: /", userAgentSection: "*" },
      { bot: "PerplexityBot", status: "allowed", matchedRule: "Allow: /", userAgentSection: "*" },
      { bot: "ClaudeBot", status: "allowed", matchedRule: "Allow: /", userAgentSection: "*" },
      { bot: "Bytespider", status: "allowed", matchedRule: "Allow: /", userAgentSection: "*" },
      { bot: "Baiduspider", status: "allowed", matchedRule: "Allow: /", userAgentSection: "*" },
    ],
    llmsTxt: {
      present: true,
      url: `${new URL(url).origin}/llms.txt`,
      status: 200,
      sizeBytes: 512,
      hasTitle: true,
      linkCount: 4,
    },
    jsonLd: {
      present: true,
      count: 2,
      types: ["Organization", "Article"],
      validBlocks: 2,
      invalidBlocks: 0,
      hasOrganizationOrPerson: true,
      hasArticleOrFaq: true,
    },
    structure: {
      h1Count: 1,
      h2Count: 4,
      h3Count: 3,
      hasSingleH1: true,
      headingOrderValid: true,
      wordCount: 950,
      hasTables: true,
      hasLists: true,
      hasFaqPattern: true,
      imageCount: 2,
      imagesWithAlt: 2,
      semanticLandmarks: ["main", "article"],
    },
    meta: {
      title: "Acme Cloud GEO Documentation",
      titleLength: 28,
      description: "Official GEO documentation for Acme Cloud.",
      descriptionLength: 42,
      canonical: url,
      lang: "en",
      robotsMeta: "index, follow",
      openGraphComplete: true,
      twitterCardPresent: true,
    },
    fixes: [],
  };
}

function createMockScraper(): ScraperProvider {
  return {
    id: "mock-scraper",
    async scrape(url) {
      return {
        url,
        finalUrl: url,
        status: 200,
        title: "Acme Cloud",
        description: "Developer GEO Studio",
        markdown:
          "# Acme Cloud\n\nLocal-first GEO tooling for engineering teams.\n\n- Zero-key audit\n- Offline 22-platform linter",
        rawHtml:
          "<html><head><title>Acme Cloud</title></head><body><h1>Acme Cloud</h1></body></html>",
        extractedBy: "builtin",
      };
    },
  };
}

function createMockFreepostFetch(): {
  fetchMock: ReturnType<typeof vi.fn<SafeFetchLike>>;
  calls: Array<{ url: string; method: string; headers: Headers; body?: string }>;
} {
  const calls: Array<{ url: string; method: string; headers: Headers; body?: string }> = [];

  const fetchMock = vi.fn<SafeFetchLike>(async (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const bodyText = typeof init?.body === "string" ? init.body : undefined;
    calls.push({ url: input, method, headers, body: bodyText });

    if (input.endsWith("/api/v1/me")) {
      return new Response(
        JSON.stringify({
          plan: "free",
          scopes: ["accounts:read", "media:write", "posts:write"],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (input.endsWith("/api/v1/accounts")) {
      return new Response(
        JSON.stringify({
          accounts: [
            {
              id: "acc_x_1",
              platform: "twitter",
              name: "Acme X",
              handle: "@acme",
              status: "active",
              postsLeftToday: 10,
            },
          ],
          supportedPlatforms: ["twitter", "zhihu", "xiaohongshu"],
          postCreationsLeftToday: 10,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (input.endsWith("/api/v1/usage")) {
      return new Response(
        JSON.stringify({
          postsLeftToday: 10,
          postCreationsLeftToday: 10,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (input.endsWith("/api/v1/posts/validate")) {
      return new Response(
        JSON.stringify({
          valid: true,
          problems: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (input.endsWith("/api/v1/posts") && method === "POST") {
      return new Response(
        JSON.stringify({
          id: "post_draft_001",
          url: "https://freepost.io/drafts/post_draft_001",
          status: "draft",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(JSON.stringify({ error: { message: "Not Found" } }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  });

  return { fetchMock, calls };
}

interface TestHarness {
  tempDir: string;
  storage: SqliteStorage;
  assetStore: LocalAssetStore;
  closeAll: () => Promise<void>;
}

const cleanupQueue: Array<() => Promise<void>> = [];

async function createTempHarness(): Promise<TestHarness> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "open-geo-server-test-"));
  const assetsDir = path.join(tempDir, "assets");
  const storage = await openSqliteStorage({ dbPath: ":memory:" });
  const assetStore = new LocalAssetStore({ storage, assetsDir });

  const closeAll = async () => {
    if (!storage.isClosed) {
      storage.close();
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  };
  cleanupQueue.push(closeAll);

  return { tempDir, storage, assetStore, closeAll };
}

afterEach(async () => {
  while (cleanupQueue.length > 0) {
    const fn = cleanupQueue.pop();
    if (fn) {
      await fn();
    }
  }
});

describe("OpenGEO Studio Hono Server Integration", () => {
  it("exposes /api/health with capabilities + csrfToken and enforces X-OpenGEO-Token on mutating requests", async () => {
    const harness = await createTempHarness();
    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      homeDir: harness.tempDir,
      env: {},
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    const healthRes = await app.request("/api/health");
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(healthRes.headers.get("referrer-policy")).toBe("no-referrer");
    expect(healthRes.headers.get("x-frame-options")).toBe("DENY");

    const health = (await healthRes.json()) as {
      ok: boolean;
      mode: string;
      csrfToken?: string;
      capabilities: { storage: string; imageProvider: string; llmConfigured: boolean };
    };
    expect(health.ok).toBe(true);
    expect(health.mode).toBe("local");
    expect(health.csrfToken).toBe(csrfToken);
    expect(health.capabilities.storage).toBe("sqlite");
    expect(health.capabilities.imageProvider).toBe("satori");
    expect(health.capabilities.llmConfigured).toBe(false);

    // Mutating request WITHOUT X-OpenGEO-Token MUST fail with 403.
    const noCsrfRes = await app.request("/api/lint/platforms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ platform: "twitter", content: "Hello world" }),
    });
    expect(noCsrfRes.status).toBe(403);
    const noCsrfBody = (await noCsrfRes.json()) as { error: { code: string } };
    expect(noCsrfBody.error.code).toBe("CSRF_TOKEN_INVALID");

    // Mutating request with WRONG token MUST fail with 403.
    const wrongCsrfRes = await app.request("/api/lint/platforms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": "wrong-token",
      },
      body: JSON.stringify({ platform: "twitter", content: "Hello world" }),
    });
    expect(wrongCsrfRes.status).toBe(403);

    // Mutating request with valid token succeeds.
    const okRes = await app.request("/api/lint/platforms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({ platform: "twitter", content: "Hello OpenGEO Studio!" }),
    });
    expect(okRes.status).toBe(200);
  });

  it("handles /api/assets multipart PNG upload, sandboxed binary GET, rejects SVG 400, and DELETE", async () => {
    const harness = await createTempHarness();
    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      homeDir: harness.tempDir,
      env: {},
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    // 1. Upload valid PNG via multipart/form-data
    const uploadForm = new FormData();
    uploadForm.set("file", new File([VALID_PNG_BUFFER], "hero.png", { type: "image/png" }));
    uploadForm.set("name", "Brand Hero");
    uploadForm.set("tags", "hero, brand");

    const uploadRes = await app.request("/api/assets", {
      method: "POST",
      headers: { "X-OpenGEO-Token": csrfToken },
      body: uploadForm,
    });
    expect(uploadRes.status).toBe(201);
    const uploaded = (await uploadRes.json()) as {
      asset: {
        id: string;
        name: string;
        url: string;
        mimeType: string;
        width: number;
        height: number;
        tags: string[];
        diskPath?: string;
      };
    };
    expect(uploaded.asset.id).toBeTruthy();
    expect(uploaded.asset.mimeType).toBe("image/png");
    expect(uploaded.asset.width).toBe(1);
    expect(uploaded.asset.height).toBe(1);
    expect(uploaded.asset.tags).toEqual(["hero", "brand"]);
    expect(uploaded.asset.diskPath).toBeUndefined();

    // 2. List assets
    const listRes = await app.request("/api/assets?tag=hero");
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { assets: Array<{ id: string }>; total: number };
    expect(listBody.total).toBe(1);
    expect(listBody.assets[0]?.id).toBe(uploaded.asset.id);

    // 3. Fetch binary asset and verify nosniff + sandbox CSP headers
    const binRes = await app.request(`/api/assets/${uploaded.asset.id}`);
    expect(binRes.status).toBe(200);
    expect(binRes.headers.get("content-type")).toBe("image/png");
    expect(binRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(binRes.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(binRes.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    const returnedBytes = Buffer.from(await binRes.arrayBuffer());
    expect(returnedBytes.equals(VALID_PNG_BUFFER)).toBe(true);

    // 4. Reject SVG upload with 400
    const svgForm = new FormData();
    svgForm.set(
      "file",
      new File(
        ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
        "xss.svg",
        {
          type: "image/svg+xml",
        },
      ),
    );
    const svgRes = await app.request("/api/assets", {
      method: "POST",
      headers: { "X-OpenGEO-Token": csrfToken },
      body: svgForm,
    });
    expect(svgRes.status).toBe(400);
    const svgErr = (await svgRes.json()) as { error: { code: string } };
    expect(svgErr.error.code).toBe("SVG_FORBIDDEN");

    // 5. Delete asset
    const delRes = await app.request(`/api/assets/${uploaded.asset.id}`, {
      method: "DELETE",
      headers: { "X-OpenGEO-Token": csrfToken },
    });
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ ok: true });

    const missingRes = await app.request(`/api/assets/${uploaded.asset.id}`);
    expect(missingRes.status).toBe(404);
  });

  it("validates 22-platform offline rules via POST /api/lint/platforms", async () => {
    const harness = await createTempHarness();
    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      homeDir: harness.tempDir,
      env: {},
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    // Xiaohongshu requires title <= 20 chars and media >= 1
    const failRes = await app.request("/api/lint/platforms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        platform: "xiaohongshu",
        title: "A title that is definitely way too long for Xiaohongshu limit",
        content: "Body text",
        mediaCount: 0,
      }),
    });
    expect(failRes.status).toBe(200);
    const failBody = (await failRes.json()) as {
      valid: boolean;
      status: string;
      errorCount: number;
    };
    expect(failBody.valid).toBe(false);
    expect(failBody.status).toBe("error");
    expect(failBody.errorCount).toBeGreaterThanOrEqual(2);

    // X / Twitter valid post
    const passRes = await app.request("/api/lint/platforms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        platform: "twitter",
        content: "OpenGEO Studio offline linter check https://example.com/docs",
      }),
    });
    expect(passRes.status).toBe(200);
    const passBody = (await passRes.json()) as { valid: boolean; status: string };
    expect(passBody.valid).toBe(true);
    expect(passBody.status).toBe("ready");
  });

  it("renders a real Satori PNG via POST /api/cards/generate and persists to LocalAssetStore + history_items", async () => {
    const harness = await createTempHarness();
    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      homeDir: harness.tempDir,
      env: {},
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    const cardRes = await app.request("/api/cards/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        ratio: "16:9",
        templateId: "editorial-hero",
        headline: "OpenGEO Studio Visual Cards",
        subline: "Deterministic Satori + Resvg PNG pipeline",
        badge: "GEO 2026",
        theme: "brand",
        language: "en",
      }),
    });

    expect(cardRes.status).toBe(200);
    const cardBody = (await cardRes.json()) as {
      card: {
        assetId: string;
        imageUrl: string;
        width: number;
        height: number;
        historyId: string;
      };
      historyId: string;
    };
    expect(cardBody.card.width).toBe(1200);
    expect(cardBody.card.height).toBe(675);
    expect(cardBody.card.imageUrl).toBe(`/api/assets/${cardBody.card.assetId}`);
    expect(cardBody.historyId).toBeTruthy();

    // Verify rendered PNG binary is retrievable and starts with PNG magic bytes
    const assetRes = await app.request(cardBody.card.imageUrl);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("content-type")).toBe("image/png");
    const pngBytes = Buffer.from(await assetRes.arrayBuffer());
    expect(
      pngBytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe(true);

    // Verify history item stored without Base64
    const histRes = await app.request(`/api/history/${cardBody.historyId}`);
    expect(histRes.status).toBe(200);
    const histJson = (await histRes.json()) as {
      item: { type: string; payload: { imageUrl: string } };
    };
    expect(histJson.item.type).toBe("visual_card");
    expect(histJson.item.payload.imageUrl).toBe(cardBody.card.imageUrl);
    expect(JSON.stringify(histJson)).not.toContain("data:image/");
  });

  it("supports SSE streaming & JSON /api/articles/generate, fanout, repurpose, audit, crawl, and lightweight cursor-paginated /api/history", async () => {
    const harness = await createTempHarness();
    const mockLlm = createMockLlmClient();
    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      homeDir: harness.tempDir,
      env: { OPENAI_API_KEY: "sk-mock-key-12345678" },
      llmClientFactory: () => mockLlm,
      scraper: createMockScraper(),
      auditor: async (url) => createMockAuditReport(url),
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    // 1. Audit
    const auditRes = await app.request("/api/audit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({ url: "https://acme.example/docs" }),
    });
    expect(auditRes.status).toBe(200);
    const auditBody = (await auditRes.json()) as { report: GeoAuditReport; historyId: string };
    expect(auditBody.report.score).toBe(86);
    expect(auditBody.historyId).toBeTruthy();

    // 2. Crawl + Brand DNA extraction
    const crawlRes = await app.request("/api/crawl", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({ url: "https://acme.example", extractBrand: true }),
    });
    expect(crawlRes.status).toBe(200);
    const crawlBody = (await crawlRes.json()) as {
      title: string;
      brandDna?: { name: string };
    };
    expect(crawlBody.title).toBe("Acme Cloud");
    expect(crawlBody.brandDna?.name).toBe("Acme Cloud");

    // 3. Prompt Fan-out
    const fanoutRes = await app.request("/api/articles/fanout", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({ seedTopic: "GEO crawler readiness", language: "en", count: 3 }),
    });
    expect(fanoutRes.status).toBe(200);
    const fanoutBody = (await fanoutRes.json()) as { suggestions: unknown[] };
    expect(fanoutBody.suggestions.length).toBe(3);

    // 4. SSE streaming article generation (with hero card image saved to asset store!)
    const sseRes = await app.request("/api/articles/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        topic: "Generative Engine Optimization Guide",
        keywords: ["GEO", "llms.txt", "JSON-LD"],
        language: "en",
        includeImages: true,
        stream: true,
      }),
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

    const sseText = await sseRes.text();
    const blocks = sseText.split(/\r?\n\r?\n/).filter((b) => b.trim().length > 0);
    const events = blocks
      .map((block) => {
        const dataLine = block
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
          .join("\n");
        return dataLine ? ArticleSseEventSchema.parse(JSON.parse(dataLine)) : null;
      })
      .filter((evt) => evt !== null);

    const eventTypes = events.map((evt) => evt.event);
    expect(eventTypes).toContain("stage");
    expect(eventTypes).toContain("delta");
    expect(eventTypes).toContain("image");
    expect(eventTypes).toContain("bundle");
    expect(eventTypes).toContain("done");

    const bundleEvt = events.find((evt) => evt.event === "bundle");
    expect(bundleEvt?.event).toBe("bundle");
    const streamedHistoryId = bundleEvt?.event === "bundle" ? bundleEvt.data.historyId : undefined;
    expect(streamedHistoryId).toBeTruthy();

    // 5. Non-streaming JSON article generation
    const jsonGenRes = await app.request("/api/articles/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        topic: "GEO Non-Streaming Check",
        keywords: ["GEO"],
        language: "en",
        stream: false,
      }),
    });
    expect(jsonGenRes.status).toBe(200);
    expect(jsonGenRes.headers.get("content-type")).toContain("application/json");
    const jsonGenBody = (await jsonGenRes.json()) as { bundle: unknown };
    const parsedBundle = ArticleBundleSchema.parse(jsonGenBody.bundle);
    expect(parsedBundle.historyId).toBeTruthy();
    expect(parsedBundle.evaluation.overallScore).toBeGreaterThan(0);

    // 6. Repurpose from saved historyId
    const repurposeRes = await app.request("/api/repurpose", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        historyId: parsedBundle.historyId,
        platforms: ["twitter", "zhihu"],
        language: "en",
      }),
    });
    expect(repurposeRes.status).toBe(200);
    const repurposeBody = (await repurposeRes.json()) as {
      result: { drafts: Array<{ platform: string }> };
      historyId: string;
    };
    expect(repurposeBody.result.drafts.map((d) => d.platform)).toEqual(["twitter", "zhihu"]);
    expect(repurposeBody.historyId).toBeTruthy();

    // 7. History cursor pagination: summaries only, <10 KB, no payload_json
    const page1Res = await app.request("/api/history?limit=2");
    expect(page1Res.status).toBe(200);
    const page1Text = await page1Res.text();
    expect(Buffer.byteLength(page1Text, "utf8")).toBeLessThan(10 * 1024);
    expect(page1Text).not.toContain("payload_json");

    const page1 = JSON.parse(page1Text) as HistoryListResponse;
    expect(page1.items.length).toBe(2);
    expect(page1.nextCursor).toBeTruthy();
    expect("payload" in (page1.items[0] as Record<string, unknown>)).toBe(false);

    const page2Res = await app.request(
      `/api/history?limit=2&cursor=${encodeURIComponent(page1.nextCursor ?? "")}`,
    );
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as HistoryListResponse;
    expect(page2.items.length).toBe(2);
    expect(page2.items[0]?.id).not.toBe(page1.items[0]?.id);

    // 8. History detail endpoint returns full payload
    const detailRes = await app.request(`/api/history/${parsedBundle.historyId}`);
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as {
      item: { id: string; type: string; payload: { markdown: string } };
    };
    expect(detailBody.item.type).toBe("article");
    expect(detailBody.item.payload.markdown).toContain("Generative Engine Optimization");

    // 9. History delete
    const delRes = await app.request(`/api/history/${parsedBundle.historyId}`, {
      method: "DELETE",
      headers: { "X-OpenGEO-Token": csrfToken },
    });
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ ok: true });
  });

  it("persists and loads current brand profile via PUT & GET /api/brands/current", async () => {
    const harness = await createTempHarness();
    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      homeDir: harness.tempDir,
      env: {},
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    const initialRes = await app.request("/api/brands/current");
    expect(initialRes.status).toBe(200);
    expect(await initialRes.json()).toEqual({ profile: null });

    const putRes = await app.request("/api/brands/current", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        name: "OpenGEO Labs",
        url: "https://opengeo.example",
        dna: {
          name: "OpenGEO Labs",
          tagline: "Open-source GEO stack",
          product: "OpenGEO Studio",
          advantages: ["Local-first", "MIT License"],
          audience: "Developers",
          voice: "Direct and factual",
          keywords: ["GEO", "llms.txt"],
          language: "en",
        },
      }),
    });
    expect(putRes.status).toBe(200);
    const saved = (await putRes.json()) as { profile: { id: string; name: string } };
    expect(saved.profile.name).toBe("OpenGEO Labs");

    const getRes = await app.request("/api/brands/current");
    expect(getRes.status).toBe(200);
    const fetched = (await getRes.json()) as {
      profile: { id: string; name: string; dna: { product: string } };
    };
    expect(fetched.profile.id).toBe(saved.profile.id);
    expect(fetched.profile.dna.product).toBe("OpenGEO Studio");
  });

  it("lists publishers with zero network calls, downloads local ZIP, and handles Freepost test/accounts/validate/publish + publish_logs", async () => {
    const harness = await createTempHarness();
    const { fetchMock, calls } = createMockFreepostFetch();
    const webhookFetchMock = vi.fn(async () => new Response("ok", { status: 200 }));

    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      homeDir: harness.tempDir,
      env: {
        FREEPOST_API_KEY: "fp_test_key_99887766",
        FREEPOST_API_URL: "https://freepost.io",
      },
      freepostFetch: fetchMock,
      webhookSafeFetch: webhookFetchMock,
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    // 1. GET /api/publishers MUST make ZERO outbound network calls!
    const listRes = await app.request("/api/publishers");
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      publishers: Array<{ id: string; configured: boolean }>;
    };
    expect(listBody.publishers.map((p) => p.id)).toEqual(["local-zip", "webhook", "freepost"]);
    expect(listBody.publishers.find((p) => p.id === "freepost")?.configured).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(webhookFetchMock).not.toHaveBeenCalled();

    // 2. Local ZIP download with embedded asset
    const savedAsset = await harness.assetStore.saveAsset({
      buffer: VALID_PNG_BUFFER,
      name: "cover.png",
      declaredMimeType: "image/png",
    });

    const zipRes = await app.request("/api/publishers/local-zip/download", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        draft: {
          draftId: "draft_zip_1",
          title: "Local Bundle Test",
          content: `# Local Bundle\n\n![Cover](${savedAsset.url})`,
          contentFormat: "markdown",
          assets: [
            {
              assetId: savedAsset.id,
              apiUrl: savedAsset.url,
              mimeType: savedAsset.mimeType,
              sizeBytes: savedAsset.sizeBytes,
              alt: "Cover",
            },
          ],
          metadata: {
            llmsTxt: "# Local Bundle\n",
            jsonLd: { "@type": "Article", headline: "Local Bundle Test" },
          },
        },
      }),
    });
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get("content-type")).toBe("application/zip");
    expect(zipRes.headers.get("content-disposition")).toBe(
      'attachment; filename="open-geo-studio-bundle.zip"',
    );
    const zipBuffer = Buffer.from(await zipRes.arrayBuffer());
    const parsedZip = await JSZip.loadAsync(zipBuffer);
    expect(parsedZip.file("article.md")).toBeTruthy();
    expect(parsedZip.file("schema.jsonld")).toBeTruthy();
    expect(parsedZip.file("llms.txt")).toBeTruthy();
    expect(parsedZip.file("assets/cover.png")).toBeTruthy();

    // 3. Freepost credential test
    const testRes = await app.request("/api/publishers/freepost/test", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({ requireMediaScope: true }),
    });
    expect(testRes.status).toBe(200);
    const testBody = (await testRes.json()) as {
      check: { connected: boolean; plan: string | null; missingScopes: string[] };
    };
    expect(testBody.check.connected).toBe(true);
    expect(testBody.check.plan).toBe("free");
    expect(testBody.check.missingScopes).toEqual([]);

    // 4. Freepost accounts
    const accountsRes = await app.request("/api/publishers/freepost/accounts");
    expect(accountsRes.status).toBe(200);
    const accountsBody = (await accountsRes.json()) as {
      accounts: Array<{ id: string; platform: string }>;
    };
    expect(accountsBody.accounts[0]?.id).toBe("acc_x_1");

    // 5. Freepost validate (0 quota)
    const validateRes = await app.request("/api/publishers/freepost/validate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        draft: {
          draftId: "draft_fp_1",
          content: "OpenGEO Studio draft validation test.",
          contentFormat: "plain",
          platform: "twitter",
          assets: [],
        },
        accountIds: ["acc_x_1"],
      }),
    });
    expect(validateRes.status).toBe(200);
    expect(await validateRes.json()).toEqual({ valid: true, problems: [] });

    // 6. Freepost Draft-Only publish + publish_logs persistence
    const publishRes = await app.request("/api/publishers/freepost/publish", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        draft: {
          draftId: "draft_fp_1",
          content: "OpenGEO Studio draft saved via mock Freepost.",
          contentFormat: "plain",
          platform: "twitter",
          assets: [],
        },
        accountIds: ["acc_x_1"],
      }),
    });
    expect(publishRes.status).toBe(200);
    const publishBody = (await publishRes.json()) as {
      ok: boolean;
      mode: string;
      externalId?: string;
    };
    expect(publishBody.ok).toBe(true);
    expect(publishBody.mode).toBe("draft");
    expect(publishBody.externalId).toBe("post_draft_001");

    // Verify Idempotency-Key header and SQLite publish_logs row
    const postCall = calls.find((entry) => entry.url.endsWith("/api/v1/posts"));
    expect(postCall?.headers.get("idempotency-key")).toMatch(/^open-geo-studio-v1-[0-9a-f]{24}$/);
    const logs = harness.storage.listPublishLogs().filter((log) => log.adapterId === "freepost");
    expect(logs.length).toBe(1);
    expect(logs[0]?.status).toBe("draft_saved");
    expect(logs[0]?.externalId).toBe("post_draft_001");
  });

  it("masks secrets in GET /api/settings, preserves on undefined & clears on null in PUT, and enforces hosted-mode 403 + Bearer auth", async () => {
    const harness = await createTempHarness();
    const configPath = path.join(harness.tempDir, "config.json");

    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      homeDir: harness.tempDir,
      configPath,
      env: {},
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    // 1. Set secrets via PUT /api/settings
    const put1 = await app.request("/api/settings", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        llm: {
          provider: "openai",
          model: "gpt-4o-mini",
          apiKey: "sk-secret-openai-9f2a",
        },
        publishers: {
          freepost: {
            apiKey: "fp_live_key_7788",
          },
        },
      }),
    });
    expect(put1.status).toBe(200);
    const s1 = (await put1.json()) as SettingsResponse;
    expect(s1.llm.apiKey.configured).toBe(true);
    expect(s1.llm.apiKey.hint).toBe("sk-***9f2a");
    expect(JSON.stringify(s1)).not.toContain("sk-secret-openai-9f2a");
    expect(s1.publishers.freepost.apiKey.configured).toBe(true);
    expect(JSON.stringify(s1)).not.toContain("fp_live_key_7788");

    // 2. Omitted (`undefined`) secret MUST preserve existing secret!
    const put2 = await app.request("/api/settings", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        llm: {
          model: "gpt-4.1-mini",
        },
      }),
    });
    expect(put2.status).toBe(200);
    const s2 = (await put2.json()) as SettingsResponse;
    expect(s2.llm.model).toBe("gpt-4.1-mini");
    expect(s2.llm.apiKey.configured).toBe(true);
    expect(s2.llm.apiKey.hint).toBe("sk-***9f2a");

    // 3. Explicit `null` MUST clear secret!
    const put3 = await app.request("/api/settings", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        llm: {
          apiKey: null,
        },
      }),
    });
    expect(put3.status).toBe(200);
    const s3 = (await put3.json()) as SettingsResponse;
    expect(s3.llm.apiKey.configured).toBe(false);
    expect(s3.llm.apiKey.hint).toBeNull();

    // 4. Hosted mode: Bearer auth enforced (except /api/health) and PUT /api/settings returns 403
    const hosted = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      homeDir: harness.tempDir,
      mode: "hosted",
      accessToken: "hosted-bearer-token-xyz",
      env: { APP_ACCESS_TOKEN: "hosted-bearer-token-xyz" },
      skipRuntimeRules: true,
    });
    cleanupQueue.push(hosted.close);

    // /api/health is accessible without Bearer token and omits csrfToken
    const hostedHealthRes = await hosted.app.request("/api/health");
    expect(hostedHealthRes.status).toBe(200);
    const hostedHealth = (await hostedHealthRes.json()) as { mode: string; csrfToken?: string };
    expect(hostedHealth.mode).toBe("hosted");
    expect(hostedHealth.csrfToken).toBeUndefined();

    // Missing Bearer token -> 401
    const unauthSettingsRes = await hosted.app.request("/api/settings");
    expect(unauthSettingsRes.status).toBe(401);

    // Valid Bearer token -> GET /api/settings works, PUT /api/settings -> 403
    const authSettingsRes = await hosted.app.request("/api/settings", {
      headers: { Authorization: "Bearer hosted-bearer-token-xyz" },
    });
    expect(authSettingsRes.status).toBe(200);

    const hostedPutRes = await hosted.app.request("/api/settings", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer hosted-bearer-token-xyz",
      },
      body: JSON.stringify({ llm: { model: "gpt-4o" } }),
    });
    expect(hostedPutRes.status).toBe(403);
    const hostedPutErr = (await hostedPutRes.json()) as { error: { code: string } };
    expect(hostedPutErr.error.code).toBe("HOSTED_MODE_READ_ONLY");
  });

  it("enforces 2 MiB JSON body limit (413), blocks invalid Host headers, enforces CORS/rate-limit, and strictly sanitizes errors (no stack/cause/secrets)", async () => {
    const harness = await createTempHarness();
    const secretKey = "sk-live-secret-do-not-leak-9988";
    const freepostSecret = "fp_secret_token_do_not_leak";

    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      homeDir: harness.tempDir,
      env: {
        OPENAI_API_KEY: secretKey,
        FREEPOST_API_KEY: freepostSecret,
      },
      auditor: async (url) => {
        if (url.includes("config-cause")) {
          throw new ConfigError("INVALID_CONFIG", "Configuration file contains invalid JSON.", {
            cause: new SyntaxError("Unexpected token 's' in 'sk-raw-file-fragment-12345'"),
          });
        }
        const err = new Error(
          `Upstream boom with ${secretKey} and ${freepostSecret}\n    at leakedFrame (/app/secret.ts:42:10)`,
          { cause: new Error("INTERNAL_CAUSE_SECRET_VALUE") },
        );
        throw err;
      },
      rateLimit: { windowMs: 60_000, maxRequests: 50 },
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    // 1. >2 MiB JSON body -> 413 Payload Too Large
    const oversizedPayload = JSON.stringify({
      platform: "twitter",
      content: "a".repeat(2 * 1024 * 1024 + 512),
    });
    const tooBigRes = await app.request("/api/lint/platforms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: oversizedPayload,
    });
    expect(tooBigRes.status).toBe(413);
    const tooBigBody = (await tooBigRes.json()) as { error: { code: string } };
    expect(tooBigBody.error.code).toBe("PAYLOAD_TOO_LARGE");

    // 2. Anti-DNS-Rebinding invalid Host header -> 403
    const badHostRes = await app.request("/api/health", {
      headers: { Host: "evil-rebind.example.com:3001" },
    });
    expect(badHostRes.status).toBe(403);
    const badHostBody = (await badHostRes.json()) as { error: { code: string } };
    expect(badHostBody.error.code).toBe("FORBIDDEN_HOST");

    // Valid loopback hosts succeed
    for (const validHost of ["localhost:3001", "127.0.0.1:3001", "[::1]:3001"]) {
      const okHostRes = await app.request("/api/health", {
        headers: { Host: validHost },
      });
      expect(okHostRes.status).toBe(200);
    }

    // 3. CORS preflight: localhost allowed, evil origin rejected
    const goodCors = await app.request("/api/health", {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:5173" },
    });
    expect(goodCors.status).toBe(204);
    expect(goodCors.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");

    const badCors = await app.request("/api/health", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    expect(badCors.status).toBe(403);

    // 4. Error sanitization: never expose stack, cause, or active secrets
    const errRes = await app.request("/api/audit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({ url: "https://acme.example/boom" }),
    });
    expect(errRes.status).toBe(500);
    const errText = await errRes.text();
    expect(errText).not.toContain(secretKey);
    expect(errText).not.toContain(freepostSecret);
    expect(errText).not.toContain("INTERNAL_CAUSE_SECRET_VALUE");
    expect(errText).not.toContain("leakedFrame");
    const errJson = JSON.parse(errText) as { error: Record<string, unknown> };
    expect(Object.keys(errJson.error).sort()).toEqual(["code", "message"]);
    expect(errJson.error.stack).toBeUndefined();
    expect(errJson.error.cause).toBeUndefined();

    // 5. ConfigError cause MUST never leak (#29)
    const configErrRes = await app.request("/api/audit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({ url: "https://acme.example/config-cause" }),
    });
    expect(configErrRes.status).toBe(400);
    const configErrText = await configErrRes.text();
    expect(configErrText).not.toContain("sk-raw-file-fragment-12345");
    expect(configErrText).not.toContain("cause");
  });

  it("serves static dist/web assets + SPA fallback while keeping unknown /api/* as JSON 404, and binds cleanly via startStudioServer", async () => {
    const harness = await createTempHarness();
    const webDistDir = path.join(harness.tempDir, "web-dist");
    await fs.mkdir(path.join(webDistDir, "assets"), { recursive: true });
    await fs.writeFile(
      path.join(webDistDir, "index.html"),
      "<!doctype html><html><body><div id='root'>OpenGEO Studio</div></body></html>",
      "utf8",
    );
    await fs.writeFile(
      path.join(webDistDir, "assets", "app.js"),
      "console.log('open-geo-studio');",
      "utf8",
    );

    const { app, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      homeDir: harness.tempDir,
      webDistDir,
      env: {},
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    // SPA fallback on client route
    const spaRes = await app.request("/visual-cards");
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get("content-type")).toContain("text/html");
    expect(await spaRes.text()).toContain("OpenGEO Studio");

    // Static asset served with immutable cache header
    const jsRes = await app.request("/assets/app.js");
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get("content-type")).toContain("application/javascript");
    expect(jsRes.headers.get("cache-control")).toContain("immutable");

    // Unknown /api/* returns JSON 404 (NEVER index.html)
    const api404 = await app.request("/api/does-not-exist");
    expect(api404.status).toBe(404);
    expect(api404.headers.get("content-type")).toContain("application/json");

    // Real Node server lifecycle check via startStudioServer on ephemeral port 0
    const started = await startStudioServer({
      host: "127.0.0.1",
      port: 0,
      dataDir: path.join(harness.tempDir, "studio-data"),
      webDistDir,
      open: false,
    });
    cleanupQueue.push(started.close);

    expect(started.host).toBe("127.0.0.1");
    expect(started.port).toBeGreaterThan(0);
    expect(started.url).toBe(`http://127.0.0.1:${started.port}`);

    const liveHealthRes = await fetch(`${started.url}/api/health`);
    expect(liveHealthRes.status).toBe(200);
    const liveHealth = (await liveHealthRes.json()) as { ok: boolean; csrfToken: string };
    expect(liveHealth.ok).toBe(true);
    expect(liveHealth.csrfToken).toBe(started.csrfToken);

    await started.close();
  });

  it("enforces sliding-window rate limiting and refreshes publisher statuses immediately after PUT /api/settings", async () => {
    const harness = await createTempHarness();
    const configPath = path.join(harness.tempDir, "config.json");

    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      homeDir: harness.tempDir,
      configPath,
      env: {},
      rateLimit: { windowMs: 60_000, maxRequests: 4 },
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    // 1. Freepost starts unconfigured
    const beforePubs = (await (await app.request("/api/publishers")).json()) as {
      publishers: Array<{ id: string; configured: boolean }>;
    };
    expect(beforePubs.publishers.find((p) => p.id === "freepost")?.configured).toBe(false);

    // 2. Save Freepost API key via PUT /api/settings
    const saveRes = await app.request("/api/settings", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-OpenGEO-Token": csrfToken,
      },
      body: JSON.stringify({
        publishers: {
          freepost: { apiKey: "fp_live_refreshed_1234" },
        },
      }),
    });
    expect(saveRes.status).toBe(200);

    // 3. Publisher registry reflects new configuration immediately without restart
    const afterPubs = (await (await app.request("/api/publishers")).json()) as {
      publishers: Array<{ id: string; configured: boolean }>;
    };
    expect(afterPubs.publishers.find((p) => p.id === "freepost")?.configured).toBe(true);

    // 4. Exhaust sliding-window quota (request #4 allowed, request #5 -> 429)
    const fourthRes = await app.request("/api/settings");
    expect(fourthRes.status).toBe(200);

    const limitedRes = await app.request("/api/settings");
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers.get("retry-after")).toBeTruthy();
    const limitedBody = (await limitedRes.json()) as { error: { code: string } };
    expect(limitedBody.error.code).toBe("RATE_LIMITED");
  });

  it("never resolves unbuilt src/web/index.html from TypeScript source in resolveDefaultWebDistDir()", async () => {
    const harness = await createTempHarness();
    const fakeRepoRoot = path.join(harness.tempDir, "repo");
    const srcServerDir = path.join(fakeRepoRoot, "src", "server");
    const srcWebDir = path.join(fakeRepoRoot, "src", "web");
    const distServerDir = path.join(fakeRepoRoot, "dist", "server");
    const distWebDir = path.join(fakeRepoRoot, "dist", "web");

    await fs.mkdir(srcServerDir, { recursive: true });
    await fs.mkdir(srcWebDir, { recursive: true });
    await fs.mkdir(distServerDir, { recursive: true });
    await fs.writeFile(
      path.join(srcWebDir, "index.html"),
      '<script type="module" src="/main.tsx"></script>',
      "utf8",
    );

    const tsModuleUrl = pathToFileURL(path.join(srcServerDir, "node.ts")).href;
    const distModuleUrl = pathToFileURL(path.join(distServerDir, "node.js")).href;

    // Without dist/web built, TS source mode MUST return undefined (never src/web).
    expect(resolveDefaultWebDistDir(tsModuleUrl)).toBeUndefined();

    // Once dist/web/index.html exists, both TS source and dist JS resolve dist/web.
    await fs.mkdir(distWebDir, { recursive: true });
    await fs.writeFile(path.join(distWebDir, "index.html"), "<html>built</html>", "utf8");

    expect(resolveDefaultWebDistDir(tsModuleUrl)).toBe(distWebDir);
    expect(resolveDefaultWebDistDir(distModuleUrl)).toBe(distWebDir);

    // Real default resolution from repo source also never returns src/web.
    const defaultResolved = resolveDefaultWebDistDir();
    if (defaultResolved !== undefined) {
      expect(defaultResolved.endsWith(path.join("src", "web"))).toBe(false);
      expect(defaultResolved.endsWith(path.join("dist", "web"))).toBe(true);
    }
  });
});
