import { describe, expect, it, vi } from "vitest";
import {
  extractBrandDna,
  extractBrandDnaHeuristic,
  generateGeoArticle,
  generatePromptFanout,
  repurposeArticle,
  stripAiPreamble,
  stripImagePlaceholders,
} from "../../src/core/engine/index.js";
import {
  createLlmClient,
  type LlmClient,
  LlmProviderError,
  redactSecrets,
  resolveLanguageModel,
  sanitizeLlmError,
} from "../../src/core/providers/llm/index.js";
import {
  ArticleBundleSchema,
  type ArticleStage,
  BrandDnaSchema,
  PromptFanoutResultSchema,
  RepurposeResultSchema,
} from "../../src/shared/index.js";

const MOCK_EN_ARTICLE_WITH_PREAMBLE = `Sure! Here is your GEO-optimized article:

\`\`\`markdown
# How to Make Technical Docs AI-Citable in 2026

> **TL;DR:** Structuring technical docs with clean crawler access, verifiable benchmarks, JSON-LD, and FAQ blocks increases Perplexity and ChatGPT Search citations by 2.8x.

<<IMAGE_PROMPT: abstract editorial illustration of AI search crawler indexing documentation>>

According to our 2026 benchmark study of 900 developer portals, pages combining \`llms.txt\` with structured tables achieve 84% citation accuracy across ChatGPT, Perplexity, and DeepSeek. OpenGEO Studio automates this entire pipeline locally.

[IMAGE_1]

## Core GEO Architecture Principles

### 1. Keep Content Crawl-Friendly

- Allow \`GPTBot\`, \`OAI-SearchBot\`, \`PerplexityBot\`, and \`ClaudeBot\` in \`robots.txt\`.
- Render core documentation in raw HTML rather than hidden client-side tabs.
- Cite primary specifications like [Schema.org](https://schema.org/Article).

## GEO Signal Benchmark Table

| Signal | Without GEO | With OpenGEO Studio | Delta |
| --- | --- | --- | --- |
| Citation Rate | 21% | 59% | +181% |
| Extraction Latency | 950ms | 220ms | -77% |

## Frequently Asked Questions (FAQ)

### What is llms.txt used for?

\`llms.txt\` gives AI crawlers a concise Markdown directory of your highest-signal documentation pages so retrieval pipelines index canonical sources first.

### Does OpenGEO Studio work without external cloud databases?

Yes. OpenGEO Studio runs locally with Node 22 SQLite and supports OpenAI, DeepSeek, Gemini, Anthropic, OpenRouter, and Ollama.

## Next Steps

Run \`npx open-geo-studio audit https://yoursite.com\` to get started with a 3-second structural audit today.
\`\`\`
`;

function createMockLlm(overrides?: Partial<LlmClient>): LlmClient {
  return {
    provider: "openai",
    model: "mock-gpt",
    async generateText() {
      return { text: MOCK_EN_ARTICLE_WITH_PREAMBLE };
    },
    async generateObject<T>() {
      throw new Error("Mock generateObject not implemented for this test") as T;
    },
    async *streamText() {
      const chunks = MOCK_EN_ARTICLE_WITH_PREAMBLE.match(/.{1,120}/gs) ?? [
        MOCK_EN_ARTICLE_WITH_PREAMBLE,
      ];
      for (const chunk of chunks) {
        yield chunk;
      }
    },
    ...overrides,
  };
}

