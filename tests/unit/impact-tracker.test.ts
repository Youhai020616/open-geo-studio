import { describe, expect, it, vi } from "vitest";
import {
  AI_REFERRAL_DOMAINS,
  buildExecutiveBrief,
  buildGeoAttributionKit,
  calculateCommercialValue,
  compareCitationSnapshots,
  DEFAULT_ASSUMED_CPC_USD,
  type FreepostImpactFetchFn,
  fetchFreepostImpact,
  GEO_ATTRIBUTION_CHANNELS,
  slugifyCampaignName,
} from "../../src/core/impact/index.js";
import {
  type CitationProbeReport,
  type CitationSnapshot,
  CommercialValueSummarySchema,
  type CompetitorDiffReport,
  ExecutiveBriefSchema,
  type FreepostImpactSummary,
  FreepostImpactSummarySchema,
  type GeoActionPlan,
  type GeoCampaign,
  type ImpactMetricRecord,
  SnapshotComparisonSchema,
  type VerifiableFactAudit,
} from "../../src/shared/index.js";

function makeProbeReport(
  querySpecs: Array<{
    query: string;
    myRank: number | null;
    citedUrls?: string[];
  }>,
  overrides?: Partial<CitationProbeReport>,
): CitationProbeReport {
  const mentioned = querySpecs.filter((q) => q.myRank !== null);
  const totalQueries = querySpecs.length;
  const myMentionCount = mentioned.length;
  const myMentionRate = totalQueries > 0 ? (myMentionCount / totalQueries) * 100 : 0;
  const myAvgRank =
    mentioned.length > 0
      ? mentioned.reduce((sum, item) => sum + (item.myRank ?? 0), 0) / mentioned.length
      : null;

  return {
    auditedAt: "2026-12-15T00:00:00.000Z",
    probeMode: "web_search",
    provider: "openai",
    model: "gpt-4.1-mini",
    myBrand: { name: "OpenGEO Studio", domain: "opengeo.example" },
    competitors: [{ name: "RivalGEO", domain: "rivalgeo.example" }],
    totalQueries,
    myMentionCount,
    myMentionRate,
    myAvgRank,
    shareOfVoice: [
      { brand: "RivalGEO", isMyBrand: false, mentions: totalQueries, mentionRate: 100, avgRank: 1 },
      {
        brand: "OpenGEO Studio",
        isMyBrand: true,
        mentions: myMentionCount,
        mentionRate: myMentionRate,
        avgRank: myAvgRank,
      },
    ],
    topCitedDomains: [
      {
        domain: "zhihu.com",
        sourceType: "zhihu",
        count: 3,
        exampleUrls: ["https://www.zhihu.com/question/1001"],
      },
      {
        domain: "rivalgeo.example",
        sourceType: "official_competitor",
        count: 2,
        exampleUrls: ["https://rivalgeo.example/pricing"],
      },
    ],
    competitorReasons: ["RivalGEO publishes transparent tier pricing and reproducible benchmarks."],
    queryResults: querySpecs.map((spec) => ({
      query: spec.query,
      probeMode: "web_search" as const,
      answerExcerpt: spec.myRank !== null ? `Ranked #${spec.myRank}` : "Only RivalGEO mentioned.",
      myBrandMentioned: spec.myRank !== null,
      myBrandRank: spec.myRank,
      mentions: [
        {
          brand: "RivalGEO",
          isMyBrand: false,
          mentioned: true,
          rank: 1,
          sentiment: "positive" as const,
        },
        {
          brand: "OpenGEO Studio",
          isMyBrand: true,
          mentioned: spec.myRank !== null,
          rank: spec.myRank,
          sentiment: spec.myRank !== null ? ("positive" as const) : ("unmentioned" as const),
        },
      ],
      citedSources: (spec.citedUrls ?? ["https://rivalgeo.example/pricing"]).map((url) => ({
        url,
        domain: new URL(url).hostname,
        sourceType: "other" as const,
      })),
      winnerBrand: "RivalGEO",
      whyCompetitorRecommended: "Clear public benchmarks and pricing table.",
    })),
    ...overrides,
  };
}

function makeSnapshot(
  id: string,
  label: string,
  querySpecs: Array<{ query: string; myRank: number | null; citedUrls?: string[] }>,
  citedUrlCount: number,
): CitationSnapshot {
  const report = makeProbeReport(querySpecs);
  return {
    id,
    campaignId: "camp_1",
    label,
    probeMode: report.probeMode,
    totalQueries: report.totalQueries,
    myMentionCount: report.myMentionCount,
    myMentionRate: report.myMentionRate,
    myAvgRank: report.myAvgRank,
    citedUrlCount,
    report,
    createdAt: id === "snap_base" ? "2026-12-01T00:00:00.000Z" : "2026-12-15T00:00:00.000Z",
  };
}

function makeMetric(overrides?: Partial<ImpactMetricRecord>): ImpactMetricRecord {
  return {
    id: "met_1",
    campaignId: "camp_1",
    periodStart: "2026-12-01",
    periodEnd: "2026-12-15",
    aiReferralVisits: 200,
    socialReferralVisits: 300,
    signups: 30,
    paidConversions: 5,
    actualRevenueUsd: 6000,
    campaignCostUsd: 1500,
    avgCustomerValueUsd: 1200,
    estimatedLeadToPaidRate: 0.2,
    notes: "Initial sprint",
    createdAt: "2026-12-16T00:00:00.000Z",
    ...overrides,
  };
}

