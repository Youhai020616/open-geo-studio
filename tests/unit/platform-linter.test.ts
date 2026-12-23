import { afterEach, describe, expect, it } from "vitest";
import {
  buildFreepostUrl,
  countCodePoints,
  countUtf16,
  DEFAULT_PLATFORM_RULES_DATASET,
  getActiveRulesDataset,
  getPlatformContentFormat,
  getPlatformFreeToolLink,
  getPlatformRule,
  halfUnitTitleLength,
  lintPlatformPost,
  listPlatformRules,
  PLATFORM_IDS,
  resetPlatformRulesOverride,
  setPlatformRulesOverride,
  xTextLength,
} from "../../src/shared/rules/linter.js";

describe("22-platform rules snapshot & registry", () => {
  afterEach(() => {
    resetPlatformRulesOverride();
  });

  it("loads all 22 platforms with schemaVersion 1 and CC-BY-4.0 license", () => {
    expect(DEFAULT_PLATFORM_RULES_DATASET.schemaVersion).toBe(1);
    expect(DEFAULT_PLATFORM_RULES_DATASET.license).toBe("CC-BY-4.0");
    const rules = listPlatformRules();
    expect(rules).toHaveLength(22);
    for (const id of PLATFORM_IDS) {
      const rule = getPlatformRule(id);
      expect(rule.id).toBe(id);
    }
  });

  it("supports runtime rules override and cleanly resets", () => {
    const customDataset = {
      ...DEFAULT_PLATFORM_RULES_DATASET,
      publishedAt: "2026-12-23",
      platforms: DEFAULT_PLATFORM_RULES_DATASET.platforms.map((rule) =>
        rule.id === "xiaohongshu" ? { ...rule, titleMax: 25 } : rule,
      ),
    };
    setPlatformRulesOverride(customDataset);
    expect(getActiveRulesDataset().publishedAt).toBe("2026-12-23");
    expect(getPlatformRule("xiaohongshu").titleMax).toBe(25);

    const lintRes = lintPlatformPost({
      platform: "xiaohongshu",
      title: "一二三四五六七八九十一二三四五六七八九十一二三",
      content: "测试覆盖规则",
      mediaKinds: ["image"],
    });
    expect(lintRes.valid).toBe(true);

    resetPlatformRulesOverride();
    expect(getPlatformRule("xiaohongshu").titleMax).toBe(20);
  });

  it("supports per-call rulesOverride without mutating global state", () => {
    const customRules = listPlatformRules().map((rule) =>
      rule.id === "twitter" ? { ...rule, bodyMax: 500 } : rule,
    );
    const result = lintPlatformPost(
      {
        platform: "twitter",
        content: "a".repeat(300),
      },
      { rulesOverride: customRules },
    );
    expect(result.valid).toBe(true);
    expect(getPlatformRule("twitter").bodyMax).toBe(280);
  });

  it("returns markdown content format only for zhihu, xueqiu, and dayu", () => {
    expect(getPlatformContentFormat("zhihu")).toBe("markdown");
    expect(getPlatformContentFormat("xueqiu")).toBe("markdown");
    expect(getPlatformContentFormat("dayu")).toBe("markdown");
    expect(getPlatformContentFormat("xiaohongshu")).toBe("plain");
    expect(getPlatformContentFormat("twitter")).toBe("plain");
    expect(getPlatformContentFormat("reddit")).toBe("plain");
  });
});