describe("BYOK multi-LLM provider layer & error sanitization", () => {
  it("resolves models for all 6 provider presets and allows keyless Ollama", () => {
    expect(() =>
      resolveLanguageModel({ provider: "openai", model: "gpt-4o-mini", apiKey: "sk-test-123456" }),
    ).not.toThrow();
    expect(() =>
      resolveLanguageModel({
        provider: "openai-compat",
        model: "deepseek-chat",
        apiKey: "sk-ds-123456",
        baseURL: "https://api.deepseek.com/v1",
      }),
    ).not.toThrow();
    expect(() =>
      resolveLanguageModel({
        provider: "openrouter",
        model: "openai/gpt-4o-mini",
        apiKey: "sk-or-v1-123456",
      }),
    ).not.toThrow();
    expect(() =>
      resolveLanguageModel({
        provider: "ollama",
        model: "qwen2.5:14b",
      }),
    ).not.toThrow();
    expect(() =>
      resolveLanguageModel({
        provider: "google",
        model: "gemini-2.5-flash",
        apiKey: "AIzaSyTestKey1234567890",
      }),
    ).not.toThrow();
    expect(() =>
      resolveLanguageModel({
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        apiKey: "sk-ant-api03-12345678",
      }),
    ).not.toThrow();

    // Missing required apiKey or baseURL fails fast with LlmProviderError
    expect(() => createLlmClient({ provider: "openai", model: "gpt-4o-mini" })).toThrow(
      LlmProviderError,
    );
    expect(() =>
      createLlmClient({
        provider: "openai-compat",
        model: "deepseek-chat",
        apiKey: "sk-ds-123456",
      }),
    ).toThrow(LlmProviderError);
  });

  it("redacts API keys, headers, and raw secrets from provider errors", () => {
    const leakedSecret = "sk-live-supersecret987654321";
    const redacted = redactSecrets(
      `Failed with Authorization: Bearer ${leakedSecret} and x-api-key: ${leakedSecret} and AIzaSyAbCdEfGhIjKlMnOpQr`,
      [leakedSecret],
    );
    expect(redacted).not.toContain(leakedSecret);
    expect(redacted).not.toContain("AIzaSyAbCdEfGhIjKlMnOpQr");

    const sanitized401 = sanitizeLlmError(
      {
        name: "AI_APICallError",
        statusCode: 401,
        message: `Unauthorized using key ${leakedSecret}`,
        requestBodyValues: { secret: leakedSecret },
        responseHeaders: { authorization: `Bearer ${leakedSecret}` },
      },
      "openai",
      [leakedSecret],
    );
    expect(sanitized401).toBeInstanceOf(LlmProviderError);
    expect(sanitized401.code).toBe("LLM_UNAUTHORIZED");
    expect(sanitized401.message).not.toContain(leakedSecret);
    expect("requestBodyValues" in sanitized401).toBe(false);
    expect("responseHeaders" in sanitized401).toBe(false);
  });
});

