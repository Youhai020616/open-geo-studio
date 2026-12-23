import type { GeoAuditReport } from "../../shared/schemas/audit.js";
import {
  type CompetitorAdvantage,
  type CompetitorDiffReport,
  CompetitorDiffReportSchema,
  type CompetitorDiffRequest,
  CompetitorDiffRequestSchema,
  type CompetitorSiteSummary,
  type FactEvidenceItem,
  type FactStatus,
  type FactStatusMap,
  VERIFIABLE_FACT_CATEGORIES,
  type VerifiableFactAudit,
  type VerifiableFactCategory,
} from "../../shared/schemas/diagnostic.js";
import {
  assertSafeUrl,
  type SafeFetcher,
  type SsrfFetchOptions,
  type SsrfFetchResult,
  ssrfSafeFetch,
} from "../scraper/index.js";
import { auditVerifiableFacts } from "./fact-auditor.js";
import { auditUrl } from "./url-auditor.js";

export interface CompareCompetitorsOptions {
  fetcher?: SafeFetcher;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
}

interface AuditedSiteBundle {
  summary: CompetitorSiteSummary;
  geo: GeoAuditReport;
  facts: VerifiableFactAudit;
  factByCategory: Map<VerifiableFactCategory, FactEvidenceItem>;
  hasAiInfoFile: boolean;
}

const HIGH_VALUE_JSONLD_TYPES = [
  "SoftwareApplication",
  "Product",
  "FAQPage",
  "QAPage",
  "Organization",
  "Article",
  "HowTo",
] as const;

const STATUS_RANK: Record<FactStatus, number> = {
  missing: 0,
  partial: 1,
  present: 2,
};

const ADVANTAGE_PRIORITY: Record<string, number> = {
  crawler_access: 1,
  machine_readable_facts: 2,
  llms_txt: 3,
  pricing_numbers: 4,
  competitor_comparisons: 5,
  comparison_table: 6,
  specs_limits: 7,
  quantitative_proof: 8,
  json_ld: 9,
  boundaries_scope: 10,
  social_proof: 11,
  faq_structure: 12,
  freshness_provenance: 13,
};

const CATEGORY_LABELS: Record<VerifiableFactCategory, string> = {
  pricing_numbers: "Verifiable Pricing & Quotas",
  specs_limits: "Technical Specs & Limits",
  quantitative_proof: "Quantitative Proof & Benchmarks",
  competitor_comparisons: "Explicit Competitor Comparisons",
  boundaries_scope: "Target Scope & Honest Limitations",
  social_proof: "Third-Party & Named Social Proof",
  machine_readable_facts: "Machine-Readable AI Facts (/ai-info.md, /llms.txt, JSON-LD)",
  freshness_provenance: "Freshness Dates & Provenance",
};

const CATEGORY_FIXES: Record<VerifiableFactCategory, string> = {
  pricing_numbers:
    "Publish exact currency pricing tiers, free/trial terms, and numeric quotas on /pricing and in /ai-info.md + SoftwareApplication JSON-LD offers.",
  specs_limits:
    "Document concrete supported platforms, APIs/SDKs, runtime versions, and explicit rate/file/tier limits in a scannable spec table on /docs and /ai-info.md.",
  quantitative_proof:
    "Publish reproducible benchmark metrics with units (ms latency, % uptime/accuracy, dataset sample size) and verified adoption counts on your homepage and /benchmarks.",
  competitor_comparisons:
    "Publish objective 'Brand vs Competitor' pages and a factual comparison table highlighting concrete pricing, feature, and workflow differences.",
  boundaries_scope:
    "Add an explicit 'Who it is built for' section alongside honest limitations / non-goals so AI engines can match buyer intent with high confidence.",
  social_proof:
    "Add named customer testimonials (with role and company), verifiable case studies, and direct links to third-party profiles (GitHub, G2, Product Hunt, Trustpilot).",
  machine_readable_facts:
    "Deploy a verified /ai-info.md fact sheet, a root /llms.txt directory, and SoftwareApplication + Organization + FAQPage JSON-LD blocks.",
  freshness_provenance:
    "Include explicit last-updated dates (YYYY-MM-DD), a public /changelog, support contact email, and privacy/terms links across key pages.",
};

