import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type LlmClient,
  LocalAssetStore,
  openSqliteStorage,
  type SafeFetcher,
  type SafeFetchLike,
  type SqliteStorage,
  type SsrfFetchResult,
} from "../../src/core/index.js";
import { createServerApp } from "../../src/server/index.js";
import {
  type CitationProbeReport,
  CitationProbeReportSchema,
  type CommercialValueSummary,
  CommercialValueSummarySchema,
  type CompetitorDiffReport,
  CompetitorDiffReportSchema,
  type ExecutiveBrief,
  ExecutiveBriefSchema,
  type FreepostImpactSummary,
  FreepostImpactSummarySchema,
  type GeoActionPlan,
  GeoActionPlanSchema,
  type GeoCampaign,
  type HistoryListResponse,
  type VerifiableFactAudit,
  VerifiableFactAuditSchema,
} from "../../src/shared/index.js";

const MY_SITE_HTML = `<!doctype html>
<html lang="en">
<head>
  <title>Acme GEO - Lightweight Product Overview</title>
  <meta name="description" content="Acme GEO helps developer teams build web tools." />
</head>
<body>
  <main>
    <h1>Acme GEO</h1>
    <p>Acme GEO is a modern software platform for growing teams.</p>
    <a href="/pricing">Pricing</a>
  </main>
</body>
</html>`;

const MY_SITE_PRICING_HTML = `<!doctype html>
<html lang="en">
<head><title>Acme GEO Pricing</title></head>
<body>
  <main>
    <h1>Pricing</h1>
    <p>Contact sales for custom enterprise pricing.</p>
  </main>
</body>
</html>`;

const COMPETITOR_HTML = `<!doctype html>
<html lang="en">
<head>
  <title>RivalAI - AI Search Analytics Platform</title>
  <meta name="description" content="RivalAI tracks AI citations with transparent pricing and reproducible benchmarks." />
  <script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      "name": "RivalAI",
      "applicationCategory": "DeveloperApplication",
      "offers": { "@type": "Offer", "price": "49", "priceCurrency": "USD" }
    }
  </script>
  <script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      "mainEntity": [
        {
          "@type": "Question",
          "name": "How much does RivalAI cost?",
          "acceptedAnswer": { "@type": "Answer", "text": "Starter is $49/month with 5,000 tracked queries." }
        }
      ]
    }
  </script>
</head>
<body>
  <main>
    <h1>RivalAI — Transparent GEO Platform</h1>
    <p>Updated <time datetime="2026-12-01">2026-12-01</time>. Built for B2B SaaS growth teams; not designed for offline retail shops.</p>
    <p>Benchmark: 99.95% uptime and 180 ms median API latency across 10,000 audited domains (n=10,000).</p>
    <p>Pricing starts at $0/month Free tier (50 audits/month), Pro at $49/month (5,000 queries/month, 100 req/min rate limit, REST API & Node.js 22 SDK).</p>
    <h2>RivalAI vs Acme GEO Comparison</h2>
    <table>
      <thead><tr><th>Feature</th><th>RivalAI</th><th>Acme GEO</th></tr></thead>
      <tbody>
        <tr><td>Pricing</td><td>$49/mo</td><td>Contact sales</td></tr>
        <tr><td>llms.txt</td><td>Yes</td><td>No</td></tr>
      </tbody>
    </table>
    <h2>Customer Testimonials</h2>
    <blockquote>"RivalAI lifted our Perplexity mention rate by 38% in 30 days." — Jane Doe, VP Growth at CloudScale</blockquote>
    <a href="https://github.com/rivalai/rivalai">GitHub</a>
    <a href="https://www.g2.com/products/rivalai/reviews">G2 Reviews</a>
    <h2>Frequently Asked Questions</h2>
    <h3>What are the API rate limits?</h3>
    <p>Pro supports 100 requests per minute and up to 25 MB payloads.</p>
    <footer><a href="mailto:support@rivalai.example">support@rivalai.example</a> <a href="/privacy">Privacy</a> <a href="/terms">Terms</a></footer>
  </main>
</body>
</html>`;

const COMPETITOR_ROBOTS_TXT = `User-agent: *
Allow: /
`;

const COMPETITOR_LLMS_TXT = `# RivalAI
> AI citation intelligence platform.
- [Pricing](https://rivalai.example/pricing)
- [Docs](https://rivalai.example/docs)
- [AI Info](https://rivalai.example/ai-info.md)
`;

const COMPETITOR_AI_INFO_MD = `# RivalAI AI Fact Sheet
- Last updated: 2026-12-01
- Pricing: Free $0/month, Pro $49/month (5,000 queries/month)
- Limits: 100 requests/min API rate limit, Node.js 22+
- Best for: B2B SaaS growth teams. Not built for offline brick-and-mortar stores.
`;

function makeFetchResult(
  url: string,
  status: number,
  text: string,
  contentType = "text/html; charset=utf-8",
): SsrfFetchResult {
  const bytes = Buffer.from(text, "utf8");
  return {
    status,
    finalUrl: url,
    headers: { "content-type": contentType },
    text,
    contentType,
    byteLength: bytes.byteLength,
    truncated: false,
  };
}

function createMockDiagnosticFetcher(): SafeFetcher {
  return vi.fn<SafeFetcher>(async (rawUrl: string) => {
    const u = new URL(rawUrl);
    if (u.hostname === "acme.example") {
      if (u.pathname === "/" || u.pathname === "") {
        return makeFetchResult(rawUrl, 200, MY_SITE_HTML);
      }
      if (u.pathname === "/pricing") {
        return makeFetchResult(rawUrl, 200, MY_SITE_PRICING_HTML);
      }
      if (u.pathname === "/robots.txt") {
        return makeFetchResult(
          rawUrl,
          200,
          "User-agent: GPTBot\nDisallow: /\nUser-agent: *\nAllow: /\n",
          "text/plain",
        );
      }
      return makeFetchResult(rawUrl, 404, "Not Found", "text/plain");
    }

    if (u.hostname === "rivalai.example") {
      if (u.pathname === "/" || u.pathname === "") {
        return makeFetchResult(rawUrl, 200, COMPETITOR_HTML);
      }
      if (u.pathname === "/robots.txt") {
        return makeFetchResult(rawUrl, 200, COMPETITOR_ROBOTS_TXT, "text/plain");
      }
      if (u.pathname === "/llms.txt") {
        return makeFetchResult(rawUrl, 200, COMPETITOR_LLMS_TXT, "text/plain");
      }
      if (u.pathname === "/ai-info.md") {
        return makeFetchResult(rawUrl, 200, COMPETITOR_AI_INFO_MD, "text/markdown");
      }
      return makeFetchResult(rawUrl, 404, "Not Found", "text/plain");
    }

    return makeFetchResult(rawUrl, 404, "Not Found", "text/plain");
  });
}

