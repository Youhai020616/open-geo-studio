import { z } from "zod";
import { PlatformIdSchema } from "../rules/schema.js";
import { ContentLanguageSchema } from "./article.js";

// -----------------------------------------------------------------------------
// Q2: Verifiable Fact Audit (8 categories) + anti-hallucination ai-info.md
// -----------------------------------------------------------------------------

export const VERIFIABLE_FACT_CATEGORIES = [
  "pricing_numbers",
  "specs_limits",
  "quantitative_proof",
  "competitor_comparisons",
  "boundaries_scope",
  "social_proof",
  "machine_readable_facts",
  "freshness_provenance",
] as const;

export const VerifiableFactCategorySchema = z.enum(VERIFIABLE_FACT_CATEGORIES);
export type VerifiableFactCategory = z.infer<typeof VerifiableFactCategorySchema>;

export const FactStatusSchema = z.enum(["present", "partial", "missing"]);
export type FactStatus = z.infer<typeof FactStatusSchema>;

export const FactImpactSchema = z.enum(["high", "medium", "low"]);
export type FactImpact = z.infer<typeof FactImpactSchema>;

export const FactEvidenceItemSchema = z.object({
  category: VerifiableFactCategorySchema,
  status: FactStatusSchema,
  score: z.number().min(0).max(100),
  impact: FactImpactSchema,
  evidenceFound: z.array(z.string()).default([]),
  missingDetails: z.array(z.string()).default([]),
  suggestedSources: z.array(z.string()).default([]),
});
export type FactEvidenceItem = z.infer<typeof FactEvidenceItemSchema>;

export const VerifiableFactAuditRequestSchema = z.object({
  url: z.string().url(),
  crawlSubpages: z.boolean().optional().default(true),
  maxSubpages: z.number().int().min(1).max(4).optional().default(4),
  brandName: z.string().trim().min(1).optional(),
});
export type VerifiableFactAuditRequest = z.input<typeof VerifiableFactAuditRequestSchema>;
export type VerifiableFactAuditParsedRequest = z.infer<typeof VerifiableFactAuditRequestSchema>;

export const VerifiableFactAuditSchema = z.object({
  url: z.string(),
  auditedAt: z.string(),
  scannedUrls: z.array(z.string()),
  overallScore: z.number().min(0).max(100),
  presentCount: z.number().int().nonnegative(),
  partialCount: z.number().int().nonnegative(),
  missingCount: z.number().int().nonnegative(),
  categories: z.array(FactEvidenceItemSchema),
  criticalGaps: z.array(z.string()),
  aiInfoMd: z.string(),
  productJsonLd: z.record(z.string(), z.unknown()),
  historyId: z.string().optional(),
});
export type VerifiableFactAudit = z.infer<typeof VerifiableFactAuditSchema>;

// -----------------------------------------------------------------------------
// Q1 (Zero-Key): Competitor Diff
// -----------------------------------------------------------------------------

export const FactStatusMapSchema = z.object({
  pricing_numbers: FactStatusSchema,
  specs_limits: FactStatusSchema,
  quantitative_proof: FactStatusSchema,
  competitor_comparisons: FactStatusSchema,
  boundaries_scope: FactStatusSchema,
  social_proof: FactStatusSchema,
  machine_readable_facts: FactStatusSchema,
  freshness_provenance: FactStatusSchema,
});
export type FactStatusMap = z.infer<typeof FactStatusMapSchema>;

export const CompetitorDiffRequestSchema = z.object({
  myUrl: z.string().url(),
  competitorUrls: z.array(z.string().url()).min(1).max(3),
  myBrandName: z.string().trim().min(1).optional(),
  competitorNames: z.array(z.string().trim().min(1)).max(3).optional(),
  crawlSubpages: z.boolean().optional().default(true),
});
export type CompetitorDiffRequest = z.input<typeof CompetitorDiffRequestSchema>;
export type CompetitorDiffParsedRequest = z.infer<typeof CompetitorDiffRequestSchema>;

export const CompetitorSiteSummarySchema = z.object({
  url: z.string(),
  name: z.string().min(1),
  geoScore: z.number().min(0).max(100),
  factScore: z.number().min(0).max(100),
  crawlerAllowedCount: z.number().int().nonnegative(),
  hasLlmsTxt: z.boolean(),
  jsonLdTypes: z.array(z.string()),
  wordCount: z.number().int().nonnegative(),
  hasComparisonTable: z.boolean(),
  hasFaq: z.boolean(),
  factStatuses: FactStatusMapSchema,
});
export type CompetitorSiteSummary = z.infer<typeof CompetitorSiteSummarySchema>;

