import { describe, expect, it } from "vitest";
import { generateGeoActionPlan } from "../../src/core/engine/index.js";
import type { LlmClient } from "../../src/core/providers/llm/interface.js";
import {
  type CitationProbeReport,
  type CompetitorDiffReport,
  GeoActionPlanSchema,
  type VerifiableFactAudit,
} from "../../src/shared/schemas/diagnostic.js";

const SAMPLE_FACT_AUDIT: VerifiableFactAudit = {
  url: "https://mystartup.example.com/",
  auditedAt: "2026-05-01T00:00:00.000Z",
  scannedUrls: ["https://mystartup.example.com/"],
  overallScore: 22,
  presentCount: 1,
  partialCount: 2,
  missingCount: 5,
  categories: [
    {
      category: "pricing_numbers",
      status: "missing",
      score: 0,
      impact: "high",
      evidenceFound: [],
      missingDetails: ["No concrete currency pricing or numeric quotas found."],
      suggestedSources: ["/pricing", "/ai-info.md"],
    },
    {
      category: "specs_limits",
      status: "partial",
      score: 45,
      impact: "high",
      evidenceFound: ["Supports REST API"],
      missingDetails: ["Missing explicit rate limits and tier caps."],
      suggestedSources: ["/docs"],
    },
    {
      category: "quantitative_proof",
      status: "missing",
      score: 0,
      impact: "high",
      evidenceFound: [],
      missingDetails: ["No latency, uptime, or benchmark metrics detected."],
      suggestedSources: ["/benchmarks"],
    },
    {
      category: "competitor_comparisons",
      status: "missing",
      score: 0,
      impact: "high",
      evidenceFound: [],
      missingDetails: ["No explicit 'vs' comparison table found."],
      suggestedSources: ["/compare"],
    },
    {
      category: "boundaries_scope",
      status: "partial",
      score: 50,
      impact: "medium",
      evidenceFound: ["Built for indie SaaS teams."],
      missingDetails: ["Missing honest limitations / what the product does NOT do."],
      suggestedSources: ["/ai-info.md"],
    },
    {
      category: "social_proof",
      status: "missing",
      score: 0,
      impact: "medium",
      evidenceFound: [],
      missingDetails: ["No named testimonials or third-party review profiles."],
      suggestedSources: ["/customers"],
    },
    {
      category: "machine_readable_facts",
      status: "missing",
      score: 0,
      impact: "high",
      evidenceFound: [],
      missingDetails: [
        "Publish a canonical `/ai-info.md` fact sheet at the site root.",
        "Publish a root `/llms.txt` directory linking your authoritative pages.",
        "Add Product / SoftwareApplication, Organization, and FAQPage JSON-LD structured data.",
      ],
      suggestedSources: ["/ai-info.md", "/llms.txt"],
    },
    {
      category: "freshness_provenance",
      status: "present",
      score: 92,
      impact: "medium",
      evidenceFound: ["Updated 2026-04-01 · support@mystartup.example.com"],
      missingDetails: [],
      suggestedSources: ["/changelog"],
    },
  ],
  criticalGaps: [
    "[pricing_numbers] (missing): No concrete currency pricing or numeric quotas found.",
    "[machine_readable_facts] (missing): Publish a canonical `/ai-info.md` fact sheet.",
  ],
  aiInfoMd: "# MyStartup — Official AI Info Sheet\n\n- [VERIFY_AND_FILL: pricing]",
  productJsonLd: {
    "@context": "https://schema.org",
    "@graph": [{ "@type": "SoftwareApplication", name: "MyStartup" }],
  },
};