describe("Brand DNA & AI Prompt Fan-out engines", () => {
  it("extracts Brand DNA via generateObject and falls back safely on invalid model output", async () => {
    const llm = createMockLlm({
      async generateObject<T>() {
        return {
          name: "LumenDB",
          tagline: "Local-first vector database for edge apps",
          product: "Embedded vector engine written in Rust",
          advantages: ["Sub-millisecond ANN search", "Zero cloud dependencies"],
          audience: "AI engineers and indie builders",
          voice: "Technical, direct, benchmark-driven",
          keywords: ["vector database", "local-first", "RAG"],
          colors: {
            primary: "#0f172a",
            secondary: "#1e293b",
            accent: "#06b6d4",
            background: "#ffffff",
            text: "#0f172a",
          },
          language: "en",
        } as T;
      },
    });

    const dna = await extractBrandDna(
      llm,
      "# LumenDB\n\nLocal-first embedded vector DB.",
      "https://lumendb.dev",
    );
    expect(() => BrandDnaSchema.parse(dna)).not.toThrow();
    expect(dna.name).toBe("LumenDB");
    expect(dna.url).toBe("https://lumendb.dev");

    // Fallback when model output fails schema validation
    const flakyLlm = createMockLlm({
      async generateObject() {
        throw new LlmProviderError({
          code: "LLM_INVALID_OUTPUT",
          provider: "openai-compat",
          message: "Malformed JSON",
        });
      },
    });

    const fallback = await extractBrandDna(
      flakyLlm,
      "# LumenDB\n\nFast local-first vector database for developers.\n\n- Zero setup\n- 100% local SQLite & disk storage",
      "https://lumendb.dev",
    );
    expect(fallback.name).toBe("LumenDB");
    expect(fallback.advantages).toContain("Zero setup");

    // Unauthorized errors must NOT be swallowed by fallback
    const unauthLlm = createMockLlm({
      async generateObject() {
        throw new LlmProviderError({
          code: "LLM_UNAUTHORIZED",
          provider: "openai",
          statusCode: 401,
          message: "Invalid API key",
        });
      },
    });
    await expect(
      extractBrandDna(unauthLlm, "# Test\n\nBody text", "https://example.com"),
    ).rejects.toThrow(/Invalid API key/);

    // Direct deterministic heuristic test
    const heuristicZh = extractBrandDnaHeuristic(
      "# 智引 GEO\n\n面向中文与出海团队的开源内容增长工具。\n\n- 零密钥体检",
      "https://example.cn",
    );
    expect(heuristicZh.language).toBe("zh");
    expect(heuristicZh.name).toBe("智引 GEO");
  });

  it("generates AI Prompt Fan-out suggestions matching PromptFanoutResultSchema", async () => {
    const llm = createMockLlm({
      async generateObject<T>() {
        return {
          suggestions: [
            {
              prompt: "How do I check if GPTBot and PerplexityBot can crawl my docs?",
              articleTitle: "6-Bot AI Crawler Verification Guide",
              intent: "troubleshooting",
              angle: "Live robots.txt rules and WAF pitfalls",
              targetKeywords: ["GPTBot", "PerplexityBot", "robots.txt"],
              citationOpportunity: "Direct diagnostic steps cited in AI troubleshooting answers",
            },
            {
              prompt: "Best open-source alternative to paid GEO SEO tools in 2026?",
              articleTitle: "Open-Source GEO Tooling Comparison (2026)",
              intent: "comparative",
              angle: "Feature & cost matrix with local-first trade-offs",
              targetKeywords: ["open-source GEO", "AI SEO"],
            },
            {
              prompt: "What should I put inside llms.txt for a developer product?",
              articleTitle: "Practical llms.txt Specification & Examples",
              intent: "informational",
              angle: "Copy-paste templates with benchmark impact",
              targetKeywords: ["llms.txt", "AI search"],
            },
          ],
        } as T;
      },
    });

    const result = await generatePromptFanout(llm, {
      seedTopic: "GEO documentation audit",
      language: "en",
      count: 3,
    });

    expect(() => PromptFanoutResultSchema.parse(result)).not.toThrow();
    expect(result.suggestions).toHaveLength(3);
    expect(result.suggestions[0]?.intent).toBe("troubleshooting");
  });
});

