import { describe, expect, it } from "vitest";
import { compareCompetitors } from "../../src/core/audit/index.js";
import type { SafeFetcher, SsrfFetchResult } from "../../src/core/scraper/index.js";
import { CompetitorDiffReportSchema } from "../../src/shared/schemas/diagnostic.js";

function makeFixtureFetcher(
  routes: Record<string, { status: number; text: string; contentType?: string }>,
): SafeFetcher {
  return async (rawUrl: string): Promise<SsrfFetchResult> => {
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
      finalUrl: rawUrl,
      headers: { "content-type": contentType },
      text: entry.text,
      contentType,
      byteLength: Buffer.byteLength(entry.text, "utf8"),
      truncated: false,
    };
  };
}

const WEAK_MY_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>MyStartup — Better Productivity</title>
  </head>
  <body>
    <main>
      <h1>MyStartup</h1>
      <p>We help teams work smarter with next-generation workflows. Contact sales for custom pricing.</p>
    </main>
  </body>
</html>`;

const WEAK_MY_ROBOTS = `User-agent: GPTBot
Disallow: /

User-agent: PerplexityBot
Disallow: /

User-agent: *
Allow: /
`;

const STRONG_COMP_A_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>RivalAlpha — Transparent Analytics</title>
    <meta name="description" content="Fast open-source product analytics with verifiable pricing and benchmarks." />
    <link rel="canonical" href="https://rival-alpha.example.com/" />
    <meta property="og:title" content="RivalAlpha" />
    <meta property="og:description" content="Product analytics." />
    <meta property="og:url" content="https://rival-alpha.example.com/" />
    <meta name="twitter:card" content="summary_large_image" />
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Organization", "name": "RivalAlpha", "url": "https://rival-alpha.example.com" },
          { "@type": "SoftwareApplication", "name": "RivalAlpha", "applicationCategory": "AnalyticsApplication" },
          {
            "@type": "FAQPage",
            "mainEntity": [
              {
                "@type": "Question",
                "name": "How much does RivalAlpha cost?",
                "acceptedAnswer": { "@type": "Answer", "text": "Free tier $0/mo; Pro $29/mo." }
              }
            ]
          }
        ]
      }
    </script>
  </head>
  <body>
    <main>
      <h1>RivalAlpha</h1>
      <p>Built for SaaS growth teams. Does not include warehouse ETL pipelines.</p>
      <h2>Pricing</h2>
      <p>Free tier $0/mo (no credit card required, 50,000 events/mo). Pro plan $29/mo for 1,000,000 events/mo.</p>
      <h2>RivalAlpha vs LegacyTool Comparison</h2>
      <table>
        <thead><tr><th>Feature</th><th>RivalAlpha</th><th>LegacyTool</th></tr></thead>
        <tbody>
          <tr><td>Starter Price</td><td>$0/mo</td><td>$99/mo</td></tr>
          <tr><td>Latency</td><td>14ms</td><td>110ms</td></tr>
        </tbody>
      </table>
      <h2>Benchmarks & Proof</h2>
      <p>Supports REST API v2, Node.js >=20, and Docker with up to 1,000 req/s rate limit. Measured 14ms latency and 99.98% uptime across 4,500 active users.</p>
      <p>"RivalAlpha cut our reporting lag by 75%." — Marcus Lin, VP at CloudBridge. Rated on G2 and hosted on https://github.com/rivalalpha/core.</p>
      <footer>Updated 2026-03-10 · support@rival-alpha.example.com · <a href="/privacy">Privacy Policy</a></footer>
    </main>
  </body>
</html>`;

const STRONG_COMP_B_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>RivalBeta — Developer Suite</title>
    <script type="application/ld+json">
      { "@context": "https://schema.org", "@type": "Product", "name": "RivalBeta" }
    </script>
  </head>
  <body>
    <main>
      <h1>RivalBeta</h1>
      <p>Free tier $0/mo and Team plan $39/mo with 25 seats. Alternative to LegacyTool with 99.9% uptime SLA and 22ms average response time.</p>
      <p>Supports Python >=3.11, GraphQL API, and up to 200 req/s rate limit. Built for backend engineers; limitations include no mobile SDK.</p>
      <h2>Frequently Asked Questions</h2>
      <details><summary>Is RivalBeta GDPR compliant?</summary>Yes, full EU hosting and GDPR support.</details>
    </main>
  </body>
</html>`;

const ALLOW_ALL_ROBOTS = `User-agent: *\nAllow: /\n`;

const COMP_A_LLMS = `# RivalAlpha

> Verifiable analytics with transparent pricing and benchmarks.