export const CompetitorAdvantageSchema = z.object({
  category: z.string().min(1),
  competitorName: z.string().min(1),
  competitorUrl: z.string(),
  whyCompetitorWins: z.string().min(1),
  myGap: z.string().min(1),
  recommendedFix: z.string().min(1),
});
export type CompetitorAdvantage = z.infer<typeof CompetitorAdvantageSchema>;

export const CompetitorDiffReportSchema = z.object({
  mySite: CompetitorSiteSummarySchema,
  competitors: z.array(CompetitorSiteSummarySchema),
  advantages: z.array(CompetitorAdvantageSchema),
  summary: z.string(),
  auditedAt: z.string(),
  historyId: z.string().optional(),
});
export type CompetitorDiffReport = z.infer<typeof CompetitorDiffReportSchema>;

// -----------------------------------------------------------------------------
// Q1 (BYOK): Live AI Citation Probe
// -----------------------------------------------------------------------------

export const CITATION_SOURCE_TYPES = [
  "official_my_brand",
  "official_competitor",
  "zhihu",
  "reddit",
  "xiaohongshu",
  "twitter",
  "linkedin",
  "youtube",
  "github",
  "review_comparison",
  "media_blog",
  "other",
] as const;

export const CitationSourceTypeSchema = z.enum(CITATION_SOURCE_TYPES);
export type CitationSourceType = z.infer<typeof CitationSourceTypeSchema>;

export const PROBE_MODES = ["web_search", "knowledge_only"] as const;
export const ProbeModeSchema = z.enum(PROBE_MODES);
export type ProbeMode = z.infer<typeof ProbeModeSchema>;

export const BrandTargetSchema = z.object({
  name: z.string().trim().min(1),
  domain: z.string().trim().min(1).optional(),
});
export type BrandTarget = z.infer<typeof BrandTargetSchema>;

export const CitationProbeRequestSchema = z.object({
  myBrand: BrandTargetSchema,
  competitors: z.array(BrandTargetSchema).min(1).max(5),
  queries: z.array(z.string().trim().min(1)).min(1).max(12),
  language: ContentLanguageSchema.default("en"),
  preferWebSearch: z.boolean().optional().default(true),
  campaignId: z.string().min(1).optional(),
});
export type CitationProbeRequest = z.input<typeof CitationProbeRequestSchema>;
export type CitationProbeParsedRequest = z.infer<typeof CitationProbeRequestSchema>;

export const CitationSourceSchema = z.object({
  url: z.string().min(1),
  domain: z.string().min(1),
  title: z.string().optional(),
  sourceType: CitationSourceTypeSchema,
  mentionsBrand: z.string().optional(),
});
export type CitationSource = z.infer<typeof CitationSourceSchema>;

export const BrandMentionSentimentSchema = z.enum([
  "positive",
  "neutral",
  "cautious",
  "unmentioned",
]);
export type BrandMentionSentiment = z.infer<typeof BrandMentionSentimentSchema>;

export const BrandMentionSchema = z.object({
  brand: z.string().min(1),
  isMyBrand: z.boolean(),
  mentioned: z.boolean(),
  rank: z.number().int().positive().nullable(),
  sentiment: BrandMentionSentimentSchema,
  snippet: z.string().optional(),
});
export type BrandMention = z.infer<typeof BrandMentionSchema>;

export const CitationProbeQueryResultSchema = z.object({
  query: z.string().min(1),
  probeMode: ProbeModeSchema,
  answerExcerpt: z.string(),
  myBrandMentioned: z.boolean(),
  myBrandRank: z.number().int().positive().nullable(),
  mentions: z.array(BrandMentionSchema),
  citedSources: z.array(CitationSourceSchema),
  winnerBrand: z.string().nullable(),
  whyCompetitorRecommended: z.string(),
});
export type CitationProbeQueryResult = z.infer<typeof CitationProbeQueryResultSchema>;

export const BrandShareOfVoiceSchema = z.object({
  brand: z.string().min(1),
  isMyBrand: z.boolean(),
  mentions: z.number().int().nonnegative(),
  mentionRate: z.number().min(0).max(100),
  avgRank: z.number().positive().nullable(),
});
export type BrandShareOfVoice = z.infer<typeof BrandShareOfVoiceSchema>;

export const CitedDomainSummarySchema = z.object({
  domain: z.string().min(1),
  sourceType: CitationSourceTypeSchema,
  count: z.number().int().nonnegative(),
  exampleUrls: z.array(z.string()),
});
export type CitedDomainSummary = z.infer<typeof CitedDomainSummarySchema>;

