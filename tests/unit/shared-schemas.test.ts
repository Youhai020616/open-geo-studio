import { describe, expect, it } from "vitest";
import {
  AI_CRAWLER_BOTS,
  ArticleBundleSchema,
  ArticleGenerateInputSchema,
  ArticleSseEventSchema,
  AssetListResponseSchema,
  AssetRecordSchema,
  BrandDnaSchema,
  BrandProfileSchema,
  FreepostAccountSchema,
  FreepostCredentialCheckSchema,
  GeoAuditReportSchema,
  HISTORY_TYPES,
  HistoryDetailSchema,
  HistoryListResponseSchema,
  HistorySummarySchema,
  lintPlatformPost,
  PromptFanoutInputSchema,
  PromptFanoutResultSchema,
  PUBLISH_ERROR_CODES,
  PublishDraftSchema,
  PublisherStatusSchema,
  PublishResultSchema,
  RepurposeInputSchema,
  RepurposeResultSchema,
  SettingsResponseSchema,
  SettingsUpdateInputSchema,
  VISUAL_CARD_RATIOS,
  VISUAL_CARD_TEMPLATES,
  VisualCardInputSchema,
  VisualCardResultSchema,
} from "../../src/shared/index.js";

describe("shared domain schemas", () => {
  it("validates 6-bot GeoAuditReport", () => {
    expect(AI_CRAWLER_BOTS).toEqual([
      "GPTBot",
      "OAI-SearchBot",
      "PerplexityBot",
      "ClaudeBot",
      "Bytespider",
      "Baiduspider",
    ]);

    const parsed = GeoAuditReportSchema.parse({
      url: "https://example.com",
      finalUrl: "https://example.com/",
      fetchedAt: "2026-12-23T05:00:00.000Z",
      httpStatus: 200,
      score: 84,
      grade: "B",
      breakdown: {
        crawlerAccess: 25,
        llmsTxt: 15,
        jsonLd: 15,
        structure: 19,
        meta: 10,
      },
      robotsTxtUrl: "https://example.com/robots.txt",
      robotsTxtFound: true,
      crawlerAccess: AI_CRAWLER_BOTS.map((bot) => ({
        bot,
        status: "allowed" as const,
        matchedRule: "Allow: /",
        userAgentSection: "*",
      })),
      llmsTxt: {
        present: true,
        url: "https://example.com/llms.txt",
        status: 200,
        sizeBytes: 512,
        hasTitle: true,
        linkCount: 4,
      },
      jsonLd: {
        present: true,
        count: 1,
        types: ["Organization"],
        validBlocks: 1,
        invalidBlocks: 0,
        hasOrganizationOrPerson: true,
        hasArticleOrFaq: false,
      },
      structure: {
        h1Count: 1,
        h2Count: 4,
        h3Count: 6,
        hasSingleH1: true,
        headingOrderValid: true,
        wordCount: 1200,
        hasTables: true,
        hasLists: true,
        hasFaqPattern: false,
        imageCount: 3,
        imagesWithAlt: 3,
        semanticLandmarks: ["main", "article"],
      },
      meta: {
        title: "Example GEO Site",
        titleLength: 16,
        description: "A structured site optimized for AI citations.",
        descriptionLength: 45,
        canonical: "https://example.com/",
        lang: "en",
        robotsMeta: "index, follow",
        openGraphComplete: true,
        twitterCardPresent: true,
      },
      fixes: [
        {
          id: "add-faq-schema",
          category: "json_ld",
          severity: "warning",
          title: "Add FAQPage JSON-LD",
          description: "Structured Q&A increases citation rate in AI answers.",
          impactPoints: 5,
        },
      ],
    });

    expect(parsed.crawlerAccess).toHaveLength(6);
    expect(parsed.score).toBe(84);
  });

  it("validates BrandDna and BrandProfile", () => {
    const dna = BrandDnaSchema.parse({
      name: "OpenGEO Studio",
      url: "https://github.com/Youhai020616/open-geo-studio",
      product: "Local-first GEO content workbench",
      advantages: ["Zero-key 6-bot audit", "Offline 22-platform linter"],
      audience: "Indie founders and technical marketers",
      voice: "Direct, technical, evidence-backed",
    });

    const profile = BrandProfileSchema.parse({
      id: "brand_default",
      name: dna.name,
      url: dna.url,
      dna,
      createdAt: "2026-12-23T05:00:00.000Z",
      updatedAt: "2026-12-23T05:00:00.000Z",
    });

    expect(profile.dna.advantages).toHaveLength(2);
  });

  it("validates ArticleGenerateInput, ArticleBundle, SSE discriminated union, and PromptFanout", () => {
    const input = ArticleGenerateInputSchema.parse({
      topic: "How to optimize documentation for Perplexity and ChatGPT Search",
      language: "en",
    });
    expect(input.stream).toBe(true);
    expect(input.includeFaq).toBe(true);

    const bundle = ArticleBundleSchema.parse({
      title: "Optimizing Docs for AI Search",
      slug: "optimizing-docs-for-ai-search",
      summary: "Practical GEO checklist for technical docs.",
      language: "en",
      markdown: "# Optimizing Docs for AI Search\n\nContent...",
      evaluation: {
        overallScore: 88,
        language: "en",
        wordCount: 1450,
        characterCount: 8900,
        readingTimeMinutes: 7,
        keywordDensity: 1.8,
        dimensions: {
          keywordOptimization: { score: 85, feedback: [] },
          contentStructure: { score: 92, feedback: [] },
          eeatAuthority: { score: 84, feedback: [] },
          geoCitationReadiness: { score: 91, feedback: [] },
        },
        checks: {
          hasH1: true,
          h2Count: 5,
          hasTable: true,
          hasFaq: true,
          hasLists: true,
          hasStatsOrCitations: true,
          hasCta: true,
        },
        suggestions: [],
      },
      jsonLd: { "@context": "https://schema.org", "@type": "Article" },
      llmsTxt: "# OpenGEO Studio\n\n> Local-first GEO toolkit",
      assets: [],
    });

    const events = [
      ArticleSseEventSchema.parse({ event: "stage", data: { stage: "writing" } }),
      ArticleSseEventSchema.parse({ event: "delta", data: { text: "# Heading\n" } }),
      ArticleSseEventSchema.parse({
        event: "image",
        data: { placeholder: "[IMAGE_1]", assetId: "ast_1", url: "/api/assets/ast_1" },
      }),
      ArticleSseEventSchema.parse({ event: "bundle", data: bundle }),
      ArticleSseEventSchema.parse({ event: "done", data: { historyId: "hist_1" } }),
      ArticleSseEventSchema.parse({
        event: "error",
        data: { code: "LLM_ERROR", message: "Upstream timeout" },
      }),
    ];
    expect(events.map((e) => e.event)).toEqual([
      "stage",
      "delta",
      "image",
      "bundle",
      "done",
      "error",
    ]);

    const fanoutInput = PromptFanoutInputSchema.parse({ seedTopic: "GEO audit" });
    expect(fanoutInput.count).toBe(8);

    const fanoutResult = PromptFanoutResultSchema.parse({
      seedTopic: "GEO audit",
      language: "en",
      suggestions: [
        {
          prompt: "How do I check if GPTBot can crawl my site?",
          articleTitle: "6-Bot AI Crawler Audit Guide",
          intent: "troubleshooting",
          angle: "Step-by-step robots.txt verification",
          targetKeywords: ["GPTBot", "robots.txt"],
        },
      ],
      generatedAt: "2026-12-23T05:00:00.000Z",
    });
    expect(fanoutResult.suggestions).toHaveLength(1);
  });

  it("validates RepurposeInput refinement and RepurposeResult", () => {
    expect(() =>
      RepurposeInputSchema.parse({
        platforms: ["xiaohongshu"],
        language: "zh",
      }),
    ).toThrow();

    const okInput = RepurposeInputSchema.parse({
      markdown: "# 原文",
      platforms: ["xiaohongshu", "zhihu"],
      language: "zh",
    });
    expect(okInput.platforms).toEqual(["xiaohongshu", "zhihu"]);

    const lint = lintPlatformPost({
      platform: "zhihu",
      title: "知乎测试文章",
      content: "# 导语\n\n正文内容",
    });
    const res = RepurposeResultSchema.parse({
      language: "zh",
      drafts: [
        {
          platform: "zhihu",
          title: "知乎测试文章",
          content: "# 导语\n\n正文内容",
          contentFormat: "markdown",
          tags: ["GEO"],
          lint,
        },
      ],
    });
    expect(res.drafts[0]?.lint.valid).toBe(true);
  });

  it("validates VisualCardInput/Result, Asset, and History schemas", () => {
    expect(VISUAL_CARD_RATIOS).toEqual(["16:9", "3:4", "1:1"]);
    expect(VISUAL_CARD_TEMPLATES).toEqual(["editorial-hero", "xhs-cover", "social-quote"]);

    const cardIn = VisualCardInputSchema.parse({
      headline: "Zero-Key 6-Bot GEO Audit",
      ratio: "16:9",
      templateId: "editorial-hero",
    });
    expect(cardIn.mode).toBe("satori");

    const cardOut = VisualCardResultSchema.parse({
      assetId: "ast_card_1",
      imageUrl: "/api/assets/ast_card_1",
      width: 1200,
      height: 675,
      ratio: "16:9",
      templateId: "editorial-hero",
    });
    expect(cardOut.width).toBe(1200);

    const asset = AssetRecordSchema.parse({
      id: "ast_card_1",
      name: "hero.png",
      url: "/api/assets/ast_card_1",
      mimeType: "image/png",
      sizeBytes: 24_500,
      sha256: "abc123",
      tags: ["hero"],
      source: "card_satori",
      createdAt: "2026-12-23T05:00:00.000Z",
    });
    const assetList = AssetListResponseSchema.parse({
      assets: [asset],
      nextCursor: null,
      total: 1,
    });
    expect(assetList.total).toBe(1);

    expect(HISTORY_TYPES).toEqual([
      "geo_audit",
      "article",
      "repurpose",
      "visual_card",
      "competitor_gap",
      "fact_audit",
      "action_plan",
      "impact_snapshot",
    ]);
    const summary = HistorySummarySchema.parse({
      id: "hist_1",
      type: "geo_audit",
      title: "example.com GEO Audit",
      summary: "Score 84/100",
      score: 84,
      platform: null,
      brandProfileId: null,
      createdAt: "2026-12-23T05:00:00.000Z",
    });
    const detail = HistoryDetailSchema.parse({ ...summary, payload: { score: 84 } });
    const list = HistoryListResponseSchema.parse({ items: [summary], nextCursor: null });
    expect(detail.payload).toEqual({ score: 84 });
    expect(list.items).toHaveLength(1);
  });

  it("validates Publisher contracts including all error codes, multi-account results, and Freepost checks", () => {
    expect(PUBLISH_ERROR_CODES).toEqual([
      "UNAUTHORIZED",
      "QUOTA_EXCEEDED",
      "FORBIDDEN_SCOPE",
      "NOT_FOUND",
      "CONFLICT",
      "GONE",
      "VALIDATION_FAILED",
      "RATE_LIMITED",
      "NETWORK_ERROR",
    ]);

    const draft = PublishDraftSchema.parse({
      draftId: "draft_1",
      title: "知乎深度长文",
      content: "# 标题\n\n![图](/api/assets/ast_1)",
      contentFormat: "markdown",
      platform: "zhihu",
      assets: [
        {
          assetId: "ast_1",
          apiUrl: "/api/assets/ast_1",
          mimeType: "image/png",
          sizeBytes: 12000,
        },
      ],
      targetAccountIds: ["acc_1", "acc_2"],
    });
    expect(draft.targetAccountIds).toHaveLength(2);

    const result = PublishResultSchema.parse({
      ok: false,
      adapterId: "freepost",
      mode: "draft",
      errorCode: "RATE_LIMITED",
      retryAfterSeconds: 12,
      replayed: false,
      missingScopes: ["media:write"],
      problems: [
        {
          code: "X_THREAD_MANUAL",
          field: "content",
          message: "One tweet per draft",
          severity: "info",
        },
      ],
      accountResults: [
        {
          accountId: "acc_1",
          platform: "zhihu",
          ok: true,
          idempotencyKey: "open-geo-studio-v1-0123456789abcdef01234567",
          replayed: true,
          externalId: "post_123",
          externalUrl: "https://freepost.io/posts",
        },
        {
          accountId: "acc_2",
          platform: "xiaohongshu",
          ok: false,
          errorCode: "RATE_LIMITED",
          retryAfterSeconds: 12,
        },
      ],
    });
    expect(result.accountResults).toHaveLength(2);

    const check = FreepostCredentialCheckSchema.parse({
      connected: true,
      plan: "free",
      scopes: ["accounts:read", "media:write", "posts:write"],
      missingScopes: [],
      overprivilegedScopes: [],
      postsLeftToday: 5,
      accountsCount: 2,
    });
    expect(check.connected).toBe(true);

    const account = FreepostAccountSchema.parse({
      id: "acc_1",
      platform: "zhihu",
      status: "active",
      canPublishNow: true,
      postsLeftToday: 5,
    });
    expect(account.id).toBe("acc_1");

    const status = PublisherStatusSchema.parse({
      id: "freepost",
      name: "Freepost (Draft-Only)",
      configured: true,
      source: "config",
      capabilities: {
        supportsMarkdown: true,
        supportsMedia: true,
        supportsValidate: true,
        supportsAccounts: true,
        draftOnlyDefault: true,
      },
      baseUrl: "https://freepost.io",
    });
    expect(status.capabilities.draftOnlyDefault).toBe(true);
  });

  it("validates Settings response and omitted-vs-null update semantics", () => {
    const res = SettingsResponseSchema.parse({
      mode: "local",
      writable: true,
      configPath: "/home/user/.open-geo-studio/config.json",
      dataDir: "/home/user/.open-geo-studio/data",
      llm: {
        provider: "openai",
        model: "gpt-4o-mini",
        baseURL: null,
        temperature: 0.7,
        apiKey: { configured: true, hint: "sk-***9f2a", source: "config" },
      },
      publishers: {
        freepost: {
          apiKey: { configured: false, hint: null, source: "none" },
          baseUrl: "https://freepost.io",
        },
        webhook: {
          url: null,
          secret: { configured: false, hint: null, source: "none" },
        },
      },
    });
    expect(res.llm.apiKey.hint).toBe("sk-***9f2a");

    // Omitted apiKey = unchanged, null apiKey = explicit clear
    const patch = SettingsUpdateInputSchema.parse({
      llm: { model: "gpt-4.1-mini" },
      publishers: {
        freepost: { apiKey: null },
      },
    });
    expect(patch.llm?.apiKey).toBeUndefined();
    expect(patch.publishers?.freepost?.apiKey).toBeNull();

    // Empty string must be rejected to prevent accidental secret wiping
    expect(() =>
      SettingsUpdateInputSchema.parse({
        llm: { apiKey: "" },
      }),
    ).toThrow();
  });
});
