import {
  type CitationProbeReport,
  type CitationSnapshot,
  type CommercialValueSummary,
  CommercialValueSummarySchema,
  type CompetitorDiffReport,
  type ExecutiveBrief,
  ExecutiveBriefSchema,
  type FreepostImpactSummary,
  type GeoActionPlan,
  type GeoCampaign,
  type ImpactMetricRecord,
  type QueryTransition,
  type QueryTransitionStatus,
  type SnapshotComparison,
  SnapshotComparisonSchema,
  type VerifiableFactAudit,
} from "../../shared/index.js";

export const DEFAULT_ASSUMED_CPC_USD = 2.5;

export const GEO_ATTRIBUTION_CHANNELS = [
  "zhihu",
  "reddit",
  "xiaohongshu",
  "twitter",
  "linkedin",
  "douyin",
] as const;

export type GeoAttributionChannel = (typeof GEO_ATTRIBUTION_CHANNELS)[number];

const CHANNEL_LABELS: Record<GeoAttributionChannel, string> = {
  zhihu: "Zhihu (知乎)",
  reddit: "Reddit",
  xiaohongshu: "Xiaohongshu (小红书)",
  twitter: "X / Twitter",
  linkedin: "LinkedIn",
  douyin: "Douyin (抖音)",
};

export const AI_REFERRAL_DOMAINS = [
  "chatgpt.com",
  "chat.openai.com",
  "perplexity.ai",
  "claude.ai",
  "gemini.google.com",
  "chat.deepseek.com",
  "doubao.com",
  "kimi.moonshot.cn",
  "tongyi.aliyun.com",
  "yuanbao.tencent.com",
] as const;

export const AI_REFERRAL_REGEX_PATTERN =
  "chatgpt\\.com|chat\\.openai\\.com|perplexity\\.ai|claude\\.ai|gemini\\.google\\.com|chat\\.deepseek\\.com|doubao\\.com|kimi\\.moonshot\\.cn|tongyi\\.aliyun\\.com|yuanbao\\.tencent\\.com";

export interface CalculateCommercialValueOptions {
  metrics: readonly ImpactMetricRecord[];
  comparison?: SnapshotComparison | null;
  freepostImpact?: FreepostImpactSummary | null;
  defaultAcvUsd?: number | null;
  assumedCpcUsd?: number | null;
}

export type GeoAttributionCampaignInput = Pick<GeoCampaign, "name" | "myUrl"> &
  Partial<Pick<GeoCampaign, "id" | "myBrandName" | "language">>;

export interface GeoUtmLink {
  platform: GeoAttributionChannel;
  label: string;
  url: string;
  utmSource: GeoAttributionChannel;
  utmMedium: "geo_citation";
  utmCampaign: string;
}

export interface GeoAttributionKit {
  campaignName: string;
  campaignSlug: string;
  targetUrl: string;
  utmLinks: GeoUtmLink[];
  aiReferralRegex: string;
  aiReferralDomains: readonly string[];
  snippets: {
    ga4: {
      title: string;
      channelName: string;
      regex: string;
      instructions: string;
      snippet: string;
    };
    plausible: {
      title: string;
      instructions: string;
      snippet: string;
    };
    umami: {
      title: string;
      instructions: string;
      snippet: string;
    };
  };
}

export interface BuildExecutiveBriefOptions {
  campaign: Pick<GeoCampaign, "name" | "myBrandName" | "myUrl"> &
    Partial<
      Pick<GeoCampaign, "id" | "competitors" | "trackedQueries" | "language" | "defaultAcvUsd">
    >;
  competitorDiff?: CompetitorDiffReport | null;
  citationProbe?: CitationProbeReport | null;
  factAudit?: VerifiableFactAudit | null;
  actionPlan?: GeoActionPlan | null;
  snapshotComparison?: SnapshotComparison | null;
  freepostImpact?: FreepostImpactSummary | null;
  commercialValue?: CommercialValueSummary | null;
  language?: "en" | "zh";
  generatedAt?: string;
}