export const CitationProbeReportSchema = z.object({
  auditedAt: z.string(),
  probeMode: ProbeModeSchema,
  provider: z.string().min(1),
  model: z.string().min(1),
  myBrand: BrandTargetSchema,
  competitors: z.array(BrandTargetSchema),
  totalQueries: z.number().int().nonnegative(),
  myMentionCount: z.number().int().nonnegative(),
  myMentionRate: z.number().min(0).max(100),
  myAvgRank: z.number().positive().nullable(),
  shareOfVoice: z.array(BrandShareOfVoiceSchema),
  topCitedDomains: z.array(CitedDomainSummarySchema),
  competitorReasons: z.array(z.string()),
  queryResults: z.array(CitationProbeQueryResultSchema),
  historyId: z.string().optional(),
});
export type CitationProbeReport = z.infer<typeof CitationProbeReportSchema>;

// -----------------------------------------------------------------------------
// Q3: Evidence-Driven GEO Action Plan
// -----------------------------------------------------------------------------

export const ActionPlanRequestSchema = z.object({
  myUrl: z.string().url(),
  myBrandName: z.string().trim().min(1),
  language: ContentLanguageSchema.default("en"),
  factAudit: VerifiableFactAuditSchema.optional(),
  competitorDiff: CompetitorDiffReportSchema.optional(),
  citationProbe: CitationProbeReportSchema.optional(),
});
export type ActionPlanRequest = z.input<typeof ActionPlanRequestSchema>;
export type ActionPlanParsedRequest = z.infer<typeof ActionPlanRequestSchema>;

export const ActionTaskPrioritySchema = z.enum(["P0", "P1", "P2"]);
export type ActionTaskPriority = z.infer<typeof ActionTaskPrioritySchema>;

export const ActionTaskBucketSchema = z.enum(["modify_site", "create_content", "publish_offsite"]);
export type ActionTaskBucket = z.infer<typeof ActionTaskBucketSchema>;

export const ActionTaskDraftPrefillSchema = z.object({
  topic: z.string().optional(),
  specialRequirements: z.string().optional(),
  targetPlatforms: z.array(PlatformIdSchema).optional(),
  snippet: z.string().optional(),
});
export type ActionTaskDraftPrefill = z.infer<typeof ActionTaskDraftPrefillSchema>;

export const ActionPlanTaskSchema = z.object({
  id: z.string().min(1),
  priority: ActionTaskPrioritySchema,
  bucket: ActionTaskBucketSchema,
  title: z.string().min(1),
  rationale: z.string().min(1),
  evidenceBasis: z.array(z.string()),
  targetPathOrPlatform: z.string().min(1),
  expectedImpact: z.string().min(1),
  draftPrefill: ActionTaskDraftPrefillSchema.optional(),
});
export type ActionPlanTask = z.infer<typeof ActionPlanTaskSchema>;

export const RecommendedChannelSchema = z.object({
  platform: PlatformIdSchema,
  reason: z.string().min(1),
  citationSharePercent: z.number().min(0).max(100).optional(),
  contentAngle: z.string().min(1),
  formatHint: z.string().min(1),
});
export type RecommendedChannel = z.infer<typeof RecommendedChannelSchema>;

export const NON_SOCIAL_VENUE_TYPES = [
  "github",
  "review_comparison",
  "media_blog",
  "other",
] as const;
export const NonSocialVenueTypeSchema = z.enum(NON_SOCIAL_VENUE_TYPES);
export type NonSocialVenueType = z.infer<typeof NonSocialVenueTypeSchema>;

export const NonSocialVenueSchema = z.object({
  venueType: NonSocialVenueTypeSchema,
  domain: z.string().min(1),
  label: z.string().min(1),
  citationSharePercent: z.number().min(0).max(100).optional(),
  exampleUrls: z.array(z.string().min(1)).default([]),
  reason: z.string().min(1),
  recommendedAction: z.string().min(1),
});
export type NonSocialVenue = z.infer<typeof NonSocialVenueSchema>;

export const GeoActionPlanSchema = z.object({
  generatedAt: z.string(),
  myBrandName: z.string().min(1),
  myUrl: z.string(),
  executiveSummary: z.string(),
  modifySiteTasks: z.array(ActionPlanTaskSchema),
  createContentTasks: z.array(ActionPlanTaskSchema),
  offsiteChannels: z.array(RecommendedChannelSchema),
  nonSocialVenues: z.array(NonSocialVenueSchema).default([]),
  nextBestAction: z.string(),
  historyId: z.string().optional(),
});
export type GeoActionPlan = z.infer<typeof GeoActionPlanSchema>;
