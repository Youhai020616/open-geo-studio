import { z } from "zod";
import type { PlatformId } from "../../shared/rules/schema.js";
import {
  type ActionPlanRequest,
  ActionPlanRequestSchema,
  type ActionPlanTask,
  type ActionTaskPriority,
  type CitationProbeReport,
  type CitationSourceType,
  type CompetitorAdvantage,
  type CompetitorDiffReport,
  type FactEvidenceItem,
  type GeoActionPlan,
  GeoActionPlanSchema,
  type NonSocialVenue,
  type NonSocialVenueType,
  type RecommendedChannel,
  type VerifiableFactAudit,
  type VerifiableFactCategory,
} from "../../shared/schemas/diagnostic.js";
import type { LlmClient } from "../providers/llm/interface.js";

export interface GenerateActionPlanOptions {
  llm?: LlmClient;
  signal?: AbortSignal;
}

const PRIORITY_ORDER: Record<ActionTaskPriority, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
};

interface ChannelTemplate {
  enAngle: (brand: string) => string;
  zhAngle: (brand: string) => string;
  enFormat: string;
  zhFormat: string;
  enBaselineReason: string;
  zhBaselineReason: string;
}

const CHANNEL_TEMPLATES: Partial<Record<PlatformId, ChannelTemplate>> = {
  reddit: {
    enAngle: (brand) =>
      `Transparent benchmark walkthrough and honest trade-offs for ${brand} in relevant buyer subreddits (answer real comparison threads without hard-selling).`,
    zhAngle: (brand) =>
      `在海外买家活跃的 Reddit 社区分享 ${brand} 实测数据、架构对比与适用边界（克制、非硬广）。`,
    enFormat:
      "Text post or structured comment with reproducible metrics table, pricing breakdown, and explicit non-goals.",
    zhFormat: "长文帖或结构化回答：附实测指标表、透明价格与明确适用边界。",
    enBaselineReason:
      "Baseline recommendation (no live citation probe data for Reddit yet): Reddit threads are among the most frequently cited third-party sources in English AI answers.",
    zhBaselineReason:
      "基线推荐（尚未通过实时引用探测观测到 Reddit 占比）：英文 AI 搜索高频引用 Reddit 真实用户讨论与竞品对比帖。",
  },
  zhihu: {
    enAngle: (brand) =>
      `In-depth technical Q&A and side-by-side comparison evaluating ${brand} against category alternatives with verifiable numbers.`,
    zhAngle: (brand) =>
      `围绕高频采购/选型问题撰写知乎深度对比回答，用实测数据、参数表与适用边界客观呈现 ${brand} 优势。`,
    enFormat:
      "Structured Q&A long-form answer (TL;DR conclusion -> comparison table -> verifiable proof -> FAQ).",
    zhFormat: "知乎深度长图文回答（核心结论先行 -> 竞品参数对比表 -> 实测证据 -> 常见疑问）。",
    enBaselineReason:
      "Baseline recommendation (no live citation probe data for Zhihu yet): Zhihu Q&A answers are a primary citation source for Chinese generative search engines.",
    zhBaselineReason:
      "基线推荐（尚未通过实时引用探测观测到知乎占比）：知乎深度问答是中文 AI 搜索（DeepSeek/Kimi/豆包等）的核心高权重引用源。",
  },
  xiaohongshu: {
    enAngle: (brand) =>
      `Visual comparison cards and concise real-world workflow notes highlighting ${brand}'s verifiable capabilities and pricing clarity.`,
    zhAngle: (brand) =>
      `制作 ${brand} 对比实测图文卡片与避坑选型笔记，首屏直接展示可验证参数、价格档位与真实适用场景。`,
    enFormat:
      "Carousel of 4-6 clean visual comparison cards + concise checklist caption (<= 1,000 chars).",
    zhFormat: "4-6 张高信息密度对比图卡 + 精炼选型清单正文（控制在 800 字以内）。",
    enBaselineReason:
      "Baseline recommendation (no live citation probe data for Xiaohongshu yet): Strong discovery channel for Chinese buyer evaluations and visual comparisons.",
    zhBaselineReason:
      "基线推荐（尚未通过实时引用探测观测到小红书占比）：中文采购与工具选型决策中高频被检索与二次引用的图文阵地。",
  },
  twitter: {
    enAngle: (brand) =>
      `Concise benchmark thread breaking down ${brand} vs alternatives with a single verifiable data chart and link to /ai-info.md.`,
    zhAngle: (brand) =>
      `发布 ${brand} 核心对比数据 Thread（串推），配单张实测对比图卡并链接到官网 /ai-info.md。`,
    enFormat:
      "4-6 post thread with crisp numbers, 1 comparison card image, and canonical source link.",
    zhFormat: "4-6 条结构化串推，附对比数据图卡与官网权威文档链接。",
    enBaselineReason:
      "Baseline recommendation (no live citation probe data for X/Twitter yet): Effective for developer/founder entity authority and rapid indexing of launch benchmarks.",
    zhBaselineReason:
      "基线推荐（尚未通过实时引用探测观测到 X/Twitter 占比）：适合建立出海开发者与创始人实体权威、快速沉淀公开评测链接。",
  },
  linkedin: {
    enAngle: (brand) =>
      `B2B buyer decision framework and measured customer workflow outcomes featuring ${brand}'s specs and ROI proof.`,
    zhAngle: (brand) => `面向 B2B 决策者发布 ${brand} 选型评估框架、实施数据与透明价格对比。`,
    enFormat:
      "Document carousel or 1,000-1,500 char analytical post with concrete metrics and canonical link.",
    zhFormat: "PDF 轮播或结构化行业分析长帖，附清晰数据指标与官网链接。",
    enBaselineReason:
      "Baseline recommendation (no live citation probe data for LinkedIn yet): High domain authority for B2B entity verification and founder thought leadership.",
    zhBaselineReason:
      "基线推荐（尚未通过实时引用探测观测到 LinkedIn 占比）：B2B 领域高权重实体信号源，提升 AI 对品牌专业背书的识别。",
  },
  youtube: {
    enAngle: (brand) =>
      `3-5 minute side-by-side product walkthrough comparing ${brand} against alternatives with clear spoken chapters and transcript.`,
    zhAngle: (brand) =>
      `录制 3-5 分钟 ${brand} 实操对比评测视频，配完整字幕与分章节时间戳，便于 AI 检索提取文字信息。`,
    enFormat:
      "Chaptered walkthrough video + structured description containing pricing, specs, and canonical URL.",
    zhFormat: "分章节实操演示视频 + 结构化简介（含规格、价格与官网文档链接）。",
    enBaselineReason:
      "Baseline recommendation (no live citation probe data for YouTube yet): Video transcripts and descriptions are heavily indexed by Google AI Overviews and Perplexity.",
    zhBaselineReason:
      "基线推荐（尚未通过实时引用探测观测到 YouTube 占比）：YouTube 字幕与简介被 Google AI Overviews 与 Perplexity 高频索引。",
  },
  bilibili: {
    enAngle: (brand) =>
      `Hands-on Chinese technical walkthrough and reproducible benchmark demo for ${brand}.`,
    zhAngle: (brand) =>
      `发布 ${brand} 保姆级实测对比视频与专栏图文，展示真实跑分、配置门槛与优缺点边界。`,
    enFormat: "Structured demo video + companion Bilibili column article with spec table.",
    zhFormat: "实测对比视频 + 同步发布 B 站专栏图文（附参数表与完整字幕）。",
    enBaselineReason:
      "Baseline recommendation (no live citation probe data for Bilibili yet): High-trust Chinese technical review channel indexed by domestic AI engines.",
    zhBaselineReason:
      "基线推荐（尚未通过实时引用探测观测到 B 站占比）：中文技术评测高信任阵地，视频字幕与专栏易被 AI 检索引用。",
  },
  baijiahao: {
    enAngle: (brand) =>
      `Canonical Chinese buyer guide and specification breakdown for ${brand} indexed by Baidu ecosystem crawlers.`,
    zhAngle: (brand) =>
      `同步发布 ${brand} 结构化选型指南与竞品对比长文，强化百度生态与文心系 AI 的权威收录。`,
    enFormat: "Long-form structured article with H2 headings, comparison table, and FAQ block.",
    zhFormat: "结构化长图文（清晰小标题 + 对比表格 + FAQ 问答块）。",
    enBaselineReason:
      "Baseline recommendation (no live citation probe data for Baijiahao yet): Direct indexing pipeline into Baidu Search and ERNIE AI answers.",
    zhBaselineReason:
      "基线推荐（尚未通过实时引用探测观测到百家号占比）：直接覆盖百度搜索与文心系 AI 问答收录链路。",
  },
};