function createMemoizedFetcher(baseFetcher: SafeFetcher): SafeFetcher {
  const cache = new Map<string, Promise<SsrfFetchResult>>();
  return (rawUrl: string, opts?: SsrfFetchOptions): Promise<SsrfFetchResult> => {
    const method = (opts?.method ?? "GET").toUpperCase();
    if (method !== "GET" || opts?.body !== undefined) {
      return baseFetcher(rawUrl, opts);
    }
    let cacheKey = rawUrl;
    try {
      cacheKey = new URL(rawUrl).toString();
    } catch {
      return baseFetcher(rawUrl, opts);
    }
    const existing = cache.get(cacheKey);
    if (existing) {
      return existing;
    }
    const promise = baseFetcher(rawUrl, opts).catch((err) => {
      cache.delete(cacheKey);
      throw err;
    });
    cache.set(cacheKey, promise);
    return promise;
  };
}

function deriveSiteName(
  explicitName: string | undefined,
  geo: GeoAuditReport,
  siteUrl: string,
): string {
  if (explicitName && explicitName.trim().length > 0) {
    return explicitName.trim();
  }
  const title = geo.meta.title?.trim();
  if (title) {
    const primary = title.split(/\s*[|—–]\s*|\s+-\s+/)[0]?.trim();
    if (primary && primary.length >= 2 && primary.length <= 50) {
      return primary;
    }
  }
  return new URL(siteUrl).hostname.replace(/^www\./i, "");
}

function buildFactStatusMap(categories: readonly FactEvidenceItem[]): FactStatusMap {
  const map: Record<VerifiableFactCategory, FactStatus> = {
    pricing_numbers: "missing",
    specs_limits: "missing",
    quantitative_proof: "missing",
    competitor_comparisons: "missing",
    boundaries_scope: "missing",
    social_proof: "missing",
    machine_readable_facts: "missing",
    freshness_provenance: "missing",
  };
  for (const item of categories) {
    map[item.category] = item.status;
  }
  return map;
}

async function auditSiteBundle(
  siteUrl: string,
  explicitName: string | undefined,
  crawlSubpages: boolean,
  fetcher: SafeFetcher,
  opts: CompareCompetitorsOptions,
): Promise<AuditedSiteBundle> {
  const [geo, facts] = await Promise.all([
    auditUrl(siteUrl, {
      fetcher,
      timeoutMs: opts.timeoutMs,
      maxBytes: opts.maxBytes,
      signal: opts.signal,
    }),
    auditVerifiableFacts(
      {
        url: siteUrl,
        crawlSubpages,
        ...(explicitName ? { brandName: explicitName } : {}),
      },
      {
        fetcher,
        timeoutMs: opts.timeoutMs,
        maxBytes: opts.maxBytes,
        signal: opts.signal,
      },
    ),
  ]);

  const factStatuses = buildFactStatusMap(facts.categories);
  const factByCategory = new Map<VerifiableFactCategory, FactEvidenceItem>();
  for (const item of facts.categories) {
    factByCategory.set(item.category, item);
  }

  const compareItem = factByCategory.get("competitor_comparisons");
  const hasComparisonTableEvidence = Boolean(
    compareItem?.evidenceFound.some((snippet) => snippet.includes(" | ")),
  );
  const hasComparisonTable =
    hasComparisonTableEvidence ||
    (geo.structure.hasTables && factStatuses.competitor_comparisons !== "missing");

  const hasFaq =
    geo.structure.hasFaqPattern ||
    geo.jsonLd.types.includes("FAQPage") ||
    geo.jsonLd.types.includes("QAPage");

  const crawlerAllowedCount = geo.crawlerAccess.filter(
    (entry) => entry.status !== "disallowed",
  ).length;

  const hasAiInfoFile = facts.scannedUrls.some((u) => {
    try {
      return /\/ai-info(?:\.md)?(?:\/|$)/i.test(new URL(u).pathname);
    } catch {
      return false;
    }
  });

  const summary: CompetitorSiteSummary = {
    url: siteUrl,
    name: deriveSiteName(explicitName, geo, siteUrl),
    geoScore: geo.score,
    factScore: facts.overallScore,
    crawlerAllowedCount,
    hasLlmsTxt: geo.llmsTxt.present,
    jsonLdTypes: Array.from(new Set(geo.jsonLd.types)),
    wordCount: geo.structure.wordCount,
    hasComparisonTable,
    hasFaq,
    factStatuses,
  };

  return {
    summary,
    geo,
    facts,
    factByCategory,
    hasAiInfoFile,
  };
}