function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function formatUsd(amount: number): string {
  return `$${amount.toLocaleString("en-US", {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSignedDelta(value: number, suffix = ""): string {
  const rounded = roundTo(value, 2);
  if (rounded > 0) {
    return `+${rounded}${suffix}`;
  }
  return `${rounded}${suffix}`;
}

function normalizeQueryKey(query: string): string {
  return query.trim().toLowerCase();
}

function classifyQueryTransition(
  beforeRank: number | null,
  afterRank: number | null,
): QueryTransitionStatus {
  if (beforeRank === null && afterRank !== null) {
    return "new_mention";
  }
  if (beforeRank !== null && afterRank === null) {
    return "dropped";
  }
  if (beforeRank === null || afterRank === null) {
    return "unchanged";
  }
  // Both non-null: lower rank number means higher placement (#1 beats #3).
  if (afterRank < beforeRank) {
    return "improved";
  }
  if (afterRank > beforeRank) {
    return "dropped";
  }
  return "unchanged";
}

/**
 * Compares a baseline citation snapshot against a newer snapshot.
 *
 * Sign conventions (all deltas follow `latest - baseline`):
 * - `mentionRateDelta = latest.myMentionRate - baseline.myMentionRate` (positive = higher visibility)
 * - `avgRankDelta = latest.myAvgRank - baseline.myAvgRank` when both ranks exist, else `null`.
 *   Because rank #1 is best (lower number = better placement), a NEGATIVE `avgRankDelta`
 *   indicates rank improvement (e.g., `#2.0 -> #1.5` gives `-0.5`), while a POSITIVE delta
 *   indicates rank decline.
 * - `citedUrlDelta = latest.citedUrlCount - baseline.citedUrlCount` (positive = more cited URLs)
 */
export function compareCitationSnapshots(
  baseline: CitationSnapshot,
  latest: CitationSnapshot,
): SnapshotComparison {
  const mentionRateDelta = roundTo(latest.myMentionRate - baseline.myMentionRate, 2);
  const avgRankDelta =
    baseline.myAvgRank !== null && latest.myAvgRank !== null
      ? roundTo(latest.myAvgRank - baseline.myAvgRank, 2)
      : null;
  const citedUrlDelta = latest.citedUrlCount - baseline.citedUrlCount;

  const baselineByQuery = new Map<string, { display: string; rank: number | null }>();
  for (const row of baseline.report.queryResults) {
    const key = normalizeQueryKey(row.query);
    if (!baselineByQuery.has(key)) {
      baselineByQuery.set(key, {
        display: row.query,
        rank: row.myBrandMentioned ? row.myBrandRank : null,
      });
    }
  }

  const latestByQuery = new Map<string, { display: string; rank: number | null }>();
  for (const row of latest.report.queryResults) {
    const key = normalizeQueryKey(row.query);
    if (!latestByQuery.has(key)) {
      latestByQuery.set(key, {
        display: row.query,
        rank: row.myBrandMentioned ? row.myBrandRank : null,
      });
    }
  }

  const orderedKeys: string[] = [];
  const seenKeys = new Set<string>();
  for (const key of baselineByQuery.keys()) {
    seenKeys.add(key);
    orderedKeys.push(key);
  }
  for (const key of latestByQuery.keys()) {
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      orderedKeys.push(key);
    }
  }

  const queryTransitions: QueryTransition[] = orderedKeys.map((key) => {
    const beforeEntry = baselineByQuery.get(key);
    const afterEntry = latestByQuery.get(key);
    const beforeRank = beforeEntry?.rank ?? null;
    const afterRank = afterEntry?.rank ?? null;
    const query = afterEntry?.display ?? beforeEntry?.display ?? key;
    return {
      query,
      beforeRank,
      afterRank,
      status: classifyQueryTransition(beforeRank, afterRank),
    };
  });

  return SnapshotComparisonSchema.parse({
    baseline,
    latest,
    mentionRateDelta,
    avgRankDelta,
    citedUrlDelta,
    queryTransitions,
  });
}

function sortMetricsNewestFirst(metrics: readonly ImpactMetricRecord[]): ImpactMetricRecord[] {
  return [...metrics].sort((a, b) => {
    const endCmp = b.periodEnd.localeCompare(a.periodEnd);
    if (endCmp !== 0) {
      return endCmp;
    }
    const createdCmp = b.createdAt.localeCompare(a.createdAt);
    if (createdCmp !== 0) {
      return createdCmp;
    }
    return b.id.localeCompare(a.id);
  });
}

/**
 * Calculates campaign commercial value with strict financial separation:
 * - `measuredActuals` aggregates ONLY logged real metrics and verified Freepost counts.
 *   `netRoiPercent` is `null` unless `totalCostUsd > 0`; `cacUsd` is `null` unless `totalPaidConversions > 0`.
 * - `estimatedPipeline` is strictly separated from `measuredActuals`, NEVER fabricates conversion
 *   rates or ACVs, and explicitly documents all assumptions and missing inputs in `confidenceNote`.
 */