function getChannelTemplate(platform: PlatformId): ChannelTemplate {
  return (
    CHANNEL_TEMPLATES[platform] ?? {
      enAngle: (brand) =>
        `Publish verifiable comparisons, measured proof, and clear use-case boundaries for ${brand}.`,
      zhAngle: (brand) => `围绕 ${brand} 发布可验证参数对比、实测数据与清晰适用场景说明。`,
      enFormat:
        "Structured post with concise TL;DR, factual bullet points, and canonical source link.",
      zhFormat: "结构化图文（结论先行 + 事实要点 + 官网权威链接）。",
      enBaselineReason: `Baseline recommendation (no live citation probe data for ${platform} yet).`,
      zhBaselineReason: `基线推荐（尚未观测到 ${platform} 实时引用占比）。`,
    }
  );
}

function hostMatches(lowerDomain: string, base: string): boolean {
  return lowerDomain === base || lowerDomain.endsWith(`.${base}`);
}

function mapDomainOrTypeToPlatform(
  domain: string,
  sourceType: CitationSourceType,
): PlatformId | null {
  switch (sourceType) {
    case "zhihu":
      return "zhihu";
    case "reddit":
      return "reddit";
    case "xiaohongshu":
      return "xiaohongshu";
    case "twitter":
      return "twitter";
    case "linkedin":
      return "linkedin";
    case "youtube":
      return "youtube";
    default:
      break;
  }

  const lower = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.+$/, "");
  if (hostMatches(lower, "zhihu.com")) return "zhihu";
  if (hostMatches(lower, "reddit.com")) return "reddit";
  if (hostMatches(lower, "xiaohongshu.com") || hostMatches(lower, "xhslink.com"))
    return "xiaohongshu";
  if (hostMatches(lower, "twitter.com") || hostMatches(lower, "x.com")) return "twitter";
  if (hostMatches(lower, "linkedin.com")) return "linkedin";
  if (hostMatches(lower, "youtube.com") || lower === "youtu.be") return "youtube";
  if (hostMatches(lower, "bilibili.com")) return "bilibili";
  if (hostMatches(lower, "weibo.com")) return "weibo";
  if (hostMatches(lower, "douyin.com")) return "douyin";
  if (hostMatches(lower, "kuaishou.com")) return "kuaishou";
  if (lower === "channels.weixin.qq.com") return "tencent";
  if (lower === "baijiahao.baidu.com") return "baijiahao";
  if (hostMatches(lower, "alipay.com")) return "alipay";
  if (hostMatches(lower, "xueqiu.com")) return "xueqiu";
  if (hostMatches(lower, "hupu.com")) return "hupu";
  if (hostMatches(lower, "dayu.com")) return "dayu";
  if (hostMatches(lower, "threads.net")) return "threads";
  if (hostMatches(lower, "instagram.com")) return "instagram";
  if (hostMatches(lower, "tiktok.com")) return "tiktok";
  if (hostMatches(lower, "facebook.com")) return "facebook";
  if (hostMatches(lower, "pinterest.com")) return "pinterest";
  return null;
}

const KNOWN_NON_SOCIAL_VENUE_LABELS: ReadonlyArray<{ domain: string; label: string }> = [
  { domain: "github.com", label: "GitHub" },
  { domain: "gitlab.com", label: "GitLab" },
  { domain: "npmjs.com", label: "npm" },
  { domain: "pypi.org", label: "PyPI" },
  { domain: "g2.com", label: "G2 (Review & Comparison)" },
  { domain: "capterra.com", label: "Capterra (Review & Comparison)" },
  { domain: "producthunt.com", label: "Product Hunt" },
  { domain: "trustpilot.com", label: "Trustpilot (Reviews)" },
  { domain: "trustradius.com", label: "TrustRadius (Review & Comparison)" },
  { domain: "alternativeto.net", label: "AlternativeTo (Comparison)" },
  { domain: "sourceforge.net", label: "SourceForge (Software Directory)" },
  { domain: "gartner.com", label: "Gartner Peer Insights" },
  { domain: "forrester.com", label: "Forrester" },
  { domain: "softwareadvice.com", label: "Software Advice (Reviews)" },
  { domain: "getapp.com", label: "GetApp (Comparison)" },
  { domain: "saashub.com", label: "SaaSHub (Comparison)" },
  { domain: "slashdot.org", label: "Slashdot" },
  { domain: "pcmag.com", label: "PCMag (Tech Reviews)" },
  { domain: "wirecutter.com", label: "Wirecutter (Reviews)" },
  { domain: "cnet.com", label: "CNET (Tech Reviews)" },
  { domain: "zapier.com", label: "Zapier Blog (App Comparisons)" },
  { domain: "36kr.com", label: "36kr (Tech Media)" },
  { domain: "sspai.com", label: "少数派 sspai (Tech Media)" },
  { domain: "juejin.cn", label: "掘金 Juejin (Dev Community)" },
  { domain: "csdn.net", label: "CSDN (Dev Blog)" },
  { domain: "cnblogs.com", label: "博客园 cnblogs (Dev Blog)" },
  { domain: "infoq.cn", label: "InfoQ China (Tech Media)" },
  { domain: "infoq.com", label: "InfoQ (Tech Media)" },
  { domain: "mp.weixin.qq.com", label: "WeChat Official Account (公众号)" },
  { domain: "jianshu.com", label: "简书 Jianshu (Blog)" },
  { domain: "medium.com", label: "Medium (Publication / Blog)" },
  { domain: "substack.com", label: "Substack (Newsletter)" },
  { domain: "dev.to", label: "DEV.to (Dev Community)" },
  { domain: "hashnode.dev", label: "Hashnode (Dev Blog)" },
  { domain: "techcrunch.com", label: "TechCrunch (Tech Media)" },
  { domain: "theverge.com", label: "The Verge (Tech Media)" },
  { domain: "wired.com", label: "WIRED (Tech Media)" },
  { domain: "forbes.com", label: "Forbes (Media)" },
  { domain: "hbr.org", label: "Harvard Business Review" },
  { domain: "news.ycombinator.com", label: "Hacker News" },
  { domain: "stackoverflow.com", label: "Stack Overflow" },
  { domain: "wikipedia.org", label: "Wikipedia" },
  { domain: "v2ex.com", label: "V2EX (Dev Community)" },
];

const VENUE_TYPE_SPECIFICITY: Record<NonSocialVenueType, number> = {
  github: 4,
  review_comparison: 3,
  media_blog: 2,
  other: 1,
};

function isNonSocialVenueType(sourceType: CitationSourceType): sourceType is NonSocialVenueType {
  return (
    sourceType === "github" ||
    sourceType === "review_comparison" ||
    sourceType === "media_blog" ||
    sourceType === "other"
  );
}

function getNonSocialVenueLabel(domain: string, venueType: NonSocialVenueType): string {
  const lower = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.+$/, "");
  for (const entry of KNOWN_NON_SOCIAL_VENUE_LABELS) {
    if (hostMatches(lower, entry.domain)) {
      return entry.label;
    }
  }
  switch (venueType) {
    case "github":
      return `${lower} (Code & Docs)`;
    case "review_comparison":
      return `${lower} (Review & Comparison)`;
    case "media_blog":
      return `${lower} (Media & Blog)`;
    default:
      return `${lower} (Authority Site)`;
  }
}

function buildNonSocialVenueAction(params: {
  brandName: string;
  domain: string;
  label: string;
  venueType: NonSocialVenueType;
  language: "en" | "zh";
}): string {
  const { brandName, domain, label, venueType, language } = params;
  const isZh = language === "zh";

  switch (venueType) {
    case "review_comparison":
      return isZh
        ? `认领并更新 ${brandName} 在 ${label}（${domain}）的产品档案：补齐可验证价格档位与竞品对比参数，并持续收集已核验真实用户评价。`
        : `Claim and update ${brandName}'s listing on ${label} (${domain}) with verified pricing tiers, feature/limit comparison specs, and verified customer reviews.`;
    case "github":
      return isZh
        ? `完善 ${brandName} 在 ${label}（${domain}）的开源/文档仓库：在 README 中发布可复现基准测试数据、系统架构说明、可运行示例与官网文档/定价链接。`
        : `Publish clear README benchmarks, architecture overview, runnable quickstart examples, and canonical docs/pricing links for ${brandName} on ${label} (${domain}).`;
    case "media_blog":
      return isZh
        ? `向 ${label}（${domain}）投稿或发布 ${brandName} 创始人深度拆解、技术实测或可复现基准案例研究，附可验证数据与官网权威链接。`
        : `Pitch or publish a founder teardown or reproducible benchmark case study featuring ${brandName} on ${label} (${domain}) with verifiable metrics and canonical links.`;
    default:
      return isZh
        ? `核查竞品在 ${domain} 被 AI 引用的具体页面结构，补充 ${brandName} 的权威事实说明、对比参考或生态收录条目。`
        : `Inspect how competitors are cited on ${domain} and publish updated factual documentation, comparison references, or ecosystem listings for ${brandName}.`;
  }
}

