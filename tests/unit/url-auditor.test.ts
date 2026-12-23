import { describe, expect, it, vi } from "vitest";
import { auditUrl, evaluateRobotsTxt, parseRobotsTxt } from "../../src/core/audit/index.js";
import {
  type SafeFetcher,
  SsrfBlockedError,
  type SsrfFetchResult,
} from "../../src/core/scraper/index.js";
import { AI_CRAWLER_BOTS, GeoAuditReportSchema } from "../../src/shared/schemas/audit.js";

function makeFixtureFetcher(
  routes: Record<string, { status: number; text: string; contentType?: string; finalUrl?: string }>,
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
      finalUrl: entry.finalUrl ?? rawUrl,
      headers: { "content-type": contentType },
      text: entry.text,
      contentType,
      byteLength: Buffer.byteLength(entry.text, "utf8"),
      truncated: false,
    };
  };
}

const WELL_OPTIMIZED_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>OpenGEO Studio — Generative Engine Optimization Guide</title>
    <meta
      name="description"
      content="Complete guide to optimizing technical documentation and blogs for ChatGPT Search, Perplexity, Claude, and modern AI crawlers."
    />
    <link rel="canonical" href="https://geo.example.com/guide" />
    <meta name="robots" content="index, follow" />
    <meta property="og:title" content="OpenGEO Studio — GEO Guide" />
    <meta property="og:description" content="Optimize technical docs for AI citation." />
    <meta property="og:image" content="https://geo.example.com/og.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "Organization",
            "name": "OpenGEO Studio",
            "url": "https://geo.example.com"
          },
          {
            "@type": "WebSite",
            "name": "OpenGEO Studio",
            "url": "https://geo.example.com"
          },
          {
            "@type": "Article",
            "headline": "Generative Engine Optimization Guide",
            "author": { "@type": "Person", "name": "Alex Chen" }
          },
          {
            "@type": "FAQPage",
            "mainEntity": [
              {
                "@type": "Question",
                "name": "What is llms.txt?",
                "acceptedAnswer": {
                  "@type": "Answer",
                  "text": "llms.txt is a Markdown index file at site root helping AI crawlers locate authoritative pages."
                }
              }
            ]
          }
        ]
      }
    </script>
  </head>
  <body>
    <header><nav><a href="/">Home</a></nav></header>
    <main>
      <article>
        <h1>Generative Engine Optimization Guide</h1>
        <p>Generative Engine Optimization (GEO) ensures AI search systems such as ChatGPT Search, Perplexity, and Claude can crawl, verify, and accurately cite your documentation with direct, evidence-backed answers.</p>
        <h2>Why AI Crawler Access Matters</h2>
        <p>Modern retrieval-augmented search engines rely on specialized bots including GPTBot, OAI-SearchBot, PerplexityBot, ClaudeBot, Bytespider, and Baiduspider. When sites accidentally block these bots or render empty client-side shells, citation visibility drops dramatically across generative answers. Providing clean static HTML and explicit allow directives establishes immediate technical readiness for automated indexing pipelines and reduces parsing ambiguity.</p>
        <ul>
          <li>Verify all six major AI crawlers in robots.txt.</li>
          <li>Serve pre-rendered semantic HTML with clear heading hierarchy.</li>
          <li>Provide structured Organization, Article, and FAQPage JSON-LD blocks.</li>
          <li>Maintain an up-to-date Markdown /llms.txt directory at the domain root.</li>
        </ul>
        <h2>Benchmark Comparison</h2>
        <table>
          <thead>
            <tr><th>Signal</th><th>Recommended Target</th><th>GEO Impact</th></tr>
          </thead>
          <tbody>
            <tr><td>robots.txt</td><td>Allow AI search bots</td><td>High</td></tr>
            <tr><td>llms.txt</td><td>Title + summary + 3+ links</td><td>Medium-High</td></tr>
            <tr><td>JSON-LD</td><td>Organization + Article/FAQPage</td><td>High</td></tr>
          </tbody>
        </table>
        <h3>Implementation Checklist</h3>
        <p>Start by auditing your production landing page and flagship documentation articles. Confirm that every primary claim is backed by concrete metrics, clear definitions, and consistent entity metadata. Keep paragraphs focused and concise so retrieval systems can extract self-contained passages without losing context. Review canonical URLs and Open Graph metadata to ensure attribution links resolve to the authoritative source page whenever users click through from an AI citation card. Re-run audits in continuous integration before releasing major template refactors so accidental noindex tags or JavaScript-only regressions never reach production users.</p>
        <img src="/architecture.png" alt="GEO crawling and citation architecture diagram" />
        <img src="/checklist.png" alt="Six-bot robots.txt audit checklist" />
        <h2>Frequently Asked Questions</h2>
        <details>
          <summary>How does /llms.txt complement /robots.txt?</summary>
          <p>While robots.txt governs crawler permissions, llms.txt highlights your highest-value Markdown documentation links for language models.</p>
        </details>
      </article>
    </main>
    <footer><p>OpenGEO Studio Documentation</p></footer>
  </body>