export function calculateCommercialValue(
  opts: CalculateCommercialValueOptions,
): CommercialValueSummary {
  let totalAiReferralVisits = 0;
  let totalSocialReferralVisits = 0;
  let totalSignups = 0;
  let totalPaidConversions = 0;
  let rawRevenueUsd = 0;
  let rawCostUsd = 0;

  for (const m of opts.metrics) {
    totalAiReferralVisits += m.aiReferralVisits;
    totalSocialReferralVisits += m.socialReferralVisits;
    totalSignups += m.signups;
    totalPaidConversions += m.paidConversions;
    rawRevenueUsd += m.actualRevenueUsd;
    rawCostUsd += m.campaignCostUsd;
  }

  const actualRevenueUsd = roundTo(rawRevenueUsd, 2);
  const totalCostUsd = roundTo(rawCostUsd, 2);

  const netRoiPercent =
    totalCostUsd > 0 ? roundTo(((actualRevenueUsd - totalCostUsd) / totalCostUsd) * 100, 2) : null;
  const cacUsd = totalPaidConversions > 0 ? roundTo(totalCostUsd / totalPaidConversions, 2) : null;
  const citationLiftPercent = opts.comparison ? roundTo(opts.comparison.mentionRateDelta, 2) : null;
  const freepostViews = opts.freepostImpact?.analyticsAvailable
    ? opts.freepostImpact.totalViews
    : 0;
  const freepostBuyingLeads = opts.freepostImpact?.commentsAvailable
    ? opts.freepostImpact.buyingLeadsCount
    : 0;

  // Resolve explicit ACV and lead-to-paid rate from most recent metric records (never fabricate defaults).
  const newestFirst = sortMetricsNewestFirst(opts.metrics);
  let metricAcvUsd: number | null = null;
  let effectiveLeadToPaidRate: number | null = null;

  for (const record of newestFirst) {
    if (
      metricAcvUsd === null &&
      typeof record.avgCustomerValueUsd === "number" &&
      Number.isFinite(record.avgCustomerValueUsd) &&
      record.avgCustomerValueUsd > 0
    ) {
      metricAcvUsd = record.avgCustomerValueUsd;
    }
    if (
      effectiveLeadToPaidRate === null &&
      typeof record.estimatedLeadToPaidRate === "number" &&
      Number.isFinite(record.estimatedLeadToPaidRate) &&
      record.estimatedLeadToPaidRate > 0 &&
      record.estimatedLeadToPaidRate <= 1
    ) {
      effectiveLeadToPaidRate = record.estimatedLeadToPaidRate;
    }
  }

  const fallbackAcvUsd =
    typeof opts.defaultAcvUsd === "number" &&
    Number.isFinite(opts.defaultAcvUsd) &&
    opts.defaultAcvUsd > 0
      ? opts.defaultAcvUsd
      : null;

  const effectiveAcvUsd = metricAcvUsd ?? fallbackAcvUsd;
  const acvSource =
    metricAcvUsd !== null ? "logged metric avgCustomerValueUsd" : "campaign defaultAcvUsd";

  const totalLeadPool = freepostBuyingLeads + totalSignups;
  const estimatedPipelineUsd =
    effectiveAcvUsd !== null && effectiveLeadToPaidRate !== null && totalLeadPool > 0
      ? roundTo(totalLeadPool * effectiveLeadToPaidRate * effectiveAcvUsd, 2)
      : null;

  const totalReferralVisits = totalAiReferralVisits + totalSocialReferralVisits;
  let effectiveCpcUsd: number | null;
  let cpcSource: string;
  if (opts.assumedCpcUsd === undefined || opts.assumedCpcUsd === null) {
    effectiveCpcUsd = DEFAULT_ASSUMED_CPC_USD;
    cpcSource = `default $${DEFAULT_ASSUMED_CPC_USD.toFixed(2)} CPC benchmark`;
  } else if (Number.isFinite(opts.assumedCpcUsd) && opts.assumedCpcUsd > 0) {
    effectiveCpcUsd = opts.assumedCpcUsd;
    cpcSource = "user-supplied assumedCpcUsd";
  } else {
    effectiveCpcUsd = null;
    cpcSource = "disabled";
  }

  const equivalentPaidMediaValueUsd =
    totalReferralVisits > 0 && effectiveCpcUsd !== null
      ? roundTo(totalReferralVisits * effectiveCpcUsd, 2)
      : null;

  const assumptions: string[] = [];
  if (
    estimatedPipelineUsd !== null &&
    effectiveAcvUsd !== null &&
    effectiveLeadToPaidRate !== null
  ) {
    assumptions.push(
      `Estimated pipeline = (${freepostBuyingLeads} Freepost buying leads + ${totalSignups} signups) × ${(effectiveLeadToPaidRate * 100).toFixed(1)}% logged lead-to-paid rate × ${formatUsd(effectiveAcvUsd)} ACV (${acvSource}).`,
    );
  }
  if (equivalentPaidMediaValueUsd !== null && effectiveCpcUsd !== null) {
    assumptions.push(
      `Equivalent paid media value = ${totalReferralVisits} measured referral visits (${totalAiReferralVisits} AI + ${totalSocialReferralVisits} social) × $${effectiveCpcUsd.toFixed(2)} assumed CPC (${cpcSource}).`,
    );
  }

  // Construct an explicit, auditable confidence note explaining actuals vs estimates and missing inputs.
  const confidenceParts: string[] = [];
  if (opts.metrics.length === 0) {
    confidenceParts.push(
      "No commercial metric periods have been recorded yet; measured actual revenue, visits, and costs are $0.",
    );
  } else if (actualRevenueUsd > 0 && totalCostUsd > 0) {
    confidenceParts.push(
      `Measured actuals reflect ${opts.metrics.length} logged period(s) (${formatUsd(actualRevenueUsd)} verified revenue on ${formatUsd(totalCostUsd)} cost) and are strictly separated from model estimates.`,
    );
  } else if (actualRevenueUsd > 0 && totalCostUsd === 0) {
    confidenceParts.push(
      `Verified actual revenue (${formatUsd(actualRevenueUsd)}) is logged across ${opts.metrics.length} period(s), but total campaign cost is $0 so Net ROI remains null until costs are recorded.`,
    );
  } else {
    confidenceParts.push(
      `${opts.metrics.length} metric period(s) logged with $0 recorded paid revenue so far.`,
    );
  }

  if (estimatedPipelineUsd !== null || equivalentPaidMediaValueUsd !== null) {
    confidenceParts.push(
      "Estimated pipeline and equivalent paid media value are assumption-based projections only — never booked or mixed into measured actual revenue.",
    );
  }

  const missingInputs: string[] = [];
  if (totalCostUsd === 0) {
    missingInputs.push("campaignCostUsd (required for exact Net ROI)");
  }
  if (totalPaidConversions === 0) {
    missingInputs.push("paidConversions (required for exact CAC)");
  }
  if (estimatedPipelineUsd === null) {
    if (effectiveAcvUsd === null) {
      missingInputs.push("avgCustomerValueUsd or campaign defaultAcvUsd (for pipeline estimate)");
    }
    if (effectiveLeadToPaidRate === null) {
      missingInputs.push("estimatedLeadToPaidRate (for pipeline estimate)");
    }
    if (totalLeadPool === 0) {
      missingInputs.push("signups or Freepost buying leads (for pipeline estimate)");
    }
  }
  if (!opts.comparison) {
    missingInputs.push("baseline & follow-up citation snapshots (for citation lift)");
  }

  if (missingInputs.length > 0) {
    confidenceParts.push(
      `Missing inputs to complete full attribution: ${missingInputs.join("; ")}.`,
    );
  }

  return CommercialValueSummarySchema.parse({
    measuredActuals: {
      totalAiReferralVisits,
      totalSocialReferralVisits,
      totalSignups,
      totalPaidConversions,
      actualRevenueUsd,
      totalCostUsd,
      netRoiPercent,
      cacUsd,
      citationLiftPercent,
      freepostViews,
      freepostBuyingLeads,
    },
    estimatedPipeline: {
      estimatedPipelineUsd,
      equivalentPaidMediaValueUsd,
      assumptions,
      confidenceNote: confidenceParts.join(" "),
    },
  });
}