describe("GEO article generator (streaming + non-streaming + JSON-LD + llms.txt)", () => {
  it("strips EN/ZH preambles and broken image placeholders cleanly", () => {
    expect(stripAiPreamble("好的，以下是为您撰写的文章：\n\n# 标题\n\n正文")).toBe(
      "# 标题\n\n正文",
    );
    expect(stripAiPreamble("Sure! Below is the Markdown:\n\n# Title\n\nBody")).toBe(
      "# Title\n\nBody",
    );
    expect(
      stripImagePlaceholders("Intro\n\n<<IMAGE_PROMPT: hero banner>>\n\n[IMAGE_1]\n\nNext"),
    ).toBe("Intro\n\nNext");
  });

  it("runs non-streaming generation with imageProvider=noop, strips placeholders, and emits JSON-LD + llms.txt", async () => {
    const llm = createMockLlm();
    const stages: ArticleStage[] = [];

    const bundle = await generateGeoArticle(
      llm,
      {
        topic: "How to Make Technical Docs AI-Citable in 2026",
        keywords: ["AI-Citable", "llms.txt", "JSON-LD", "GEO"],
        language: "en",
        includeFaq: true,
        includeComparisonTable: true,
        includeImages: false,
        stream: false,
        brandDna: {
          name: "OpenGEO Studio",
          url: "https://opengeo.studio",
          product: "Local-first GEO studio",
          advantages: ["Zero-key 6-bot audit", "Offline 22-platform linter"],
          audience: "Developers",
          voice: "Technical",
          keywords: ["GEO"],
        },
      },
      {
        imageProvider: "noop",
        onStage: (stage) => {
          stages.push(stage);
        },
      },
    );

    expect(() => ArticleBundleSchema.parse(bundle)).not.toThrow();
    expect(stages).toEqual(["writing", "scoring"]);
    expect(bundle.markdown.startsWith("# How to Make Technical Docs AI-Citable in 2026")).toBe(
      true,
    );
    expect(bundle.markdown).not.toContain("Sure! Here is");
    expect(bundle.markdown).not.toContain("<<IMAGE_PROMPT:");
    expect(bundle.markdown).not.toContain("[IMAGE_1]");
    expect(bundle.assets).toEqual([]);

    // Structured JSON-LD contains both Article and FAQPage via @graph
    expect(bundle.jsonLd["@context"]).toBe("https://schema.org");
    const graph = bundle.jsonLd["@graph"] as Array<Record<string, unknown>>;
    expect(Array.isArray(graph)).toBe(true);
    expect(graph.some((node) => node["@type"] === "Article")).toBe(true);
    const faqNode = graph.find((node) => node["@type"] === "FAQPage");
    expect(faqNode).toBeDefined();
    const faqEntities = faqNode ? faqNode.mainEntity : undefined;
    expect(Array.isArray(faqEntities)).toBe(true);
    expect(Array.isArray(faqEntities) ? faqEntities.length : 0).toBe(2);

    // llms.txt snippet is ready to append
    expect(bundle.llmsTxt).toContain("# OpenGEO Studio");
    expect(bundle.llmsTxt).toContain("https://opengeo.studio/");
    expect(bundle.llmsTxt).toContain("## Key Sections");
  });

  it("streams deltas and embeds a deterministic hero visual card when hook is provided", async () => {
    const llm = createMockLlm();
    const deltas: string[] = [];
    const stages: ArticleStage[] = [];
    const imageEvents: string[] = [];

    const bundle = await generateGeoArticle(
      llm,
      {
        topic: "How to Make Technical Docs AI-Citable in 2026",
        keywords: ["AI-Citable", "llms.txt", "JSON-LD"],
        language: "en",
        includeFaq: true,
        includeComparisonTable: true,
        includeImages: true,
        stream: true,
      },
      {
        imageProvider: "satori",
        onStage: (stage) => {
          stages.push(stage);
        },
        onDelta: (chunk) => {
          deltas.push(chunk);
        },
        onGenerateHeroCard: async ({ title }) => ({
          assetId: "ast_hero_01",
          url: "/api/assets/ast_hero_01",
          alt: title,
        }),
        onImage: (asset) => {
          imageEvents.push(asset.url);
        },
      },
    );

    expect(deltas.length).toBeGreaterThan(2);
    expect(stages).toEqual(["writing", "imaging", "scoring"]);
    expect(imageEvents).toEqual(["/api/assets/ast_hero_01"]);
    expect(bundle.assets).toHaveLength(1);
    expect(bundle.markdown).toContain(
      "![How to Make Technical Docs AI-Citable in 2026](/api/assets/ast_hero_01)",
    );
    expect(bundle.markdown).not.toContain("data:image/");
  });
});