describe("counting primitives", () => {
  it("counts Unicode code points vs UTF-16 code units accurately for emoji", () => {
    const emojiText = "Hello 🚀🔥";
    expect(countCodePoints(emojiText)).toBe(8);
    expect(countUtf16(emojiText)).toBe(10);
  });

  it("computes X weighted length for ASCII, CJK, Emoji, and URLs", () => {
    // Pure ASCII = 1 each
    expect(xTextLength("Hello world")).toBe(11);
    // CJK = 2 each
    expect(xTextLength("你好世界")).toBe(8);
    // Emoji = 2 each
    expect(xTextLength("🚀🔥")).toBe(4);
    // URL counts as fixed 23 regardless of length
    expect(xTextLength("https://freepost.io/research/platform-rules-2026")).toBe(23);
    // Trailing ASCII punctuation is excluded from URL and counted as 1
    expect(xTextLength("Check https://freepost.io.")).toBe(6 + 23 + 1);
    // Bare domain without scheme counts as plain text
    expect(xTextLength("freepost.io")).toBe(11);
  });

  it("fixes the CJK URL regex bug when Chinese text immediately follows a URL without spaces", () => {
    // "看这里" (3*2=6) + "https://freepost.io" (23) + "很好用" (3*2=6) = 35
    expect(xTextLength("看这里https://freepost.io很好用")).toBe(35);
    // Chinese punctuation immediately after URL should not be swallowed either
    // "看" (2) + URL (23) + "，真棒！" (4*2=8) = 33
    expect(xTextLength("看https://freepost.io，真棒！")).toBe(33);
    // Full-width parens around URL
    // "（" (2) + URL (23) + "）" (2) = 27
    expect(xTextLength("（https://freepost.io/docs）")).toBe(27);
  });

  it("computes half-unit title length for Dayu and Xueqiu", () => {
    // 10 ASCII chars -> 5 units
    expect(halfUnitTitleLength("1234567890")).toBe(5);
    // 9 ASCII chars -> ceil(4.5) = 5 units
    expect(halfUnitTitleLength("123456789")).toBe(5);
    // 4 CJK chars + 3 ASCII chars -> 4 + 1.5 = 5.5 -> ceil = 6
    expect(halfUnitTitleLength("雪球长文GEO")).toBe(6);
    // 50 CJK chars -> 50 units
    expect(halfUnitTitleLength("中".repeat(50))).toBe(50);
  });
});