export function slugifyCampaignName(name: string, fallbackId?: string): string {
  const asciiSlug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

  if (asciiSlug.length > 0) {
    return asciiSlug;
  }

  if (fallbackId) {
    const idSlug = fallbackId
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
    if (idSlug.length > 0) {
      return idSlug;
    }
  }

  return "geo-campaign";
}

/**
 * Generates standardized GEO citation UTM links for the top off-site citation channels
 * plus copy-pasteable AI-referral tracking regex and setup snippets for GA4, Plausible, and Umami.
 */
export function buildGeoAttributionKit(campaign: GeoAttributionCampaignInput): GeoAttributionKit {
  const campaignSlug = slugifyCampaignName(campaign.name, campaign.id);
  const parsedBase = new URL(campaign.myUrl);
  const targetUrl = parsedBase.toString();

  const utmLinks: GeoUtmLink[] = GEO_ATTRIBUTION_CHANNELS.map((platform) => {
    const url = new URL(targetUrl);
    url.searchParams.set("utm_source", platform);
    url.searchParams.set("utm_medium", "geo_citation");
    url.searchParams.set("utm_campaign", campaignSlug);
    return {
      platform,
      label: CHANNEL_LABELS[platform],
      url: url.toString(),
      utmSource: platform,
      utmMedium: "geo_citation",
      utmCampaign: campaignSlug,
    };
  });

  const ga4Regex = `(${AI_REFERRAL_REGEX_PATTERN})`;
  const ga4Snippet = [
    "GA4 Custom Channel Group: AI Search & Answer Engines",
    "Condition 1 (AI Referrals): Session source matches regex ->",
    ga4Regex,
    "",
    "GA4 Exploration Filter (Off-site GEO Citation Links):",
    "  Session manual medium   = geo_citation",
    `  Session manual campaign = ${campaignSlug}`,
  ].join("\n");

  const plausibleSnippet = [
    "<script>",
    `  (function () {`,
    `    var aiRefRe = new RegExp(${JSON.stringify(AI_REFERRAL_REGEX_PATTERN)}, "i");`,
    `    if (document.referrer && aiRefRe.test(document.referrer) && typeof window.plausible === "function") {`,
    `      try {`,
    `        var host = new URL(document.referrer).hostname;`,
    `        window.plausible("AI Referral", { props: { ai_source: host, campaign: ${JSON.stringify(campaignSlug)} } });`,
    `      } catch (_) {}`,
    `    }`,
    `  })();`,
    "</script>",
    `<!-- Plausible Dashboard Filter: utm_medium=geo_citation & utm_campaign=${campaignSlug} -->`,
  ].join("\n");

  const umamiSnippet = [
    "<script>",
    `  (function () {`,
    `    var aiRefRe = new RegExp(${JSON.stringify(AI_REFERRAL_REGEX_PATTERN)}, "i");`,
    `    if (document.referrer && aiRefRe.test(document.referrer) && window.umami && typeof window.umami.track === "function") {`,
    `      try {`,
    `        var host = new URL(document.referrer).hostname;`,
    `        window.umami.track("ai_referral", { ai_source: host, campaign: ${JSON.stringify(campaignSlug)} });`,
    `      } catch (_) {}`,
    `    }`,
    `  })();`,
    "</script>",
    `<!-- Umami Query Filter: utm_medium=geo_citation & utm_campaign=${campaignSlug} -->`,
  ].join("\n");

  return {
    campaignName: campaign.name,
    campaignSlug,
    targetUrl,
    utmLinks,
    aiReferralRegex: AI_REFERRAL_REGEX_PATTERN,
    aiReferralDomains: AI_REFERRAL_DOMAINS,
    snippets: {
      ga4: {
        title: "Google Analytics 4 (GA4) Custom Channel Group",
        channelName: "AI Search & Answer Engines",
        regex: ga4Regex,
        instructions:
          "Admin -> Data display -> Channel groups -> Create new channel -> Session source matches regex.",
        snippet: ga4Snippet,
      },
      plausible: {
        title: "Plausible Analytics Custom Event & UTM Filter",
        instructions:
          "Add the snippet after the Plausible script tag and register the 'AI Referral' custom goal in Site Settings -> Goals.",
        snippet: plausibleSnippet,
      },
      umami: {
        title: "Umami Analytics Custom Event & UTM Filter",
        instructions:
          "Add the snippet after the Umami tracking script; filter UTM traffic by utm_medium=geo_citation.",
        snippet: umamiSnippet,
      },
    },
  };
}

