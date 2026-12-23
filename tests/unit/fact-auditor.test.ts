import { describe, expect, it, vi } from "vitest";
import { auditVerifiableFacts, discoverSameOriginSubpages } from "../../src/core/audit/index.js";
import type { SafeFetcher, SsrfFetchResult } from "../../src/core/scraper/index.js";
import {
  VERIFIABLE_FACT_CATEGORIES,
  VerifiableFactAuditSchema,
} from "../../src/shared/schemas/diagnostic.js";

function makeFixtureFetcher(
  routes: Record<string, { status: number; text: string; contentType?: string; finalUrl?: string }>,
): { fetcher: SafeFetcher; requestedUrls: string[] } {
  const requestedUrls: string[] = [];
  const fetcher: SafeFetcher = async (rawUrl: string): Promise<SsrfFetchResult> => {
    requestedUrls.push(rawUrl);
    const entry = routes[rawUrl];
    if (!entry) {
      return {
        status: 404,
        finalUrl: rawUrl,
        headers: { "content-type": "text/plain" },
        text: "Not Found",
        contentType: "text/plain",
        byteLength: 9,
        truncated: false,
      };
    }
    const contentType = entry.contentType ?? "text/html; charset=utf-8";
    return {
      status: entry.status,
      finalUrl: entry.finalUrl ?? rawUrl,
      headers: { "content-type": contentType },
      text: entry.text,
      contentType,
      byteLength: Buffer.byteLength(entry.text, "utf8"),
      truncated: false,
    };
  };
  return { fetcher, requestedUrls };
}

const RICH_HOME_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>VectorKit — Embedded Search Engine</title>
    <meta name="description" content="Local-first hybrid search engine with sub-10ms latency, transparent pricing, and MIT-licensed SDKs." />
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "Organization",
            "name": "VectorKit Inc.",
            "url": "https://vectorkit.example.com"
          },
          {
            "@type": "SoftwareApplication",
            "name": "VectorKit",
            "applicationCategory": "DeveloperApplication",
            "dateModified": "2026-04-12"
          },
          {
            "@type": "FAQPage",
            "mainEntity": [
              {
                "@type": "Question",
                "name": "Does VectorKit require a cloud database?",
                "acceptedAnswer": {
                  "@type": "Answer",
                  "text": "No. VectorKit runs locally on SQLite with optional replication."
                }
              }
            ]
          }
        ]
      }
    </script>
  </head>
  <body>
    <header>
      <nav>
        <a href="/pricing">Pricing</a>
        <a href="/compare">Compare</a>
        <a href="/docs">Docs</a>
        <a href="/faq">FAQ</a>
        <a href="/about">About</a>
        <a href="/customers">Customers</a>
        <a href="https://evil-tracker.example.org/pricing">External Partner</a>
        <a href="https://other-domain.example.net/docs">Other Site</a>
      </nav>
    </header>
    <main>
      <h1>VectorKit</h1>
      <p>Built for AI engineers and indie SaaS teams needing predictable search latency. VectorKit does not replace distributed multi-petabyte data warehouses and is not designed for analytical OLAP workloads.</p>
      <h2>Verified Performance Benchmarks</h2>
      <p>Across 2,400 developer teams and 18,500 GitHub stars, VectorKit delivers 8ms p95 query latency with 99.95% uptime SLA and 94.2% recall accuracy.</p>
      <table>
        <thead>
          <tr><th>Engine</th><th>p95 Latency</th><th>Recall Accuracy</th></tr>
        </thead>
        <tbody>
          <tr><td>VectorKit</td><td>8ms</td><td>94.2%</td></tr>
          <tr><td>LegacyCloudDB</td><td>62ms</td><td>89.1%</td></tr>
        </tbody>
      </table>
      <h2>Customer Proof</h2>
      <blockquote>"Cutting p95 search latency from 65ms to 8ms saved us $1,800/mo." — Elena Park, CTO at Northstar Labs</blockquote>
      <p>See verified reviews on <a href="https://www.g2.com/products/vectorkit/reviews">G2</a> and source code on <a href="https://github.com/vectorkit/vectorkit">GitHub</a>.</p>
    </main>
    <footer>
      <p>Updated on <time datetime="2026-04-12">2026-04-12</time> · VectorKit Inc. · <a href="mailto:support@vectorkit.example.com">support@vectorkit.example.com</a> · <a href="/privacy">Privacy Policy</a></p>
    </footer>
  </body>