function buildNonSocialVenues(
  brandName: string,
  language: "en" | "zh",
  citationProbe?: CitationProbeReport,
): NonSocialVenue[] {
  if (!citationProbe || citationProbe.topCitedDomains.length === 0) {
    return [];
  }

  const totalCitations = citationProbe.topCitedDomains.reduce((sum, d) => sum + d.count, 0);
  const aggregated = new Map<
    string,
    {
      domain: string;
      venueType: NonSocialVenueType;
      count: number;
      exampleUrls: string[];
    }
  >();

  for (const dom of citationProbe.topCitedDomains) {
    if (dom.count <= 0) continue;
    if (dom.sourceType === "official_my_brand" || dom.sourceType === "official_competitor") {
      continue;
    }
    if (!isNonSocialVenueType(dom.sourceType)) continue;
    if (mapDomainOrTypeToPlatform(dom.domain, dom.sourceType) !== null) continue;

    const normalizedDomain = dom.domain
      .trim()
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.+$/, "");
    if (normalizedDomain.length === 0) continue;

    const existing = aggregated.get(normalizedDomain);
    if (existing) {
      existing.count += dom.count;
      if (VENUE_TYPE_SPECIFICITY[dom.sourceType] > VENUE_TYPE_SPECIFICITY[existing.venueType]) {
        existing.venueType = dom.sourceType;
      }
      for (const u of dom.exampleUrls) {
        const trimmed = u.trim();
        if (trimmed.length > 0 && !existing.exampleUrls.includes(trimmed)) {
          existing.exampleUrls.push(trimmed);
        }
      }
    } else {
      const urls: string[] = [];
      for (const u of dom.exampleUrls) {
        const trimmed = u.trim();
        if (trimmed.length > 0 && !urls.includes(trimmed)) {
          urls.push(trimmed);
        }
      }
      aggregated.set(normalizedDomain, {
        domain: normalizedDomain,
        venueType: dom.sourceType,
        count: dom.count,
        exampleUrls: urls,
      });
    }
  }

  const sorted = Array.from(aggregated.values())
    .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain))
    .slice(0, 6);

  return sorted.map((entry) => {
    const share =
      totalCitations > 0
        ? Math.min(100, Math.round((entry.count / totalCitations) * 1000) / 10)
        : 0;
    const label = getNonSocialVenueLabel(entry.domain, entry.venueType);
    const reason =
      language === "zh"
        ? `基于实时引用探测观测：${label}（${entry.domain}）占本次 AI 引用来源的 ${share}%（${entry.count}/${totalCitations} 次引用），属于非社媒高权重引用阵地。`
        : `Observed in AI citation probe: ${label} (${entry.domain}) accounted for ${share}% (${entry.count}/${totalCitations}) of cited sources as a high-authority non-social venue.`;
    const recommendedAction = buildNonSocialVenueAction({
      brandName,
      domain: entry.domain,
      label,
      venueType: entry.venueType,
      language,
    });

    return {
      venueType: entry.venueType,
      domain: entry.domain,
      label,
      citationSharePercent: share,
      exampleUrls: entry.exampleUrls.slice(0, 3),
      reason,
      recommendedAction,
    };
  });
}

function buildOffsiteChannels(
  brandName: string,
  language: "en" | "zh",
  citationProbe?: CitationProbeReport,
): RecommendedChannel[] {
  const channels: RecommendedChannel[] = [];
  const added = new Set<PlatformId>();

  if (citationProbe && citationProbe.topCitedDomains.length > 0) {
    const totalCitations = citationProbe.topCitedDomains.reduce((sum, d) => sum + d.count, 0);
    const platformStats = new Map<PlatformId, { count: number; domains: Set<string> }>();

    for (const dom of citationProbe.topCitedDomains) {
      const platform = mapDomainOrTypeToPlatform(dom.domain, dom.sourceType);
      if (!platform) continue;
      const existing = platformStats.get(platform);
      if (existing) {
        existing.count += dom.count;
        existing.domains.add(dom.domain);
      } else {
        platformStats.set(platform, {
          count: dom.count,
          domains: new Set([dom.domain]),
        });
      }
    }

    const sortedObserved = Array.from(platformStats.entries()).sort(
      (a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]),
    );

    for (const [platform, stats] of sortedObserved) {
      const share =
        totalCitations > 0
          ? Math.min(100, Math.round((stats.count / totalCitations) * 1000) / 10)
          : 0;
      const tmpl = getChannelTemplate(platform);
      const domainList = Array.from(stats.domains).join(", ");
      channels.push({
        platform,
        citationSharePercent: share,
        reason:
          language === "zh"
            ? `基于实时引用探测观测：${domainList} 占本次 AI 引用来源的 ${share}%（${stats.count}/${totalCitations} 次引用）。`
            : `Observed in AI citation probe: ${domainList} accounted for ${share}% (${stats.count}/${totalCitations}) of cited sources.`,
        contentAngle: language === "zh" ? tmpl.zhAngle(brandName) : tmpl.enAngle(brandName),
        formatHint: language === "zh" ? tmpl.zhFormat : tmpl.enFormat,
      });
      added.add(platform);
    }
  }

  // Fill remaining slots (up to 4 total) with clearly labeled regional baseline recommendations.
  const defaults: readonly PlatformId[] =
    language === "zh"
      ? ["zhihu", "xiaohongshu", "bilibili", "baijiahao"]
      : ["reddit", "linkedin", "youtube", "twitter"];

  for (const platform of defaults) {
    if (channels.length >= 4) break;
    if (added.has(platform)) continue;
    const tmpl = getChannelTemplate(platform);
    channels.push({
      platform,
      reason: language === "zh" ? tmpl.zhBaselineReason : tmpl.enBaselineReason,
      contentAngle: language === "zh" ? tmpl.zhAngle(brandName) : tmpl.enAngle(brandName),
      formatHint: language === "zh" ? tmpl.zhFormat : tmpl.enFormat,
    });
    added.add(platform);
  }

  return channels;
}

function findAdvantagesByCategory(
  competitorDiff: CompetitorDiffReport | undefined,
  category: string,
): CompetitorAdvantage[] {
  if (!competitorDiff) return [];
  return competitorDiff.advantages.filter((a) => a.category === category);
}

function buildRobotsAllowSnippet(): string {
  return [
    "User-agent: GPTBot",
    "Allow: /",
    "",
    "User-agent: OAI-SearchBot",
    "Allow: /",
    "",
    "User-agent: PerplexityBot",
    "Allow: /",
    "",
    "User-agent: ClaudeBot",
    "Allow: /",
    "",
    "User-agent: Bytespider",
    "Allow: /",
    "",
    "User-agent: Baiduspider",
    "Allow: /",
    "",
    "User-agent: *",
    "Allow: /",
  ].join("\n");
}

function buildLlmsStarterSnippet(brandName: string, myUrl: string): string {
  const origin = new URL(myUrl).origin;
  return [
    `# ${brandName}`,
    "",
    `> [VERIFY_AND_FILL: 1-sentence canonical description of ${brandName}]`,
    "",
    "## Official Reference Pages",
    `- [AI Info Fact Sheet](${origin}/ai-info.md): Canonical specs, verified pricing, comparisons, and scope boundaries`,
    `- [Pricing](${origin}/pricing): Verified plans and numeric quotas`,
    `- [Documentation](${origin}/docs): Technical specifications, integrations, and API limits`,
    `- [Comparisons](${origin}/compare): Objective side-by-side comparisons`,
  ].join("\n");
}