const SAMPLE_COMPETITOR_DIFF: CompetitorDiffReport = {
  mySite: {
    url: "https://mystartup.example.com/",
    name: "MyStartup",
    geoScore: 42,
    factScore: 22,
    crawlerAllowedCount: 4,
    hasLlmsTxt: false,
    jsonLdTypes: [],
    wordCount: 180,
    hasComparisonTable: false,
    hasFaq: false,
    factStatuses: {
      pricing_numbers: "missing",
      specs_limits: "partial",
      quantitative_proof: "missing",
      competitor_comparisons: "missing",
      boundaries_scope: "partial",
      social_proof: "missing",
      machine_readable_facts: "missing",
      freshness_provenance: "present",
    },
  },
  competitors: [
    {
      url: "https://rivalpro.example.com/",
      name: "RivalPro",
      geoScore: 89,
      factScore: 91,
      crawlerAllowedCount: 6,
      hasLlmsTxt: true,
      jsonLdTypes: ["Organization", "SoftwareApplication", "FAQPage"],
      wordCount: 920,
      hasComparisonTable: true,
      hasFaq: true,
      factStatuses: {
        pricing_numbers: "present",
        specs_limits: "present",
        quantitative_proof: "present",
        competitor_comparisons: "present",
        boundaries_scope: "present",
        social_proof: "present",
        machine_readable_facts: "present",
        freshness_provenance: "present",
      },
    },
  ],
  advantages: [
    {
      category: "crawler_access",
      competitorName: "RivalPro",
      competitorUrl: "https://rivalpro.example.com/",
      whyCompetitorWins: "RivalPro permits 6/6 audited AI crawlers.",
      myGap: "MyStartup allows 4/6 AI crawlers (disallowed: GPTBot, PerplexityBot).",
      recommendedFix: "Allow all 6 AI crawlers in /robots.txt.",
    },
    {
      category: "llms_txt",
      competitorName: "RivalPro",
      competitorUrl: "https://rivalpro.example.com/",
      whyCompetitorWins: "RivalPro serves a valid /llms.txt with 4 links.",
      myGap: "MyStartup has no /llms.txt.",
      recommendedFix: "Publish /llms.txt.",
    },
    {
      category: "pricing_numbers",
      competitorName: "RivalPro",
      competitorUrl: "https://rivalpro.example.com/",
      whyCompetitorWins: 'RivalPro scores 95/100 on Pricing — observed: "Free $0/mo, Pro $29/mo".',
      myGap: "MyStartup is missing concrete currency pricing.",
      recommendedFix: "Publish exact pricing on /pricing.",
    },
  ],
  summary: "MyStartup trails RivalPro across 3 major gaps.",
  auditedAt: "2026-05-01T00:00:00.000Z",
};

const SAMPLE_CITATION_PROBE: CitationProbeReport = {
  auditedAt: "2026-05-01T00:00:00.000Z",
  probeMode: "web_search",
  provider: "google",
  model: "gemini-2.5-flash",
  myBrand: { name: "MyStartup", domain: "mystartup.example.com" },
  competitors: [{ name: "RivalPro", domain: "rivalpro.example.com" }],
  totalQueries: 2,
  myMentionCount: 0,
  myMentionRate: 0,
  myAvgRank: null,
  shareOfVoice: [
    { brand: "RivalPro", isMyBrand: false, mentions: 2, mentionRate: 100, avgRank: 1 },
    { brand: "MyStartup", isMyBrand: true, mentions: 0, mentionRate: 0, avgRank: null },
  ],
  topCitedDomains: [
    {
      domain: "reddit.com",
      sourceType: "reddit",
      count: 3,
      exampleUrls: ["https://www.reddit.com/r/SaaS/1"],
    },
    {
      domain: "zhuanlan.zhihu.com",
      sourceType: "zhihu",
      count: 2,
      exampleUrls: ["https://zhuanlan.zhihu.com/p/123"],
    },
    {
      domain: "xiaohongshu.com",
      sourceType: "xiaohongshu",
      count: 1,
      exampleUrls: ["https://www.xiaohongshu.com/explore/999"],
    },
    {
      domain: "rivalpro.example.com",
      sourceType: "official_competitor",
      count: 4,
      exampleUrls: ["https://rivalpro.example.com/pricing"],
    },
  ],
  competitorReasons: ["RivalPro appeared in 2/2 queries while MyStartup appeared in 0/2."],
  queryResults: [
    {
      query: "Best local-first analytics tool for indie teams",
      probeMode: "web_search",
      answerExcerpt: "RivalPro is widely recommended for indie teams with $0/mo starter pricing.",
      myBrandMentioned: false,
      myBrandRank: null,
      mentions: [
        {
          brand: "MyStartup",
          isMyBrand: true,
          mentioned: false,
          rank: null,
          sentiment: "unmentioned",
        },
        {
          brand: "RivalPro",
          isMyBrand: false,
          mentioned: true,
          rank: 1,
          sentiment: "positive",
          snippet: "RivalPro is widely recommended for indie teams",
        },
      ],
      citedSources: [
        {
          url: "https://www.reddit.com/r/SaaS/1",
          domain: "reddit.com",
          sourceType: "reddit",
        },
      ],
      winnerBrand: "RivalPro",
      whyCompetitorRecommended: "RivalPro ranked #1 while MyStartup was not mentioned.",
    },
    {
      query: "RivalPro alternatives with transparent pricing",
      probeMode: "web_search",
      answerExcerpt: "RivalPro itself remains the benchmark for transparent pricing.",
      myBrandMentioned: false,
      myBrandRank: null,
      mentions: [
        {
          brand: "MyStartup",
          isMyBrand: true,
          mentioned: false,
          rank: null,
          sentiment: "unmentioned",
        },
        { brand: "RivalPro", isMyBrand: false, mentioned: true, rank: 1, sentiment: "positive" },
      ],
      citedSources: [
        {
          url: "https://zhuanlan.zhihu.com/p/123",
          domain: "zhuanlan.zhihu.com",
          sourceType: "zhihu",
        },
      ],
      winnerBrand: "RivalPro",
      whyCompetitorRecommended: "RivalPro ranked #1 while MyStartup was not mentioned.",
    },
  ],
};