describe("lintPlatformPost edge cases across platforms", () => {
  it("validates X weighted limits, Markdown warning, thread info, and unsupported title warning", () => {
    // Exceeds 280 weighted with CJK + adjacent URL
    const overX = lintPlatformPost({
      platform: "twitter",
      title: "Should not have separate title",
      content: `${"中".repeat(130)}https://freepost.io很好用`,
    });
    expect(overX.valid).toBe(false);
    expect(overX.metrics.bodyLength).toBe(130 * 2 + 23 + 6);
    expect(overX.issues.some((i) => i.code === "BODY_TOO_LONG" && i.severity === "error")).toBe(
      true,
    );
    expect(
      overX.issues.some((i) => i.code === "TITLE_UNSUPPORTED" && i.severity === "warning"),
    ).toBe(true);

    // Markdown + thread markers produce warning & info while staying valid
    const mdThread = lintPlatformPost({
      platform: "twitter",
      content: "1/5 **GEO Audit** tips\n\nCheck https://freepost.io",
    });
    expect(mdThread.valid).toBe(true);
    expect(mdThread.status).toBe("warning");
    expect(
      mdThread.issues.some((i) => i.code === "X_MARKDOWN_UNSUPPORTED" && i.severity === "warning"),
    ).toBe(true);
    expect(mdThread.issues.some((i) => i.code === "X_THREAD_MANUAL" && i.severity === "info")).toBe(
      true,
    );
  });

  it("enforces Bilibili UTF-16 counting (80 title / 2000 body) and video requirement", () => {
    // 41 supplementary-plane emojis = 41 code points, 82 UTF-16 code units (> 80!)
    const result = lintPlatformPost({
      platform: "bilibili",
      title: "🚀".repeat(41),
      content: "B站视频简介测试",
      mediaKinds: ["video"],
    });
    expect(result.valid).toBe(false);
    expect(result.metrics.counting).toBe("utf16");
    expect(result.metrics.titleLength).toBe(82);
    expect(result.issues.some((i) => i.code === "TITLE_TOO_LONG")).toBe(true);

    // 40 emojis = 80 UTF-16 code units -> exact boundary valid
    const exact = lintPlatformPost({
      platform: "bilibili",
      title: "🚀".repeat(40),
      content: "a".repeat(2000),
      mediaKinds: ["video"],
    });
    expect(exact.valid).toBe(true);
    expect(exact.status).toBe("ready");
  });

  it("enforces Xiaohongshu 20-char title and required media", () => {
    const failing = lintPlatformPost({
      platform: "xiaohongshu",
      title: "这个小红书标题刚好超过了二十个字的限制啊呀",
      content: "图文笔记正文",
    });
    expect(failing.valid).toBe(false);
    expect(failing.issues.some((i) => i.code === "TITLE_TOO_LONG")).toBe(true);
    expect(failing.issues.some((i) => i.code === "MEDIA_REQUIRED")).toBe(true);

    const passing = lintPlatformPost({
      platform: "xiaohongshu",
      title: "二十字以内小红书好标题",
      content: "图文笔记正文 #GEO #内容营销",
      mediaKinds: ["image"],
    });
    expect(passing.valid).toBe(true);
    expect(passing.status).toBe("ready");
  });

  it("rejects Douyin > 5 #topics and allows <= 5 #topics", () => {
    const tooMany = lintPlatformPost({
      platform: "douyin",
      title: "抖音图文测试",
      content: "正文 #t1 #t2 #t3 #t4 #t5 #t6",
      mediaKinds: ["image"],
    });
    expect(tooMany.valid).toBe(false);
    expect(tooMany.metrics.topicCount).toBe(6);
    expect(tooMany.issues.some((i) => i.code === "TOPICS_TOO_MANY" && i.severity === "error")).toBe(
      true,
    );

    const ok = lintPlatformPost({
      platform: "douyin",
      title: "抖音图文测试",
      content: "正文 #t1 #t2 #t3 #t4 #t5",
      tags: ["t1", "t5"], // duplicates already in content should not double-count
      mediaKinds: ["image"],
    });
    expect(ok.valid).toBe(true);
    expect(ok.metrics.topicCount).toBe(5);
  });

  it("rejects Kuaishou > 4 #topics and allows <= 4 #topics", () => {
    const tooMany = lintPlatformPost({
      platform: "kuaishou",
      title: "快手测试标题",
      content: "正文内容 #a #b #c",
      tags: ["d", "e"],
      mediaKinds: ["image"],
    });
    expect(tooMany.valid).toBe(false);
    expect(tooMany.metrics.topicCount).toBe(5);
    expect(tooMany.issues.some((i) => i.code === "TOPICS_TOO_MANY" && i.severity === "error")).toBe(
      true,
    );

    const ok = lintPlatformPost({
      platform: "kuaishou",
      title: "快手测试标题",
      content: "正文内容 #a #b #c #d",
      mediaKinds: ["image"],
    });
    expect(ok.valid).toBe(true);
  });

  it("rejects Xueqiu posts with >= 2 bare '#' characters and checks half-unit title", () => {
    const brokenHash = lintPlatformPost({
      platform: "xueqiu",
      title: "深度财报复盘",
      content: "注意 #话题一 和 #话题二 会导致雪球编辑器错连",
    });
    expect(brokenHash.valid).toBe(false);
    expect(brokenHash.metrics.hashCount).toBe(2);
    expect(
      brokenHash.issues.some((i) => i.code === "XUEQIU_HASH_FORBIDDEN" && i.severity === "error"),
    ).toBe(true);

    // Single '#' is tolerated, 100 ASCII chars = 50 half-units -> valid!
    const validHalfUnit = lintPlatformPost({
      platform: "xueqiu",
      title: "A".repeat(100),
      content: "雪球长文分析：No. #1 增长逻辑",
    });
    expect(validHalfUnit.valid).toBe(true);
    expect(validHalfUnit.metrics.titleLength).toBe(50);

    // 101 ASCII chars = 51 half-units -> error!
    const overHalfUnit = lintPlatformPost({
      platform: "xueqiu",
      title: "A".repeat(101),
      content: "正文",
    });
    expect(overHalfUnit.valid).toBe(false);
    expect(overHalfUnit.metrics.titleLength).toBe(51);
    expect(overHalfUnit.issues.some((i) => i.code === "TITLE_TOO_LONG")).toBe(true);
  });

  it("enforces Dayu half-unit title minimum (5) and maximum (50)", () => {
    // 8 ASCII chars = 4 half-units (< 5) -> TITLE_TOO_SHORT
    const tooShort = lintPlatformPost({
      platform: "dayu",
      title: "12345678",
      content: "大鱼号正文",
    });
    expect(tooShort.valid).toBe(false);
    expect(tooShort.metrics.titleLength).toBe(4);
    expect(tooShort.issues.some((i) => i.code === "TITLE_TOO_SHORT")).toBe(true);

    // 10 ASCII chars = 5 half-units -> valid
    const validMin = lintPlatformPost({
      platform: "dayu",
      title: "1234567890",
      content: "大鱼号正文",
    });
    expect(validMin.valid).toBe(true);
    expect(validMin.metrics.titleLength).toBe(5);
  });

  it("validates Zhihu 20k markdown boundary including UTF-16 safety check", () => {
    const ok = lintPlatformPost({
      platform: "zhihu",
      title: "2026 GEO 实战完全指南",
      content: `# 导语\n\n${"知".repeat(19_980)}`,
    });
    expect(ok.valid).toBe(true);

    const overCodePoints = lintPlatformPost({
      platform: "zhihu",
      title: "超长知乎文章",
      content: "知".repeat(20_001),
    });
    expect(overCodePoints.valid).toBe(false);
    expect(overCodePoints.issues.some((i) => i.code === "BODY_TOO_LONG")).toBe(true);

    // 10_001 emojis = 10_001 code points (<= 20_000) but 20_002 UTF-16 units (> 20_000)
    const overUtf16 = lintPlatformPost({
      platform: "zhihu",
      title: "Emoji 边界测试",
      content: "🚀".repeat(10_001),
    });
    expect(overUtf16.valid).toBe(false);
    expect(overUtf16.issues.some((i) => i.code === "BODY_UTF16_TOO_LONG")).toBe(true);
  });

  it("enforces LinkedIn text-only mediaMax=0 constraint", () => {
    const withMedia = lintPlatformPost({
      platform: "linkedin",
      content: "Shipping OpenGEO Studio v0.1.0 today.",
      mediaKinds: ["image"],
    });
    expect(withMedia.valid).toBe(false);
    expect(
      withMedia.issues.some(
        (i) => i.code === "MEDIA_UNSUPPORTED_PLATFORM" && i.severity === "error",
      ),
    ).toBe(true);

    const textOnly = lintPlatformPost({
      platform: "linkedin",
      content: "Shipping OpenGEO Studio v0.1.0 today.",
    });
    expect(textOnly.valid).toBe(true);
  });

  it("warns on Reddit when targetSettings.community is missing, and resolves first-line title", () => {
    const missingSub = lintPlatformPost({
      platform: "reddit",
      content: "OpenGEO Studio: local-first GEO toolkit\n\nHere is what we built...",
    });
    expect(missingSub.valid).toBe(true);
    expect(missingSub.status).toBe("warning");
    expect(missingSub.metrics.titleLength).toBe("OpenGEO Studio: local-first GEO toolkit".length);
    expect(
      missingSub.issues.some(
        (i) => i.code === "REDDIT_COMMUNITY_REQUIRED" && i.severity === "warning",
      ),
    ).toBe(true);

    const withSub = lintPlatformPost({
      platform: "reddit",
      content: "OpenGEO Studio: local-first GEO toolkit\n\nHere is what we built...",
      targetSettings: { community: "SideProject" },
    });
    expect(withSub.valid).toBe(true);
    expect(withSub.status).toBe("ready");

    const profilePost = lintPlatformPost({
      platform: "reddit",
      title: "Profile update",
      content: "Posting directly to profile",
      targetSettings: { targetType: "profile" },
    });
    expect(profilePost.valid).toBe(true);
    expect(profilePost.status).toBe("ready");
  });

  it("rejects mixed image+video attachments unless explicit video cover flag is set", () => {
    const mixed = lintPlatformPost({
      platform: "xiaohongshu",
      title: "混合媒体测试",
      content: "正文",
      mediaKinds: ["image", "video"],
    });
    expect(mixed.valid).toBe(false);
    expect(mixed.issues.some((i) => i.code === "MEDIA_MIXED_TYPES" && i.severity === "error")).toBe(
      true,
    );

    const withCover = lintPlatformPost({
      platform: "xiaohongshu",
      title: "视频带封面测试",
      content: "正文",
      mediaKinds: ["image", "video"],
      hasExplicitVideoCover: true,
    });
    expect(withCover.valid).toBe(true);
  });

  it("warns when attaching only an image to a video-only platform (e.g. WeChat Channels / TikTok)", () => {
    const tencentImage = lintPlatformPost({
      platform: "tencent",
      title: "视频号脚本预览",
      content: "口播脚本内容",
      mediaKinds: ["image"],
    });
    expect(tencentImage.valid).toBe(true);
    expect(tencentImage.status).toBe("warning");
    expect(
      tencentImage.issues.some(
        (i) => i.code === "MEDIA_VIDEO_ONLY_PLATFORM" && i.severity === "warning",
      ),
    ).toBe(true);

    const tiktokImage = lintPlatformPost({
      platform: "tiktok",
      content: "TikTok script preview",
      mediaKinds: ["image"],
    });
    expect(tiktokImage.valid).toBe(true);
    expect(tiktokImage.status).toBe("warning");
    expect(tiktokImage.issues.some((i) => i.code === "MEDIA_VIDEO_ONLY_PLATFORM")).toBe(true);
  });

  it("rejects oversized media files (> 10 MiB) and exceeding mediaMax", () => {
    const tooLarge = lintPlatformPost({
      platform: "twitter",
      content: "Image upload check",
      mediaKinds: ["image"],
      mediaSizes: [11 * 1024 * 1024],
    });
    expect(tooLarge.valid).toBe(false);
    expect(tooLarge.issues.some((i) => i.code === "MEDIA_FILE_TOO_LARGE")).toBe(true);

    const tooMany = lintPlatformPost({
      platform: "twitter",
      content: "Too many images",
      mediaKinds: ["image", "image", "image", "image", "image"],
    });
    expect(tooMany.valid).toBe(false);
    expect(tooMany.issues.some((i) => i.code === "MEDIA_TOO_MANY")).toBe(true);
  });
});

