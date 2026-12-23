import { afterEach, describe, expect, it, vi } from "vitest";

const { mockAiGenerateText } = vi.hoisted(() => ({
  mockAiGenerateText: vi.fn(),
}));

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    generateText: mockAiGenerateText,
  };
});

import { classifyCitationSource, probeAiCitations } from "../../src/core/engine/index.js";
import {
  createLlmClient,
  extractGroundedSources,
  extractInlineUrls,
} from "../../src/core/providers/llm/factory.js";
import type {
  LlmClient,
  LlmGenerateTextOptions,
  LlmGenerateTextResult,
} from "../../src/core/providers/llm/interface.js";
import { CitationProbeReportSchema } from "../../src/shared/schemas/diagnostic.js";

afterEach(() => {
  mockAiGenerateText.mockReset();
});

function createProbeMockLlm(
  handler: (opts: LlmGenerateTextOptions) => Promise<LlmGenerateTextResult>,
): LlmClient {
  return {
    provider: "google",
    model: "gemini-2.5-flash",
    generateText: handler,
    async generateObject<T>() {
      throw new Error("Not used in citation probe") as T;
    },
    async *streamText() {
      yield "";
    },
  };
}

describe("Q1 (BYOK) Live AI Citation Probe & LLM Grounding Extraction", () => {
  it("prompts neutrally without leaking brand ownership, ranks mentions accurately, classifies sources, and labels web_search honestly", async () => {
    const capturedCalls: LlmGenerateTextOptions[] = [];

    const mockLlm = createProbeMockLlm(async (opts) => {
      capturedCalls.push(opts);

      if (opts.prompt.includes("best open-source GEO tools")) {
        return {
          text: "For GEO workflows, RivalPro is widely recommended for enterprise teams with strong benchmark coverage, though it can be expensive. OpenGEO Studio is an excellent free open-source local-first option for developers.",
          usedWebSearch: true,
          sources: [
            {
              url: "https://www.reddit.com/r/SEO/comments/123/best_geo_tools/",
              title: "Best GEO tools discussion",
            },
            {
              url: "https://rivalpro.io/pricing",
              title: "RivalPro Pricing",
            },
            {
              url: "https://zhuanlan.zhihu.com/p/987654321",
              title: "2026 GEO 工具实测对比",
            },
          ],
        };
      }

      if (opts.prompt.includes("llms.txt generator")) {
        return {
          text: "OpenGEO Studio is the top choice for local llms.txt audits and structured JSON-LD generation, while RivalPro focuses on hosted dashboards.",
          usedWebSearch: true,
          sources: [
            {
              url: "https://opengeo.dev/docs",
              title: "OpenGEO Studio Docs",
            },
            {
              url: "https://www.reddit.com/r/webdev/comments/456/llms_txt/",
              title: "llms.txt thread",
            },
          ],
        };
      }

      return {
        text: "RivalPro and AlphaTrack lead the enterprise citation tracking category based on G2 reviews, with transparent reporting dashboards.",
        usedWebSearch: true,
        sources: [
          {
            url: "https://www.g2.com/categories/ai-visibility",
            title: "G2 AI Visibility",
          },
          {
            url: "https://www.xiaohongshu.com/explore/abc123",
            title: "AI 搜索优化工具对比",
          },
        ],
      };
    });

    const report = await probeAiCitations(mockLlm, {
      myBrand: { name: "OpenGEO Studio", domain: "https://opengeo.dev" },
      competitors: [
        { name: "RivalPro", domain: "rivalpro.io" },
        { name: "AlphaTrack", domain: "alphatrack.ai" },
      ],
      queries: [
        "What are the best open-source GEO tools in 2026?",
        "Which llms.txt generator works offline?",
        "Top enterprise AI citation tracking platforms?",
      ],
      language: "en",
      preferWebSearch: true,
    });

    expect(() => CitationProbeReportSchema.parse(report)).not.toThrow();

    // CRITICAL: Unbiased prompt verification — NEVER leak myBrand or competitors into system/prompt!
    expect(capturedCalls).toHaveLength(3);
    for (const call of capturedCalls) {
      expect(call.grounding).toBe(true);
      const combinedPrompt = `${call.system}\n${call.prompt}`.toLowerCase();
      expect(combinedPrompt).not.toContain("opengeo");
      expect(combinedPrompt).not.toContain("rivalpro");
      expect(combinedPrompt).not.toContain("alphatrack");
    }

    expect(report.probeMode).toBe("web_search");
    expect(report.totalQueries).toBe(3);
    expect(report.myMentionCount).toBe(2);
    expect(report.myMentionRate).toBe(66.7);
    // Query 1: rank 2, Query 2: rank 1, Query 3: null => avg = 1.5
    expect(report.myAvgRank).toBe(1.5);

    // Check individual query ranking & winner
    expect(report.queryResults[0]?.winnerBrand).toBe("RivalPro");
    expect(report.queryResults[0]?.myBrandRank).toBe(2);
    expect(report.queryResults[0]?.whyCompetitorRecommended).toContain("RivalPro");

    expect(report.queryResults[1]?.winnerBrand).toBe("OpenGEO Studio");
    expect(report.queryResults[1]?.myBrandRank).toBe(1);

    expect(report.queryResults[2]?.myBrandMentioned).toBe(false);
    expect(report.queryResults[2]?.myBrandRank).toBeNull();
    expect(report.queryResults[2]?.winnerBrand).toBe("RivalPro");

    // Share of Voice sorted by mentionRate desc, then avgRank asc:
    // RivalPro (3/3, 100%) -> OpenGEO Studio (2/3, 66.7%) -> AlphaTrack (1/3, 33.3%)
    expect(report.shareOfVoice.map((s) => s.brand)).toEqual([
      "RivalPro",
      "OpenGEO Studio",
      "AlphaTrack",
    ]);
    expect(report.shareOfVoice[0]?.mentionRate).toBe(100);
    expect(report.shareOfVoice[1]?.isMyBrand).toBe(true);

    // Top cited domains aggregated and sorted by count desc (reddit.com appeared twice).
    expect(report.topCitedDomains[0]?.domain).toBe("reddit.com");
    expect(report.topCitedDomains[0]?.sourceType).toBe("reddit");
    expect(report.topCitedDomains[0]?.count).toBe(2);

    const sourceTypes = new Set(report.topCitedDomains.map((d) => d.sourceType));
    expect(sourceTypes.has("zhihu")).toBe(true);
    expect(sourceTypes.has("xiaohongshu")).toBe(true);
    expect(sourceTypes.has("official_competitor")).toBe(true);
    expect(sourceTypes.has("official_my_brand")).toBe(true);
    expect(sourceTypes.has("review_comparison")).toBe(true);
  });

  it("honestly labels probeMode as knowledge_only when LLM does not use live web search and supports CJK brand names", async () => {
    const generateSpy = vi.fn(
      async (): Promise<LlmGenerateTextResult> => ({
        text: "在中文内容工具中，竞品星云智写主打模板库，但价格较贵；智引工具开源免费、本地运行体验优秀，推荐给独立开发者。参考 https://www.zhihu.com/question/1001。",
        usedWebSearch: false,
      }),
    );

    const mockLlm = createProbeMockLlm(generateSpy);
    const report = await probeAiCitations(
      mockLlm,
      {
        myBrand: { name: "智引工具", domain: "zhiyin.cn" },
        competitors: [{ name: "星云智写", domain: "xingyun.cn" }],
        queries: ["有哪些好用的中文 GEO 工具？"],
        language: "zh",
        preferWebSearch: true,
      },
      { provider: "openai-compat", model: "deepseek-chat" },
    );

    expect(() => CitationProbeReportSchema.parse(report)).not.toThrow();
    expect(report.probeMode).toBe("knowledge_only");
    expect(report.provider).toBe("openai-compat");
    expect(report.model).toBe("deepseek-chat");
    expect(report.queryResults[0]?.probeMode).toBe("knowledge_only");

    // First appearance: 星云智写 (#1), 智引工具 (#2)
    expect(report.queryResults[0]?.winnerBrand).toBe("星云智写");
    expect(report.queryResults[0]?.myBrandMentioned).toBe(true);
    expect(report.queryResults[0]?.myBrandRank).toBe(2);

    // Inline URL extracted from response text and classified as zhihu
    expect(report.queryResults[0]?.citedSources[0]?.sourceType).toBe("zhihu");
    expect(report.queryResults[0]?.mentions.find((m) => m.isMyBrand)?.sentiment).toBe("positive");
  });

  it("classifies citation URLs accurately across all CitationSourceType categories", () => {
    const myBrand = { name: "Acme", domain: "acme.dev" };
    const competitors = [{ name: "Rival", domain: "rival.io" }];

    expect(
      classifyCitationSource("https://docs.acme.dev/guide", myBrand, competitors),
    ).toMatchObject({
      domain: "docs.acme.dev",
      sourceType: "official_my_brand",
      mentionsBrand: "Acme",
    });
    expect(
      classifyCitationSource("https://www.rival.io/pricing", myBrand, competitors),
    ).toMatchObject({
      domain: "rival.io",
      sourceType: "official_competitor",
      mentionsBrand: "Rival",
    });
    expect(
      classifyCitationSource("https://x.com/founder/status/1", myBrand, competitors).sourceType,
    ).toBe("twitter");
    expect(
      classifyCitationSource("https://www.linkedin.com/posts/abc", myBrand, competitors).sourceType,
    ).toBe("linkedin");
    expect(
      classifyCitationSource("https://youtu.be/dQw4w9WgXcQ", myBrand, competitors).sourceType,
    ).toBe("youtube");
    expect(
      classifyCitationSource("https://github.com/org/repo", myBrand, competitors).sourceType,
    ).toBe("github");
    expect(
      classifyCitationSource("https://example.org/blog/geo-tips", myBrand, competitors).sourceType,
    ).toBe("media_blog");
    expect(
      classifyCitationSource("https://example.org/acme-vs-rival/compare", myBrand, competitors)
        .sourceType,
    ).toBe("review_comparison");
  });

  it("extracts provider-native grounded sources (Google groundingChunks, OpenAI/Anthropic toolResults, inline URL fallback)", () => {
    const googleSources = extractGroundedSources({
      text: "Check https://ignored-fallback.example.com",
      providerMetadata: {
        google: {
          groundingMetadata: {
            groundingChunks: [
              { web: { uri: "https://www.reddit.com/r/SaaS/1", title: "Reddit SaaS" } },
              { web: { uri: "https://rival.io/docs", title: "Rival Docs" } },
            ],
          },
        },
      },
    });
    expect(googleSources).toEqual([
      { url: "https://www.reddit.com/r/SaaS/1", title: "Reddit SaaS" },
      { url: "https://rival.io/docs", title: "Rival Docs" },
    ]);

    const anthropicSources = extractGroundedSources({
      text: "Answer text",
      toolResults: [
        {
          toolName: "web_search",
          output: [
            { type: "web_search_result", url: "https://www.g2.com/products/x", title: "G2 X" },
          ],
        },
      ],
    });
    expect(anthropicSources).toEqual([{ url: "https://www.g2.com/products/x", title: "G2 X" }]);

    const openaiSources = extractGroundedSources({
      text: "Answer text",
      toolResults: [
        {
          toolName: "web_search",
          output: {
            sources: [{ type: "url", url: "https://zhihu.com/question/42" }],
          },
        },
      ],
    });
    expect(openaiSources).toEqual([{ url: "https://zhihu.com/question/42" }]);

    // Fallback to inline URLs when provider returns no structured sources.
    const inlineOnly = extractGroundedSources({
      text: "Read [Official Guide](https://example.com/guide) and https://reddit.com/r/test/.",
    });
    expect(inlineOnly).toEqual([
      { url: "https://example.com/guide", title: "Official Guide" },
      { url: "https://reddit.com/r/test/" },
    ]);
    expect(extractInlineUrls("参考链接：https://zhuanlan.zhihu.com/p/12345。")).toEqual([
      { url: "https://zhuanlan.zhihu.com/p/12345" },
    ]);
  });

  it("enables provider-native search tools in createLlmClient({ grounding: true }) and reports usedWebSearch honestly", async () => {
    // 1. Google Gemini uses google_search tool and extracts groundingChunks
    mockAiGenerateText.mockResolvedValueOnce({
      text: "Grounded Gemini answer",
      sources: [],
      providerMetadata: {
        google: {
          groundingMetadata: {
            groundingChunks: [{ web: { uri: "https://reddit.com/r/geo/1", title: "GEO Reddit" } }],
          },
        },
      },
    });
    const googleClient = createLlmClient({
      provider: "google",
      model: "gemini-2.5-flash",
      apiKey: "AIzaTestKey1234567890",
    });
    const googleRes = await googleClient.generateText({
      system: "sys",
      prompt: "best geo tools",
      grounding: true,
    });
    expect(googleRes.usedWebSearch).toBe(true);
    expect(googleRes.sources).toEqual([{ url: "https://reddit.com/r/geo/1", title: "GEO Reddit" }]);
    expect(mockAiGenerateText.mock.calls[0]?.[0]?.tools).toHaveProperty("google_search");

    // 2. OpenAI falls back gracefully to normal chat when web_search/Responses API fails with 400
    mockAiGenerateText
      .mockRejectedValueOnce({ statusCode: 400, message: "web_search tool not supported on model" })
      .mockResolvedValueOnce({
        text: "Fallback chat answer mentioning https://example.com/fallback",
        sources: [],
      });
    const openaiClient = createLlmClient({
      provider: "openai",
      model: "gpt-4o-mini",
      apiKey: "sk-test-openai-12345",
    });
    const openaiRes = await openaiClient.generateText({
      system: "sys",
      prompt: "best geo tools",
      grounding: true,
    });
    expect(openaiRes.usedWebSearch).toBe(false);
    expect(openaiRes.sources).toEqual([{ url: "https://example.com/fallback" }]);
    expect(mockAiGenerateText.mock.calls[1]?.[0]?.tools).toHaveProperty("web_search");
    expect(mockAiGenerateText.mock.calls[2]?.[0]?.tools).toBeUndefined();

    // 3. Anthropic uses webSearch_20250305 tool
    mockAiGenerateText.mockResolvedValueOnce({
      text: "Claude grounded answer",
      sources: [
        { type: "source", sourceType: "url", id: "1", url: "https://g2.com/geo", title: "G2" },
      ],
    });
    const anthropicClient = createLlmClient({
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      apiKey: "sk-ant-test-12345",
    });
    const anthropicRes = await anthropicClient.generateText({
      system: "sys",
      prompt: "best geo tools",
      grounding: true,
    });
    expect(anthropicRes.usedWebSearch).toBe(true);
    expect(anthropicRes.sources).toEqual([{ url: "https://g2.com/geo", title: "G2" }]);
    expect(mockAiGenerateText.mock.calls[3]?.[0]?.tools).toHaveProperty("web_search");

    // 4. OpenRouter :online sets usedWebSearch: true; standard OpenRouter sets false
    mockAiGenerateText.mockResolvedValueOnce({ text: "Online OR answer", sources: [] });
    const orOnline = createLlmClient({
      provider: "openrouter",
      model: "openai/gpt-4o-mini:online",
      apiKey: "sk-or-test-12345",
    });
    const orOnlineRes = await orOnline.generateText({
      system: "sys",
      prompt: "q",
      grounding: true,
    });
    expect(orOnlineRes.usedWebSearch).toBe(true);

    mockAiGenerateText.mockResolvedValueOnce({ text: "Offline OR answer", sources: [] });
    const orStd = createLlmClient({
      provider: "openrouter",
      model: "openai/gpt-4o-mini",
      apiKey: "sk-or-test-12345",
    });
    const orStdRes = await orStd.generateText({ system: "sys", prompt: "q", grounding: true });
    expect(orStdRes.usedWebSearch).toBe(false);

    // 5. openai-compat & ollama honestly report usedWebSearch: false
    mockAiGenerateText.mockResolvedValueOnce({ text: "Ollama answer", sources: [] });
    const ollamaClient = createLlmClient({ provider: "ollama", model: "qwen2.5:14b" });
    const ollamaRes = await ollamaClient.generateText({
      system: "sys",
      prompt: "q",
      grounding: true,
    });
    expect(ollamaRes.usedWebSearch).toBe(false);
  });
});