</html>`;

const RICH_PRICING_HTML = `<!doctype html>
<html lang="en">
  <head><title>Pricing | VectorKit</title></head>
  <body>
    <main>
      <h1>Transparent Pricing</h1>
      <p>Free tier: $0/mo forever, no credit card required, includes 100,000 queries/mo and 5GB storage.</p>
      <p>Pro plan: $49/mo per workspace, includes 5,000,000 queries/mo, 10 seats, and 100GB storage.</p>
    </main>
  </body>
</html>`;

const RICH_COMPARE_HTML = `<!doctype html>
<html lang="en">
  <head><title>VectorKit vs Pinecone | Comparison</title></head>
  <body>
    <main>
      <h1>VectorKit vs Pinecone: Alternative to Managed Cloud Indexes</h1>
      <table>
        <thead>
          <tr><th>Feature</th><th>VectorKit</th><th>Pinecone</th></tr>
        </thead>
        <tbody>
          <tr><td>Starter Price</td><td>$0/mo local</td><td>$70/mo cloud</td></tr>
          <tr><td>Deployment</td><td>Embedded SQLite / Docker</td><td>Managed cloud only</td></tr>
        </tbody>
      </table>
    </main>
  </body>
</html>`;

const RICH_DOCS_HTML = `<!doctype html>
<html lang="en">
  <head><title>Technical Specs & Limits | VectorKit Docs</title></head>
  <body>
    <main>
      <h1>Technical Specifications</h1>
      <p>VectorKit v2.4.0 supports Node.js >=22, Python >=3.10, REST API v2, Docker, and SQLite. Released under MIT License with GDPR compliance.</p>
      <p>Rate limit: up to 500 req/s per node, maximum 50 MB per batch upload, and up to 128 concurrent connections.</p>
    </main>
  </body>
</html>`;

const RICH_AI_INFO_MD = `# VectorKit AI Info

- Pricing: Free $0/mo, Pro $49/mo
- Limits: up to 500 req/s, 50 MB batch max
- Updated: 2026-04-12
`;

const RICH_LLMS_TXT = `# VectorKit

> Embedded hybrid search engine with verifiable benchmarks.