describe("Freepost free-tool deep-link UTM helper", () => {
  it("builds UTM links with utm_campaign=open-geo-studio and locale-aware tool paths", () => {
    const xhs = getPlatformFreeToolLink("xiaohongshu", { locale: "zh" });
    expect(xhs.toolId).toBe("xiaohongshu-title-preview");
    expect(xhs.url).toContain("https://freepost.io/zh/tools/xiaohongshu-title-preview?");
    expect(xhs.url).toContain("utm_campaign=open-geo-studio");
    expect(xhs.url).toContain("utm_source=open_geo_studio_app");
    expect(xhs.url).toContain("utm_content=xhs_preview");

    const xLink = getPlatformFreeToolLink("twitter", { locale: "en" });
    expect(xLink.toolId).toBe("x-character-counter");
    expect(xLink.url).toContain("https://freepost.io/tools/x-character-counter?");
    expect(xLink.url).toContain("utm_content=x_counter");

    const cover = getPlatformFreeToolLink("instagram", { context: "cover" });
    expect(cover.toolId).toBe("cover-preview");
    expect(cover.url).toContain("utm_content=cover_preview");

    const similarity = getPlatformFreeToolLink("zhihu", { context: "similarity" });
    expect(similarity.toolId).toBe("post-similarity-checker");
    expect(similarity.url).toContain("utm_content=similarity_check");

    const signup = buildFreepostUrl("/sign-up", {
      source: "open_geo_studio_cli",
      medium: "cli_hint",
      content: "missing_api_key",
    });
    expect(signup).toBe(
      "https://freepost.io/sign-up?utm_source=open_geo_studio_cli&utm_medium=cli_hint&utm_campaign=open-geo-studio&utm_content=missing_api_key",
    );
  });
});