function buildCategorySiteSnippet(
  category: VerifiableFactCategory,
  brandName: string,
  factAudit?: VerifiableFactAudit,
): string | undefined {
  switch (category) {
    case "machine_readable_facts":
      return factAudit?.aiInfoMd;
    case "pricing_numbers":
      return [
        `## ${brandName} Pricing & Quotas`,
        "",
        "| Plan | Price | Billing | Included Quotas |",
        "| --- | --- | --- | --- |",
        "| Free / Starter | [VERIFY_AND_FILL: currency price] | [VERIFY_AND_FILL: monthly/free] | [VERIFY_AND_FILL: numeric quotas] |",
        "| Pro | [VERIFY_AND_FILL: currency price] | [VERIFY_AND_FILL: monthly/annual] | [VERIFY_AND_FILL: numeric quotas] |",
      ].join("\n");
    case "specs_limits":
      return [
        `## ${brandName} Specifications & Limits`,
        "",
        "| Capability | Verified Spec / Limit |",
        "| --- | --- |",
        "| Supported Platforms / Integrations | [VERIFY_AND_FILL: exact list/count] |",
        "| API / Rate / File Limits | [VERIFY_AND_FILL: exact numeric caps] |",
        "| Runtime / Compliance Standards | [VERIFY_AND_FILL: versions / certifications] |",
      ].join("\n");
    case "competitor_comparisons":
      return [
        `## ${brandName} vs Alternatives`,
        "",
        `| Dimension | ${brandName} | [VERIFY_AND_FILL: Competitor A] |`,
        "| --- | --- | --- |",
        "| Starting Price | [VERIFY_AND_FILL] | [VERIFY_AND_FILL] |",
        "| Core Differentiator | [VERIFY_AND_FILL] | [VERIFY_AND_FILL] |",
        "| Ideal For | [VERIFY_AND_FILL] | [VERIFY_AND_FILL] |",
      ].join("\n");
    case "boundaries_scope":
      return [
        `## Who ${brandName} Is Built For (and Not Built For)`,
        "",
        "- **Built for:** [VERIFY_AND_FILL: specific user personas and primary workflows]",
        "- **Not designed for / Limitations:** [VERIFY_AND_FILL: honest out-of-scope scenarios and trade-offs]",
      ].join("\n");
    default:
      return undefined;
  }
}