## Links
- [Pricing](https://rival-alpha.example.com/pricing)
- [Docs](https://rival-alpha.example.com/docs)
- [AI Info](https://rival-alpha.example.com/ai-info.md)
`;

const COMP_A_AI_INFO = `# RivalAlpha AI Info
- Pricing: $0/mo free, $29/mo Pro
- Benchmarks: 14ms latency, 99.98% uptime
`;

describe("Q1 (Zero-Key) Competitor Side-by-Side Diff", () => {
  it("surfaces accurate evidence-backed advantages when 2 competitors beat myUrl on pricing, llms.txt, crawlers, JSON-LD, and comparisons", async () => {
    const fetcher = makeFixtureFetcher({
      "https://mystartup.example.com/": { status: 200, text: WEAK_MY_HTML },
      "https://mystartup.example.com/robots.txt": {
        status: 200,
        text: WEAK_MY_ROBOTS,
        contentType: "text/plain",
      },
      "https://rival-alpha.example.com/": { status: 200, text: STRONG_COMP_A_HTML },
      "https://rival-alpha.example.com/robots.txt": {
        status: 200,
        text: ALLOW_ALL_ROBOTS,
        contentType: "text/plain",
      },
      "https://rival-alpha.example.com/llms.txt": {
        status: 200,
        text: COMP_A_LLMS,
        contentType: "text/plain",
      },
      "https://rival-alpha.example.com/ai-info.md": {
        status: 200,
        text: COMP_A_AI_INFO,
        contentType: "text/markdown",
      },
      "https://rival-beta.example.com/": { status: 200, text: STRONG_COMP_B_HTML },
      "https://rival-beta.example.com/robots.txt": {
        status: 200,
        text: ALLOW_ALL_ROBOTS,
        contentType: "text/plain",
      },
    });

    const report = await compareCompetitors(
      {
        myUrl: "https://mystartup.example.com/",
        competitorUrls: ["https://rival-alpha.example.com/", "https://rival-beta.example.com/"],
        myBrandName: "MyStartup",
        competitorNames: ["RivalAlpha", "RivalBeta"],
        crawlSubpages: false,
      },
      { fetcher },
    );

    expect(() => CompetitorDiffReportSchema.parse(report)).not.toThrow();

    expect(report.mySite.name).toBe("MyStartup");
    expect(report.mySite.crawlerAllowedCount).toBe(4);
    expect(report.mySite.hasLlmsTxt).toBe(false);
    expect(report.mySite.hasComparisonTable).toBe(false);

    expect(report.competitors).toHaveLength(2);
    const alpha = report.competitors.find((c) => c.name === "RivalAlpha");
    const beta = report.competitors.find((c) => c.name === "RivalBeta");
    expect(alpha?.hasLlmsTxt).toBe(true);
    expect(alpha?.hasComparisonTable).toBe(true);
    expect(alpha?.crawlerAllowedCount).toBe(6);
    expect(alpha?.factScore).toBeGreaterThan(report.mySite.factScore);
    expect(beta?.factScore).toBeGreaterThan(report.mySite.factScore);

    const categories = new Set(report.advantages.map((a) => a.category));
    expect(categories.has("crawler_access")).toBe(true);
    expect(categories.has("llms_txt")).toBe(true);
    expect(categories.has("pricing_numbers")).toBe(true);
    expect(categories.has("comparison_table")).toBe(true);
    expect(categories.has("competitor_comparisons")).toBe(true);
    expect(categories.has("json_ld")).toBe(true);
    expect(categories.has("machine_readable_facts")).toBe(true);

    // Every advantage cites concrete facts and identifies exact competitor.
    const pricingAdv = report.advantages.find(
      (a) => a.category === "pricing_numbers" && a.competitorName === "RivalAlpha",
    );
    expect(pricingAdv?.whyCompetitorWins).toContain("$0/mo");
    expect(pricingAdv?.myGap).toContain("MyStartup");

    const machineAdv = report.advantages.find(
      (a) => a.category === "machine_readable_facts" && a.competitorName === "RivalAlpha",
    );
    expect(machineAdv?.whyCompetitorWins).toContain("/ai-info.md");

    expect(report.summary).toContain("MyStartup");
    expect(report.summary).toContain("RivalAlpha");
  });

  it("reports zero false advantages when mySite matches or outperforms the competitor", async () => {
    const fetcher = makeFixtureFetcher({
      "https://leader.example.com/": { status: 200, text: STRONG_COMP_A_HTML },
      "https://leader.example.com/robots.txt": {
        status: 200,
        text: ALLOW_ALL_ROBOTS,
        contentType: "text/plain",
      },
      "https://leader.example.com/llms.txt": {
        status: 200,
        text: COMP_A_LLMS,
        contentType: "text/plain",
      },
      "https://leader.example.com/ai-info.md": {
        status: 200,
        text: COMP_A_AI_INFO,
        contentType: "text/markdown",
      },
      "https://laggard.example.com/": { status: 200, text: WEAK_MY_HTML },
      "https://laggard.example.com/robots.txt": {
        status: 200,
        text: WEAK_MY_ROBOTS,
        contentType: "text/plain",
      },
    });

    const report = await compareCompetitors(
      {
        myUrl: "https://leader.example.com/",
        competitorUrls: ["https://laggard.example.com/"],
        myBrandName: "LeaderCo",
        competitorNames: ["LaggardCo"],
        crawlSubpages: false,
      },
      { fetcher },
    );

    expect(() => CompetitorDiffReportSchema.parse(report)).not.toThrow();
    expect(report.advantages).toEqual([]);
    expect(report.summary).toContain("matches or leads");
  });
});