function buildQ1Bullets(opts: BuildExecutiveBriefOptions, isZh: boolean): string[] {
  const bullets: string[] = [];
  const { citationProbe, competitorDiff } = opts;

  if (citationProbe) {
    const modeLabel =
      citationProbe.probeMode === "web_search"
        ? isZh
          ? "实时联网搜索模式 (web_search)"
          : "live web search mode (web_search)"
        : isZh
          ? "模型内置知识模式 (knowledge_only，未触发实时检索)"
          : "model knowledge-only mode (knowledge_only, no live web search)";

    const myRankText =
      citationProbe.myAvgRank !== null
        ? `#${roundTo(citationProbe.myAvgRank, 2)}`
        : isZh
          ? "暂无排名"
          : "unranked";

    bullets.push(
      isZh
        ? `AI 引用探测（${citationProbe.provider}/${citationProbe.model}，${modeLabel}）：${citationProbe.myBrand.name} 在 ${citationProbe.totalQueries} 个问题中被提及 ${citationProbe.myMentionCount} 次（提及率 ${roundTo(citationProbe.myMentionRate, 1)}%，平均排名 ${myRankText}）。`
        : `AI Citation Probe (${citationProbe.provider}/${citationProbe.model}, ${modeLabel}): ${citationProbe.myBrand.name} was mentioned in ${citationProbe.myMentionCount}/${citationProbe.totalQueries} queries (${roundTo(citationProbe.myMentionRate, 1)}% mention rate, avg rank ${myRankText}).`,
    );

    const topCompetitorSov = [...citationProbe.shareOfVoice]
      .filter((entry) => !entry.isMyBrand && entry.mentions > 0)
      .sort((a, b) => b.mentionRate - a.mentionRate)[0];

    if (topCompetitorSov) {
      const compRankText =
        topCompetitorSov.avgRank !== null ? `#${roundTo(topCompetitorSov.avgRank, 2)}` : "N/A";
      bullets.push(
        isZh
          ? `主要领先竞品：${topCompetitorSov.brand} 提及率 ${roundTo(topCompetitorSov.mentionRate, 1)}%（${topCompetitorSov.mentions}/${citationProbe.totalQueries}，平均排名 ${compRankText}）。`
          : `Leading competitor in AI answers: ${topCompetitorSov.brand} achieved ${roundTo(topCompetitorSov.mentionRate, 1)}% mention rate (${topCompetitorSov.mentions}/${citationProbe.totalQueries}, avg rank ${compRankText}).`,
      );
    }

    for (const reason of citationProbe.competitorReasons.slice(0, 3)) {
      bullets.push(isZh ? `竞品被推荐原因：${reason}` : `Why AI recommends competitors: ${reason}`);
    }

    if (citationProbe.topCitedDomains.length > 0) {
      const topDomains = citationProbe.topCitedDomains
        .slice(0, 3)
        .map((d) => `${d.domain} (${d.count})`)
        .join(", ");
      bullets.push(
        isZh
          ? `AI 高频引用来源域名：${topDomains}。`
          : `Top domains cited by AI answers: ${topDomains}.`,
      );
    }
  }

  if (competitorDiff) {
    const bestCompetitor = [...competitorDiff.competitors].sort(
      (a, b) => b.factScore + b.geoScore - (a.factScore + a.geoScore),
    )[0];
    if (bestCompetitor) {
      bullets.push(
        isZh
          ? `站点结构与事实对比：我方（GEO ${competitorDiff.mySite.geoScore}/100，可验证事实 ${competitorDiff.mySite.factScore}/100）对比 ${bestCompetitor.name}（GEO ${bestCompetitor.geoScore}/100，可验证事实 ${bestCompetitor.factScore}/100）。`
          : `Site & fact benchmark: ${competitorDiff.mySite.name} (GEO ${competitorDiff.mySite.geoScore}/100, Facts ${competitorDiff.mySite.factScore}/100) vs. ${bestCompetitor.name} (GEO ${bestCompetitor.geoScore}/100, Facts ${bestCompetitor.factScore}/100).`,
      );
    }
    for (const adv of competitorDiff.advantages.slice(0, 3)) {
      bullets.push(
        isZh
          ? `竞品优势 [${adv.competitorName} / ${adv.category}]：${adv.whyCompetitorWins}（我方差距：${adv.myGap}）`
          : `Competitor advantage [${adv.competitorName} / ${adv.category}]: ${adv.whyCompetitorWins} (Our gap: ${adv.myGap})`,
      );
    }
  }

  if (bullets.length === 0) {
    bullets.push(
      isZh
        ? "尚未检测 — 请先运行「竞品差异诊断」（免 Key）或「AI 实时引用探测」以填充竞品被推荐原因。"
        : "Not yet measured — run Competitor Diff (zero-key) or Live AI Citation Probe to populate why AI recommends competitors.",
    );
  }

  return bullets;
}

function buildQ2Bullets(
  factAudit: VerifiableFactAudit | null | undefined,
  isZh: boolean,
): string[] {
  if (!factAudit) {
    return [
      isZh
        ? "尚未检测 — 请先运行「8 大可验证事实审计」以识别缺失的可验证产品事实并生成 /ai-info.md。"
        : "Not yet measured — run the 8-Category Verifiable Fact Audit to identify missing verifiable facts and generate /ai-info.md.",
    ];
  }

  const bullets: string[] = [
    isZh
      ? `可验证事实总分：${factAudit.overallScore}/100（扫描 ${factAudit.scannedUrls.length} 个页面：完整 ${factAudit.presentCount} 项、部分 ${factAudit.partialCount} 项、缺失 ${factAudit.missingCount} 项）。`
      : `Verifiable Fact Score: ${factAudit.overallScore}/100 across ${factAudit.scannedUrls.length} scanned URL(s) (${factAudit.presentCount} present, ${factAudit.partialCount} partial, ${factAudit.missingCount} missing).`,
  ];

  if (factAudit.criticalGaps.length > 0) {
    for (const gap of factAudit.criticalGaps.slice(0, 5)) {
      bullets.push(isZh ? `关键缺失：${gap}` : `Critical gap: ${gap}`);
    }
  } else {
    const missingOrPartial = factAudit.categories.filter((item) => item.status !== "present");
    for (const item of missingOrPartial.slice(0, 4)) {
      const detail = item.missingDetails[0] ?? item.status;
      bullets.push(
        isZh
          ? `待补全维度 [${item.category} · ${item.status}]：${detail}`
          : `Gap [${item.category} · ${item.status}]: ${detail}`,
      );
    }
  }

  if (factAudit.aiInfoMd.trim().length > 0) {
    bullets.push(
      isZh
        ? "已生成反幻觉事实模板 `/ai-info.md` 与 `Product JSON-LD`（请在发布前补填带占位符的真实数据）。"
        : "Anti-hallucination `/ai-info.md` and `Product JSON-LD` artifacts are ready for review and deployment.",
    );
  }

  return bullets;
}