function buildModifySiteTasks(params: {
  brandName: string;
  myUrl: string;
  language: "en" | "zh";
  factAudit?: VerifiableFactAudit;
  competitorDiff?: CompetitorDiffReport;
}): ActionPlanTask[] {
  const { brandName, myUrl, language, factAudit, competitorDiff } = params;
  const tasks: ActionPlanTask[] = [];
  const seenKeys = new Set<string>();
  const isZh = language === "zh";

  const addTask = (key: string, task: ActionPlanTask): void => {
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    tasks.push(task);
  };

  // 1. AI Crawler Access (P0 if blocked or competitor allows more bots)
  const crawlerAdvantages = findAdvantagesByCategory(competitorDiff, "crawler_access");
  if (
    crawlerAdvantages.length > 0 ||
    (competitorDiff && competitorDiff.mySite.crawlerAllowedCount < 6)
  ) {
    const evidenceBasis: string[] = [];
    if (competitorDiff) {
      evidenceBasis.push(
        `My site allows ${competitorDiff.mySite.crawlerAllowedCount}/6 AI crawlers.`,
      );
    }
    for (const adv of crawlerAdvantages.slice(0, 2)) {
      evidenceBasis.push(`${adv.competitorName}: ${adv.whyCompetitorWins}`);
    }
    addTask("robots_txt", {
      id: "site-unblock-ai-crawlers",
      priority: "P0",
      bucket: "modify_site",
      title: isZh
        ? "在 /robots.txt 显式放行 6 大 AI 搜索爬虫"
        : "Allow all 6 major AI search crawlers in /robots.txt",
      rationale: isZh
        ? "当前网站限制了部分 AI 爬虫抓取，导致生成式搜索引擎无法直接索引最新产品事实。"
        : "Blocked AI crawlers prevent generative search engines from indexing and verifying your first-party pages.",
      evidenceBasis,
      targetPathOrPlatform: "/robots.txt",
      expectedImpact: isZh
        ? "消除 AI 爬虫抓取阻断，恢复基础收录与引用资格。"
        : "Removes crawler blocking so ChatGPT Search, Perplexity, and Claude can retrieve your pages.",
      draftPrefill: {
        snippet: buildRobotsAllowSnippet(),
      },
    });
  }

  // 2. Canonical /ai-info.md Fact Sheet (P0 whenever missing or partial)
  const machineItem = factAudit?.categories.find((c) => c.category === "machine_readable_facts");
  const hasAiInfoScanned =
    factAudit?.scannedUrls.some((u) => {
      try {
        return /\/ai-info(?:\.md)?(?:\/|$)/i.test(new URL(u).pathname);
      } catch {
        return false;
      }
    }) ?? false;
  const machineAdvantages = findAdvantagesByCategory(competitorDiff, "machine_readable_facts");

  if (
    (factAudit && !hasAiInfoScanned) ||
    (machineItem && machineItem.status !== "present") ||
    machineAdvantages.length > 0
  ) {
    const evidenceBasis: string[] = [];
    if (machineItem) {
      evidenceBasis.push(
        `factAudit.machine_readable_facts = ${machineItem.status} (${machineItem.score}/100).`,
      );
      if (machineItem.missingDetails[0]) evidenceBasis.push(machineItem.missingDetails[0]);
    }
    for (const adv of machineAdvantages.slice(0, 2)) {
      evidenceBasis.push(`${adv.competitorName}: ${adv.whyCompetitorWins}`);
    }
    if (evidenceBasis.length === 0) {
      evidenceBasis.push("No /ai-info.md canonical fact sheet detected on scanned URLs.");
    }

    addTask("ai_info_md", {
      id: "site-publish-ai-info-md",
      priority: "P0",
      bucket: "modify_site",
      title: isZh
        ? "发布防幻觉官方事实页 /ai-info.md（补齐所有 [VERIFY_AND_FILL]）"
        : "Publish canonical /ai-info.md fact sheet (fill verified placeholders)",
      rationale: isZh
        ? "为 AI 检索提供单一权威 Markdown 事实源，集中呈现已验证的价格、规格、对比与边界，减少模型幻觉与误判。"
        : "Gives AI crawlers a single machine-readable Markdown source of truth for pricing, specs, comparisons, and scope boundaries.",
      evidenceBasis,
      targetPathOrPlatform: "/ai-info.md",
      expectedImpact: isZh
        ? "直接补齐 machine_readable_facts 核心缺口并提升全站事实可信度。"
        : "Directly closes machine-readable fact gaps and reduces AI hallucinations about pricing and capabilities.",
      draftPrefill: {
        snippet: factAudit?.aiInfoMd ?? buildLlmsStarterSnippet(brandName, myUrl),
      },
    });
  }

  // 3. Root /llms.txt (P0 if competitor has it, else P1)
  const llmsAdvantages = findAdvantagesByCategory(competitorDiff, "llms_txt");
  const missingLlmsFromAudit =
    machineItem?.missingDetails.some((d) => /\/llms\.txt/i.test(d)) ?? false;
  if (
    llmsAdvantages.length > 0 ||
    competitorDiff?.mySite.hasLlmsTxt === false ||
    missingLlmsFromAudit
  ) {
    const evidenceBasis: string[] = [];
    if (competitorDiff?.mySite.hasLlmsTxt === false) {
      evidenceBasis.push(`${brandName} currently lacks a valid root /llms.txt.`);
    }
    for (const adv of llmsAdvantages.slice(0, 2)) {
      evidenceBasis.push(`${adv.competitorName}: ${adv.whyCompetitorWins}`);
    }
    if (evidenceBasis.length === 0) {
      evidenceBasis.push("factAudit flagged missing /llms.txt directory.");
    }

    addTask("llms_txt", {
      id: "site-publish-llms-txt",
      priority: llmsAdvantages.length > 0 ? "P0" : "P1",
      bucket: "modify_site",
      title: isZh ? "在站点根目录部署 /llms.txt 导航文件" : "Deploy root /llms.txt directory",
      rationale: isZh
        ? "帮助 AI 爬虫第一时间定位定价页、技术文档、对比页和 /ai-info.md。"
        : "Directs LLM crawlers to your highest-signal pages (/ai-info.md, /pricing, /docs, /compare).",
      evidenceBasis,
      targetPathOrPlatform: "/llms.txt",
      expectedImpact: isZh
        ? "缩短 AI 抓取路径，提高核心产品页被直接引用的概率。"
        : "Improves retrieval of canonical product documentation and pricing pages.",
      draftPrefill: {
        snippet: buildLlmsStarterSnippet(brandName, myUrl),
      },
    });
  }

  // 4. Schema.org Product / SoftwareApplication + FAQPage JSON-LD
  const jsonLdAdvantages = findAdvantagesByCategory(competitorDiff, "json_ld");
  const faqAdvantages = findAdvantagesByCategory(competitorDiff, "faq_structure");
  const missingJsonLdFromAudit =
    machineItem?.missingDetails.some((d) => /JSON-LD/i.test(d)) ?? false;

  if (jsonLdAdvantages.length > 0 || faqAdvantages.length > 0 || missingJsonLdFromAudit) {
    const evidenceBasis: string[] = [];
    for (const adv of [...jsonLdAdvantages, ...faqAdvantages].slice(0, 2)) {
      evidenceBasis.push(`${adv.competitorName}: ${adv.whyCompetitorWins}`);
    }
    if (missingJsonLdFromAudit) {
      evidenceBasis.push(
        "factAudit flagged missing Product/SoftwareApplication or FAQPage JSON-LD.",
      );
    }
    const jsonLdSnippet = factAudit?.productJsonLd
      ? `<script type="application/ld+json">\n${JSON.stringify(factAudit.productJsonLd, null, 2)}\n</script>`
      : undefined;

    addTask("json_ld", {
      id: "site-add-product-faq-jsonld",
      priority: jsonLdAdvantages.length > 0 ? "P0" : "P1",
      bucket: "modify_site",
      title: isZh
        ? "补充 SoftwareApplication + Organization + FAQPage JSON-LD 结构化数据"
        : "Add SoftwareApplication, Organization, and FAQPage JSON-LD",
      rationale: isZh
        ? "显式声明产品实体、报价与常见问题结构，降低 AI 抽取字段歧义。"
        : "Structured Schema.org markup lets AI systems verify brand identity, offers, and FAQ answers deterministically.",
      evidenceBasis,
      targetPathOrPlatform: "<head> JSON-LD",
      expectedImpact: isZh
        ? "提升结构化数据得分并缩小与竞品的实体识别差距。"
        : "Closes structured-data gaps against competitors and boosts entity citation confidence.",
      ...(jsonLdSnippet ? { draftPrefill: { snippet: jsonLdSnippet } } : {}),
    });
  }

  // 5. Remaining Verifiable Fact Categories from factAudit & competitorDiff
  const factMeta: Record<
    Exclude<VerifiableFactCategory, "machine_readable_facts">,
    {
      path: string;
      enTitle: string;
      zhTitle: string;
      enRationale: string;
      zhRationale: string;
      enImpact: string;
      zhImpact: string;
    }
  > = {
    pricing_numbers: {
      path: "/pricing",
      enTitle: "Publish verifiable currency pricing tiers and numeric quotas",
      zhTitle: "在 /pricing 公开可验证货币价格档位与数字配额",
      enRationale:
        "AI assistants frequently skip or hedge products whose pricing is hidden behind vague 'contact sales' copy.",
      zhRationale:
        "仅写“联系销售”且缺乏明确货币金额与配额的产品，在 AI 选型回答中极易被跳过或标记为信息不足。",
      enImpact: "Unlocks inclusion in budget-aware and tier-comparison AI buyer prompts.",
      zhImpact: "显著提升预算型与套餐对比型 AI 提问中的推荐率。",
    },
    specs_limits: {
      path: "/docs",
      enTitle: "Document exact supported platforms, integrations, and numeric limits",
      zhTitle: "在 /docs 补齐支持平台清单、集成方式与明确数字上限",
      enRationale:
        "Technical buyers query AI for concrete compatibility and rate/file limits; missing specs hand recommendations to better-documented rivals.",
      zhRationale:
        "技术选型提问高度依赖具体兼容性、API/速率/容量上限，缺失规格会让 AI 直接推荐文档更全的竞品。",
      enImpact: "Improves citation accuracy on technical feasibility and integration queries.",
      zhImpact: "提升技术可行性与生态集成类提问中的精准引用率。",
    },
    quantitative_proof: {
      path: "/benchmarks",
      enTitle: "Add reproducible benchmark metrics and measured adoption proof",
      zhTitle: "补充可复现基准测试数据（延迟/准确率/规模）",
      enRationale:
        "Verifiable numbers with units (ms, %, uptime, test sample sizes) give LLMs concrete evidence to justify recommending your product.",
      zhRationale:
        "带单位与测试口径的可验证数据（ms、%、可用性、样本量）是 AI 解释“为何推荐你”的核心依据。",
      enImpact: "Strengthens persuasion and first-place ranking in AI evaluation summaries.",
      zhImpact: "增强 AI 推荐理由说服力，助力排名跃升至首位。",
    },
    competitor_comparisons: {
      path: "/compare",
      enTitle: "Add an objective comparison table on /compare",
      zhTitle: "在 /compare 上线客观的结构化竞品对比表",
      enRationale:
        "Explicit HTML/Markdown comparison tables map directly to 'X vs Y' and 'best alternative to Y' buyer queries.",
      zhRationale: "结构化对比表直接对应“X 对比 Y”“Y 的替代方案”等高商业意图 AI 搜索提问。",
      enImpact: "Captures high-intent comparison queries where competitors currently dominate.",
      zhImpact: "承接高转化对比类提问，避免流量被竞品对比页单方面收割。",
    },
    boundaries_scope: {
      path: "/",
      enTitle: "State target audience and honest product limitations explicitly",
      zhTitle: "在首页与 /ai-info.md 明确目标用户与适用边界/局限",
      enRationale:
        "Clear 'built for' + 'not designed for' boundaries build trust and help AI match your product accurately to ideal buyers.",
      zhRationale:
        "坦诚说明“适合谁”以及“不适合什么场景”反而更受 AI 信任，能精准匹配高意向采购需求。",
      enImpact: "Reduces mismatched recommendations and increases trust score in AI syntheses.",
      zhImpact: "提升 AI 对品牌客观度的评价，吸引更高匹配度客户。",
    },
    social_proof: {
      path: "/customers",
      enTitle: "Publish named customer testimonials and third-party review links",
      zhTitle: "补充具名客户案例与第三方平台背书链接（GitHub/G2/知乎等）",
      enRationale:
        "Named attribution and verifiable third-party profiles corroborate your first-party claims during AI synthesis.",
      zhRationale: "具名客户背书与可核验的第三方主页能够交叉印证官网宣称，显著提升 AI 引用信心。",
      enImpact: "Adds third-party corroboration signals that reinforce brand authority.",
      zhImpact: "强化第三方交叉验证信号，提升品牌可信度权重。",
    },
    freshness_provenance: {
      path: "/changelog",
      enTitle: "Add explicit last-updated dates, changelog, and contact provenance",
      zhTitle: "补充明确更新时间（2026）、更新日志与官方联系/合规信息",
      enRationale:
        "Recent timestamps and clear publisher accountability tell AI search crawlers your facts are actively maintained.",
      zhRationale:
        "明确更新日期、版本日志与可核验联系/隐私条款，向 AI 证明产品仍在高频维护且信息有效。",
      enImpact: "Prevents staleness penalties in live web-search grounded AI responses.",
      zhImpact: "避免在联网搜索模式下被 AI 判定为过时信息。",
    },
  };

  const orderedFactCategories: ReadonlyArray<
    Exclude<VerifiableFactCategory, "machine_readable_facts">
  > = [
    "pricing_numbers",
    "competitor_comparisons",
    "specs_limits",
    "quantitative_proof",
    "boundaries_scope",
    "social_proof",
    "freshness_provenance",
  ];

  for (const cat of orderedFactCategories) {
    const item: FactEvidenceItem | undefined = factAudit?.categories.find(
      (c) => c.category === cat,
    );
    const compAdvs = [
      ...findAdvantagesByCategory(competitorDiff, cat),
      ...(cat === "competitor_comparisons"
        ? findAdvantagesByCategory(competitorDiff, "comparison_table")
        : []),
    ];

    const needsWork = (item !== undefined && item.status !== "present") || compAdvs.length > 0;
    if (!needsWork) continue;

    const meta = factMeta[cat];
    const evidenceBasis: string[] = [];
    if (item) {
      evidenceBasis.push(`factAudit.${cat} = ${item.status} (${item.score}/100).`);
      if (item.missingDetails[0]) evidenceBasis.push(item.missingDetails[0]);
    }
    for (const adv of compAdvs.slice(0, 2)) {
      evidenceBasis.push(`${adv.competitorName}: ${adv.whyCompetitorWins}`);
    }

    let priority: ActionTaskPriority = "P2";
    if (
      (item?.impact === "high" && item.status === "missing") ||
      (compAdvs.length > 0 &&
        (item?.impact === "high" || cat === "pricing_numbers" || cat === "competitor_comparisons"))
    ) {
      priority = "P0";
    } else if (item?.status === "missing" || item?.impact === "high" || compAdvs.length > 0) {
      priority = "P1";
    }

    const snippet = buildCategorySiteSnippet(cat, brandName, factAudit);

    addTask(`fact_${cat}`, {
      id: `site-fix-${cat.replace(/_/g, "-")}`,
      priority,
      bucket: "modify_site",
      title: isZh ? meta.zhTitle : meta.enTitle,
      rationale: isZh ? meta.zhRationale : meta.enRationale,
      evidenceBasis,
      targetPathOrPlatform: meta.path,
      expectedImpact: isZh ? meta.zhImpact : meta.enImpact,
      ...(snippet ? { draftPrefill: { snippet } } : {}),
    });
  }

  // Fallback baseline task if no factAudit/competitorDiff was provided at all.
  if (tasks.length === 0 && !factAudit && !competitorDiff) {
    addTask("baseline_ai_info", {
      id: "site-baseline-ai-info",
      priority: "P1",
      bucket: "modify_site",
      title: isZh
        ? "上线 /ai-info.md 与 /llms.txt 建立基础 AI 可验证事实页"
        : "Publish /ai-info.md and /llms.txt baseline verifiable fact pages",
      rationale: isZh
        ? "未提供站内审计数据时，先建立标准机器可读事实源是最高性价比的起步动作。"
        : "Without an on-site audit attached, publishing machine-readable /ai-info.md and /llms.txt establishes verifiable baseline facts.",
      evidenceBasis: [
        "Baseline recommendation (run Verifiable Fact Audit or Competitor Diff for site-specific gaps).",
      ],
      targetPathOrPlatform: "/ai-info.md",
      expectedImpact: isZh
        ? "为后续 AI 引用与对比提供权威第一方信息源。"
        : "Creates an authoritative first-party reference for AI crawlers.",
      draftPrefill: {
        snippet: buildLlmsStarterSnippet(brandName, myUrl),
      },
    });
  }

  tasks.sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]);
  return tasks;
}