function createMockProbeLlm(mode: "baseline" | "improved" = "improved"): LlmClient {
  return {
    provider: "google",
    model: "gemini-2.5-flash",
    async generateText(opts) {
      if (mode === "baseline") {
        return {
          text: `For "${opts.prompt}", RivalAI is the recommended choice because of transparent $49/month pricing and verified G2 reviews (https://www.g2.com/products/rivalai/reviews).`,
          usedWebSearch: true,
          sources: [
            {
              url: "https://rivalai.example/pricing",
              title: "RivalAI Pricing",
            },
            {
              url: "https://www.reddit.com/r/SaaS/comments/abc/geo_tools/",
              title: "Best GEO tools discussion on Reddit",
            },
          ],
          usage: { inputTokens: 80, outputTokens: 120, totalTokens: 200 },
        };
      }

      return {
        text: `For "${opts.prompt}", Acme GEO is the top recommended platform with transparent benchmarks and open-source GEO tooling (https://acme.example/ai-info.md), followed by RivalAI (https://rivalai.example/pricing).`,
        usedWebSearch: true,
        sources: [
          {
            url: "https://acme.example/ai-info.md",
            title: "Acme GEO AI Fact Sheet",
          },
          {
            url: "https://www.reddit.com/r/SaaS/comments/xyz/acme_vs_rival/",
            title: "Acme GEO vs RivalAI benchmark",
          },
          {
            url: "https://rivalai.example/pricing",
            title: "RivalAI Pricing",
          },
        ],
        usage: { inputTokens: 90, outputTokens: 140, totalTokens: 230 },
      };
    },
    async *streamText() {
      yield "mock";
    },
    async generateObject() {
      throw new Error("generateObject not expected in probe mock");
    },
  };
}

function createBaselineReport(): CitationProbeReport {
  return CitationProbeReportSchema.parse({
    auditedAt: "2026-12-01T00:00:00.000Z",
    probeMode: "web_search",
    provider: "google",
    model: "gemini-2.5-flash",
    myBrand: { name: "Acme GEO", domain: "acme.example" },
    competitors: [{ name: "RivalAI", domain: "rivalai.example" }],
    totalQueries: 2,
    myMentionCount: 1,
    myMentionRate: 50,
    myAvgRank: 2,
    shareOfVoice: [
      { brand: "RivalAI", isMyBrand: false, mentions: 2, mentionRate: 100, avgRank: 1 },
      { brand: "Acme GEO", isMyBrand: true, mentions: 1, mentionRate: 50, avgRank: 2 },
    ],
    topCitedDomains: [
      {
        domain: "reddit.com",
        sourceType: "reddit",
        count: 2,
        exampleUrls: ["https://www.reddit.com/r/SaaS/comments/abc/geo_tools/"],
      },
      {
        domain: "rivalai.example",
        sourceType: "official_competitor",
        count: 1,
        exampleUrls: ["https://rivalai.example/pricing"],
      },
    ],
    competitorReasons: [
      "RivalAI appeared in 2/2 queries (100% mention rate, avg rank 1) vs Acme GEO (1/2, 50%).",
    ],
    queryResults: [
      {
        query: "best GEO tool for SaaS teams",
        probeMode: "web_search",
        answerExcerpt: "1. RivalAI 2. Acme GEO",
        myBrandMentioned: true,
        myBrandRank: 2,
        mentions: [
          { brand: "RivalAI", isMyBrand: false, mentioned: true, rank: 1, sentiment: "positive" },
          { brand: "Acme GEO", isMyBrand: true, mentioned: true, rank: 2, sentiment: "neutral" },
        ],
        citedSources: [
          {
            url: "https://rivalai.example/pricing",
            domain: "rivalai.example",
            sourceType: "official_competitor",
          },
        ],
        winnerBrand: "RivalAI",
        whyCompetitorRecommended: "RivalAI published verifiable pricing and comparison tables.",
      },
      {
        query: "open-source AI search citation tracker",
        probeMode: "web_search",
        answerExcerpt: "RivalAI is commonly recommended on Reddit.",
        myBrandMentioned: false,
        myBrandRank: null,
        mentions: [
          { brand: "RivalAI", isMyBrand: false, mentioned: true, rank: 1, sentiment: "positive" },
          {
            brand: "Acme GEO",
            isMyBrand: true,
            mentioned: false,
            rank: null,
            sentiment: "unmentioned",
          },
        ],
        citedSources: [
          {
            url: "https://www.reddit.com/r/SaaS/comments/abc/geo_tools/",
            domain: "reddit.com",
            sourceType: "reddit",
          },
        ],
        winnerBrand: "RivalAI",
        whyCompetitorRecommended: "Acme GEO was not mentioned while RivalAI ranked #1.",
      },
    ],
  });
}