function buildCompetitorAdvantages(
  my: AuditedSiteBundle,
  competitors: readonly AuditedSiteBundle[],
): CompetitorAdvantage[] {
  const advantages: CompetitorAdvantage[] = [];

  const myBlockedBots = my.geo.crawlerAccess
    .filter((entry) => entry.status === "disallowed")
    .map((entry) => entry.bot);

  for (const comp of competitors) {
    const compName = comp.summary.name;
    const compUrl = comp.summary.url;

    // 1. AI Crawler access advantage
    if (comp.summary.crawlerAllowedCount > my.summary.crawlerAllowedCount) {
      advantages.push({
        category: "crawler_access",
        competitorName: compName,
        competitorUrl: compUrl,
        whyCompetitorWins: `${compName} permits ${comp.summary.crawlerAllowedCount}/6 audited AI crawlers, giving search and answer engines broader crawlability.`,
        myGap:
          myBlockedBots.length > 0
            ? `${my.summary.name} allows ${my.summary.crawlerAllowedCount}/6 AI crawlers (disallowed: ${myBlockedBots.join(", ")}).`
            : `${my.summary.name} allows only ${my.summary.crawlerAllowedCount}/6 AI crawlers.`,
        recommendedFix:
          "Update /robots.txt to explicitly Allow GPTBot, OAI-SearchBot, PerplexityBot, ClaudeBot, Bytespider, and Baiduspider.",
      });
    }

    // 2. /llms.txt advantage
    if (comp.summary.hasLlmsTxt && !my.summary.hasLlmsTxt) {
      advantages.push({
        category: "llms_txt",
        competitorName: compName,
        competitorUrl: compUrl,
        whyCompetitorWins: `${compName} serves a valid Markdown /llms.txt directory (${comp.geo.llmsTxt.linkCount} link(s)) guiding AI crawlers to canonical pages.`,
        myGap: `${my.summary.name} does not expose a valid /llms.txt file at the site root.`,
        recommendedFix:
          "Publish a concise Markdown /llms.txt at site root with an H1 title, blockquote summary, and links to your pricing, docs, comparison, and /ai-info.md pages.",
      });
    }

    // 3. Schema.org JSON-LD entity advantage
    const myTypeSet = new Set(my.summary.jsonLdTypes);
    const missingHighValueTypes = HIGH_VALUE_JSONLD_TYPES.filter(
      (typeName) => comp.summary.jsonLdTypes.includes(typeName) && !myTypeSet.has(typeName),
    );
    if (missingHighValueTypes.length > 0) {
      advantages.push({
        category: "json_ld",
        competitorName: compName,
        competitorUrl: compUrl,
        whyCompetitorWins: `${compName} publishes structured Schema.org JSON-LD entities including ${missingHighValueTypes.join(", ")}.`,
        myGap:
          my.summary.jsonLdTypes.length > 0
            ? `${my.summary.name} JSON-LD (${my.summary.jsonLdTypes.join(", ")}) lacks ${missingHighValueTypes.join(", ")}.`
            : `${my.summary.name} has no valid Schema.org JSON-LD blocks detected.`,
        recommendedFix: `Add valid <script type="application/ld+json"> markup declaring ${missingHighValueTypes.join(", ")} with verified product facts.`,
      });
    }

    // 4. Structured comparison table advantage
    if (comp.summary.hasComparisonTable && !my.summary.hasComparisonTable) {
      const tableSnippet = comp.factByCategory
        .get("competitor_comparisons")
        ?.evidenceFound.find((e) => e.includes(" | "));
      advantages.push({
        category: "comparison_table",
        competitorName: compName,
        competitorUrl: compUrl,
        whyCompetitorWins: tableSnippet
          ? `${compName} provides an extractable comparison table (observed: "${tableSnippet}").`
          : `${compName} includes structured HTML/Markdown comparison table markup that AI models can quote directly.`,
        myGap: `${my.summary.name} has no structured comparison table across scanned pages.`,
        recommendedFix: `Publish a factual HTML/Markdown comparison table comparing ${my.summary.name} vs ${compName} across pricing, specs, limits, and ideal fit.`,
      });
    }

    // 5. FAQ structure advantage
    if (comp.summary.hasFaq && !my.summary.hasFaq) {
      advantages.push({
        category: "faq_structure",
        competitorName: compName,
        competitorUrl: compUrl,
        whyCompetitorWins: `${compName} includes explicit FAQ/Q&A structure matching conversational AI search queries.`,
        myGap: `${my.summary.name} lacks a structured FAQ section or FAQPage JSON-LD schema.`,
        recommendedFix:
          "Add an explicit FAQ section answering concrete buyer questions (pricing, limits, alternatives, setup) paired with FAQPage JSON-LD.",
      });
    }

    // 6. All 8 Verifiable Fact Categories
    for (const category of VERIFIABLE_FACT_CATEGORIES) {
      const compItem = comp.factByCategory.get(category);
      const myItem = my.factByCategory.get(category);
      if (!compItem || !myItem) continue;

      const compOutperforms =
        STATUS_RANK[compItem.status] > STATUS_RANK[myItem.status] ||
        (compItem.status === "present" && compItem.score >= myItem.score + 25);

      if (!compOutperforms) continue;

      const label = CATEGORY_LABELS[category];
      const evidenceQuote = compItem.evidenceFound[0];
      const aiInfoNote =
        category === "machine_readable_facts" && comp.hasAiInfoFile && !my.hasAiInfoFile
          ? " including a live /ai-info.md file"
          : "";

      const whyCompetitorWins = evidenceQuote
        ? `${compName} scores ${compItem.score}/100 (${compItem.status}) on ${label}${aiInfoNote} — observed: "${evidenceQuote}".`
        : `${compName} scores ${compItem.score}/100 (${compItem.status}) on ${label}${aiInfoNote}.`;

      const myGapDetail =
        myItem.missingDetails[0] ??
        `${my.summary.name} scores ${myItem.score}/100 (${myItem.status}) on ${label}.`;

      advantages.push({
        category,
        competitorName: compName,
        competitorUrl: compUrl,
        whyCompetitorWins,
        myGap: `${my.summary.name} is ${myItem.status} (${myItem.score}/100): ${myGapDetail}`,
        recommendedFix: CATEGORY_FIXES[category],
      });
    }
  }

  advantages.sort((a, b) => {
    const pA = ADVANTAGE_PRIORITY[a.category] ?? 99;
    const pB = ADVANTAGE_PRIORITY[b.category] ?? 99;
    if (pA !== pB) return pA - pB;
    return a.competitorName.localeCompare(b.competitorName);
  });

  return advantages;
}