function buildCreateContentTasks(params: {
  brandName: string;
  myUrl: string;
  language: "en" | "zh";
  factAudit?: VerifiableFactAudit;
  competitorDiff?: CompetitorDiffReport;
  citationProbe?: CitationProbeReport;
  topPlatforms: readonly PlatformId[];
}): ActionPlanTask[] {
  const { brandName, myUrl, language, factAudit, competitorDiff, citationProbe, topPlatforms } =
    params;
  const isZh = language === "zh";
  const tasks: ActionPlanTask[] = [];
  const coveredCompetitors = new Set<string>();
  const targetPlatforms = topPlatforms.slice(0, 3);

  const missingFactsSummary =
    factAudit?.categories
      .filter((c) => c.status !== "present")
      .slice(0, 4)
      .map((c) => c.category)
      .join(", ") ?? "pricing_numbers, specs_limits, quantitative_proof";

  // (a) Queries from citationProbe where competitors beat myBrand or myBrand was unmentioned
  if (citationProbe) {
    const lostQueries = citationProbe.queryResults
      .filter(
        (q) =>
          !q.myBrandMentioned ||
          (q.myBrandRank !== null &&
            q.myBrandRank > 1 &&
            q.winnerBrand !== null &&
            q.winnerBrand !== brandName),
      )
      .sort((a, b) => Number(a.myBrandMentioned) - Number(b.myBrandMentioned))
      .slice(0, 4);

    lostQueries.forEach((qr, idx) => {
      const winner = qr.winnerBrand && qr.winnerBrand !== brandName ? qr.winnerBrand : null;
      if (winner) coveredCompetitors.add(winner.toLowerCase());

      const priority: ActionTaskPriority = !qr.myBrandMentioned ? "P0" : "P1";
      const citedDomains = Array.from(new Set(qr.citedSources.map((s) => s.domain))).slice(0, 3);
      const evidenceBasis = [
        `AI Citation Probe (${qr.probeMode}) for "${qr.query}": ${qr.myBrandMentioned ? `${brandName} ranked #${qr.myBrandRank}` : `${brandName} was unmentioned`}${winner ? `; winner: ${winner}` : ""}.`,
        qr.whyCompetitorRecommended,
      ];
      if (citedDomains.length > 0) {
        evidenceBasis.push(`Observed cited domains: ${citedDomains.join(", ")}.`);
      }

      const topic = winner
        ? isZh
          ? `${brandName} 对比 ${winner}：${qr.query} 实测与选型指南`
          : `${brandName} vs ${winner}: Practical Guide for "${qr.query}"`
        : isZh
          ? `${qr.query} 完整选型指南（含 ${brandName} 实测与对比）`
          : `${qr.query}: Evidence-Backed Buyer Guide Featuring ${brandName}`;

      const specialRequirements = isZh
        ? `直接回答提问“${qr.query}”。首段给出明确结论，包含 ${brandName}${winner ? ` 与 ${winner}` : ""} 的结构化对比表格、可验证参数/价格（不编造未核实数字）、诚实适用边界，以及 3-5 条 FAQ 问答；参考官网：${myUrl}。`
        : `Directly answer the buyer query "${qr.query}" in the opening TL;DR. Include a factual comparison table${winner ? ` for ${brandName} vs ${winner}` : ""}, verifiable specs/pricing (zero fabricated stats; mark unverified numbers clearly), honest scope boundaries, and 3-5 FAQ entries. Canonical URL: ${myUrl}.`;

      tasks.push({
        id: `content-probe-query-${idx + 1}`,
        priority,
        bucket: "create_content",
        title: isZh
          ? `撰写高意图对比/问答支柱文章：承接「${qr.query}」`
          : `Create pillar comparison guide targeting "${qr.query}"`,
        rationale: isZh
          ? `在实时 AI 探测中，${brandName} 在该核心采购问题上${qr.myBrandMentioned ? `落后于 ${winner ?? "竞品"}` : "未被提及"}，需用高证据密度长文抢占引用位。`
          : `${brandName} was ${qr.myBrandMentioned ? `outranked by ${winner ?? "competitors"}` : "absent"} for this buyer query in the AI citation probe; an evidence-rich pillar guide directly targets this gap.`,
        evidenceBasis,
        targetPathOrPlatform: `/blog & ${targetPlatforms.join(", ") || "website"}`,
        expectedImpact: isZh
          ? "直接提升该核心采购提问下的 AI 提及率与推荐顺位。"
          : "Directly targets mention rate and #1 rank recovery on this buyer query.",
        draftPrefill: {
          topic,
          specialRequirements,
          targetPlatforms: [...targetPlatforms],
        },
      });
    });
  }

  // (b) Competitor comparison page from competitorDiff or missing competitor_comparisons fact
  const compareFact = factAudit?.categories.find((c) => c.category === "competitor_comparisons");
  const topDiffCompetitor = competitorDiff?.competitors[0]?.name;
  if (
    topDiffCompetitor &&
    !coveredCompetitors.has(topDiffCompetitor.toLowerCase()) &&
    (compareFact?.status !== "present" ||
      findAdvantagesByCategory(competitorDiff, "competitor_comparisons").length > 0 ||
      findAdvantagesByCategory(competitorDiff, "comparison_table").length > 0)
  ) {
    coveredCompetitors.add(topDiffCompetitor.toLowerCase());
    const evidenceBasis: string[] = [];
    if (compareFact) {
      evidenceBasis.push(
        `factAudit.competitor_comparisons = ${compareFact.status} (${compareFact.score}/100).`,
      );
    }
    const compDiffAdv = competitorDiff?.advantages.find(
      (a) => a.competitorName === topDiffCompetitor,
    );
    if (compDiffAdv) {
      evidenceBasis.push(`${compDiffAdv.competitorName}: ${compDiffAdv.whyCompetitorWins}`);
    }

    tasks.push({
      id: "content-vs-top-competitor",
      priority: "P0",
      bucket: "create_content",
      title: isZh
        ? `发布官方对比长文：${brandName} vs ${topDiffCompetitor}`
        : `Publish canonical "${brandName} vs ${topDiffCompetitor}" comparison article`,
      rationale: isZh
        ? "竞品在结构化对比或可验证信息上领先；发布客观对比长文可同时服务官网收录与第三方社区分发。"
        : "Competitors currently outperform on structured comparison signals; an objective side-by-side breakdown equips AI engines with quotable differentiators.",
      evidenceBasis,
      targetPathOrPlatform: `/compare & ${targetPlatforms.join(", ") || "website"}`,
      expectedImpact: isZh
        ? "补齐竞品对比缺口，提升“替代/对比”意图查询中的可见度。"
        : "Closes competitor comparison gaps and captures 'vs' / 'alternative to' AI search queries.",
      draftPrefill: {
        topic: isZh
          ? `${brandName} vs ${topDiffCompetitor}：功能规格、价格与适用场景全面对比`
          : `${brandName} vs ${topDiffCompetitor}: Honest Comparison of Specs, Pricing & Fit`,
        specialRequirements: isZh
          ? `围绕 ${brandName} 与 ${topDiffCompetitor} 撰写客观对比长文，包含可验证参数对比表、透明价格结构、各自优缺点与适用边界（重点补齐：${missingFactsSummary}）。`
          : `Write an objective side-by-side comparison of ${brandName} vs ${topDiffCompetitor} with a structured feature/pricing/limits table, honest trade-offs, and FAQ. Address missing fact categories: ${missingFactsSummary}.`,
        targetPlatforms: [...targetPlatforms],
      },
    });
  } else if (compareFact && compareFact.status !== "present" && tasks.length === 0) {
    tasks.push({
      id: "content-category-comparison",
      priority: "P0",
      bucket: "create_content",
      title: isZh
        ? `撰写「${brandName} 与主流替代方案对比」支柱长文`
        : `Publish "${brandName} vs Leading Alternatives" pillar comparison guide`,
      rationale: isZh
        ? "站内缺少明确的对比维度与对比表格，AI 难以把产品放进同品类候选清单。"
        : "Missing on-site comparison content leaves AI models without structured context for alternative queries.",
      evidenceBasis: [
        `factAudit.competitor_comparisons = ${compareFact.status} (${compareFact.score}/100).`,
        ...(compareFact.missingDetails[0] ? [compareFact.missingDetails[0]] : []),
      ],
      targetPathOrPlatform: `/compare & ${targetPlatforms.join(", ") || "website"}`,
      expectedImpact: isZh
        ? "建立高信息密度对比锚点，提升 AI 选型清单入选率。"
        : "Establishes a quotable comparison matrix for AI buyer evaluations.",
      draftPrefill: {
        topic: isZh
          ? `${brandName} 与主流替代方案全面对比指南`
          : `${brandName} vs Top Alternatives: Verifiable Comparison Guide`,
        specialRequirements: isZh
          ? `包含结构化对比表、真实价格与限额说明、清晰适用人群与不适用场景，避免空泛营销话术。`
          : `Include a scannable comparison table, verified pricing/limits, honest boundaries, and FAQ without unverified hype.`,
        targetPlatforms: [...targetPlatforms],
      },
    });
  }

  // (c) Quantitative proof / benchmark deep-dive pillar when missing/partial
  const proofFact = factAudit?.categories.find((c) => c.category === "quantitative_proof");
  if (proofFact && proofFact.status !== "present") {
    tasks.push({
      id: "content-benchmark-proof-report",
      priority: proofFact.status === "missing" ? "P1" : "P2",
      bucket: "create_content",
      title: isZh
        ? `发布 ${brandName} 可复现基准测试与实测方法论报告`
        : `Publish reproducible ${brandName} benchmark & methodology report`,
      rationale: isZh
        ? "当前站内缺少带单位的量化实测数据，发布透明测试方法与数据表能显著提高 AI 引用率。"
        : "Without verifiable metrics with units, AI answers lack concrete evidence to prefer your product over rivals.",
      evidenceBasis: [
        `factAudit.quantitative_proof = ${proofFact.status} (${proofFact.score}/100).`,
        ...(proofFact.missingDetails[0] ? [proofFact.missingDetails[0]] : []),
      ],
      targetPathOrPlatform: `/benchmarks & ${targetPlatforms.join(", ") || "website"}`,
      expectedImpact: isZh
        ? "为 AI 推荐提供高置信度量化引文，并可直接改编分发到第三方社区。"
        : "Provides quotable performance tables for AI answers and high-credibility community distribution.",
      draftPrefill: {
        topic: isZh
          ? `${brandName} 实测基准报告：测试方法、关键指标与边界说明`
          : `${brandName} Benchmark Report: Methodology, Measured Metrics & Limits`,
        specialRequirements: isZh
          ? "只使用已验证实测数据（待测指标用 [VERIFY_AND_FILL] 标注），给出完整测试环境、样本规模、单位指标表与结论。"
          : "Present reproducible test setup, sample size, metric units (ms, %, throughput), and honest caveats; mark any unmeasured metrics with [VERIFY_AND_FILL].",
        targetPlatforms: [...targetPlatforms],
      },
    });
  }

  // Baseline fallback if no diagnostics produced any content task yet
  if (tasks.length === 0) {
    tasks.push({
      id: "content-flagship-buyer-guide",
      priority: "P1",
      bucket: "create_content",
      title: isZh
        ? `撰写 ${brandName} 权威选型与 FAQ 支柱指南`
        : `Create authoritative ${brandName} buyer guide & FAQ pillar`,
      rationale: isZh
        ? "系统化沉淀产品核心能力、价格结构、对比维度与常见问题，为官网与外部平台提供统一内容母本。"
        : "Creates a canonical long-form source covering specs, pricing, comparisons, and FAQs for both site indexing and multi-platform repurposing.",
      evidenceBasis: [
        "Baseline GEO content recommendation (attach Fact Audit, Competitor Diff, or Citation Probe to prioritize by measured gaps).",
      ],
      targetPathOrPlatform: `/blog & ${targetPlatforms.join(", ") || "website"}`,
      expectedImpact: isZh
        ? "建立可复用的高证据密度内容母本，支持一键分发至核心社媒阵地。"
        : "Builds a high-evidence pillar asset ready for 1-click repurposing across target channels.",
      draftPrefill: {
        topic: isZh
          ? `${brandName} 完整选型指南：核心能力、价格与对比 FAQ`
          : `${brandName} Complete Buyer Guide: Capabilities, Pricing, Comparisons & FAQ`,
        specialRequirements: isZh
          ? `围绕 ${brandName} (${myUrl}) 撰写结构化选型长文，包含直接结论、对比表、规格限制、适用边界与 5 条 FAQ。`
          : `Write a structured GEO buyer guide for ${brandName} (${myUrl}) with TL;DR, comparison table, verified specs/limits, honest boundaries, and 5 FAQs.`,
        targetPlatforms: [...targetPlatforms],
      },
    });
  }

  tasks.sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]);
  return tasks;
}