function buildQ3Bullets(actionPlan: GeoActionPlan | null | undefined, isZh: boolean): string[] {
  if (!actionPlan) {
    return [
      isZh
        ? "尚未检测 — 请先运行「证据驱动 GEO 行动计划」以生成官网修改项、内容创作清单与站外分发渠道。"
        : "Not yet measured — run the Evidence-Driven GEO Action Plan to prioritize site modifications, new content, and off-site publishing channels.",
    ];
  }

  const bullets: string[] = [];

  if (actionPlan.nextBestAction.trim().length > 0) {
    bullets.push(
      isZh
        ? `最高优先级下一步：${actionPlan.nextBestAction}`
        : `Next best action: ${actionPlan.nextBestAction}`,
    );
  }

  if (actionPlan.modifySiteTasks.length > 0) {
    const topModify = actionPlan.modifySiteTasks
      .slice(0, 3)
      .map((t) => `[${t.priority}] ${t.title} (${t.targetPathOrPlatform})`)
      .join("; ");
    bullets.push(
      isZh
        ? `官网结构/事实修改（共 ${actionPlan.modifySiteTasks.length} 项）：${topModify}。`
        : `Site modifications (${actionPlan.modifySiteTasks.length} task(s)): ${topModify}.`,
    );
  }

  if (actionPlan.createContentTasks.length > 0) {
    const topCreate = actionPlan.createContentTasks
      .slice(0, 3)
      .map((t) => `[${t.priority}] ${t.title} -> ${t.targetPathOrPlatform}`)
      .join("; ");
    bullets.push(
      isZh
        ? `待创作高引用内容（共 ${actionPlan.createContentTasks.length} 项）：${topCreate}。`
        : `Content to create (${actionPlan.createContentTasks.length} task(s)): ${topCreate}.`,
    );
  }

  if (actionPlan.offsiteChannels.length > 0) {
    const topChannels = actionPlan.offsiteChannels
      .slice(0, 4)
      .map((c) =>
        c.citationSharePercent !== undefined
          ? `${c.platform} (${roundTo(c.citationSharePercent, 1)}% — ${c.contentAngle})`
          : `${c.platform} (${c.contentAngle})`,
      )
      .join("; ");
    bullets.push(
      isZh ? `优先站外分发渠道：${topChannels}。` : `Priority off-site channels: ${topChannels}.`,
    );
  }

  const nonSocialVenues = actionPlan.nonSocialVenues ?? [];
  if (nonSocialVenues.length > 0) {
    const topVenues = nonSocialVenues
      .slice(0, 4)
      .map((v) =>
        v.citationSharePercent !== undefined
          ? `${v.label} [${v.domain}] (${roundTo(v.citationSharePercent, 1)}% — ${v.recommendedAction})`
          : `${v.label} [${v.domain}] (${v.recommendedAction})`,
      )
      .join("; ");
    bullets.push(
      isZh
        ? `高权重非社媒引用阵地（评测/开源/媒体）：${topVenues}。`
        : `High-authority non-social citation venues: ${topVenues}.`,
    );
  }

  if (bullets.length === 0) {
    bullets.push(actionPlan.executiveSummary);
  }

  return bullets;
}