## Core Pages
- [AI Info](https://vectorkit.example.com/ai-info.md)
- [Pricing](https://vectorkit.example.com/pricing)
- [Docs](https://vectorkit.example.com/docs)
`;

const VAGUE_MARKETING_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>VagueCloud — Reimagine Tomorrow</title>
  </head>
  <body>
    <main>
      <h1>Reimagine Your Digital Journey</h1>
      <p>VagueCloud empowers modern enterprises to unlock synergy and move faster at scale.</p>
      <p>Flexible enterprise solutions tailored to your vision. Contact sales for custom pricing and request a demo.</p>
      <p>Customers everywhere love our seamless, next-generation experience.</p>
    </main>
  </body>
</html>`;

describe("Q2 Verifiable Fact Auditor & anti-hallucination ai-info.md generator", () => {
  it("scores a rich product site high across all 8 categories and quotes real on-site evidence", async () => {
    const { fetcher, requestedUrls } = makeFixtureFetcher({
      "https://vectorkit.example.com/": { status: 200, text: RICH_HOME_HTML },
      "https://vectorkit.example.com/pricing": { status: 200, text: RICH_PRICING_HTML },
      "https://vectorkit.example.com/compare": { status: 200, text: RICH_COMPARE_HTML },
      "https://vectorkit.example.com/docs": { status: 200, text: RICH_DOCS_HTML },
      "https://vectorkit.example.com/faq": {
        status: 200,
        text: "<html><body><h1>FAQ</h1><details><summary>Is there a free plan?</summary>Yes, $0/mo forever.</details></body></html>",
      },
      "https://vectorkit.example.com/about": {
        status: 200,
        text: "<html><body><h1>About VectorKit</h1><p>Founded by search engineers.</p></body></html>",
      },
      "https://vectorkit.example.com/customers": {
        status: 200,
        text: "<html><body><h1>Customers</h1><p>Case study with Acme Robotics.</p></body></html>",
      },
      "https://vectorkit.example.com/ai-info.md": {
        status: 200,
        text: RICH_AI_INFO_MD,
        contentType: "text/markdown; charset=utf-8",
      },
      "https://vectorkit.example.com/llms.txt": {
        status: 200,
        text: RICH_LLMS_TXT,
        contentType: "text/plain; charset=utf-8",
      },
    });

    const report = await auditVerifiableFacts(
      { url: "https://vectorkit.example.com/", crawlSubpages: true, maxSubpages: 4 },
      { fetcher },
    );

    expect(() => VerifiableFactAuditSchema.parse(report)).not.toThrow();
    expect(report.categories.map((c) => c.category)).toEqual([...VERIFIABLE_FACT_CATEGORIES]);
    expect(report.overallScore).toBeGreaterThanOrEqual(85);
    expect(report.presentCount).toBe(8);
    expect(report.missingCount).toBe(0);

    for (const cat of report.categories) {
      expect(cat.status).toBe("present");
      expect(cat.evidenceFound.length).toBeGreaterThan(0);
      expect(cat.evidenceFound.length).toBeLessThanOrEqual(3);
    }

    // Strict same-origin enforcement: external links on homepage must NEVER be requested.
    for (const reqUrl of requestedUrls) {
      expect(new URL(reqUrl).origin).toBe("https://vectorkit.example.com");
    }
    expect(requestedUrls.some((u) => u.includes("evil-tracker.example.org"))).toBe(false);
    expect(requestedUrls.some((u) => u.includes("other-domain.example.net"))).toBe(false);

    // Subpage cap: main URL + at most 4 subpages = <= 5 total scanned URLs.
    expect(report.scannedUrls.length).toBeLessThanOrEqual(5);
    expect(
      report.scannedUrls.every((u) => new URL(u).origin === "https://vectorkit.example.com"),
    ).toBe(true);

    // Verified offers extracted into productJsonLd without placeholders.
    const graph = report.productJsonLd["@graph"] as Array<Record<string, unknown>>;
    const appNode = graph.find((node) => node["@type"] === "SoftwareApplication");
    expect(appNode?.applicationCategory).toBe("DeveloperApplication");
    expect(JSON.stringify(appNode?.offers)).toContain("USD");
  });

  it("flags vague marketing sites honestly and NEVER fabricates missing prices or stats in aiInfoMd", async () => {
    const { fetcher } = makeFixtureFetcher({
      "https://vague.example.com/": { status: 200, text: VAGUE_MARKETING_HTML },
    });

    const report = await auditVerifiableFacts(
      { url: "https://vague.example.com/", brandName: "VagueCloud" },
      { fetcher },
    );

    expect(() => VerifiableFactAuditSchema.parse(report)).not.toThrow();
    expect(report.overallScore).toBeLessThan(20);
    expect(report.missingCount).toBeGreaterThanOrEqual(6);
    expect(report.criticalGaps.length).toBeGreaterThanOrEqual(4);

    const byCat = new Map(report.categories.map((c) => [c.category, c]));
    // Vague "contact sales" must NEVER be marked present!
    expect(byCat.get("pricing_numbers")?.status).toBe("partial");
    expect(byCat.get("pricing_numbers")?.score).toBeLessThanOrEqual(25);
    expect(byCat.get("specs_limits")?.status).toBe("missing");
    expect(byCat.get("quantitative_proof")?.status).toBe("missing");
    expect(byCat.get("competitor_comparisons")?.status).toBe("missing");
    expect(byCat.get("boundaries_scope")?.status).toBe("missing");
    expect(byCat.get("social_proof")?.status).toBe("missing");
    expect(byCat.get("machine_readable_facts")?.status).toBe("missing");

    // Anti-hallucination guardrail: explicit [VERIFY_AND_FILL:] markers & ZERO fabricated prices/metrics!
    const fillMatches = report.aiInfoMd.match(/\[VERIFY_AND_FILL:/g) ?? [];
    expect(fillMatches.length).toBeGreaterThanOrEqual(7);
    expect(report.aiInfoMd).not.toMatch(/\$\d/);
    expect(report.aiInfoMd).not.toMatch(/\d+%/);
    expect(report.aiInfoMd).not.toMatch(/\d+\s*ms\b/i);

    // JSON-LD offers must also use placeholders instead of fabricated currency numbers.
    const serializedLd = JSON.stringify(report.productJsonLd);
    expect(serializedLd).toContain("[VERIFY_AND_FILL:");
    expect(serializedLd).not.toMatch(/"price"\s*:\s*"\d/);
  });

  it("enforces strictly same-origin <=4 subpage discovery, skips cross-origin redirects, and respects crawlSubpages:false", async () => {
    const discovered = discoverSameOriginSubpages(
      "https://app.example.com/",
      `<html><body>
        <a href="/pricing">Pricing</a>
        <a href="/docs">Docs</a>
        <a href="/compare">Compare</a>
        <a href="/faq">FAQ</a>
        <a href="/about">About</a>
        <a href="/customers">Customers</a>
        <a href="https://cross-origin.example.org/pricing">Cross</a>
        <a href="javascript:void(0)">JS</a>
        <a href="/logo.png">Image</a>
      </body></html>`,
      4,
    );

    expect(discovered.length).toBeLessThanOrEqual(4);
    expect(discovered.every((u) => new URL(u).origin === "https://app.example.com")).toBe(true);
    expect(discovered.some((u) => u.includes("cross-origin.example.org"))).toBe(false);

    // Cross-origin redirect on a subpage must be dropped from scannedUrls.
    const { fetcher: redirectFetcher } = makeFixtureFetcher({
      "https://app.example.com/": {
        status: 200,
        text: '<html><body><a href="/pricing">Pricing</a><p>Hello world</p></body></html>',
      },
      "https://app.example.com/pricing": {
        status: 200,
        finalUrl: "https://external-billing.example.org/pricing",
        text: "<html><body><p>$99/mo external billing page</p></body></html>",
      },
    });

    const redirectReport = await auditVerifiableFacts(
      { url: "https://app.example.com/", maxSubpages: 2 },
      { fetcher: redirectFetcher },
    );
    expect(
      redirectReport.scannedUrls.every((u) => new URL(u).origin === "https://app.example.com"),
    ).toBe(true);
    expect(redirectReport.categories.find((c) => c.category === "pricing_numbers")?.status).toBe(
      "missing",
    );

    // crawlSubpages: false must not fetch HTML subpages like /pricing or /docs.
    const spyFetcher = vi.fn(async (rawUrl: string): Promise<SsrfFetchResult> => {
      if (rawUrl === "https://solo.example.com/") {
        return {
          status: 200,
          finalUrl: rawUrl,
          headers: { "content-type": "text/html" },
          text: '<html><body><a href="/pricing">Pricing</a><p>Solo page</p></body></html>',
          contentType: "text/html",
          byteLength: 72,
          truncated: false,
        };
      }
      return {
        status: 404,
        finalUrl: rawUrl,
        headers: { "content-type": "text/plain" },
        text: "Not Found",
        contentType: "text/plain",
        byteLength: 9,
        truncated: false,
      };
    });

    const soloReport = await auditVerifiableFacts(
      { url: "https://solo.example.com/", crawlSubpages: false },
      { fetcher: spyFetcher },
    );
    expect(soloReport.scannedUrls).toEqual(["https://solo.example.com/"]);
    const calledUrls = spyFetcher.mock.calls.map((c) => c[0]);
    expect(calledUrls).not.toContain("https://solo.example.com/pricing");
    expect(calledUrls).not.toContain("https://solo.example.com/docs");
  });

  it("extracts verifiable facts accurately on Chinese (ZH) product pages", async () => {
    const zhHtml = `<!doctype html>
    <html lang="zh-CN">
      <head><title>星图检索 — 本地知识库引擎</title></head>
      <body>
        <main>
          <h1>星图检索</h1>
          <p>专为研发团队打造，适合中小团队本地部署。不适合超大规模跨洲金融账务系统。</p>
          <p>价格透明：免费版 0元，专业版 ¥99/月（含 10000 次/月调用与 10 个项目），无需信用卡。</p>
          <p>支持 OpenAI、DeepSeek、SQLite 与 Docker，最高支持 500 并发，单次最多 50 MB，版本 v1.8.0。</p>
          <p>实测延迟 18毫秒，准确率 96.5%，已服务 3200+ 团队。与传统云端方案对比，本地成本降低 70%。</p>
          <p>创始人实测案例与知乎实测反馈，更新于 2026年5月，联系我们 support@xingtu.example.cn，查看隐私政策。</p>
        </main>
      </body>
    </html>`;

    const { fetcher } = makeFixtureFetcher({
      "https://xingtu.example.cn/": { status: 200, text: zhHtml },
    });

    const report = await auditVerifiableFacts(
      { url: "https://xingtu.example.cn/", crawlSubpages: false },
      { fetcher },
    );

    expect(() => VerifiableFactAuditSchema.parse(report)).not.toThrow();
    const byCat = new Map(report.categories.map((c) => [c.category, c]));
    expect(byCat.get("pricing_numbers")?.status).toBe("present");
    expect(byCat.get("specs_limits")?.status).toBe("present");
    expect(byCat.get("quantitative_proof")?.status).toBe("present");
    expect(byCat.get("boundaries_scope")?.status).toBe("present");
    expect(byCat.get("freshness_provenance")?.status).toBe("present");
  });

  it("extracts safe registrable roots and allows trusted docs.<root> subdomains while rejecting spoofed/external/untrusted hosts", async () => {
    const { getRegistrableRoot, isAllowedFirstPartyUrl } = await import(
      "../../src/core/audit/fact-auditor.js"
    );

    expect(getRegistrableRoot("www.acme.io")).toBe("acme.io");
    expect(getRegistrableRoot("docs.acme.co.uk")).toBe("acme.co.uk");
    expect(getRegistrableRoot("developers.acme.com.cn")).toBe("acme.com.cn");
    expect(getRegistrableRoot("127.0.0.1")).toBeNull();
    expect(getRegistrableRoot("[::1]")).toBeNull();
    expect(getRegistrableRoot("localhost")).toBeNull();
    expect(getRegistrableRoot("intranet")).toBeNull();
    expect(getRegistrableRoot("co.uk")).toBeNull();

    const mainUrl = new URL("https://www.acme.io/");
    expect(isAllowedFirstPartyUrl(new URL("https://www.acme.io/pricing"), mainUrl)).toBe(true);
    expect(isAllowedFirstPartyUrl(new URL("https://docs.acme.io/specs"), mainUrl)).toBe(true);
    expect(isAllowedFirstPartyUrl(new URL("https://help.acme.io/faq"), mainUrl)).toBe(true);
    expect(isAllowedFirstPartyUrl(new URL("https://developers.acme.io/api"), mainUrl)).toBe(true);
    expect(isAllowedFirstPartyUrl(new URL("https://acme.io.evil.com/docs"), mainUrl)).toBe(false);
    expect(isAllowedFirstPartyUrl(new URL("https://docs.otherbrand.com/"), mainUrl)).toBe(false);
    expect(isAllowedFirstPartyUrl(new URL("https://random.acme.io/promo"), mainUrl)).toBe(false);
    expect(isAllowedFirstPartyUrl(new URL("http://docs.acme.io/specs"), mainUrl)).toBe(false);
    expect(isAllowedFirstPartyUrl(new URL("https://sub.docs.acme.io/specs"), mainUrl)).toBe(false);
    // Multi-tenant hosting platforms must not allow cross-tenant pivoting.
    expect(
      isAllowedFirstPartyUrl(
        new URL("https://docs.github.io/"),
        new URL("https://mybrand.github.io/"),
      ),
    ).toBe(false);
  });

  it("scans linked https://docs.acme.io/specs from https://www.acme.io and marks specs_limits present while rejecting spoofed/untrusted domains", async () => {
    const homeHtml = `<!doctype html>
    <html lang="en">
      <head><title>Acme Cloud</title></head>
      <body>
        <nav>
          <a href="/pricing">Pricing</a>
          <a href="https://docs.acme.io/specs">Technical Specs</a>
          <a href="https://acme.io.evil.com/docs">Spoofed Docs</a>
          <a href="https://docs.otherbrand.com/">Other Brand Docs</a>
          <a href="https://random.acme.io/promo">Untrusted Subdomain</a>
          <a href="/compare">Compare</a>
        </nav>
        <main>
          <h1>Acme Cloud</h1>
          <p>Modern workflow automation for SaaS engineering teams.</p>
        </main>
      </body>
    </html>`;

    const docsSpecsHtml = `<!doctype html>
    <html lang="en">
      <head><title>Acme Cloud Specifications</title></head>
      <body>
        <main>
          <h1>Technical Specifications & Rate Limits</h1>
          <p>Acme Cloud v3.2.0 supports Node.js >=22, Python >=3.11, REST API v2, Docker, and PostgreSQL with SOC 2 Type II compliance.</p>
          <p>Rate limit: up to 1,000 req/s per workspace, maximum 50 MB payload per request, and up to 256 concurrent workers.</p>
          <table>
            <thead><tr><th>Capability</th><th>Limit / Version</th></tr></thead>
            <tbody>
              <tr><td>API Rate Limit</td><td>1,000 req/s</td></tr>
              <tr><td>Max Payload Storage</td><td>50 MB</td></tr>
            </tbody>
          </table>
        </main>
      </body>
    </html>`;

    const { fetcher, requestedUrls } = makeFixtureFetcher({
      "https://www.acme.io/": { status: 200, text: homeHtml },
      "https://docs.acme.io/specs": { status: 200, text: docsSpecsHtml },
      "https://www.acme.io/compare": {
        status: 200,
        finalUrl: "https://acme.io.evil.com/docs",
        text: "<html><body><p>$19/mo spoofed redirect content</p></body></html>",
      },
      "https://acme.io.evil.com/docs": {
        status: 200,
        text: "<html><body><p>Spoofed domain must never be fetched</p></body></html>",
      },
      "https://docs.otherbrand.com/": {
        status: 200,
        text: "<html><body><p>Other brand docs must never be fetched</p></body></html>",
      },
      "https://random.acme.io/promo": {
        status: 200,
        text: "<html><body><p>Untrusted subdomain must never be fetched</p></body></html>",
      },
    });

    const report = await auditVerifiableFacts(
      { url: "https://www.acme.io/", crawlSubpages: true, maxSubpages: 4 },
      { fetcher },
    );

    expect(() => VerifiableFactAuditSchema.parse(report)).not.toThrow();
    expect(report.scannedUrls).toContain("https://docs.acme.io/specs");
    expect(report.categories.find((c) => c.category === "specs_limits")?.status).toBe("present");

    // Spoofed/external/untrusted domains must NEVER be requested or absorbed post-redirect.
    expect(requestedUrls).not.toContain("https://acme.io.evil.com/docs");
    expect(requestedUrls).not.toContain("https://docs.otherbrand.com/");
    expect(requestedUrls).not.toContain("https://random.acme.io/promo");
    expect(report.scannedUrls).not.toContain("https://acme.io.evil.com/docs");
    expect(report.categories.find((c) => c.category === "pricing_numbers")?.status).toBe("missing");
  });

  it("probes https://docs.acme.io/ as a low-priority fallback when unlinked from the homepage", async () => {
    const unlinkedHomeHtml = `<!doctype html>
    <html lang="en">
      <head><title>Acme Platform</title></head>
      <body>
        <main>
          <h1>Acme Platform</h1>
          <p>Developer infrastructure for fast API shipping.</p>
        </main>
      </body>
    </html>`;

    const docsRootHtml = `<!doctype html>
    <html lang="en">
      <head><title>Acme Docs</title></head>
      <body>
        <main>
          <h1>Acme Technical Reference</h1>
          <p>Acme v2.1.0 integrates with Node.js >=20, Python >=3.10, REST API v2, and Docker under MIT License.</p>
          <p>Limits: up to 500 req/s, maximum 25 MB per batch, up to 100 concurrent jobs.</p>
        </main>
      </body>
    </html>`;

    const { fetcher, requestedUrls } = makeFixtureFetcher({
      "https://www.acme.io/": { status: 200, text: unlinkedHomeHtml },
      "https://docs.acme.io/": { status: 200, text: docsRootHtml },
    });

    const report = await auditVerifiableFacts(
      { url: "https://www.acme.io/", crawlSubpages: true, maxSubpages: 4 },
      { fetcher },
    );

    expect(() => VerifiableFactAuditSchema.parse(report)).not.toThrow();
    expect(requestedUrls).toContain("https://docs.acme.io/");
    expect(report.scannedUrls).toContain("https://docs.acme.io/");
    expect(report.categories.find((c) => c.category === "specs_limits")?.status).toBe("present");
  });
});