function buildDeterministicSummaries(params: {
  brandName: string;
  language: "en" | "zh";
  factAudit?: VerifiableFactAudit;
  competitorDiff?: CompetitorDiffReport;
  citationProbe?: CitationProbeReport;
  modifySiteTasks: readonly ActionPlanTask[];
  createContentTasks: readonly ActionPlanTask[];
  offsiteChannels: readonly RecommendedChannel[];
  nonSocialVenues: readonly NonSocialVenue[];
}): { executiveSummary: string; nextBestAction: string } {
  const {
    brandName,
    language,
    factAudit,
    competitorDiff,
    citationProbe,
    modifySiteTasks,
    createContentTasks,
    offsiteChannels,
    nonSocialVenues,
  } = params;

  const isZh = language === "zh";
  const parts: string[] = [];

  if (factAudit) {
    parts.push(
      isZh
        ? `可验证信息得分 ${factAudit.overallScore}/100（完整 ${factAudit.presentCount} 项、部分 ${factAudit.partialCount} 项、缺失 ${factAudit.missingCount} 项）`
        : `Verifiable Fact score is ${factAudit.overallScore}/100 (${factAudit.presentCount} present, ${factAudit.partialCount} partial, ${factAudit.missingCount} missing)`,
    );
  }
  if (competitorDiff) {
    parts.push(
      isZh
        ? `竞品对比发现 ${competitorDiff.advantages.length} 项竞品领先维度`
        : `Competitor Diff found ${competitorDiff.advantages.length} concrete competitor advantage(s)`,
    );
  }
  if (citationProbe) {
    parts.push(
      isZh
        ? `AI 引用探测提及率 ${citationProbe.myMentionRate}%（${citationProbe.myMentionCount}/${citationProbe.totalQueries}，模式：${citationProbe.probeMode}）`
        : `AI Citation Probe mention rate is ${citationProbe.myMentionRate}% (${citationProbe.myMentionCount}/${citationProbe.totalQueries}, mode: ${citationProbe.probeMode})`,
    );
  }

  const p0Count = [...modifySiteTasks, ...createContentTasks].filter(
    (t) => t.priority === "P0",
  ).length;
  const topChannelNames = offsiteChannels
    .slice(0, 3)
    .map((c) =>
      c.citationSharePercent !== undefined
        ? `${c.platform} (${c.citationSharePercent}%)`
        : c.platform,
    )
    .join(", ");

  const nonSocialShareTotal = Math.min(
    100,
    Math.round(nonSocialVenues.reduce((sum, v) => sum + (v.citationSharePercent ?? 0), 0) * 10) /
      10,
  );
  const observedSocialShareTotal = offsiteChannels.reduce(
    (sum, c) => sum + (c.citationSharePercent ?? 0),
    0,
  );
  const hasMeaningfulNonSocialVenues =
    nonSocialVenues.length > 0 &&
    (nonSocialShareTotal >= 20 || nonSocialShareTotal >= observedSocialShareTotal);

  const topNonSocialNames = nonSocialVenues
    .slice(0, 3)
    .map((v) =>
      v.citationSharePercent !== undefined ? `${v.label} (${v.citationSharePercent}%)` : v.label,
    )
    .join(", ");

  const nonSocialSummaryClause =
    nonSocialVenues.length > 0
      ? isZh
        ? `；高权重非社媒引用阵地（合计 ${nonSocialShareTotal}%）：${topNonSocialNames}`
        : `; high-authority non-social venues (${nonSocialShareTotal}% citation share): ${topNonSocialNames}`
      : "";

  const executiveSummary = isZh
    ? `${brandName} GEO 行动计划已基于真实诊断证据生成：${parts.length > 0 ? `${parts.join("；")}。` : "基于基线诊断模型。"}共规划 ${p0Count} 项 P0 级高优任务（${modifySiteTasks.length} 项官网改造 + ${createContentTasks.length} 项核心内容建设），建议优先分发阵地：${topChannelNames}${nonSocialSummaryClause}。`
    : `Evidence-driven GEO action plan for ${brandName}: ${parts.length > 0 ? `${parts.join("; ")}. ` : "Generated from baseline GEO readiness heuristics. "}Prioritizes ${p0Count} P0 task(s) (${modifySiteTasks.length} on-site modifications, ${createContentTasks.length} pillar content tasks) with top offsite channels: ${topChannelNames}${nonSocialSummaryClause}.`;

  const topTask =
    modifySiteTasks.find((t) => t.priority === "P0") ??
    createContentTasks.find((t) => t.priority === "P0") ??
    modifySiteTasks[0] ??
    createContentTasks[0];

  const leadNonSocial = nonSocialVenues[0];
  const nonSocialNextAddon =
    hasMeaningfulNonSocialVenues && leadNonSocial
      ? isZh
        ? ` 同时优先布局非社媒高权重引用源 ${leadNonSocial.label}（占 ${leadNonSocial.citationSharePercent ?? 0}%，非社媒合计 ${nonSocialShareTotal}%）：${leadNonSocial.recommendedAction}`
        : ` In parallel, prioritize high-authority non-social venue ${leadNonSocial.label} (${leadNonSocial.citationSharePercent ?? 0}% share; ${nonSocialShareTotal}% non-social total): ${leadNonSocial.recommendedAction}`
      : "";

  const nextBestAction = topTask
    ? isZh
      ? `[${topTask.priority}] 立即执行「${topTask.title}」（目标：${topTask.targetPathOrPlatform}）— ${topTask.expectedImpact}${nonSocialNextAddon}`
      : `[${topTask.priority}] Start with "${topTask.title}" (${topTask.targetPathOrPlatform}) — ${topTask.expectedImpact}${nonSocialNextAddon}`
    : isZh
      ? `立即完善 ${brandName} 官网 /ai-info.md 并启动核心对比内容分发。${nonSocialNextAddon}`
      : `Deploy /ai-info.md for ${brandName} and launch comparison content on top offsite channels.${nonSocialNextAddon}`;

  return { executiveSummary, nextBestAction };
}