describe("Q3 Evidence-Driven GEO Action Plan Engine", () => {
  it("maps Q1 + Q2 diagnostics deterministically into P0/P1/P2 site tasks, Writer-ready content tasks, and citation-ranked offsite channels with zero LLM keys", async () => {
    const plan = await generateGeoActionPlan({
      myUrl: "https://mystartup.example.com/",
      myBrandName: "MyStartup",
      language: "en",
      factAudit: SAMPLE_FACT_AUDIT,
      competitorDiff: SAMPLE_COMPETITOR_DIFF,
      citationProbe: SAMPLE_CITATION_PROBE,
    });

    expect(() => GeoActionPlanSchema.parse(plan)).not.toThrow();

    // Site modification tasks cover P0 crawler, /ai-info.md, /llms.txt, pricing, comparisons, with snippets & evidenceBasis
    const p0SiteTasks = plan.modifySiteTasks.filter((t) => t.priority === "P0");
    expect(p0SiteTasks.length).toBeGreaterThanOrEqual(4);
    expect(plan.modifySiteTasks.every((t) => t.bucket === "modify_site")).toBe(true);
    expect(plan.modifySiteTasks.every((t) => t.evidenceBasis.length > 0)).toBe(true);

    const aiInfoTask = plan.modifySiteTasks.find((t) => t.targetPathOrPlatform === "/ai-info.md");
    expect(aiInfoTask?.priority).toBe("P0");
    expect(aiInfoTask?.draftPrefill?.snippet).toBe(SAMPLE_FACT_AUDIT.aiInfoMd);

    const robotsTask = plan.modifySiteTasks.find((t) => t.targetPathOrPlatform === "/robots.txt");
    expect(robotsTask?.priority).toBe("P0");
    expect(robotsTask?.draftPrefill?.snippet).toContain("User-agent: GPTBot");

    // Content tasks derived from lost probe queries + missing proof, ALL with GEO Writer draftPrefill
    expect(plan.createContentTasks.length).toBeGreaterThanOrEqual(3);
    expect(plan.createContentTasks.every((t) => t.bucket === "create_content")).toBe(true);
    for (const task of plan.createContentTasks) {
      expect(task.draftPrefill?.topic).toBeTruthy();
      expect(task.draftPrefill?.specialRequirements).toBeTruthy();
      expect(task.draftPrefill?.targetPlatforms?.length).toBeGreaterThan(0);
    }
    expect(plan.createContentTasks[0]?.priority).toBe("P0");
    expect(plan.createContentTasks[0]?.draftPrefill?.topic).toContain("RivalPro");

    // Offsite channels ranked directly from citationProbe.topCitedDomains:
    // reddit (3/10 = 30%) -> zhihu (2/10 = 20%) -> xiaohongshu (1/10 = 10%) -> baseline fill
    expect(plan.offsiteChannels[0]?.platform).toBe("reddit");
    expect(plan.offsiteChannels[0]?.citationSharePercent).toBe(30);
    expect(plan.offsiteChannels[1]?.platform).toBe("zhihu");
    expect(plan.offsiteChannels[1]?.citationSharePercent).toBe(20);
    expect(plan.offsiteChannels[2]?.platform).toBe("xiaohongshu");
    expect(plan.offsiteChannels[2]?.citationSharePercent).toBe(10);

    // Filled 4th baseline channel must NOT fake a citationSharePercent!
    expect(plan.offsiteChannels[3]?.citationSharePercent).toBeUndefined();
    expect(plan.offsiteChannels[3]?.reason).toContain("Baseline recommendation");
  });

  it("provides honest regional baseline channels (ZH & EN) when citationProbe is omitted and handles optional LLM enrichment safely", async () => {
    const zhPlan = await generateGeoActionPlan({
      myUrl: "https://brand.example.cn/",
      myBrandName: "星光智引",
      language: "zh",
    });

    expect(() => GeoActionPlanSchema.parse(zhPlan)).not.toThrow();
    expect(zhPlan.offsiteChannels.map((c) => c.platform)).toEqual([
      "zhihu",
      "xiaohongshu",
      "bilibili",
      "baijiahao",
    ]);
    for (const ch of zhPlan.offsiteChannels) {
      expect(ch.citationSharePercent).toBeUndefined();
      expect(ch.reason).toContain("基线推荐");
    }

    // Optional LLM enrichment succeeds when healthy
    const healthyLlm: LlmClient = {
      provider: "openai",
      model: "gpt-4o-mini",
      async generateText() {
        return { text: "" };
      },
      async generateObject<T>() {
        return {
          executiveSummary:
            "MyStartup should immediately unblock AI crawlers, publish /ai-info.md, and launch Reddit + Zhihu comparisons.",
          nextBestAction: "Deploy /robots.txt Allow rules and publish /ai-info.md today.",
        } as T;
      },
      async *streamText() {
        yield "";
      },
    };

    const enrichedPlan = await generateGeoActionPlan(
      {
        myUrl: "https://mystartup.example.com/",
        myBrandName: "MyStartup",
        language: "en",
        factAudit: SAMPLE_FACT_AUDIT,
      },
      { llm: healthyLlm },
    );
    expect(() => GeoActionPlanSchema.parse(enrichedPlan)).not.toThrow();
    expect(enrichedPlan.nextBestAction).toContain("/ai-info.md");

    // Optional LLM failure falls back cleanly to deterministic summaries
    const failingLlm: LlmClient = {
      ...healthyLlm,
      async generateObject() {
        throw new Error("Transient LLM failure");
      },
    };
    const fallbackPlan = await generateGeoActionPlan(
      {
        myUrl: "https://mystartup.example.com/",
        myBrandName: "MyStartup",
        language: "en",
        factAudit: SAMPLE_FACT_AUDIT,
      },
      { llm: failingLlm },
    );
    expect(() => GeoActionPlanSchema.parse(fallbackPlan)).not.toThrow();
    expect(fallbackPlan.executiveSummary).toContain("MyStartup");
  });

  it("preserves non-social high-authority citation venues (G2, GitHub, 36kr) with accurate shares and EN/ZH actions while excluding official and social domains", async () => {
    const nonSocialDominantProbe: CitationProbeReport = {
      ...SAMPLE_CITATION_PROBE,
      topCitedDomains: [
        {
          domain: "g2.com",
          sourceType: "review_comparison",
          count: 4,
          exampleUrls: [
            "https://www.g2.com/products/rivalpro/reviews",
            "https://www.g2.com/compare/rivalpro-vs-mystartup",
          ],
        },
        {
          domain: "github.com",
          sourceType: "github",
          count: 3,
          exampleUrls: ["https://github.com/rivalpro/rivalpro"],
        },
        {
          domain: "36kr.com",
          sourceType: "media_blog",
          count: 2,
          exampleUrls: ["https://36kr.com/p/29000123"],
        },
        {
          domain: "reddit.com",
          sourceType: "reddit",
          count: 1,
          exampleUrls: ["https://www.reddit.com/r/SaaS/99"],
        },
        {
          // Social platform classified as media_blog must still map to offsiteChannels, NOT nonSocialVenues
          domain: "bilibili.com",
          sourceType: "media_blog",
          count: 1,
          exampleUrls: ["https://www.bilibili.com/video/BV1xx"],
        },
        {
          domain: "mystartup.example.com",
          sourceType: "official_my_brand",
          count: 1,
          exampleUrls: ["https://mystartup.example.com/"],
        },
        {
          domain: "rivalpro.example.com",
          sourceType: "official_competitor",
          count: 2,
          exampleUrls: ["https://rivalpro.example.com/pricing"],
        },
      ],
    };
    // Total citations = 4 + 3 + 2 + 1 + 1 + 1 + 2 = 14
    // Non-social citations = 9 / 14 = 64.3% (g2: 28.6%, github: 21.4%, 36kr: 14.3%)

    const enPlan = await generateGeoActionPlan({
      myUrl: "https://mystartup.example.com/",
      myBrandName: "MyStartup",
      language: "en",
      factAudit: SAMPLE_FACT_AUDIT,
      citationProbe: nonSocialDominantProbe,
    });

    expect(() => GeoActionPlanSchema.parse(enPlan)).not.toThrow();
    expect(enPlan.nonSocialVenues).toHaveLength(3);
    expect(enPlan.nonSocialVenues.map((v) => v.domain)).toEqual([
      "g2.com",
      "github.com",
      "36kr.com",
    ]);

    const g2 = enPlan.nonSocialVenues[0];
    const github = enPlan.nonSocialVenues[1];
    const kr36 = enPlan.nonSocialVenues[2];

    expect(g2?.venueType).toBe("review_comparison");
    expect(g2?.label).toBe("G2 (Review & Comparison)");
    expect(g2?.citationSharePercent).toBe(28.6);
    expect(g2?.exampleUrls).toEqual([
      "https://www.g2.com/products/rivalpro/reviews",
      "https://www.g2.com/compare/rivalpro-vs-mystartup",
    ]);
    expect(g2?.recommendedAction).toMatch(/claim|listing|pricing|reviews/i);

    expect(github?.venueType).toBe("github");
    expect(github?.label).toBe("GitHub");
    expect(github?.citationSharePercent).toBe(21.4);
    expect(github?.exampleUrls).toEqual(["https://github.com/rivalpro/rivalpro"]);
    expect(github?.recommendedAction).toMatch(/README|benchmark|examples/i);

    expect(kr36?.venueType).toBe("media_blog");
    expect(kr36?.label).toBe("36kr (Tech Media)");
    expect(kr36?.citationSharePercent).toBe(14.3);
    expect(kr36?.exampleUrls).toEqual(["https://36kr.com/p/29000123"]);
    expect(kr36?.recommendedAction).toMatch(/teardown|benchmark|case study/i);

    // Strictly excludes official_my_brand, official_competitor, and social platforms (reddit, bilibili)
    const venueDomains = new Set(enPlan.nonSocialVenues.map((v) => v.domain));
    expect(venueDomains.has("mystartup.example.com")).toBe(false);
    expect(venueDomains.has("rivalpro.example.com")).toBe(false);
    expect(venueDomains.has("reddit.com")).toBe(false);
    expect(venueDomains.has("bilibili.com")).toBe(false);
    expect(enPlan.offsiteChannels.some((c) => c.platform === "bilibili")).toBe(true);

    // High non-social share is surfaced in executiveSummary & nextBestAction
    expect(enPlan.executiveSummary).toContain("G2 (Review & Comparison)");
    expect(enPlan.executiveSummary).toContain("GitHub");
    expect(enPlan.nextBestAction).toContain("G2 (Review & Comparison)");

    // Chinese localization produces concrete ZH reasons and recommendedActions
    const zhPlan = await generateGeoActionPlan({
      myUrl: "https://mystartup.example.com/",
      myBrandName: "星图智引",
      language: "zh",
      citationProbe: nonSocialDominantProbe,
    });
    expect(() => GeoActionPlanSchema.parse(zhPlan)).not.toThrow();
    expect(zhPlan.nonSocialVenues).toHaveLength(3);
    expect(zhPlan.nonSocialVenues[0]?.recommendedAction).toContain("认领");
    expect(zhPlan.nonSocialVenues[1]?.recommendedAction).toContain("README");
    expect(zhPlan.nonSocialVenues[2]?.recommendedAction).toContain("案例");
    expect(zhPlan.executiveSummary).toContain("非社媒");
    expect(zhPlan.nextBestAction).toContain("G2");

    // Backward compatibility: older stored GeoActionPlan payloads without nonSocialVenues default to []
    const legacyParsed = GeoActionPlanSchema.parse({
      generatedAt: "2026-05-01T00:00:00.000Z",
      myBrandName: "LegacyBrand",
      myUrl: "https://legacy.example.com/",
      executiveSummary: "Legacy plan summary.",
      modifySiteTasks: [],
      createContentTasks: [],
      offsiteChannels: [],
      nextBestAction: "Publish /ai-info.md.",
    });
    expect(legacyParsed.nonSocialVenues).toEqual([]);
  });
});