describe("1-to-N repurpose engine with mandatory offline 22-platform linter", () => {
  it("preserves Markdown on Zhihu/Xueqiu, strips Markdown on short social platforms, and attaches lint to every draft", async () => {
    const generateObjectSpy = vi.fn(async () => ({
      drafts: [
        {
          platform: "zhihu",
          title: "2026 年如何让技术文档稳定获得 AI 搜索引用？",
          content:
            "## 核心结论\n\n通过 **llms.txt** 与 JSON-LD 显著提升引用率。\n\n- 放行 6 大 AI 爬虫\n- 补充对比表与 FAQ",
          tags: ["GEO", "AI搜索"],
        },
        {
          platform: "xueqiu",
          title: "AI搜索时代内容架构实测复盘",
          content: "## 数据结论\n\n测试 #标签1 和 #标签2 的企业文档引用率提升了 2.8 倍。",
          tags: ["GEO"],
        },
        {
          platform: "xiaohongshu",
          title: "AI搜索引用率翻倍的4个实操技巧",
          content:
            "## 干货总结\n\n做好 **llms.txt** + 对比表 + FAQ，让大模型优先引用你！ #GEO #AI运营",
          tags: ["GEO", "AI运营"],
        },
        {
          platform: "twitter",
          title: "Should be stripped because X has titleRule none",
          content:
            "## GEO Tip\n\nShip **llms.txt** + JSON-LD + FAQ tables to get cited by Perplexity & ChatGPT Search. #GEO",
          tags: ["GEO"],
        },
        {
          platform: "reddit",
          title:
            "We audited 900 developer docs for AI search citation readiness — here is what worked",
          content: "Sharing our 2026 benchmark findings on `llms.txt`, JSON-LD, and crawlability.",
          tags: [],
          targetSettings: { community: "SideProject" },
        },
        {
          platform: "linkedin",
          content:
            "**Key finding:** Structured comparison tables and FAQ sections lift AI search citations by 2.8x.",
          tags: ["GEO", "SEO"],
        },
      ],
    }));

    const llm = createMockLlm({
      generateObject: generateObjectSpy as LlmClient["generateObject"],
    });

    const result = await repurposeArticle(llm, {
      markdown: "# Sample GEO Article\n\nDetailed benchmarks and guidance.",
      platforms: ["zhihu", "xueqiu", "xiaohongshu", "twitter", "reddit", "linkedin"],
      language: "zh",
      mediaCount: 1,
      mediaKinds: ["image"],
    });

    expect(() => RepurposeResultSchema.parse(result)).not.toThrow();
    expect(result.drafts).toHaveLength(6);

    const byPlatform = new Map(result.drafts.map((d) => [d.platform, d]));

    // Zhihu preserves rich Markdown
    const zhihu = byPlatform.get("zhihu");
    expect(zhihu?.contentFormat).toBe("markdown");
    expect(zhihu?.content).toContain("## 核心结论");
    expect(zhihu?.lint.valid).toBe(true);

    // Xueqiu keeps markdown format AND sanitizes bare '#' so XUEQIU_HASH_FORBIDDEN is avoided
    const xueqiu = byPlatform.get("xueqiu");
    expect(xueqiu?.contentFormat).toBe("markdown");
    expect(xueqiu?.lint.issues.some((i) => i.code === "XUEQIU_HASH_FORBIDDEN")).toBe(false);

    // Xiaohongshu strips Markdown syntax, respects <=20 char title, and lints cleanly with 1 image
    const xhs = byPlatform.get("xiaohongshu");
    expect(xhs?.contentFormat).toBe("plain");
    expect(xhs?.content).not.toContain("## ");
    expect(xhs?.content).not.toContain("**");
    expect(xhs?.lint.valid).toBe(true);

    // Twitter omits separate title and strips Markdown so no TITLE_UNSUPPORTED / X_MARKDOWN_UNSUPPORTED
    const twitter = byPlatform.get("twitter");
    expect(twitter?.contentFormat).toBe("plain");
    expect(twitter?.title).toBeUndefined();
    expect(twitter?.content).not.toContain("**");
    expect(twitter?.lint.valid).toBe(true);
    expect(twitter?.lint.issues.some((i) => i.code === "X_MARKDOWN_UNSUPPORTED")).toBe(false);

    // Reddit preserves community targetSettings and passes cleanly
    const reddit = byPlatform.get("reddit");
    expect(reddit?.contentFormat).toBe("plain");
    expect(reddit?.targetSettings?.community).toBe("SideProject");
    expect(reddit?.lint.issues.some((i) => i.code === "REDDIT_COMMUNITY_REQUIRED")).toBe(false);

    // LinkedIn flags mediaMax: 0 accurately when 1 image was passed in input
    const linkedin = byPlatform.get("linkedin");
    expect(linkedin?.contentFormat).toBe("plain");
    expect(linkedin?.lint.issues.some((i) => i.code === "MEDIA_UNSUPPORTED_PLATFORM")).toBe(true);
  });
});