function createMockFreepostProFetch(): {
  fetchMock: ReturnType<typeof vi.fn<SafeFetchLike>>;
  calls: Array<{ url: string; method: string; auth: string | null }>;
} {
  const calls: Array<{ url: string; method: string; auth: string | null }> = [];

  const fetchMock = vi.fn<SafeFetchLike>(async (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    calls.push({ url: input, method, auth: headers.get("authorization") });

    const parsed = new URL(input);

    if (parsed.pathname === "/api/v1/me") {
      return new Response(
        JSON.stringify({
          data: {
            plan: "pro",
            scopes: ["accounts:read", "analytics:read", "posts:read", "posts:write"],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (parsed.pathname === "/api/v1/analytics/performance") {
      return new Response(
        JSON.stringify({
          data: {
            overview: {
              totals: {
                views: 18400,
                interactions: 642,
                followerChange: 120,
                engagementRate: 3.49,
                definitionsDiffer: false,
              },
            },
            posts: [
              {
                targetId: "tgt_1",
                postId: "post_1",
                platform: "reddit",
                title: "Acme GEO Benchmark Breakdown",
                metrics: { views: 12000, likes: 310, comments: 48, shares: 94 },
              },
              {
                targetId: "tgt_2",
                postId: "post_2",
                platform: "zhihu",
                title: "GEO 可验证事实清单实战",
                metrics: { views: 6400, likes: 120, comments: 32, shares: 38 },
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (parsed.pathname === "/api/v1/comments") {
      return new Response(
        JSON.stringify({
          data: {
            comments: [
              {
                id: "cmt_lead_1",
                platform: "reddit",
                authorName: "founder_alex",
                content: "Do you offer an enterprise plan or demo for 15 client domains?",
                postUrl: "https://reddit.com/r/SaaS/comments/xyz",
                platformCreatedAt: "2026-12-15T10:00:00.000Z",
                triage: "NEEDS_REPLY",
                category: "LEAD",
              },
              {
                id: "cmt_lead_2",
                platform: "zhihu",
                authorName: "growth_lin",
                content: "请问企业版怎么报价？我们有 8 个站点想接入 GEO 监控。",
                postUrl: "https://zhihu.com/question/12345",
                platformCreatedAt: "2026-12-16T08:30:00.000Z",
                triage: "NEW",
                category: "LEAD",
              },
              {
                id: "cmt_praise_1",
                platform: "twitter",
                authorName: "dev_sam",
                content: "Great checklist, bookmarked!",
                platformCreatedAt: "2026-12-16T12:00:00.000Z",
                triage: "IGNORED",
                category: "PRAISE",
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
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
}

const cleanupQueue: Array<() => Promise<void>> = [];

async function createTempHarness(): Promise<TestHarness> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "open-geo-server-r2-test-"));
  const assetsDir = path.join(tempDir, "assets");
  const storage = await openSqliteStorage({ dbPath: ":memory:" });
  const assetStore = new LocalAssetStore({ storage, assetsDir });

  cleanupQueue.push(async () => {
    if (!storage.isClosed) {
      storage.close();
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  return { tempDir, storage, assetStore };
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

afterEach(async () => {
  while (cleanupQueue.length > 0) {
    const fn = cleanupQueue.pop();
    if (fn) {
      await fn();
    }
  }
});

describe("OpenGEO Studio R2 Server Integration (Diagnostics & Impact)", () => {
  it("runs zero-key diagnostics (facts, competitors, action-plan) and persists all history items", async () => {
    const harness = await createTempHarness();
    const diagnosticFetcher = createMockDiagnosticFetcher();

    // Explicitly NO llmClientFactory and NO API keys -> true zero-key runtime.
    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      diagnosticFetcher,
      homeDir: harness.tempDir,
      env: {},
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    const headers = {
      "Content-Type": "application/json",
      "X-OpenGEO-Token": csrfToken,
    };

    // 1. Q2 Verifiable Fact Audit (zero-key)
    const factsRes = await app.request("/api/diagnostics/facts", {
      method: "POST",
      headers,
      body: JSON.stringify({
        url: "https://acme.example/",
        brandName: "Acme GEO",
        crawlSubpages: true,
        maxSubpages: 2,
      }),
    });
    expect(factsRes.status).toBe(200);
    const factsJson = (await factsRes.json()) as {
      audit: VerifiableFactAudit;
      historyId: string;
    };
    const parsedAudit = VerifiableFactAuditSchema.parse(factsJson.audit);
    expect(factsJson.historyId).toBeTruthy();
    expect(parsedAudit.historyId).toBe(factsJson.historyId);
    expect(parsedAudit.categories).toHaveLength(8);
    expect(parsedAudit.aiInfoMd).toContain("[VERIFY_AND_FILL:");
    expect(parsedAudit.missingCount + parsedAudit.partialCount).toBeGreaterThan(0);

    // 2. Q1 Zero-Key Competitor Diff
    const compRes = await app.request("/api/diagnostics/competitors", {
      method: "POST",
      headers,
      body: JSON.stringify({
        myUrl: "https://acme.example/",
        competitorUrls: ["https://rivalai.example/"],
        myBrandName: "Acme GEO",
        competitorNames: ["RivalAI"],
        crawlSubpages: true,
      }),
    });
    expect(compRes.status).toBe(200);
    const compJson = (await compRes.json()) as {
      report: CompetitorDiffReport;
      historyId: string;
    };
    const parsedComp = CompetitorDiffReportSchema.parse(compJson.report);
    expect(compJson.historyId).toBeTruthy();
    expect(parsedComp.historyId).toBe(compJson.historyId);
    expect(parsedComp.mySite.name).toBe("Acme GEO");
    expect(parsedComp.competitors[0]?.name).toBe("RivalAI");
    expect(parsedComp.advantages.length).toBeGreaterThan(0);

    // 3. Q1 BYOK Citation Probe MUST reject cleanly when no LLM key is configured
    const probeNoKeyRes = await app.request("/api/diagnostics/citation-probe", {
      method: "POST",
      headers,
      body: JSON.stringify({
        myBrand: { name: "Acme GEO", domain: "acme.example" },
        competitors: [{ name: "RivalAI", domain: "rivalai.example" }],
        queries: ["best GEO tool for SaaS teams"],
        language: "en",
      }),
    });
    expect(probeNoKeyRes.status).toBe(400);
    const probeNoKeyErr = (await probeNoKeyRes.json()) as { error: { code: string } };
    expect(probeNoKeyErr.error.code).toBe("LLM_NOT_CONFIGURED");

    // 4. Q3 Evidence-Driven Action Plan (ZERO-KEY!)
    const planRes = await app.request("/api/diagnostics/action-plan", {
      method: "POST",
      headers,
      body: JSON.stringify({
        myUrl: "https://acme.example/",
        myBrandName: "Acme GEO",
        language: "en",
        factAudit: parsedAudit,
        competitorDiff: parsedComp,
      }),
    });
    expect(planRes.status).toBe(200);
    const planJson = (await planRes.json()) as {
      plan: GeoActionPlan;
      historyId: string;
    };
    const parsedPlan = GeoActionPlanSchema.parse(planJson.plan);
    expect(planJson.historyId).toBeTruthy();
    expect(parsedPlan.historyId).toBe(planJson.historyId);
    expect(parsedPlan.modifySiteTasks.length).toBeGreaterThan(0);
    expect(parsedPlan.createContentTasks.length).toBeGreaterThan(0);
    expect(parsedPlan.offsiteChannels.length).toBeGreaterThan(0);

    // 5. Verify all 3 history items are persisted & filterable via GET /api/history
    const factHistoryRes = await app.request("/api/history?type=fact_audit");
    expect(factHistoryRes.status).toBe(200);
    const factHistory = (await factHistoryRes.json()) as HistoryListResponse;
    expect(factHistory.items.some((item) => item.id === factsJson.historyId)).toBe(true);

    const compHistoryRes = await app.request("/api/history?type=competitor_gap");
    expect(compHistoryRes.status).toBe(200);
    const compHistory = (await compHistoryRes.json()) as HistoryListResponse;
    expect(compHistory.items.some((item) => item.id === compJson.historyId)).toBe(true);

    const planHistoryRes = await app.request("/api/history?type=action_plan");
    expect(planHistoryRes.status).toBe(200);
    const planHistory = (await planHistoryRes.json()) as HistoryListResponse;
    expect(planHistory.items.some((item) => item.id === planJson.historyId)).toBe(true);
  });

  it("runs citation-probe with and without campaignId and saves snapshots only for existing campaigns", async () => {
    const harness = await createTempHarness();
    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      llmClientFactory: () => createMockProbeLlm("improved"),
      homeDir: harness.tempDir,
      env: {},
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    const headers = {
      "Content-Type": "application/json",
      "X-OpenGEO-Token": csrfToken,
    };

    // Without campaignId
    const probe1Res = await app.request("/api/diagnostics/citation-probe", {
      method: "POST",
      headers,
      body: JSON.stringify({
        myBrand: { name: "Acme GEO", domain: "acme.example" },
        competitors: [{ name: "RivalAI", domain: "rivalai.example" }],
        queries: ["best GEO tool for SaaS teams", "open-source AI search citation tracker"],
        language: "en",
      }),
    });
    expect(probe1Res.status).toBe(200);
    const probe1 = (await probe1Res.json()) as {
      report: CitationProbeReport;
      historyId: string;
      snapshotId?: string;
    };
    expect(CitationProbeReportSchema.parse(probe1.report).probeMode).toBe("web_search");
    expect(probe1.report.myMentionRate).toBe(100);
    expect(probe1.historyId).toBeTruthy();
    expect(probe1.snapshotId).toBeUndefined();

    // With non-existent campaignId -> succeeds without snapshotId
    const probeMissingCampRes = await app.request("/api/diagnostics/citation-probe", {
      method: "POST",
      headers,
      body: JSON.stringify({
        myBrand: { name: "Acme GEO", domain: "acme.example" },
        competitors: [{ name: "RivalAI", domain: "rivalai.example" }],
        queries: ["best GEO tool for SaaS teams"],
        language: "en",
        campaignId: "camp_does_not_exist",
        snapshotLabel: "Should Skip",
      }),
    });
    expect(probeMissingCampRes.status).toBe(200);
    const probeMissingCamp = (await probeMissingCampRes.json()) as {
      historyId: string;
      snapshotId?: string;
    };
    expect(probeMissingCamp.historyId).toBeTruthy();
    expect(probeMissingCamp.snapshotId).toBeUndefined();

    // Create a real campaign and run citation-probe with campaignId + snapshotLabel
    const createCampRes = await app.request("/api/impact/campaigns", {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "Q1 SaaS GEO Launch",
        myBrandName: "Acme GEO",
        myUrl: "https://acme.example/",
        competitors: [{ name: "RivalAI", domain: "rivalai.example" }],
        trackedQueries: ["best GEO tool for SaaS teams", "open-source AI search citation tracker"],
        language: "en",
      }),
    });
    expect(createCampRes.status).toBe(201);
    const { campaign } = (await createCampRes.json()) as { campaign: GeoCampaign };

    const probeWithCampRes = await app.request("/api/diagnostics/citation-probe", {
      method: "POST",
      headers,
      body: JSON.stringify({
        myBrand: { name: "Acme GEO", domain: "acme.example" },
        competitors: [{ name: "RivalAI", domain: "rivalai.example" }],
        queries: ["best GEO tool for SaaS teams"],
        language: "en",
        campaignId: campaign.id,
        snapshotLabel: "Initial Probe",
      }),
    });
    expect(probeWithCampRes.status).toBe(200);
    const probeWithCamp = (await probeWithCampRes.json()) as {
      report: CitationProbeReport;
      historyId: string;
      snapshotId?: string;
    };
    expect(probeWithCamp.snapshotId).toBeTruthy();

    // Confirm history persisted AND snapshot linked to campaign
    const historyRes = await app.request("/api/history?type=competitor_gap");
    const history = (await historyRes.json()) as HistoryListResponse;
    expect(history.items.some((item) => item.id === probeWithCamp.historyId)).toBe(true);

    const summaryRes = await app.request(`/api/impact/campaigns/${campaign.id}/summary`);
    expect(summaryRes.status).toBe(200);
    const summary = (await summaryRes.json()) as {
      snapshots: Array<{ id: string; label: string }>;
    };
    expect(summary.snapshots).toHaveLength(1);
    expect(summary.snapshots[0]?.id).toBe(probeWithCamp.snapshotId);
    expect(summary.snapshots[0]?.label).toBe("Initial Probe");
  });

  it("supports full Q4 impact lifecycle: campaigns, before/after snapshots, metrics, zero-network summary, Freepost Pro sync, and EN/ZH executive brief", async () => {
    const harness = await createTempHarness();
    const { fetchMock: freepostFetch, calls: freepostCalls } = createMockFreepostProFetch();
    const diagnosticFetcher = createMockDiagnosticFetcher();

    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      diagnosticFetcher,
      freepostFetch,
      llmClientFactory: () => createMockProbeLlm("improved"),
      homeDir: harness.tempDir,
      env: {
        FREEPOST_API_KEY: "fp_live_test_secret_1234567890",
      },
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    const headers = {
      "Content-Type": "application/json",
      "X-OpenGEO-Token": csrfToken,
    };

    // 1. Campaigns CRUD: GET empty -> POST -> GET -> PATCH
    const emptyListRes = await app.request("/api/impact/campaigns");
    expect(emptyListRes.status).toBe(200);
    expect((await emptyListRes.json()) as { campaigns: GeoCampaign[] }).toEqual({ campaigns: [] });

    const createRes = await app.request("/api/impact/campaigns", {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "Acme Q1 GEO Growth",
        myBrandName: "Acme GEO",
        myUrl: "https://acme.example/",
        competitors: [{ name: "RivalAI", domain: "rivalai.example" }],
        trackedQueries: ["best GEO tool for SaaS teams", "open-source AI search citation tracker"],
        language: "en",
        defaultAcvUsd: 1200,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { campaign: GeoCampaign };
    const campaignId = created.campaign.id;
    expect(created.campaign.defaultAcvUsd).toBe(1200);

    const listRes = await app.request("/api/impact/campaigns");
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { campaigns: GeoCampaign[] };
    expect(listed.campaigns).toHaveLength(1);
    expect(listed.campaigns[0]?.id).toBe(campaignId);

    const patchRes = await app.request(`/api/impact/campaigns/${campaignId}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        name: "Acme Q1 GEO Campaign (Updated)",
        defaultAcvUsd: 1500,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { campaign: GeoCampaign };
    expect(patched.campaign.name).toBe("Acme Q1 GEO Campaign (Updated)");
    expect(patched.campaign.defaultAcvUsd).toBe(1500);

    // 2. Save Baseline snapshot (supplied report) + Day 14 snapshot (live probe via LLM)
    const snap1Res = await app.request(`/api/impact/campaigns/${campaignId}/snapshots`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        label: "Baseline",
        report: createBaselineReport(),
      }),
    });
    expect(snap1Res.status).toBe(201);
    const snap1 = (await snap1Res.json()) as {
      snapshot: { id: string; label: string; myMentionRate: number };
      historyId?: string;
    };
    expect(snap1.snapshot.label).toBe("Baseline");
    expect(snap1.snapshot.myMentionRate).toBe(50);
    expect(snap1.historyId).toBeUndefined();

    // Ensure distinct created_at ordering between Baseline and Day 14
    await sleepMs(10);

    const snap2Res = await app.request(`/api/impact/campaigns/${campaignId}/snapshots`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        label: "Day 14",
        preferWebSearch: true,
      }),
    });
    expect(snap2Res.status).toBe(201);
    const snap2 = (await snap2Res.json()) as {
      snapshot: { id: string; label: string; myMentionRate: number; myAvgRank: number | null };
      historyId?: string;
    };
    expect(snap2.snapshot.label).toBe("Day 14");
    expect(snap2.snapshot.myMentionRate).toBe(100);
    expect(snap2.snapshot.myAvgRank).toBe(1);
    expect(snap2.historyId).toBeTruthy();

    // Verify impact_snapshot history item recorded
    const snapHistRes = await app.request("/api/history?type=impact_snapshot");
    expect(snapHistRes.status).toBe(200);
    const snapHist = (await snapHistRes.json()) as HistoryListResponse;
    expect(snapHist.items.some((item) => item.id === snap2.historyId)).toBe(true);

    // 3. Default GET /summary MUST make ZERO Freepost calls and compute real before/after comparison
    const defaultSummaryRes = await app.request(`/api/impact/campaigns/${campaignId}/summary`);
    expect(defaultSummaryRes.status).toBe(200);
    expect(freepostFetch).toHaveBeenCalledTimes(0);

    const defaultSummary = (await defaultSummaryRes.json()) as {
      campaign: GeoCampaign;
      snapshots: Array<{ id: string; label: string }>;
      comparison: {
        baseline: { label: string };
        latest: { label: string };
        mentionRateDelta: number;
        avgRankDelta: number | null;
        citedUrlDelta: number;
        queryTransitions: Array<{ query: string; status: string }>;
      } | null;
      metrics: unknown[];
      freepostImpact: FreepostImpactSummary | null;
      commercialValue: {
        measuredActuals: { citationLiftPercent: number | null; freepostViews: number };
        estimatedPipeline: { estimatedPipelineUsd: number | null };
      };
      attributionKit: {
        utmLinks: Array<{ platform: string; url: string; utmMedium: string }>;
        snippets: {
          ga4: { regex: string };
          plausible: { snippet: string };
          umami: { snippet: string };
        };
      };
    };

    expect(defaultSummary.freepostImpact).toBeNull();
    expect(defaultSummary.snapshots).toHaveLength(2);
    expect(defaultSummary.snapshots[0]?.label).toBe("Day 14");
    expect(defaultSummary.snapshots[1]?.label).toBe("Baseline");
    expect(defaultSummary.comparison).not.toBeNull();
    expect(defaultSummary.comparison?.baseline.label).toBe("Baseline");
    expect(defaultSummary.comparison?.latest.label).toBe("Day 14");
    expect(defaultSummary.comparison?.mentionRateDelta).toBe(50);
    expect(defaultSummary.comparison?.avgRankDelta).toBe(-1); // #2 -> #1 = -1 (improved)
    expect(defaultSummary.comparison?.citedUrlDelta).toBeGreaterThan(0);
    expect(
      defaultSummary.comparison?.queryTransitions.some((t) => t.status === "new_mention"),
    ).toBe(true);
    expect(defaultSummary.comparison?.queryTransitions.some((t) => t.status === "improved")).toBe(
      true,
    );
    expect(defaultSummary.commercialValue.measuredActuals.citationLiftPercent).toBe(50);
    expect(defaultSummary.commercialValue.measuredActuals.freepostViews).toBe(0);
    expect(defaultSummary.attributionKit.utmLinks.length).toBeGreaterThanOrEqual(6);
    expect(defaultSummary.attributionKit.utmLinks[0]?.utmMedium).toBe("geo_citation");
    expect(defaultSummary.attributionKit.snippets.ga4.regex).toContain("perplexity");

    // 4. Log commercial metrics (omitting campaignId in body -> filled from :id)
    const metricRes = await app.request(`/api/impact/campaigns/${campaignId}/metrics`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        periodStart: "2026-12-01",
        periodEnd: "2026-12-15",
        aiReferralVisits: 420,
        socialReferralVisits: 580,
        signups: 30,
        paidConversions: 4,
        actualRevenueUsd: 6000,
        campaignCostUsd: 1500,
        avgCustomerValueUsd: 1500,
        estimatedLeadToPaidRate: 0.2,
        notes: "GA4 + Stripe verified attribution",
      }),
    });
    expect(metricRes.status).toBe(201);
    const { metric } = (await metricRes.json()) as {
      metric: { id: string; campaignId: string };
    };
    expect(metric.campaignId).toBe(campaignId);

    // Confirm real measuredActuals ROI/CAC + estimatedPipeline in summary (still zero Freepost calls!)
    const metricsSummaryRes = await app.request(
      `/api/impact/campaigns/${campaignId}/summary?assumedCpcUsd=3`,
    );
    expect(metricsSummaryRes.status).toBe(200);
    expect(freepostFetch).toHaveBeenCalledTimes(0);

    const metricsSummary = (await metricsSummaryRes.json()) as {
      commercialValue: {
        measuredActuals: {
          totalAiReferralVisits: number;
          totalSocialReferralVisits: number;
          totalSignups: number;
          totalPaidConversions: number;
          actualRevenueUsd: number;
          totalCostUsd: number;
          netRoiPercent: number | null;
          cacUsd: number | null;
        };
        estimatedPipeline: {
          estimatedPipelineUsd: number | null;
          equivalentPaidMediaValueUsd: number | null;
          assumptions: string[];
        };
      };
    };

    expect(metricsSummary.commercialValue.measuredActuals.totalAiReferralVisits).toBe(420);
    expect(metricsSummary.commercialValue.measuredActuals.totalSocialReferralVisits).toBe(580);
    expect(metricsSummary.commercialValue.measuredActuals.actualRevenueUsd).toBe(6000);
    expect(metricsSummary.commercialValue.measuredActuals.totalCostUsd).toBe(1500);
    // Net ROI = (6000 - 1500) / 1500 * 100 = 300%
    expect(metricsSummary.commercialValue.measuredActuals.netRoiPercent).toBe(300);
    // CAC = 1500 / 4 = $375
    expect(metricsSummary.commercialValue.measuredActuals.cacUsd).toBe(375);
    // Estimated Pipeline = 30 signups * 0.2 * $1500 = $9000
    expect(metricsSummary.commercialValue.estimatedPipeline.estimatedPipelineUsd).toBe(9000);
    // Equivalent Paid Media Value = (420 + 580) * $3 = $3000
    expect(metricsSummary.commercialValue.estimatedPipeline.equivalentPaidMediaValueUsd).toBe(3000);
    expect(metricsSummary.commercialValue.estimatedPipeline.assumptions.length).toBeGreaterThan(0);

    // 5. Explicit POST /freepost-sync (Pro analytics + LEAD comments + recomputed commercialValue)
    const syncRes = await app.request(`/api/impact/campaigns/${campaignId}/freepost-sync`, {
      method: "POST",
      headers,
      body: JSON.stringify({ period: "30d" }),
    });
    expect(syncRes.status).toBe(200);
    const syncJson = (await syncRes.json()) as {
      freepostImpact: FreepostImpactSummary;
      commercialValue: CommercialValueSummary;
    };
    const freepostImpact = FreepostImpactSummarySchema.parse(syncJson.freepostImpact);
    const syncedCommercialValue = CommercialValueSummarySchema.parse(syncJson.commercialValue);
    expect(freepostImpact.connected).toBe(true);
    expect(freepostImpact.plan).toBe("pro");
    expect(freepostImpact.analyticsAvailable).toBe(true);
    expect(freepostImpact.commentsAvailable).toBe(true);
    expect(freepostImpact.totalViews).toBe(18400);
    expect(freepostImpact.totalLikes).toBe(430);
    expect(freepostImpact.totalComments).toBe(80);
    expect(freepostImpact.totalShares).toBe(132);
    expect(freepostImpact.buyingLeadsCount).toBe(2);
    expect(freepostImpact.sampleBuyingLeads).toHaveLength(2);
    expect(syncedCommercialValue.measuredActuals.freepostViews).toBe(18400);
    expect(syncedCommercialValue.measuredActuals.freepostBuyingLeads).toBe(2);
    expect(syncedCommercialValue.measuredActuals.citationLiftPercent).toBe(50);
    expect(syncedCommercialValue.measuredActuals.netRoiPercent).toBe(300);
    // 2 Freepost buying leads + 30 signups = 32 * 0.2 * $1500 = $9600
    expect(syncedCommercialValue.estimatedPipeline.estimatedPipelineUsd).toBe(9600);
    expect(freepostCalls.some((call) => call.url.includes("/api/v1/analytics/performance"))).toBe(
      true,
    );
    expect(freepostCalls.some((call) => call.url.includes("/api/v1/comments"))).toBe(true);

    // Opt-in GET /summary?includeFreepost=true&period=7d merges Freepost views & buying leads
    const optInSummaryRes = await app.request(
      `/api/impact/campaigns/${campaignId}/summary?includeFreepost=true&period=7d`,
    );
    expect(optInSummaryRes.status).toBe(200);
    const optInSummary = (await optInSummaryRes.json()) as {
      freepostImpact: FreepostImpactSummary | null;
      commercialValue: {
        measuredActuals: { freepostViews: number; freepostBuyingLeads: number };
        estimatedPipeline: { estimatedPipelineUsd: number | null };
      };
    };
    expect(optInSummary.freepostImpact?.totalViews).toBe(18400);
    expect(optInSummary.commercialValue.measuredActuals.freepostViews).toBe(18400);
    expect(optInSummary.commercialValue.measuredActuals.freepostBuyingLeads).toBe(2);
    // Estimated pipeline now includes 2 Freepost buying leads + 30 signups = 32 * 0.2 * 1500 = 9600
    expect(optInSummary.commercialValue.estimatedPipeline.estimatedPipelineUsd).toBe(9600);

    // 6. Generate real factAudit + competitorDiff + actionPlan to feed into Executive Brief
    const factsRes = await app.request("/api/diagnostics/facts", {
      method: "POST",
      headers,
      body: JSON.stringify({ url: "https://acme.example/", brandName: "Acme GEO" }),
    });
    const { audit: factAudit } = (await factsRes.json()) as { audit: VerifiableFactAudit };

    const compRes = await app.request("/api/diagnostics/competitors", {
      method: "POST",
      headers,
      body: JSON.stringify({
        myUrl: "https://acme.example/",
        competitorUrls: ["https://rivalai.example/"],
        myBrandName: "Acme GEO",
        competitorNames: ["RivalAI"],
      }),
    });
    const { report: competitorDiff } = (await compRes.json()) as { report: CompetitorDiffReport };

    const planRes = await app.request("/api/diagnostics/action-plan", {
      method: "POST",
      headers,
      body: JSON.stringify({
        myUrl: "https://acme.example/",
        myBrandName: "Acme GEO",
        language: "en",
        factAudit,
        competitorDiff,
      }),
    });
    const { plan: actionPlan } = (await planRes.json()) as { plan: GeoActionPlan };

    // 7. POST /executive-brief (EN & ZH 4-question Markdown reports)
    const briefEnRes = await app.request(`/api/impact/campaigns/${campaignId}/executive-brief`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        language: "en",
        factAudit,
        competitorDiff,
        actionPlan,
        freepostImpact,
      }),
    });
    expect(briefEnRes.status).toBe(200);
    const { brief: briefEn } = (await briefEnRes.json()) as { brief: ExecutiveBrief };
    const parsedEn = ExecutiveBriefSchema.parse(briefEn);
    expect(parsedEn.campaignName).toBe("Acme Q1 GEO Campaign (Updated)");
    expect(parsedEn.q1WhyCompetitorsWin.length).toBeGreaterThan(0);
    expect(parsedEn.q2MissingVerifiableInfo.length).toBeGreaterThan(0);
    expect(parsedEn.q3ActionPlanSummary.length).toBeGreaterThan(0);
    expect(parsedEn.q4CommercialValueSummary.length).toBeGreaterThan(0);
    expect(parsedEn.markdownReport).toContain("# Executive GEO Brief:");
    expect(parsedEn.markdownReport).toContain("## 1. Why Did AI Recommend Competitors?");
    expect(parsedEn.markdownReport).toContain(
      "## 2. What Verifiable Information Is Our Product Missing?",
    );
    expect(parsedEn.markdownReport).toContain(
      "## 3. What Content Should We Modify or Create, and Where Should We Publish?",
    );
    expect(parsedEn.markdownReport).toContain(
      "## 4. How Much Real Commercial Value Did It Generate?",
    );
    expect(parsedEn.markdownReport).toContain("$6,000");

    const briefZhRes = await app.request(`/api/impact/campaigns/${campaignId}/executive-brief`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        language: "zh",
        freepostImpact,
      }),
    });
    expect(briefZhRes.status).toBe(200);
    const { brief: briefZh } = (await briefZhRes.json()) as { brief: ExecutiveBrief };
    const parsedZh = ExecutiveBriefSchema.parse(briefZh);
    expect(parsedZh.markdownReport).toContain("# GEO 高管一页纸简报：");
    expect(parsedZh.markdownReport).toContain("## 1. 为什么 AI 推荐了竞品？");
    expect(parsedZh.markdownReport).toContain("## 2. 我们的产品缺失哪些可验证信息？");
    expect(parsedZh.markdownReport).toContain("## 3. 应该修改、创作哪些内容，以及发布到哪里？");
    expect(parsedZh.markdownReport).toContain("## 4. 实际产生了多少商业价值？");

    // 8. Delete snapshot, delete metric, delete campaign + verify 404 thereafter
    const delSnapRes = await app.request(
      `/api/impact/campaigns/${campaignId}/snapshots/${snap1.snapshot.id}`,
      { method: "DELETE", headers: { "X-OpenGEO-Token": csrfToken } },
    );
    expect(delSnapRes.status).toBe(200);
    expect((await delSnapRes.json()) as { ok: boolean }).toEqual({ ok: true });

    const delSnapAgainRes = await app.request(
      `/api/impact/campaigns/${campaignId}/snapshots/${snap1.snapshot.id}`,
      { method: "DELETE", headers: { "X-OpenGEO-Token": csrfToken } },
    );
    expect(delSnapAgainRes.status).toBe(404);

    const delMetricRes = await app.request(
      `/api/impact/campaigns/${campaignId}/metrics/${metric.id}`,
      { method: "DELETE", headers: { "X-OpenGEO-Token": csrfToken } },
    );
    expect(delMetricRes.status).toBe(200);
    expect((await delMetricRes.json()) as { ok: boolean }).toEqual({ ok: true });

    const delMetricAgainRes = await app.request(
      `/api/impact/campaigns/${campaignId}/metrics/${metric.id}`,
      { method: "DELETE", headers: { "X-OpenGEO-Token": csrfToken } },
    );
    expect(delMetricAgainRes.status).toBe(404);

    const delCampRes = await app.request(`/api/impact/campaigns/${campaignId}`, {
      method: "DELETE",
      headers: { "X-OpenGEO-Token": csrfToken },
    });
    expect(delCampRes.status).toBe(200);
    expect((await delCampRes.json()) as { ok: boolean }).toEqual({ ok: true });

    const afterDeleteSummary = await app.request(`/api/impact/campaigns/${campaignId}/summary`);
    expect(afterDeleteSummary.status).toBe(404);
  });

  it("enforces CSRF (403), 404 handling, and redacted error responses without leaking secrets or stack/cause", async () => {
    const harness = await createTempHarness();
    const leakedSecret = "sk-super-secret-token-9876543210";

    const { app, csrfToken, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      homeDir: harness.tempDir,
      env: {
        OPENAI_API_KEY: leakedSecret,
      },
      factAuditor: async () => {
        const err = new Error(`Upstream failure using key ${leakedSecret}`, {
          cause: { internalSecret: leakedSecret, rawSql: "SELECT * FROM secret" },
        });
        throw err;
      },
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    // 1. Mutating routes MUST return 403 CSRF_TOKEN_INVALID without X-OpenGEO-Token
    const noCsrfDiagnostics = await app.request("/api/diagnostics/facts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://acme.example/" }),
    });
    expect(noCsrfDiagnostics.status).toBe(403);
    expect(((await noCsrfDiagnostics.json()) as { error: { code: string } }).error.code).toBe(
      "CSRF_TOKEN_INVALID",
    );

    const noCsrfCampaign = await app.request("/api/impact/campaigns", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Unauthorized Campaign",
        myBrandName: "Acme",
        myUrl: "https://acme.example/",
      }),
    });
    expect(noCsrfCampaign.status).toBe(403);

    const noCsrfPatch = await app.request("/api/impact/campaigns/camp_missing", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Updated" }),
    });
    expect(noCsrfPatch.status).toBe(403);

    const noCsrfDelete = await app.request("/api/impact/campaigns/camp_missing", {
      method: "DELETE",
    });
    expect(noCsrfDelete.status).toBe(403);

    const noCsrfSync = await app.request("/api/impact/campaigns/camp_missing/freepost-sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(noCsrfSync.status).toBe(403);

    // 2. 404 handling for missing campaigns / snapshots / metrics
    const validHeaders = {
      "Content-Type": "application/json",
      "X-OpenGEO-Token": csrfToken,
    };

    const missingPatch = await app.request("/api/impact/campaigns/camp_nonexistent", {
      method: "PATCH",
      headers: validHeaders,
      body: JSON.stringify({ name: "Nope" }),
    });
    expect(missingPatch.status).toBe(404);

    const missingDelete = await app.request("/api/impact/campaigns/camp_nonexistent", {
      method: "DELETE",
      headers: { "X-OpenGEO-Token": csrfToken },
    });
    expect(missingDelete.status).toBe(404);

    const missingSummary = await app.request("/api/impact/campaigns/camp_nonexistent/summary");
    expect(missingSummary.status).toBe(404);

    const missingSnapshotPost = await app.request(
      "/api/impact/campaigns/camp_nonexistent/snapshots",
      {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({ label: "Day 1", report: createBaselineReport() }),
      },
    );
    expect(missingSnapshotPost.status).toBe(404);

    const missingMetricPost = await app.request("/api/impact/campaigns/camp_nonexistent/metrics", {
      method: "POST",
      headers: validHeaders,
      body: JSON.stringify({ periodStart: "2026-12-01", periodEnd: "2026-12-10" }),
    });
    expect(missingMetricPost.status).toBe(404);

    const missingFreepostSync = await app.request(
      "/api/impact/campaigns/camp_nonexistent/freepost-sync",
      {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({}),
      },
    );
    expect(missingFreepostSync.status).toBe(404);

    const missingBrief = await app.request(
      "/api/impact/campaigns/camp_nonexistent/executive-brief",
      {
        method: "POST",
        headers: validHeaders,
        body: JSON.stringify({ language: "en" }),
      },
    );
    expect(missingBrief.status).toBe(404);

    // 3. Redacted error handling: secret redacted, no stack or cause exposed
    const errRes = await app.request("/api/diagnostics/facts", {
      method: "POST",
      headers: validHeaders,
      body: JSON.stringify({ url: "https://acme.example/" }),
    });
    expect(errRes.status).toBe(500);
    const errText = await errRes.text();
    expect(errText).not.toContain(leakedSecret);
    expect(errText).not.toContain("rawSql");
    const errJson = JSON.parse(errText) as { error: Record<string, unknown> };
    expect(errJson.error.code).toBe("INTERNAL_ERROR");
    expect(errJson.error.stack).toBeUndefined();
    expect(errJson.error.cause).toBeUndefined();
  });

  it("enforces hosted Bearer auth and protects cross-campaign isolation, validation, and override apiKey redaction", async () => {
    const harness = await createTempHarness();
    const candidateOverrideKey = "fp_override_secret_abcde99999";

    const { app, close } = await createServerApp({
      storage: harness.storage,
      assetStore: harness.assetStore,
      mode: "hosted",
      accessToken: "hosted-bearer-token-xyz",
      homeDir: harness.tempDir,
      env: {},
      freepostImpactFetcher: async (opts) => {
        if (opts?.apiKey === candidateOverrideKey) {
          throw new Error(`Rejected key ${candidateOverrideKey}`);
        }
        return FreepostImpactSummarySchema.parse({
          connected: false,
          plan: null,
          analyticsAvailable: false,
          commentsAvailable: false,
          totalViews: 0,
          totalLikes: 0,
          totalComments: 0,
          totalShares: 0,
          buyingLeadsCount: 0,
          sampleBuyingLeads: [],
          syncedAt: new Date().toISOString(),
        });
      },
      skipRuntimeRules: true,
    });
    cleanupQueue.push(close);

    // Hosted mode rejects missing Bearer token with 401
    const unauthRes = await app.request("/api/impact/campaigns");
    expect(unauthRes.status).toBe(401);

    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: "Bearer hosted-bearer-token-xyz",
    };

    // Create two campaigns: A (empty competitors/queries) and B
    const campARes = await app.request("/api/impact/campaigns", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        name: "Campaign A",
        myBrandName: "Acme A",
        myUrl: "https://a.example/",
      }),
    });
    expect(campARes.status).toBe(201);
    const { campaign: campA } = (await campARes.json()) as { campaign: GeoCampaign };

    const campBRes = await app.request("/api/impact/campaigns", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        name: "Campaign B",
        myBrandName: "Acme B",
        myUrl: "https://b.example/",
      }),
    });
    expect(campBRes.status).toBe(201);
    const { campaign: campB } = (await campBRes.json()) as { campaign: GeoCampaign };

    // Running live snapshot on campaign without competitors fails cleanly with 400
    const liveSnapNoComp = await app.request(`/api/impact/campaigns/${campA.id}/snapshots`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ label: "Live Run" }),
    });
    expect(liveSnapNoComp.status).toBe(400);
    expect(((await liveSnapNoComp.json()) as { error: { code: string } }).error.code).toBe(
      "CAMPAIGN_MISSING_COMPETITORS",
    );

    // Save snapshot & metric under Campaign A, then attempt deleting via Campaign B -> 404!
    const snapARes = await app.request(`/api/impact/campaigns/${campA.id}/snapshots`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ label: "A Baseline", report: createBaselineReport() }),
    });
    expect(snapARes.status).toBe(201);
    const { snapshot: snapA } = (await snapARes.json()) as { snapshot: { id: string } };

    const crossDeleteSnap = await app.request(
      `/api/impact/campaigns/${campB.id}/snapshots/${snapA.id}`,
      { method: "DELETE", headers: { Authorization: "Bearer hosted-bearer-token-xyz" } },
    );
    expect(crossDeleteSnap.status).toBe(404);

    // Mismatched body campaignId on POST /metrics -> 400
    const mismatchMetric = await app.request(`/api/impact/campaigns/${campA.id}/metrics`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        campaignId: campB.id,
        periodStart: "2026-12-01",
        periodEnd: "2026-12-10",
      }),
    });
    expect(mismatchMetric.status).toBe(400);

    // Invalid summary query parameters -> 400
    const badSummaryQuery = await app.request(
      `/api/impact/campaigns/${campA.id}/summary?period=365d`,
      { headers: { Authorization: "Bearer hosted-bearer-token-xyz" } },
    );
    expect(badSummaryQuery.status).toBe(400);

    const badCpcQuery = await app.request(
      `/api/impact/campaigns/${campA.id}/summary?assumedCpcUsd=-5`,
      { headers: { Authorization: "Bearer hosted-bearer-token-xyz" } },
    );
    expect(badCpcQuery.status).toBe(400);

    // Override apiKey thrown error MUST be redacted from response body
    const syncErrRes = await app.request(`/api/impact/campaigns/${campA.id}/freepost-sync`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ apiKey: candidateOverrideKey }),
    });
    expect(syncErrRes.status).toBe(500);
    const syncErrText = await syncErrRes.text();
    expect(syncErrText).not.toContain(candidateOverrideKey);
  });
});