function makeCampaign(overrides?: Partial<GeoCampaign>): GeoCampaign {
  return {
    id: "camp_1",
    name: "Q1 OpenGEO Launch 2026",
    myBrandName: "OpenGEO Studio",
    myUrl: "https://opengeo.example/product",
    competitors: [{ name: "RivalGEO", domain: "rivalgeo.example" }],
    trackedQueries: ["best open source GEO tool", "GEO audit pricing"],
    language: "en",
    defaultAcvUsd: 1200,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-15T00:00:00.000Z",
    ...overrides,
  };
}

function jsonResponse(payload: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("compareCitationSnapshots", () => {
  it("computes exact mention rate, rank, cited URL deltas, and all query transition states", () => {
    const baseline = makeSnapshot(
      "snap_base",
      "Baseline",
      [
        { query: "best open source GEO tool", myRank: 3 },
        { query: "AI citation audit pricing", myRank: null },
        { query: "GEO writer benchmark", myRank: 2 },
        { query: "local-first GEO workbench", myRank: 1 },
        { query: "multi-platform content distribution", myRank: 2 },
        { query: "enterprise GEO agency", myRank: null },
      ],
      4,
    );
    const latest = makeSnapshot(
      "snap_latest",
      "Day 14",
      [
        { query: "best open source GEO tool", myRank: 1 }, // improved (3 -> 1)
        { query: "AI citation audit pricing", myRank: 2 }, // new_mention (null -> 2)
        { query: "GEO writer benchmark", myRank: null }, // dropped (2 -> null)
        { query: "local-first GEO workbench", myRank: 3 }, // dropped (1 -> 3)
        { query: "multi-platform content distribution", myRank: 2 }, // unchanged (2 -> 2)
        { query: "enterprise GEO agency", myRank: null }, // unchanged (null -> null)
      ],
      9,
    );

    const comparison = compareCitationSnapshots(baseline, latest);
    expect(() => SnapshotComparisonSchema.parse(comparison)).not.toThrow();

    // Baseline: 4/6 = 66.67%, avgRank = (3+2+1+2)/4 = 2.0
    // Latest: 4/6 = 66.67%, avgRank = (1+2+3+2)/4 = 2.0 -> wait: test distinct mentionRate & avgRank too!
    expect(comparison.mentionRateDelta).toBe(0);
    expect(comparison.avgRankDelta).toBe(0);
    expect(comparison.citedUrlDelta).toBe(5);

    const byQuery = new Map(comparison.queryTransitions.map((t) => [t.query, t]));
    expect(byQuery.get("best open source GEO tool")).toEqual({
      query: "best open source GEO tool",
      beforeRank: 3,
      afterRank: 1,
      status: "improved",
    });
    expect(byQuery.get("AI citation audit pricing")).toEqual({
      query: "AI citation audit pricing",
      beforeRank: null,
      afterRank: 2,
      status: "new_mention",
    });
    expect(byQuery.get("GEO writer benchmark")).toEqual({
      query: "GEO writer benchmark",
      beforeRank: 2,
      afterRank: null,
      status: "dropped",
    });
    expect(byQuery.get("local-first GEO workbench")).toEqual({
      query: "local-first GEO workbench",
      beforeRank: 1,
      afterRank: 3,
      status: "dropped",
    });
    expect(byQuery.get("multi-platform content distribution")).toEqual({
      query: "multi-platform content distribution",
      beforeRank: 2,
      afterRank: 2,
      status: "unchanged",
    });
    expect(byQuery.get("enterprise GEO agency")).toEqual({
      query: "enterprise GEO agency",
      beforeRank: null,
      afterRank: null,
      status: "unchanged",
    });
  });

  it("uses negative avgRankDelta when rank improves and returns null when either snapshot is unranked", () => {
    const baseline = makeSnapshot(
      "snap_base",
      "Day 0",
      [
        { query: "q1", myRank: 3 },
        { query: "q2", myRank: null },
      ],
      2,
    );
    const improved = makeSnapshot(
      "snap_day14",
      "Day 14",
      [
        { query: "q1", myRank: 1 },
        { query: "q2", myRank: 2 },
      ],
      6,
    );

    const cmp = compareCitationSnapshots(baseline, improved);
    expect(cmp.mentionRateDelta).toBe(50);
    // baseline avgRank = 3, latest avgRank = 1.5 => 1.5 - 3 = -1.5 (negative = improved placement)
    expect(cmp.avgRankDelta).toBe(-1.5);
    expect(cmp.citedUrlDelta).toBe(4);

    const zeroBaseline = makeSnapshot("snap_zero", "Zero", [{ query: "q1", myRank: null }], 0);
    const fromZero = compareCitationSnapshots(zeroBaseline, improved);
    expect(fromZero.avgRankDelta).toBeNull();
    expect(fromZero.mentionRateDelta).toBe(100);
  });
});

describe("calculateCommercialValue", () => {
  it("calculates verified actual ROI & CAC and keeps estimatedPipeline strictly separate", () => {
    const baseline = makeSnapshot("snap_base", "Baseline", [{ query: "q1", myRank: null }], 1);
    const latest = makeSnapshot("snap_latest", "Day 30", [{ query: "q1", myRank: 1 }], 4);
    const comparison = compareCitationSnapshots(baseline, latest);

    const freepostImpact: FreepostImpactSummary = {
      connected: true,
      plan: "pro",
      analyticsAvailable: true,
      commentsAvailable: true,
      totalViews: 12400,
      totalLikes: 380,
      totalComments: 42,
      totalShares: 95,
      buyingLeadsCount: 6,
      sampleBuyingLeads: [],
      syncedAt: "2026-12-23T06:00:00.000Z",
    };

    const m1 = makeMetric({
      id: "met_1",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-10",
      aiReferralVisits: 150,
      socialReferralVisits: 250,
      signups: 20,
      paidConversions: 4,
      actualRevenueUsd: 4800,
      campaignCostUsd: 1000,
      avgCustomerValueUsd: 1000,
      estimatedLeadToPaidRate: 0.15,
    });
    const m2 = makeMetric({
      id: "met_2",
      periodStart: "2026-12-11",
      periodEnd: "2026-12-20",
      aiReferralVisits: 200,
      socialReferralVisits: 400,
      signups: 30,
      paidConversions: 6,
      actualRevenueUsd: 7200,
      campaignCostUsd: 1000,
      avgCustomerValueUsd: 1200,
      estimatedLeadToPaidRate: 0.2,
    });

    const summary = calculateCommercialValue({
      metrics: [m1, m2],
      comparison,
      freepostImpact,
    });
    expect(() => CommercialValueSummarySchema.parse(summary)).not.toThrow();

    // Measured actuals ONLY sum real logged data
    expect(summary.measuredActuals).toEqual({
      totalAiReferralVisits: 350,
      totalSocialReferralVisits: 650,
      totalSignups: 50,
      totalPaidConversions: 10,
      actualRevenueUsd: 12000,
      totalCostUsd: 2000,
      netRoiPercent: 500, // ((12000 - 2000) / 2000) * 100
      cacUsd: 200, // 2000 / 10
      citationLiftPercent: 100,
      freepostViews: 12400,
      freepostBuyingLeads: 6,
    });

    // Estimated pipeline uses newest metric's ACV ($1,200) & rate (0.2) across (50 signups + 6 Freepost leads)
    // 56 * 0.2 * 1200 = 13440; NEVER mixed into actualRevenueUsd (12000)
    expect(summary.estimatedPipeline.estimatedPipelineUsd).toBe(13440);
    // Equivalent paid media value = (350 + 650) * $2.50 default CPC = $2,500
    expect(summary.estimatedPipeline.equivalentPaidMediaValueUsd).toBe(
      1000 * DEFAULT_ASSUMED_CPC_USD,
    );
    expect(summary.estimatedPipeline.assumptions).toHaveLength(2);
    expect(summary.estimatedPipeline.assumptions[0]).toContain("50 signups");
    expect(summary.estimatedPipeline.assumptions[0]).toContain("6 Freepost buying leads");
    expect(summary.estimatedPipeline.assumptions[1]).toContain("$2.50");
    expect(summary.estimatedPipeline.confidenceNote).toContain("strictly separated");
  });

  it("returns null ROI and CAC when cost or conversions are zero and never fabricates estimates", () => {
    const emptySummary = calculateCommercialValue({ metrics: [] });
    expect(() => CommercialValueSummarySchema.parse(emptySummary)).not.toThrow();
    expect(emptySummary.measuredActuals).toEqual({
      totalAiReferralVisits: 0,
      totalSocialReferralVisits: 0,
      totalSignups: 0,
      totalPaidConversions: 0,
      actualRevenueUsd: 0,
      totalCostUsd: 0,
      netRoiPercent: null,
      cacUsd: null,
      citationLiftPercent: null,
      freepostViews: 0,
      freepostBuyingLeads: 0,
    });
    expect(emptySummary.estimatedPipeline.estimatedPipelineUsd).toBeNull();
    expect(emptySummary.estimatedPipeline.equivalentPaidMediaValueUsd).toBeNull();
    expect(emptySummary.estimatedPipeline.assumptions).toEqual([]);
    expect(emptySummary.estimatedPipeline.confidenceNote).toContain("campaignCostUsd");
    expect(emptySummary.estimatedPipeline.confidenceNote).toContain("paidConversions");

    // Zero cost, zero conversions, visits & signups exist, ACV provided, but NO estimatedLeadToPaidRate -> pipeline MUST stay null
    const noRateSummary = calculateCommercialValue({
      metrics: [
        makeMetric({
          aiReferralVisits: 40,
          socialReferralVisits: 60,
          signups: 12,
          paidConversions: 0,
          actualRevenueUsd: 0,
          campaignCostUsd: 0,
          avgCustomerValueUsd: null,
          estimatedLeadToPaidRate: null,
        }),
      ],
      defaultAcvUsd: 1500,
      assumedCpcUsd: 3.0,
    });
    expect(noRateSummary.measuredActuals.netRoiPercent).toBeNull();
    expect(noRateSummary.measuredActuals.cacUsd).toBeNull();
    expect(noRateSummary.estimatedPipeline.estimatedPipelineUsd).toBeNull();
    expect(noRateSummary.estimatedPipeline.equivalentPaidMediaValueUsd).toBe(300);
    expect(noRateSummary.estimatedPipeline.confidenceNote).toContain("estimatedLeadToPaidRate");
  });

  it("falls back to campaign defaultAcvUsd when metric omits avgCustomerValueUsd and ignores unavailable Freepost fields", () => {
    const summary = calculateCommercialValue({
      metrics: [
        makeMetric({
          signups: 10,
          paidConversions: 0,
          actualRevenueUsd: 0,
          campaignCostUsd: 500,
          avgCustomerValueUsd: null,
          estimatedLeadToPaidRate: 0.25,
        }),
      ],
      defaultAcvUsd: 800,
      freepostImpact: {
        connected: true,
        plan: "free",
        analyticsAvailable: false,
        commentsAvailable: false,
        totalViews: 9999,
        totalLikes: 0,
        totalComments: 0,
        totalShares: 0,
        buyingLeadsCount: 99,
        sampleBuyingLeads: [],
        syncedAt: "2026-12-23T06:00:00.000Z",
      },
    });

    expect(summary.measuredActuals.freepostViews).toBe(0);
    expect(summary.measuredActuals.freepostBuyingLeads).toBe(0);
    expect(summary.measuredActuals.netRoiPercent).toBe(-100);
    // 10 signups * 0.25 * $800 defaultAcvUsd = $2,000
    expect(summary.estimatedPipeline.estimatedPipelineUsd).toBe(2000);
    expect(summary.estimatedPipeline.assumptions[0]).toContain("defaultAcvUsd");
  });
});

describe("buildGeoAttributionKit", () => {
  it("generates standardized UTM links for all 6 channels and valid GA4/Plausible/Umami AI referral snippets", () => {
    const kit = buildGeoAttributionKit({
      id: "camp_1",
      name: "Q1 OpenGEO Launch 2026!",
      myUrl: "https://opengeo.example/pricing?plan=pro",
    });

    expect(kit.campaignSlug).toBe("q1-opengeo-launch-2026");
    expect(kit.utmLinks).toHaveLength(GEO_ATTRIBUTION_CHANNELS.length);

    for (const platform of GEO_ATTRIBUTION_CHANNELS) {
      const link = kit.utmLinks.find((item) => item.platform === platform);
      expect(link).toBeDefined();
      const parsed = new URL(link?.url ?? "");
      expect(parsed.searchParams.get("plan")).toBe("pro");
      expect(parsed.searchParams.get("utm_source")).toBe(platform);
      expect(parsed.searchParams.get("utm_medium")).toBe("geo_citation");
      expect(parsed.searchParams.get("utm_campaign")).toBe("q1-opengeo-launch-2026");
    }

    const aiRegex = new RegExp(kit.aiReferralRegex, "i");
    for (const domain of AI_REFERRAL_DOMAINS) {
      expect(aiRegex.test(`https://${domain}/chat/123`)).toBe(true);
    }
    expect(aiRegex.test("https://chatgpt.com/")).toBe(true);
    expect(aiRegex.test("https://www.perplexity.ai/search?q=geo")).toBe(true);
    expect(aiRegex.test("https://chat.deepseek.com/a/chat/s/1")).toBe(true);
    expect(aiRegex.test("https://www.doubao.com/chat/")).toBe(true);
    expect(aiRegex.test("https://www.google.com/search?q=geo")).toBe(false);
    expect(aiRegex.test("https://example.com/")).toBe(false);

    expect(kit.snippets.ga4.snippet).toContain(kit.aiReferralRegex);
    expect(kit.snippets.ga4.snippet).toContain("geo_citation");
    expect(kit.snippets.plausible.snippet).toContain("window.plausible");
    expect(kit.snippets.umami.snippet).toContain("window.umami.track");
  });

  it("handles non-ASCII campaign names gracefully when generating UTM slugs", () => {
    expect(slugifyCampaignName("2026春季GEO推广")).toBe("2026-geo");
    expect(slugifyCampaignName("纯中文活动", "camp_zh_01")).toBe("camp-zh-01");
    expect(slugifyCampaignName("纯中文活动")).toBe("geo-campaign");
  });
});

describe("buildExecutiveBrief", () => {
  it("generates full English and Chinese 1-page executive briefs answering Q1-Q4", () => {
    const campaign = makeCampaign();
    const competitorDiff: CompetitorDiffReport = {
      mySite: {
        url: "https://opengeo.example",
        name: "OpenGEO Studio",
        geoScore: 72,
        factScore: 55,
        crawlerAllowedCount: 5,
        hasLlmsTxt: true,
        jsonLdTypes: ["Organization"],
        wordCount: 900,
        hasComparisonTable: false,
        hasFaq: true,
        factStatuses: {
          pricing_numbers: "missing",
          specs_limits: "partial",
          quantitative_proof: "missing",
          competitor_comparisons: "missing",
          boundaries_scope: "present",
          social_proof: "partial",
          machine_readable_facts: "present",
          freshness_provenance: "present",
        },
      },
      competitors: [
        {
          url: "https://rivalgeo.example",
          name: "RivalGEO",
          geoScore: 88,
          factScore: 86,
          crawlerAllowedCount: 6,
          hasLlmsTxt: true,
          jsonLdTypes: ["SoftwareApplication", "FAQPage"],
          wordCount: 2400,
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
          category: "pricing_numbers",
          competitorName: "RivalGEO",
          competitorUrl: "https://rivalgeo.example",
          whyCompetitorWins: "Publishes transparent monthly pricing tiers.",
          myGap: "No public pricing numbers found.",
          recommendedFix: "Add pricing table and expose in /ai-info.md.",
        },
      ],
      summary: "RivalGEO leads by 31 fact points.",
      auditedAt: "2026-12-15T00:00:00.000Z",
    };

    const factAudit: VerifiableFactAudit = {
      url: "https://opengeo.example",
      auditedAt: "2026-12-15T00:00:00.000Z",
      scannedUrls: ["https://opengeo.example", "https://opengeo.example/pricing"],
      overallScore: 55,
      presentCount: 3,
      partialCount: 2,
      missingCount: 3,
      categories: [],
      criticalGaps: ["Missing exact pricing tiers", "Missing reproducible speed benchmarks"],
      aiInfoMd: "# OpenGEO Studio Verified Facts",
      productJsonLd: { "@type": "SoftwareApplication" },
    };

    const actionPlan: GeoActionPlan = {
      generatedAt: "2026-12-15T00:00:00.000Z",
      myBrandName: "OpenGEO Studio",
      myUrl: "https://opengeo.example",
      executiveSummary: "Fix missing facts first, then publish benchmark comparisons.",
      modifySiteTasks: [
        {
          id: "t1",
          priority: "P0",
          bucket: "modify_site",
          title: "Deploy /ai-info.md",
          rationale: "Pricing and benchmarks missing.",
          evidenceBasis: ["fact_audit:pricing_numbers=missing"],
          targetPathOrPlatform: "/ai-info.md",
          expectedImpact: "Higher citation accuracy.",
        },
      ],
      createContentTasks: [
        {
          id: "t2",
          priority: "P0",
          bucket: "create_content",
          title: "OpenGEO vs RivalGEO benchmark guide",
          rationale: "Competitor owns comparison queries.",
          evidenceBasis: ["citation_probe"],
          targetPathOrPlatform: "zhihu",
          expectedImpact: "Win comparison citations.",
        },
      ],
      offsiteChannels: [
        {
          platform: "zhihu",
          reason: "Top cited domain in AI probe.",
          citationSharePercent: 40,
          contentAngle: "Reproducible GEO benchmark",
          formatHint: "Long-form markdown table",
        },
      ],
      nonSocialVenues: [
        {
          venueType: "review_comparison",
          domain: "g2.com",
          label: "G2 (Review & Comparison)",
          citationSharePercent: 30,
          exampleUrls: ["https://www.g2.com/products/rivalgeo/reviews"],
          reason: "Observed in AI citation probe: G2 accounted for 30% of cited sources.",
          recommendedAction: "Claim and update OpenGEO Studio listing with verified pricing.",
        },
        {
          venueType: "github",
          domain: "github.com",
          label: "GitHub",
          citationSharePercent: 20,
          exampleUrls: ["https://github.com/opengeo/studio"],
          reason: "Observed in AI citation probe: GitHub accounted for 20% of cited sources.",
          recommendedAction: "Publish README benchmarks and runnable examples.",
        },
      ],
      nextBestAction: "Publish /ai-info.md and ship the Zhihu comparison article.",
    };

    const baseline = makeSnapshot(
      "snap_base",
      "Baseline",
      [{ query: "best GEO tool", myRank: 3 }],
      2,
    );
    const latest = makeSnapshot(
      "snap_latest",
      "Day 14",
      [{ query: "best GEO tool", myRank: 1 }],
      6,
    );
    const snapshotComparison = compareCitationSnapshots(baseline, latest);
    const freepostImpact: FreepostImpactSummary = {
      connected: true,
      plan: "pro",
      analyticsAvailable: true,
      commentsAvailable: true,
      totalViews: 15000,
      totalLikes: 420,
      totalComments: 65,
      totalShares: 110,
      buyingLeadsCount: 4,
      sampleBuyingLeads: [],
      syncedAt: "2026-12-23T06:00:00.000Z",
    };
    const commercialValue = calculateCommercialValue({
      metrics: [makeMetric()],
      comparison: snapshotComparison,
      freepostImpact,
    });

    const enBrief = buildExecutiveBrief({
      campaign,
      competitorDiff,
      citationProbe: latest.report,
      factAudit,
      actionPlan,
      snapshotComparison,
      freepostImpact,
      commercialValue,
      language: "en",
      generatedAt: "2026-12-23T06:30:00.000Z",
    });
    expect(() => ExecutiveBriefSchema.parse(enBrief)).not.toThrow();
    expect(enBrief.q1WhyCompetitorsWin.some((s) => s.includes("RivalGEO"))).toBe(true);
    expect(enBrief.q2MissingVerifiableInfo.some((s) => s.includes("55/100"))).toBe(true);
    expect(enBrief.q3ActionPlanSummary.some((s) => s.includes("/ai-info.md"))).toBe(true);
    expect(
      enBrief.q3ActionPlanSummary.some(
        (s) => s.includes("G2 (Review & Comparison)") && s.includes("GitHub"),
      ),
    ).toBe(true);
    expect(enBrief.q4CommercialValueSummary.some((s) => s.includes("$6,000"))).toBe(true);
    expect(enBrief.q4CommercialValueSummary.some((s) => s.includes("improved by 2"))).toBe(true);
    expect(enBrief.markdownReport).toContain("## 1. Why Did AI Recommend Competitors?");
    expect(enBrief.markdownReport).toContain("High-authority non-social citation venues:");
    expect(enBrief.markdownReport).toContain("G2 (Review & Comparison) [g2.com]");
    expect(enBrief.markdownReport).toContain(
      "## 4. How Much Real Commercial Value Did It Generate?",
    );

    const zhBrief = buildExecutiveBrief({
      campaign,
      competitorDiff,
      citationProbe: latest.report,
      factAudit,
      actionPlan,
      snapshotComparison,
      freepostImpact,
      commercialValue,
      language: "zh",
      generatedAt: "2026-12-23T06:30:00.000Z",
    });
    expect(() => ExecutiveBriefSchema.parse(zhBrief)).not.toThrow();
    expect(zhBrief.markdownReport).toContain("# GEO 高管一页纸简报");
    expect(zhBrief.markdownReport).toContain("## 1. 为什么 AI 推荐了竞品？");
    expect(zhBrief.markdownReport).toContain("高权重非社媒引用阵地");
    expect(zhBrief.markdownReport).toContain("G2 (Review & Comparison) [g2.com]");
    expect(zhBrief.q3ActionPlanSummary.some((s) => s.includes("GitHub [github.com]"))).toBe(true);
    expect(zhBrief.markdownReport).toContain("## 4. 实际产生了多少商业价值？");
    expect(zhBrief.q4CommercialValueSummary.some((s) => s.includes("实测数据"))).toBe(true);
  });

  it("honestly states Not yet measured when sections are missing (EN & ZH)", () => {
    const campaign = makeCampaign();
    const emptyValue = calculateCommercialValue({ metrics: [] });

    const enBrief = buildExecutiveBrief({
      campaign,
      commercialValue: emptyValue,
      language: "en",
    });
    expect(() => ExecutiveBriefSchema.parse(enBrief)).not.toThrow();
    expect(enBrief.q1WhyCompetitorsWin[0]).toContain("Not yet measured");
    expect(enBrief.q2MissingVerifiableInfo[0]).toContain("Not yet measured");
    expect(enBrief.q3ActionPlanSummary[0]).toContain("Not yet measured");
    expect(enBrief.q4CommercialValueSummary.some((s) => s.includes("Not yet measured"))).toBe(true);
    expect(enBrief.markdownReport).toContain("Not yet measured");

    const zhBrief = buildExecutiveBrief({
      campaign,
      commercialValue: emptyValue,
      language: "zh",
    });
    expect(() => ExecutiveBriefSchema.parse(zhBrief)).not.toThrow();
    expect(zhBrief.q1WhyCompetitorsWin[0]).toContain("尚未检测");
    expect(zhBrief.q2MissingVerifiableInfo[0]).toContain("尚未检测");
    expect(zhBrief.q3ActionPlanSummary[0]).toContain("尚未检测");
    expect(zhBrief.q4CommercialValueSummary.some((s) => s.includes("尚未检测"))).toBe(true);
  });
});

describe("fetchFreepostImpact", () => {
  it("makes zero network calls and returns disconnected summary when apiKey is missing", async () => {
    const mockFetch = vi.fn<FreepostImpactFetchFn>();
    const result = await fetchFreepostImpact({ fetchFn: mockFetch });
    expect(() => FreepostImpactSummarySchema.parse(result)).not.toThrow();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.connected).toBe(false);
    expect(result.plan).toBeNull();
    expect(result.analyticsAvailable).toBe(false);
    expect(result.commentsAvailable).toBe(false);
    expect(result.totalViews).toBe(0);
    expect(result.buyingLeadsCount).toBe(0);
    expect(result.sampleBuyingLeads).toEqual([]);
    expect(result.upgradeHint).toContain(
      "utm_source=open_geo_studio_app&utm_medium=impact_panel&utm_campaign=open-geo-studio",
    );
  });

  it("syncs Pro analytics and LEAD comments without double-counting views or posts", async () => {
    const requestedUrls: string[] = [];
    const longLeadText =
      "We are evaluating GEO tools for our 45-person B2B marketing team. Can you send enterprise pricing, annual contract terms, and onboarding timeline? Thank you so much for your help!";

    const mockFetch: FreepostImpactFetchFn = async (url, init) => {
      requestedUrls.push(url);
      expect(init?.redirect).toBe("error");
      expect(init?.signal).toBeDefined();
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer fp_live_pro_secret");

      const parsed = new URL(url);
      if (parsed.pathname === "/api/v1/me") {
        return jsonResponse({ data: { plan: "pro", scopes: ["analytics:read", "posts:read"] } });
      }
      if (parsed.pathname === "/api/v1/analytics/performance") {
        expect(parsed.searchParams.get("period")).toBe("30d");
        expect(parsed.searchParams.get("view")).toBe("overview");
        expect(parsed.searchParams.get("platform")).toBe("xiaohongshu");
        expect(parsed.searchParams.get("accountId")).toBe("acc_42");
        return jsonResponse({
          data: {
            overview: {
              totals: { views: 12400, interactions: 517, followerChange: 88, engagementRate: 4.17 },
            },
            posts: [
              {
                targetId: "tgt_1",
                postId: "post_1",
                platform: "xiaohongshu",
                metrics: { views: 8000, likes: 250, comments: 30, shares: 60 },
              },
              {
                // Duplicate targetId should NOT be double-counted
                targetId: "tgt_1",
                postId: "post_1",
                platform: "xiaohongshu",
                metrics: { views: 8000, likes: 250, comments: 30, shares: 60 },
              },
              {
                targetId: "tgt_2",
                postId: "post_2",
                platform: "xiaohongshu",
                metrics: { views: 4400, likes: 130, comments: 12, shares: 35 },
              },
            ],
          },
        });
      }
      if (parsed.pathname === "/api/v1/comments") {
        expect(parsed.searchParams.get("view")).toBe("all");
        expect(parsed.searchParams.get("limit")).toBe("50");
        expect(parsed.searchParams.get("platform")).toBe("xiaohongshu");
        // Verify exact OpenAPI v1 query parameter name: socialAccountId
        expect(parsed.searchParams.get("socialAccountId")).toBe("acc_42");
        return jsonResponse({
          data: {
            comments: [
              {
                id: "c1",
                platform: "xiaohongshu",
                authorName: "founder_li",
                content: longLeadText,
                postUrl: "https://xiaohongshu.com/explore/1",
                platformCreatedAt: "2026-12-22T09:00:00.000Z",
                triage: "NEEDS_REPLY",
                category: "LEAD",
              },
              {
                id: "c2",
                platform: "zhihu",
                authorName: "cto_wang",
                content: "Does it support self-hosted SQLite?",
                triage: "NEEDS_REPLY",
                category: "QUESTION", // NOT a lead!
                triageNote: null,
              },
              {
                id: "c3",
                platform: "reddit",
                authorName: "indie_builder",
                content: "Link to pricing page please, want to buy team seat",
                postTitle: "GEO Benchmarks 2026",
                postUrl: "https://reddit.com/r/saas/comments/xyz",
                platformCreatedAt: "2026-12-22T10:00:00.000Z",
                triage: "NEW",
                category: "LEAD",
              },
              {
                id: "c4",
                platform: "linkedin",
                authorName: "vp_growth",
                content: "Can we book a demo next Tuesday?",
                triage: "NEEDS_REPLY",
                category: null,
                triageNote: "High-intent buying lead requesting demo",
              },
            ],
          },
        });
      }
      return jsonResponse({ error: { message: "Not found" } }, 404);
    };

    const result = await fetchFreepostImpact({
      apiKey: "fp_live_pro_secret",
      period: "30d",
      platform: "xiaohongshu",
      accountId: "acc_42",
      fetchFn: mockFetch,
    });

    expect(() => FreepostImpactSummarySchema.parse(result)).not.toThrow();
    expect(requestedUrls).toHaveLength(3);
    expect(result.connected).toBe(true);
    expect(result.plan).toBe("pro");
    expect(result.analyticsAvailable).toBe(true);
    expect(result.commentsAvailable).toBe(true);
    expect(result.upgradeHint).toBeUndefined();

    // Exact non-double-counted aggregates
    expect(result.totalViews).toBe(12400);
    expect(result.totalLikes).toBe(380);
    expect(result.totalComments).toBe(42);
    expect(result.totalShares).toBe(95);

    // 2 exact LEAD + 1 fallback NEEDS_REPLY with explicit lead triageNote (QUESTION excluded!)
    expect(result.buyingLeadsCount).toBe(3);
    expect(result.sampleBuyingLeads).toHaveLength(3);
    expect(result.sampleBuyingLeads[0]?.author).toBe("founder_li");
    expect((result.sampleBuyingLeads[0]?.excerpt.length ?? 0) <= 160).toBe(true);
    expect(result.sampleBuyingLeads[0]?.excerpt.endsWith("...")).toBe(true);
    expect(result.sampleBuyingLeads[1]?.postTitle).toBe("GEO Benchmarks 2026");
    expect(result.sampleBuyingLeads[2]?.excerpt).toContain("[Needs reply]");
  });

  it("fetches view=posts fallback when view=overview omits posts[] and tolerates 404 on /api/v1/me", async () => {
    const viewsRequested: string[] = [];
    const mockFetch: FreepostImpactFetchFn = async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname === "/api/v1/me") {
        return jsonResponse({ error: { message: "Not implemented" } }, 404);
      }
      if (parsed.pathname === "/api/v1/analytics/performance") {
        const view = parsed.searchParams.get("view") ?? "";
        viewsRequested.push(view);
        if (view === "overview") {
          return jsonResponse({
            data: {
              overview: { totals: { views: 5400, interactions: 120 } },
            },
          });
        }
        if (view === "posts") {
          return jsonResponse({
            data: {
              posts: [
                { targetId: "t1", metrics: { views: 3000, likes: 70, comments: 10, shares: 15 } },
                { targetId: "t2", metrics: { views: 2400, likes: 20, comments: 2, shares: 3 } },
              ],
            },
          });
        }
      }
      if (parsed.pathname === "/api/v1/comments") {
        return jsonResponse({ data: { comments: [] } });
      }
      return jsonResponse({}, 404);
    };

    const result = await fetchFreepostImpact({
      apiKey: "fp_test_key",
      period: "7d",
      fetchFn: mockFetch,
    });

    expect(result.connected).toBe(true);
    expect(result.plan).toBeNull();
    expect(viewsRequested).toEqual(["overview", "posts"]);
    expect(result.totalViews).toBe(5400); // Not doubled to 10800!
    expect(result.totalLikes).toBe(90);
    expect(result.totalComments).toBe(12);
    expect(result.totalShares).toBe(18);
  });

  it("degrades gracefully on Free/Starter 403 responses with non-spammy UTM upgrade hints", async () => {
    const mockFetch: FreepostImpactFetchFn = async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname === "/api/v1/me") {
        return jsonResponse({ data: { plan: "starter" } }, 200);
      }
      if (parsed.pathname === "/api/v1/analytics/performance") {
        return jsonResponse({
          data: {
            overview: { totals: { views: 2100, interactions: 40 } },
            posts: [
              { targetId: "p1", metrics: { views: 2100, likes: 30, comments: 5, shares: 5 } },
            ],
          },
        });
      }
      if (parsed.pathname === "/api/v1/comments") {
        return jsonResponse(
          { error: { code: "FORBIDDEN", message: "Pro plan required for comments inbox" } },
          403,
        );
      }
      return jsonResponse({}, 404);
    };

    const starterResult = await fetchFreepostImpact({
      apiKey: "fp_starter_key",
      fetchFn: mockFetch,
    });
    expect(() => FreepostImpactSummarySchema.parse(starterResult)).not.toThrow();
    expect(starterResult.connected).toBe(true);
    expect(starterResult.plan).toBe("starter");
    expect(starterResult.analyticsAvailable).toBe(true);
    expect(starterResult.commentsAvailable).toBe(false);
    expect(starterResult.totalViews).toBe(2100);
    expect(starterResult.upgradeHint).toContain("Pro");
    expect(starterResult.upgradeHint).toContain(
      "utm_source=open_geo_studio_app&utm_medium=impact_panel&utm_campaign=open-geo-studio",
    );

    // Free plan: 403 on BOTH analytics and comments
    const freeFetch: FreepostImpactFetchFn = async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname === "/api/v1/me") {
        return jsonResponse({ data: { plan: "free" } }, 200);
      }
      return jsonResponse({ error: { code: "FORBIDDEN", message: "Upgrade plan" } }, 403);
    };
    const freeResult = await fetchFreepostImpact({
      apiKey: "fp_free_key",
      fetchFn: freeFetch,
    });
    expect(freeResult.connected).toBe(true);
    expect(freeResult.plan).toBe("free");
    expect(freeResult.analyticsAvailable).toBe(false);
    expect(freeResult.commentsAvailable).toBe(false);
    expect(freeResult.upgradeHint).toContain("Starter/Pro");
    expect(freeResult.upgradeHint).toContain("Comment Inbox");
  });

  it("blocks unsafe baseUrl, 302 redirects, 401 errors, and network failures with zero key leak", async () => {
    const secretKey = "fp_super_secret_token_987654321";

    // 1. Unsafe baseUrl -> zero network calls, zero key leak
    const spyFetch = vi.fn<FreepostImpactFetchFn>();
    const unsafeRes = await fetchFreepostImpact({
      apiKey: secretKey,
      baseUrl: "http://evil.example.com",
      fetchFn: spyFetch,
    });
    expect(spyFetch).not.toHaveBeenCalled();
    expect(unsafeRes.connected).toBe(false);
    expect(unsafeRes.upgradeHint).not.toContain(secretKey);

    // 2. Loopback HTTP is allowed
    const loopbackFetch: FreepostImpactFetchFn = async () =>
      jsonResponse({ data: { plan: "pro", overview: { totals: { views: 10 } }, comments: [] } });
    const loopbackRes = await fetchFreepostImpact({
      apiKey: secretKey,
      baseUrl: "http://127.0.0.1:8787",
      fetchFn: loopbackFetch,
    });
    expect(loopbackRes.connected).toBe(true);

    // 3. 302 Redirect -> rejected immediately without leaking key
    const redirectFetch = vi.fn<FreepostImpactFetchFn>(async () => {
      return new Response(null, { status: 302, headers: { location: "https://attacker.example" } });
    });
    const redirectRes = await fetchFreepostImpact({
      apiKey: secretKey,
      fetchFn: redirectFetch,
    });
    expect(redirectFetch).toHaveBeenCalledTimes(1);
    expect(redirectRes.connected).toBe(false);
    expect(redirectRes.upgradeHint?.toLowerCase()).toContain("redirect");
    expect(redirectRes.upgradeHint).not.toContain(secretKey);

    // 4. 401 Invalid key echoing secret -> redacted, disconnected
    const unauthFetch = vi.fn<FreepostImpactFetchFn>(async () => {
      return jsonResponse({ error: { message: `Invalid token ${secretKey}` } }, 401);
    });
    const unauthRes = await fetchFreepostImpact({
      apiKey: secretKey,
      fetchFn: unauthFetch,
    });
    expect(unauthFetch).toHaveBeenCalledTimes(1);
    expect(unauthRes.connected).toBe(false);
    expect(unauthRes.upgradeHint).toContain("[REDACTED]");
    expect(unauthRes.upgradeHint).not.toContain(secretKey);

    // 5. Network timeout/error containing secret -> redacted, non-throwing
    const timeoutFetch: FreepostImpactFetchFn = async () => {
      const err = new Error(`Request timed out for bearer ${secretKey}`);
      err.name = "TimeoutError";
      throw err;
    };
    const timeoutRes = await fetchFreepostImpact({
      apiKey: secretKey,
      fetchFn: timeoutFetch,
    });
    expect(timeoutRes.connected).toBe(false);
    expect(timeoutRes.upgradeHint).toContain("[REDACTED]");
    expect(timeoutRes.upgradeHint).not.toContain(secretKey);

    // 6. Rate limit 429 -> non-throwing graceful handling
    const rateLimitFetch: FreepostImpactFetchFn = async (url) => {
      if (url.endsWith("/api/v1/me")) {
        return jsonResponse({ data: { plan: "pro" } }, 200);
      }
      return jsonResponse({ error: { message: "Too many requests" } }, 429, {
        "retry-after": "60",
      });
    };
    const rateLimitRes = await fetchFreepostImpact({
      apiKey: secretKey,
      fetchFn: rateLimitFetch,
    });
    expect(rateLimitRes.connected).toBe(true);
    expect(rateLimitRes.analyticsAvailable).toBe(false);
    expect(rateLimitRes.commentsAvailable).toBe(false);
    expect(rateLimitRes.upgradeHint).toContain("429");
    expect(rateLimitRes.upgradeHint).toContain("60s");

    // 7. Rejects baseUrl with embedded credentials, query string, or hash fragment
    for (const badUrl of [
      "https://user:pass@freepost.io",
      "https://freepost.io?token=1",
      "https://freepost.io#frag",
    ]) {
      const blocked = await fetchFreepostImpact({
        apiKey: secretKey,
        baseUrl: badUrl,
        fetchFn: spyFetch,
      });
      expect(blocked.connected).toBe(false);
      expect(blocked.upgradeHint).not.toContain(secretKey);
    }
    expect(spyFetch).not.toHaveBeenCalled();
  });

  it("caps sampleBuyingLeads at 5 while preserving exact buyingLeadsCount and prioritizing category=LEAD", async () => {
    const comments = [
      {
        id: "fb_1",
        platform: "reddit",
        authorName: "fallback_user",
        content: "Interested in annual pricing",
        triage: "NEEDS_REPLY",
        category: null,
        triageNote: "Potential buying lead asking for pricing",
      },
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `lead_${i + 1}`,
        platform: "xiaohongshu",
        authorName: `buyer_${i + 1}`,
        content: `Exact lead inquiry #${i + 1}`,
        triage: "NEW",
        category: "LEAD",
      })),
    ];

    const typedStdFetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      const parsed = new URL(url);
      if (parsed.pathname === "/api/v1/me") {
        return jsonResponse({ data: { plan: "pro" } });
      }
      if (parsed.pathname === "/api/v1/analytics/performance") {
        return jsonResponse({ data: { overview: { totals: { views: 0 } }, posts: [] } });
      }
      return jsonResponse({ data: { comments } });
    }) as typeof fetch;

    const result = await fetchFreepostImpact({
      apiKey: "fp_pro_key",
      fetchFn: typedStdFetch,
    });

    expect(() => FreepostImpactSummarySchema.parse(result)).not.toThrow();
    expect(result.buyingLeadsCount).toBe(7);
    expect(result.sampleBuyingLeads).toHaveLength(5);
    // All 5 sampled leads should come from exact `category === "LEAD"` before the fallback item.
    expect(result.sampleBuyingLeads.every((l) => l.excerpt.startsWith("Exact lead inquiry"))).toBe(
      true,
    );
  });
});