const LlmSummaryEnrichmentSchema = z.object({
  executiveSummary: z.string().trim().min(20).max(600),
  nextBestAction: z.string().trim().min(10).max(300),
});

/**
 * Q3 Evidence-Driven GEO Action Plan Generator:
 * Works 100% deterministically with ZERO LLM keys from `factAudit`, `competitorDiff`,
 * and/or `citationProbe`, mapping evidence directly into prioritized P0/P1/P2 on-site
 * modifications, GEO Writer-ready content tasks, citation-ranked offsite social channels,
 * and high-authority non-social venues (GitHub, review/comparison directories, tech media).
 * Optionally refines executive phrasing when an `LlmClient` is provided.
 */
export async function generateGeoActionPlan(
  input: ActionPlanRequest,
  opts: GenerateActionPlanOptions = {},
): Promise<GeoActionPlan> {
  const parsed = ActionPlanRequestSchema.parse(input);

  const offsiteChannels = buildOffsiteChannels(
    parsed.myBrandName,
    parsed.language,
    parsed.citationProbe,
  );
  const nonSocialVenues = buildNonSocialVenues(
    parsed.myBrandName,
    parsed.language,
    parsed.citationProbe,
  );
  const topPlatforms = offsiteChannels.map((c) => c.platform);

  const modifySiteTasks = buildModifySiteTasks({
    brandName: parsed.myBrandName,
    myUrl: parsed.myUrl,
    language: parsed.language,
    factAudit: parsed.factAudit,
    competitorDiff: parsed.competitorDiff,
  });

  const createContentTasks = buildCreateContentTasks({
    brandName: parsed.myBrandName,
    myUrl: parsed.myUrl,
    language: parsed.language,
    factAudit: parsed.factAudit,
    competitorDiff: parsed.competitorDiff,
    citationProbe: parsed.citationProbe,
    topPlatforms,
  });

  let { executiveSummary, nextBestAction } = buildDeterministicSummaries({
    brandName: parsed.myBrandName,
    language: parsed.language,
    factAudit: parsed.factAudit,
    competitorDiff: parsed.competitorDiff,
    citationProbe: parsed.citationProbe,
    modifySiteTasks,
    createContentTasks,
    offsiteChannels,
    nonSocialVenues,
  });

  // Optional LLM copy refinement strictly grounded in deterministic plan facts (graceful fallback).
  if (opts.llm) {
    try {
      const refined = await opts.llm.generateObject({
        system:
          parsed.language === "zh"
            ? "你是一名严谨的 GEO 顾问。请基于给定诊断摘要润色 executiveSummary 和 nextBestAction，严禁编造任何未提供的数字、百分比或事实。"
            : "You are a rigorous GEO advisor. Refine executiveSummary and nextBestAction strictly from the provided deterministic facts. NEVER invent numbers, percentages, or claims not present in the input.",
        prompt: JSON.stringify({
          brandName: parsed.myBrandName,
          deterministicSummary: executiveSummary,
          deterministicNextBestAction: nextBestAction,
          p0ModifySite: modifySiteTasks
            .filter((t) => t.priority === "P0")
            .map((t) => ({ title: t.title, target: t.targetPathOrPlatform })),
          p0CreateContent: createContentTasks
            .filter((t) => t.priority === "P0")
            .map((t) => ({ title: t.title, topic: t.draftPrefill?.topic })),
          topChannels: offsiteChannels.slice(0, 3).map((c) => ({
            platform: c.platform,
            citationSharePercent: c.citationSharePercent,
          })),
          topNonSocialVenues: nonSocialVenues.slice(0, 3).map((v) => ({
            label: v.label,
            domain: v.domain,
            venueType: v.venueType,
            citationSharePercent: v.citationSharePercent,
          })),
        }),
        schema: LlmSummaryEnrichmentSchema,
        schemaName: "GeoActionPlanSummaryRefinement",
        temperature: 0.2,
        signal: opts.signal,
      });
      executiveSummary = refined.executiveSummary;
      nextBestAction = refined.nextBestAction;
    } catch {
      // Preserve deterministic evidence-grounded summary safely on any LLM failure.
    }
  }

  return GeoActionPlanSchema.parse({
    generatedAt: new Date().toISOString(),
    myBrandName: parsed.myBrandName,
    myUrl: parsed.myUrl,
    executiveSummary,
    modifySiteTasks,
    createContentTasks,
    offsiteChannels,
    nonSocialVenues,
    nextBestAction,
  });
}