function buildQ4Bullets(opts: BuildExecutiveBriefOptions, isZh: boolean): string[] {
  const bullets: string[] = [];
  const { snapshotComparison, freepostImpact, commercialValue } = opts;

  if (snapshotComparison) {
    const newCount = snapshotComparison.queryTransitions.filter(
      (t) => t.status === "new_mention",
    ).length;
    const improvedCount = snapshotComparison.queryTransitions.filter(
      (t) => t.status === "improved",
    ).length;
    const droppedCount = snapshotComparison.queryTransitions.filter(
      (t) => t.status === "dropped",
    ).length;

    let rankNote: string;
    if (snapshotComparison.avgRankDelta === null) {
      rankNote = isZh ? "平均排名变化：暂无可比排名" : "avg rank delta: N/A";
    } else if (snapshotComparison.avgRankDelta < 0) {
      rankNote = isZh
        ? `平均排名提升 ${Math.abs(snapshotComparison.avgRankDelta)} 位（#${snapshotComparison.baseline.myAvgRank} -> #${snapshotComparison.latest.myAvgRank}）`
        : `avg rank improved by ${Math.abs(snapshotComparison.avgRankDelta)} (#${snapshotComparison.baseline.myAvgRank} -> #${snapshotComparison.latest.myAvgRank})`;
    } else if (snapshotComparison.avgRankDelta > 0) {
      rankNote = isZh
        ? `平均排名下降 ${snapshotComparison.avgRankDelta} 位（#${snapshotComparison.baseline.myAvgRank} -> #${snapshotComparison.latest.myAvgRank}）`
        : `avg rank declined by ${snapshotComparison.avgRankDelta} (#${snapshotComparison.baseline.myAvgRank} -> #${snapshotComparison.latest.myAvgRank})`;
    } else {
      rankNote = isZh ? "平均排名持平" : "avg rank unchanged";
    }

    bullets.push(
      isZh
        ? `前后引用快照对比（${snapshotComparison.baseline.label} -> ${snapshotComparison.latest.label}）：提及率 ${roundTo(snapshotComparison.baseline.myMentionRate, 1)}% -> ${roundTo(snapshotComparison.latest.myMentionRate, 1)}%（${formatSignedDelta(snapshotComparison.mentionRateDelta, "%")}），${rankNote}，引用 URL 变化 ${formatSignedDelta(snapshotComparison.citedUrlDelta)}（新增提及 ${newCount}，排名上升 ${improvedCount}，下降 ${droppedCount}）。`
        : `Citation snapshot lift (${snapshotComparison.baseline.label} -> ${snapshotComparison.latest.label}): mention rate ${roundTo(snapshotComparison.baseline.myMentionRate, 1)}% -> ${roundTo(snapshotComparison.latest.myMentionRate, 1)}% (${formatSignedDelta(snapshotComparison.mentionRateDelta, "%")}), ${rankNote}, cited URLs ${formatSignedDelta(snapshotComparison.citedUrlDelta)} (${newCount} new mention, ${improvedCount} improved, ${droppedCount} dropped).`,
    );
  } else {
    bullets.push(
      isZh
        ? "引用率提升：尚未检测 — 请保存至少两次「引用快照」（基线与复测）以量化优化前后变化。"
        : "Citation lift: Not yet measured — capture baseline and follow-up Citation Snapshots to measure before/after visibility lift.",
    );
  }

  if (commercialValue) {
    const actuals = commercialValue.measuredActuals;
    const hasLoggedMetrics =
      actuals.totalAiReferralVisits > 0 ||
      actuals.totalSocialReferralVisits > 0 ||
      actuals.totalSignups > 0 ||
      actuals.totalPaidConversions > 0 ||
      actuals.actualRevenueUsd > 0 ||
      actuals.totalCostUsd > 0;

    if (hasLoggedMetrics) {
      const roiStr =
        actuals.netRoiPercent !== null
          ? `${formatSignedDelta(actuals.netRoiPercent, "%")}`
          : isZh
            ? "未计算（尚未录入投放成本）"
            : "N/A (cost not logged)";
      const cacStr =
        actuals.cacUsd !== null
          ? formatUsd(actuals.cacUsd)
          : isZh
            ? "未计算（付费转化为 0）"
            : "N/A (0 paid conversions)";

      bullets.push(
        isZh
          ? `【实测数据】AI 引流访问 ${actuals.totalAiReferralVisits} 次，社交引流 ${actuals.totalSocialReferralVisits} 次，注册 ${actuals.totalSignups} 人，付费转化 ${actuals.totalPaidConversions} 单；实测收入 ${formatUsd(actuals.actualRevenueUsd)}，实测成本 ${formatUsd(actuals.totalCostUsd)}，净 ROI：${roiStr}，实测 CAC：${cacStr}。`
          : `[Measured Actuals] ${actuals.totalAiReferralVisits} AI referral visits, ${actuals.totalSocialReferralVisits} social referral visits, ${actuals.totalSignups} signups, ${actuals.totalPaidConversions} paid conversions; actual revenue ${formatUsd(actuals.actualRevenueUsd)} on ${formatUsd(actuals.totalCostUsd)} cost (Net ROI: ${roiStr}; CAC: ${cacStr}).`,
      );
    } else {
      bullets.push(
        isZh
          ? "【实测数据】尚未检测 — 请在「效果追踪」中录入 GA4/UTM 引流访问、注册、付费转化、实际收入与成本数据。"
          : "[Measured Actuals] Not yet measured — log GA4/UTM referral visits, signups, paid conversions, actual revenue, and campaign cost in Impact Tracker.",
      );
    }

    if (freepostImpact?.connected) {
      const analyticsPart = freepostImpact.analyticsAvailable
        ? isZh
          ? `跨平台浏览 ${freepostImpact.totalViews}、点赞 ${freepostImpact.totalLikes}、评论 ${freepostImpact.totalComments}、分享 ${freepostImpact.totalShares}`
          : `${freepostImpact.totalViews} views, ${freepostImpact.totalLikes} likes, ${freepostImpact.totalComments} comments, ${freepostImpact.totalShares} shares`
        : isZh
          ? "跨平台数据统计未开通（需 Starter/Pro + analytics:read）"
          : "cross-platform analytics unavailable on current plan/scope";

      const commentsPart = freepostImpact.commentsAvailable
        ? isZh
          ? `AI 识别高意向询价评论（LEAD）${freepostImpact.buyingLeadsCount} 条`
          : `${freepostImpact.buyingLeadsCount} AI-tagged buying lead comment(s)`
        : isZh
          ? "评论意向筛选未开通（需 Pro + posts:read）"
          : "comment inbox buying-lead triage unavailable on current plan/scope";

      bullets.push(
        isZh
          ? `【Freepost 实测分发】${analyticsPart}；${commentsPart}。`
          : `[Freepost Distribution] ${analyticsPart}; ${commentsPart}.`,
      );
    } else if (actuals.freepostViews > 0 || actuals.freepostBuyingLeads > 0) {
      bullets.push(
        isZh
          ? `【Freepost 实测分发】同步浏览量 ${actuals.freepostViews}，高意向询价评论 ${actuals.freepostBuyingLeads} 条。`
          : `[Freepost Distribution] ${actuals.freepostViews} synced views and ${actuals.freepostBuyingLeads} buying lead comment(s).`,
      );
    }

    const est = commercialValue.estimatedPipeline;
    if (est.estimatedPipelineUsd !== null || est.equivalentPaidMediaValueUsd !== null) {
      const parts: string[] = [];
      if (est.estimatedPipelineUsd !== null) {
        parts.push(
          isZh
            ? `预估商机管线 ${formatUsd(est.estimatedPipelineUsd)}`
            : `estimated pipeline ${formatUsd(est.estimatedPipelineUsd)}`,
        );
      }
      if (est.equivalentPaidMediaValueUsd !== null) {
        parts.push(
          isZh
            ? `等效付费媒体价值 ${formatUsd(est.equivalentPaidMediaValueUsd)}`
            : `equivalent paid media value ${formatUsd(est.equivalentPaidMediaValueUsd)}`,
        );
      }
      bullets.push(
        isZh
          ? `【模型预估 — 与实测收入严格分离】${parts.join("；")}。${est.assumptions.join(" ")}`
          : `[Model Estimates — Strictly Separate from Actuals] ${parts.join("; ")}. ${est.assumptions.join(" ")}`,
      );
    }

    bullets.push(
      isZh
        ? `数据口径与可信度说明：${est.confidenceNote}`
        : `Confidence & accounting note: ${est.confidenceNote}`,
    );
  } else {
    bullets.push(
      isZh
        ? "【实测数据】尚未检测 — 请先运行商业价值汇总并录入实际引流/收入/成本指标。"
        : "[Measured Actuals] Not yet measured — log commercial impact metrics to calculate verified ROI and CAC.",
    );
  }

  return bullets;
}