</html>`;

const WELL_OPTIMIZED_ROBOTS = `
# Allow all 6 major AI crawlers
User-agent: GPTBot
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Bytespider
Allow: /

User-agent: Baiduspider
Allow: /

User-agent: *
Allow: /
`;

const WELL_OPTIMIZED_LLMS = `# OpenGEO Studio

> Local-first open-source Generative Engine Optimization toolkit.

## Core Documentation
- [Getting Started](https://geo.example.com/docs/getting-started): Quickstart guide
- [6-Bot Audit Spec](https://geo.example.com/docs/audit): Technical audit criteria
- [CLI Reference](https://geo.example.com/docs/cli): Automation commands
- [FAQ](https://geo.example.com/docs/faq): Common questions
`;

const LOW_SCORE_SPA_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="robots" content="noindex, noai" />
  </head>
  <body>
    <div id="root"></div>
    <noscript>Please enable JavaScript to run this application.</noscript>
    <script src="/assets/vendor.js"></script>
    <script src="/assets/app.js"></script>
  </body>
</html>`;

describe("auditUrl", () => {
  it("scores a well-optimized GEO site >= 90 (Grade A) and passes GeoAuditReportSchema", async () => {
    const fetcher = makeFixtureFetcher({
      "https://geo.example.com/guide": { status: 200, text: WELL_OPTIMIZED_HTML },
      "https://geo.example.com/robots.txt": {
        status: 200,
        text: WELL_OPTIMIZED_ROBOTS,
        contentType: "text/plain",
      },
      "https://geo.example.com/llms.txt": {
        status: 200,
        text: WELL_OPTIMIZED_LLMS,
        contentType: "text/markdown; charset=utf-8",
      },
    });

    const report = await auditUrl("https://geo.example.com/guide", { fetcher });
    const parsed = GeoAuditReportSchema.parse(report);

    expect(parsed.httpStatus).toBe(200);
    expect(parsed.score).toBeGreaterThanOrEqual(90);
    expect(parsed.grade).toBe("A");
    expect(parsed.score).toBe(
      parsed.breakdown.crawlerAccess +
        parsed.breakdown.llmsTxt +
        parsed.breakdown.jsonLd +
        parsed.breakdown.structure +
        parsed.breakdown.meta,
    );

    expect(parsed.robotsTxtFound).toBe(true);
    expect(parsed.crawlerAccess).toHaveLength(AI_CRAWLER_BOTS.length);
    for (const botResult of parsed.crawlerAccess) {
      expect(botResult.status).toBe("allowed");
    }

    expect(parsed.llmsTxt.present).toBe(true);
    expect(parsed.llmsTxt.hasTitle).toBe(true);
    expect(parsed.llmsTxt.linkCount).toBe(4);

    expect(parsed.jsonLd.present).toBe(true);
    expect(parsed.jsonLd.validBlocks).toBe(1);
    expect(parsed.jsonLd.invalidBlocks).toBe(0);
    expect(parsed.jsonLd.hasOrganizationOrPerson).toBe(true);
    expect(parsed.jsonLd.hasArticleOrFaq).toBe(true);
    expect(parsed.jsonLd.types).toEqual(
      expect.arrayContaining(["Organization", "WebSite", "Article", "FAQPage"]),
    );

    expect(parsed.structure.hasSingleH1).toBe(true);
    expect(parsed.structure.headingOrderValid).toBe(true);
    expect(parsed.structure.hasTables).toBe(true);
    expect(parsed.structure.hasLists).toBe(true);
    expect(parsed.structure.hasFaqPattern).toBe(true);
    expect(parsed.structure.imageCount).toBe(2);
    expect(parsed.structure.imagesWithAlt).toBe(2);
    expect(parsed.structure.semanticLandmarks).toEqual(
      expect.arrayContaining(["main", "article", "header", "footer"]),
    );

    expect(parsed.meta.openGraphComplete).toBe(true);
    expect(parsed.meta.twitterCardPresent).toBe(true);
    expect(parsed.meta.canonical).toBe("https://geo.example.com/guide");
    expect(parsed.meta.lang).toBe("en");
  });

  it("scores a JS-only SPA with blocked bots, HTML-fallback llms.txt, and missing JSON-LD as Grade F with actionable snippets", async () => {
    const fetcher = makeFixtureFetcher({
      "https://spa.example.com/": { status: 200, text: LOW_SCORE_SPA_HTML },
      "https://spa.example.com/robots.txt": {
        status: 200,
        text: "User-agent: *\nDisallow: /\n",
        contentType: "text/plain",
      },
      // SPA catch-all returning 200 HTML for /llms.txt must NOT count as valid llms.txt
      "https://spa.example.com/llms.txt": {
        status: 200,
        text: LOW_SCORE_SPA_HTML,
        contentType: "text/html; charset=utf-8",
      },
    });

    const report = await auditUrl("https://spa.example.com/", { fetcher });
    const parsed = GeoAuditReportSchema.parse(report);

    expect(parsed.grade).toBe("F");
    expect(parsed.score).toBeLessThan(20);
    expect(parsed.breakdown.crawlerAccess).toBe(0);
    expect(parsed.breakdown.llmsTxt).toBe(0);
    expect(parsed.breakdown.jsonLd).toBe(0);
    expect(parsed.llmsTxt.present).toBe(false);

    for (const botResult of parsed.crawlerAccess) {
      expect(botResult.status).toBe("disallowed");
      expect(botResult.matchedRule).toBe("Disallow: /");
      expect(botResult.userAgentSection).toBe("*");
    }

    const fixIds = parsed.fixes.map((f) => f.id);
    expect(fixIds).toContain("unblock-ai-crawlers");
    expect(fixIds).toContain("enable-ssr-html");
    expect(fixIds).toContain("add-llms-txt");
    expect(fixIds).toContain("add-json-ld");
    expect(fixIds).toContain("remove-blocking-robots-meta");

    const robotsFix = parsed.fixes.find((f) => f.id === "unblock-ai-crawlers");
    expect(robotsFix?.severity).toBe("critical");
    expect(robotsFix?.snippet).toContain("User-agent: GPTBot");

    const llmsFix = parsed.fixes.find((f) => f.id === "add-llms-txt");
    expect(llmsFix?.snippet).toContain("# spa.example.com");
    expect(llmsFix?.snippet).toContain("https://spa.example.com/");

    const jsonLdFix = parsed.fixes.find((f) => f.id === "add-json-ld");
    expect(jsonLdFix?.snippet).toContain('<script type="application/ld+json">');
    expect(jsonLdFix?.snippet).toContain("https://schema.org");
  });

  it("respects specific bot Disallow vs wildcard Allow and RFC 9309 path specificity", async () => {
    const robotsTxt = `
User-agent: *
Allow: /

User-agent: GPTBot
Disallow: /

User-agent: ClaudeBot
Disallow: /
Allow: /docs/

User-agent: Bytespider
User-agent: Baiduspider
Disallow: /docs/private/

User-agent: PerplexityBot
Disallow: /docs/guide
Allow: /docs/guide
`;

    const groups = parseRobotsTxt(robotsTxt);
    expect(groups.length).toBe(5);

    const evalGuide = evaluateRobotsTxt(robotsTxt, "/docs/guide");
    const byBot = new Map(evalGuide.crawlerAccess.map((entry) => [entry.bot, entry]));

    expect(byBot.get("GPTBot")).toMatchObject({
      status: "disallowed",
      matchedRule: "Disallow: /",
      userAgentSection: "GPTBot",
    });
    expect(byBot.get("OAI-SearchBot")).toMatchObject({
      status: "allowed",
      matchedRule: "Allow: /",
      userAgentSection: "*",
    });
    // Longer Allow: /docs/ overrides shorter Disallow: /
    expect(byBot.get("ClaudeBot")).toMatchObject({
      status: "allowed",
      matchedRule: "Allow: /docs/",
      userAgentSection: "ClaudeBot",
    });
    // Equal-length tie: Allow wins over Disallow
    expect(byBot.get("PerplexityBot")).toMatchObject({
      status: "allowed",
      matchedRule: "Allow: /docs/guide",
      userAgentSection: "PerplexityBot",
    });
    // Grouped User-agents only disallow /docs/private/, so /docs/guide is allowed
    expect(byBot.get("Bytespider")?.status).toBe("allowed");
    expect(byBot.get("Baiduspider")?.status).toBe("allowed");

    // Verify /docs/private/secret IS blocked for Bytespider & Baiduspider
    const evalPrivate = evaluateRobotsTxt(robotsTxt, "/docs/private/secret");
    const privateByBot = new Map(evalPrivate.crawlerAccess.map((entry) => [entry.bot, entry]));
    expect(privateByBot.get("Bytespider")?.status).toBe("disallowed");
    expect(privateByBot.get("Baiduspider")?.status).toBe("disallowed");
    // Verify /pricing is disallowed for ClaudeBot
    const evalPricing = evaluateRobotsTxt(robotsTxt, "/pricing");
    const pricingByBot = new Map(evalPricing.crawlerAccess.map((entry) => [entry.bot, entry]));
    expect(pricingByBot.get("ClaudeBot")?.status).toBe("disallowed");
  });

  it("handles malformed JSON-LD blocks resiliently alongside valid array and @graph blocks", async () => {
    const htmlWithMixedJsonLd = `<!doctype html>
      <html lang="en">
        <head>
          <title>Resilient Schema Test Page</title>
          <meta name="description" content="Testing malformed JSON-LD resilience alongside valid blocks." />
          <script type="application/ld+json">{ "@type": "Article", invalid json,,, }</script>
          <script type="application/ld+json; charset=utf-8">
            [
              { "@context": "https://schema.org", "@type": "Organization", "name": "Acme" },
              { "@context": "https://schema.org", "@type": "BreadcrumbList" }
            ]
          </script>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@graph": [
                { "@type": ["BlogPosting", "TechArticle"], "headline": "GEO Deep Dive" }
              ]
            }
          </script>
        </head>
        <body>
          <main>
            <h1>Resilient Schema Test</h1>
            <p>This page contains both malformed and valid JSON-LD structured data blocks to verify graceful error recovery without throwing exceptions.</p>
          </main>
        </body>
      </html>`;

    const fetcher = makeFixtureFetcher({
      "https://mixed.example.com/post": { status: 200, text: htmlWithMixedJsonLd },
    });

    const report = await auditUrl("https://mixed.example.com/post", { fetcher });
    const parsed = GeoAuditReportSchema.parse(report);

    expect(parsed.jsonLd.present).toBe(true);
    expect(parsed.jsonLd.count).toBe(3);
    expect(parsed.jsonLd.validBlocks).toBe(2);
    expect(parsed.jsonLd.invalidBlocks).toBe(1);
    expect(parsed.jsonLd.hasOrganizationOrPerson).toBe(true);
    expect(parsed.jsonLd.hasArticleOrFaq).toBe(true);
    expect(parsed.jsonLd.types).toEqual(
      expect.arrayContaining(["Organization", "BreadcrumbList", "BlogPosting", "TechArticle"]),
    );
    expect(parsed.fixes.some((f) => f.id === "fix-malformed-json-ld")).toBe(true);
  });

  it("supports missing robots.txt (unspecified bots), CJK word counts, and deterministic scoring", async () => {
    const zhHtml = `<!doctype html>
      <html lang="zh-CN">
        <head>
          <title>OpenGEO Studio 中文生成式引擎优化实践指南</title>
          <meta name="description" content="这是一篇面向中文站点的生成式引擎优化实战指南，覆盖机器人协议、结构化数据与可读性优化。" />
          <link rel="canonical" href="https://zh.example.com/geo" />
        </head>
        <body>
          <main>
            <article>
              <h1>生成式引擎优化实战指南</h1>
              <p>生成式引擎优化帮助中文内容站点在主流人工智能搜索引擎中获得更稳定、可验证的引用来源与品牌露出，提升长尾问题的直接命中率。</p>
              <h2>核心检查清单</h2>
              <ul>
                <li>检查六大主流人工智能爬虫的访问策略</li>
                <li>在根目录提供结构清晰的 Markdown 索引文件</li>
              </ul>
              <h2>常见问题</h2>
              <p>如何提升中文技术文档被引用概率？保持结构清晰、结论前置、数据可核验并补充规范的结构化数据标记。</p>
            </article>
          </main>
        </body>
      </html>`;

    const fetcher = makeFixtureFetcher({
      "https://zh.example.com/geo": { status: 200, text: zhHtml },
    });

    const report1 = await auditUrl("https://zh.example.com/geo", { fetcher });
    const report2 = await auditUrl("https://zh.example.com/geo", { fetcher });

    const parsed1 = GeoAuditReportSchema.parse(report1);
    const parsed2 = GeoAuditReportSchema.parse(report2);

    expect(parsed1.robotsTxtFound).toBe(false);
    expect(parsed1.crawlerAccess.every((c) => c.status === "unspecified")).toBe(true);
    expect(parsed1.structure.wordCount).toBeGreaterThan(100);
    expect(parsed1.structure.hasFaqPattern).toBe(true);

    // Deterministic across repeated runs (modulo fetchedAt)
    expect(parsed1.score).toBe(parsed2.score);
    expect(parsed1.grade).toBe(parsed2.grade);
    expect(parsed1.breakdown).toEqual(parsed2.breakdown);
    expect(parsed1.fixes).toEqual(parsed2.fixes);
  });

  it("enforces SSRF URL validation before invoking fetcher", async () => {
    const spyFetcher = vi.fn();
    await expect(
      auditUrl("http://127.0.0.1:8080/internal", { fetcher: spyFetcher }),
    ).rejects.toBeInstanceOf(SsrfBlockedError);
    expect(spyFetcher).not.toHaveBeenCalled();
  });

  it("supports robots.txt wildcard (*) and end-anchor ($) patterns and survives auxiliary fetch failures", async () => {
    const robotsTxt = `
User-agent: GPTBot
Disallow: /*.pdf$
Allow: /docs/
`;
    const pdfEval = evaluateRobotsTxt(robotsTxt, "/docs/whitepaper.pdf");
    expect(pdfEval.crawlerAccess.find((b) => b.bot === "GPTBot")?.status).toBe("disallowed");

    const htmlEval = evaluateRobotsTxt(robotsTxt, "/docs/whitepaper.pdf.html");
    expect(htmlEval.crawlerAccess.find((b) => b.bot === "GPTBot")?.status).toBe("allowed");

    // Auxiliary /robots.txt and /llms.txt network errors should degrade gracefully
    const flakyFetcher: SafeFetcher = async (url) => {
      if (url.endsWith("/robots.txt") || url.endsWith("/llms.txt")) {
        throw new Error("ECONNRESET");
      }
      return {
        status: 200,
        finalUrl: url,
        headers: { "content-type": "text/html" },
        text: WELL_OPTIMIZED_HTML,
        contentType: "text/html",
        byteLength: Buffer.byteLength(WELL_OPTIMIZED_HTML, "utf8"),
        truncated: false,
      };
    };

    const report = await auditUrl("https://flaky.example.com/guide", { fetcher: flakyFetcher });
    const parsed = GeoAuditReportSchema.parse(report);
    expect(parsed.robotsTxtFound).toBe(false);
    expect(parsed.llmsTxt.present).toBe(false);
    expect(parsed.jsonLd.present).toBe(true);
  });
});