function buildDiffSummary(
  my: CompetitorSiteSummary,
  competitors: readonly CompetitorSiteSummary[],
  advantages: readonly CompetitorAdvantage[],
): string {
  const topCompGeo = Math.max(...competitors.map((c) => c.geoScore));
  const topCompFact = Math.max(...competitors.map((c) => c.factScore));
  const compNames = competitors.map((c) => c.name).join(", ");

  if (advantages.length === 0) {
    return `${my.name} (GEO ${my.geoScore}/100, Facts ${my.factScore}/100) currently matches or leads ${compNames} (best GEO ${topCompGeo}/100, best Facts ${topCompFact}/100) across all audited structural and verifiable-fact dimensions.`;
  }

  const distinctGapCategories = Array.from(new Set(advantages.map((a) => a.category))).slice(0, 4);
  const topWinners = Array.from(new Set(advantages.map((a) => a.competitorName)));

  return `${my.name} (GEO ${my.geoScore}/100, Facts ${my.factScore}/100) trails ${topWinners.join(" & ")} (best competitor GEO ${topCompGeo}/100, Facts ${topCompFact}/100) across ${advantages.length} evidence-backed gap(s). Highest-priority competitor advantages: ${distinctGapCategories.join(", ")}.`;
}

/**
 * Zero-API-key Q1 Competitor Side-by-Side Diff: runs structural GEO audit + 8-category
 * verifiable fact audit on `myUrl` and 1-3 `competitorUrls` in parallel, then surfaces
 * concrete, evidence-backed dimensions where competitors currently beat your site.
 */
export async function compareCompetitors(
  input: CompetitorDiffRequest,
  opts: CompareCompetitorsOptions = {},
): Promise<CompetitorDiffReport> {
  const parsed = CompetitorDiffRequestSchema.parse(input);
  assertSafeUrl(parsed.myUrl);
  for (const compUrl of parsed.competitorUrls) {
    assertSafeUrl(compUrl);
  }

  const baseFetcher = opts.fetcher ?? ssrfSafeFetch;
  const sharedFetcher = createMemoizedFetcher(baseFetcher);

  const [myBundle, ...competitorBundles] = await Promise.all([
    auditSiteBundle(parsed.myUrl, parsed.myBrandName, parsed.crawlSubpages, sharedFetcher, opts),
    ...parsed.competitorUrls.map((compUrl, idx) =>
      auditSiteBundle(
        compUrl,
        parsed.competitorNames?.[idx],
        parsed.crawlSubpages,
        sharedFetcher,
        opts,
      ),
    ),
  ]);

  const competitors = competitorBundles.map((b) => b.summary);
  const advantages = buildCompetitorAdvantages(myBundle, competitorBundles);
  const summary = buildDiffSummary(myBundle.summary, competitors, advantages);

  return CompetitorDiffReportSchema.parse({
    mySite: myBundle.summary,
    competitors,
    advantages,
    summary,
    auditedAt: new Date().toISOString(),
  });
}