/**
 * Generates a structured 4-question founder/executive brief plus a crisp,
 * boardroom-ready 1-page Markdown report (English or Chinese).
 *
 * Honesty contract:
 * - Never fabricates numbers when inputs are absent.
 * - Explicitly labels missing sections as "Not yet measured — run X to populate".
 * - Strictly separates Measured Actuals from Model Estimates.
 */
export function buildExecutiveBrief(opts: BuildExecutiveBriefOptions): ExecutiveBrief {
  const generatedAt = opts.generatedAt ?? new Date().toISOString();
  const language: "en" | "zh" = opts.language ?? opts.campaign.language ?? "en";
  const isZh = language === "zh";

  const q1WhyCompetitorsWin = buildQ1Bullets(opts, isZh);
  const q2MissingVerifiableInfo = buildQ2Bullets(opts.factAudit, isZh);
  const q3ActionPlanSummary = buildQ3Bullets(opts.actionPlan, isZh);
  const q4CommercialValueSummary = buildQ4Bullets(opts, isZh);

  const notMeasured = isZh ? "尚未检测" : "Not yet measured";

  const mentionRateCell = opts.citationProbe
    ? `${roundTo(opts.citationProbe.myMentionRate, 1)}% (${opts.citationProbe.myMentionCount}/${opts.citationProbe.totalQueries})`
    : opts.snapshotComparison
      ? `${roundTo(opts.snapshotComparison.latest.myMentionRate, 1)}% (${formatSignedDelta(opts.snapshotComparison.mentionRateDelta, "%")})`
      : notMeasured;

  const factScoreCell = opts.factAudit ? `${opts.factAudit.overallScore}/100` : notMeasured;

  const actuals = opts.commercialValue?.measuredActuals;
  const est = opts.commercialValue?.estimatedPipeline;

  const actualRevCell =
    actuals &&
    (actuals.actualRevenueUsd > 0 || actuals.totalCostUsd > 0 || actuals.totalPaidConversions > 0)
      ? formatUsd(actuals.actualRevenueUsd)
      : notMeasured;
  const roiCell =
    actuals && actuals.netRoiPercent !== null
      ? formatSignedDelta(actuals.netRoiPercent, "%")
      : notMeasured;
  const pipelineCell =
    est && est.estimatedPipelineUsd !== null
      ? `${formatUsd(est.estimatedPipelineUsd)} (${isZh ? "预估" : "Est."})`
      : notMeasured;

  const lines: string[] = isZh
    ? [
        `# GEO 高管一页纸简报：${opts.campaign.name}`,
        "",
        `- **品牌**：${opts.campaign.myBrandName} (${opts.campaign.myUrl})`,
        `- **生成时间**：${generatedAt}`,
        "",
        "| 核心指标 | 当前实测 / 状态 |",
        "| --- | --- |",
        `| AI 引用提及率 | ${mentionRateCell} |`,
        `| 官网可验证事实得分 | ${factScoreCell} |`,
        `| 实测归因收入（Actual） | ${actualRevCell} |`,
        `| 实测净 ROI（Actual） | ${roiCell} |`,
        `| 预估商机管线（Estimate，独立口径） | ${pipelineCell} |`,
        "",
        "## 1. 为什么 AI 推荐了竞品？",
        ...q1WhyCompetitorsWin.map((item) => `- ${item}`),
        "",
        "## 2. 我们的产品缺失哪些可验证信息？",
        ...q2MissingVerifiableInfo.map((item) => `- ${item}`),
        "",
        "## 3. 应该修改、创作哪些内容，以及发布到哪里？",
        ...q3ActionPlanSummary.map((item) => `- ${item}`),
        "",
        "## 4. 实际产生了多少商业价值？（实测 vs. 预估严格分离）",
        ...q4CommercialValueSummary.map((item) => `- ${item}`),
      ]
    : [
        `# Executive GEO Brief: ${opts.campaign.name}`,
        "",
        `- **Brand**: ${opts.campaign.myBrandName} (${opts.campaign.myUrl})`,
        `- **Generated**: ${generatedAt}`,
        "",
        "| Key Metric | Current Measured Status |",
        "| --- | --- |",
        `| AI Citation Mention Rate | ${mentionRateCell} |`,
        `| Verifiable Fact Audit Score | ${factScoreCell} |`,
        `| Measured Actual Revenue | ${actualRevCell} |`,
        `| Measured Net ROI | ${roiCell} |`,
        `| Estimated Pipeline (Separate Model) | ${pipelineCell} |`,
        "",
        "## 1. Why Did AI Recommend Competitors?",
        ...q1WhyCompetitorsWin.map((item) => `- ${item}`),
        "",
        "## 2. What Verifiable Information Is Our Product Missing?",
        ...q2MissingVerifiableInfo.map((item) => `- ${item}`),
        "",
        "## 3. What Content Should We Modify or Create, and Where Should We Publish?",
        ...q3ActionPlanSummary.map((item) => `- ${item}`),
        "",
        "## 4. How Much Real Commercial Value Did It Generate? (Actuals vs. Estimates)",
        ...q4CommercialValueSummary.map((item) => `- ${item}`),
      ];

  return ExecutiveBriefSchema.parse({
    generatedAt,
    campaignName: opts.campaign.name,
    q1WhyCompetitorsWin,
    q2MissingVerifiableInfo,
    q3ActionPlanSummary,
    q4CommercialValueSummary,
    markdownReport: lines.join("\n"),
  });
}
