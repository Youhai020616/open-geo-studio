import { z } from "zod";
import { ContentLanguageSchema } from "./article.js";
import { BrandTargetSchema, CitationProbeReportSchema, ProbeModeSchema } from "./diagnostic.js";

// -----------------------------------------------------------------------------
// Q4: GEO Campaigns, Citation Snapshots & Commercial Value Attribution
// -----------------------------------------------------------------------------

export const GeoCampaignCreateInputSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().trim().min(1),
  myBrandName: z.string().trim().min(1),
  myUrl: z.string().url(),
  competitors: z.array(BrandTargetSchema).default([]),
  trackedQueries: z.array(z.string().trim().min(1)).default([]),
  language: ContentLanguageSchema.default("en"),
  defaultAcvUsd: z.number().nonnegative().nullable().optional(),
});
export type GeoCampaignCreateInput = z.input<typeof GeoCampaignCreateInputSchema>;
export type GeoCampaignCreateParsedInput = z.infer<typeof GeoCampaignCreateInputSchema>;

export const GeoCampaignUpdateInputSchema = z.object({
  name: z.string().trim().min(1).optional(),
  myBrandName: z.string().trim().min(1).optional(),
  myUrl: z.string().url().optional(),
  competitors: z.array(BrandTargetSchema).optional(),
  trackedQueries: z.array(z.string().trim().min(1)).optional(),
  language: ContentLanguageSchema.optional(),
  defaultAcvUsd: z.number().nonnegative().nullable().optional(),
});
export type GeoCampaignUpdateInput = z.input<typeof GeoCampaignUpdateInputSchema>;

export const GeoCampaignSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  myBrandName: z.string().min(1),
  myUrl: z.string().url(),
  competitors: z.array(BrandTargetSchema),
  trackedQueries: z.array(z.string()),
  language: ContentLanguageSchema,
  defaultAcvUsd: z.number().nonnegative().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type GeoCampaign = z.infer<typeof GeoCampaignSchema>;

export const CitationSnapshotCreateInputSchema = z.object({
  id: z.string().min(1).optional(),
  campaignId: z.string().min(1),
  label: z.string().trim().min(1),
  probeMode: ProbeModeSchema.optional(),
  totalQueries: z.number().int().nonnegative().optional(),
  myMentionCount: z.number().int().nonnegative().optional(),
  myMentionRate: z.number().min(0).max(100).optional(),
  myAvgRank: z.number().positive().nullable().optional(),
  citedUrlCount: z.number().int().nonnegative().optional(),
  report: CitationProbeReportSchema,
  createdAt: z.string().optional(),
});
export type CitationSnapshotCreateInput = z.input<typeof CitationSnapshotCreateInputSchema>;

export const CitationSnapshotSchema = z.object({
  id: z.string().min(1),
  campaignId: z.string().min(1),
  label: z.string().min(1),
  probeMode: ProbeModeSchema,
  totalQueries: z.number().int().nonnegative(),
  myMentionCount: z.number().int().nonnegative(),
  myMentionRate: z.number().min(0).max(100),
  myAvgRank: z.number().positive().nullable(),
  citedUrlCount: z.number().int().nonnegative(),
  report: CitationProbeReportSchema,
  createdAt: z.string(),
});
export type CitationSnapshot = z.infer<typeof CitationSnapshotSchema>;

export const QueryTransitionStatusSchema = z.enum([
  "improved",
  "new_mention",
  "unchanged",
  "dropped",
]);
export type QueryTransitionStatus = z.infer<typeof QueryTransitionStatusSchema>;

export const QueryTransitionSchema = z.object({
  query: z.string().min(1),
  beforeRank: z.number().int().positive().nullable(),
  afterRank: z.number().int().positive().nullable(),
  status: QueryTransitionStatusSchema,
});
export type QueryTransition = z.infer<typeof QueryTransitionSchema>;

export const SnapshotComparisonSchema = z.object({
  baseline: CitationSnapshotSchema,
  latest: CitationSnapshotSchema,
  mentionRateDelta: z.number(),
  avgRankDelta: z.number().nullable(),
  citedUrlDelta: z.number().int(),
  queryTransitions: z.array(QueryTransitionSchema),
});
export type SnapshotComparison = z.infer<typeof SnapshotComparisonSchema>;

export const ImpactMetricInputSchema = z.object({
  id: z.string().min(1).optional(),
  campaignId: z.string().min(1),
  periodStart: z.string().min(1),
  periodEnd: z.string().min(1),
  aiReferralVisits: z.number().int().nonnegative().default(0),
  socialReferralVisits: z.number().int().nonnegative().default(0),
  signups: z.number().int().nonnegative().default(0),
  paidConversions: z.number().int().nonnegative().default(0),
  actualRevenueUsd: z.number().nonnegative().default(0),
  campaignCostUsd: z.number().nonnegative().default(0),
  avgCustomerValueUsd: z.number().nonnegative().nullable().optional(),
  estimatedLeadToPaidRate: z.number().min(0).max(1).nullable().optional(),
  notes: z.string().nullable().optional(),
  createdAt: z.string().optional(),
});
export type ImpactMetricInput = z.input<typeof ImpactMetricInputSchema>;
export type ImpactMetricParsedInput = z.infer<typeof ImpactMetricInputSchema>;

export const ImpactMetricRecordSchema = z.object({
  id: z.string().min(1),
  campaignId: z.string().min(1),
  periodStart: z.string().min(1),
  periodEnd: z.string().min(1),
  aiReferralVisits: z.number().int().nonnegative(),
  socialReferralVisits: z.number().int().nonnegative(),
  signups: z.number().int().nonnegative(),
  paidConversions: z.number().int().nonnegative(),
  actualRevenueUsd: z.number().nonnegative(),
  campaignCostUsd: z.number().nonnegative(),
  avgCustomerValueUsd: z.number().nonnegative().nullable().optional(),
  estimatedLeadToPaidRate: z.number().min(0).max(1).nullable().optional(),
  notes: z.string().nullable().optional(),
  createdAt: z.string(),
});
export type ImpactMetricRecord = z.infer<typeof ImpactMetricRecordSchema>;

export const FreepostBuyingLeadSampleSchema = z.object({
  platform: z.string().min(1),
  author: z.string().nullable().optional(),
  excerpt: z.string().min(1),
  postTitle: z.string().nullable().optional(),
  postUrl: z.string().nullable().optional(),
  createdAt: z.string().nullable().optional(),
});
export type FreepostBuyingLeadSample = z.infer<typeof FreepostBuyingLeadSampleSchema>;

export const FreepostImpactSummarySchema = z.object({
  connected: z.boolean(),
  plan: z.string().nullable(),
  analyticsAvailable: z.boolean(),
  commentsAvailable: z.boolean(),
  upgradeHint: z.string().optional(),
  totalViews: z.number().nonnegative(),
  totalLikes: z.number().nonnegative(),
  totalComments: z.number().nonnegative(),
  totalShares: z.number().nonnegative(),
  buyingLeadsCount: z.number().int().nonnegative(),
  sampleBuyingLeads: z.array(FreepostBuyingLeadSampleSchema),
  syncedAt: z.string(),
});
export type FreepostImpactSummary = z.infer<typeof FreepostImpactSummarySchema>;

export const MeasuredActualsSchema = z.object({
  totalAiReferralVisits: z.number().int().nonnegative(),
  totalSocialReferralVisits: z.number().int().nonnegative(),
  totalSignups: z.number().int().nonnegative(),
  totalPaidConversions: z.number().int().nonnegative(),
  actualRevenueUsd: z.number().nonnegative(),
  totalCostUsd: z.number().nonnegative(),
  netRoiPercent: z.number().nullable(),
  cacUsd: z.number().nonnegative().nullable(),
  citationLiftPercent: z.number().nullable(),
  freepostViews: z.number().nonnegative(),
  freepostBuyingLeads: z.number().int().nonnegative(),
});
export type MeasuredActuals = z.infer<typeof MeasuredActualsSchema>;

export const EstimatedPipelineSchema = z.object({
  estimatedPipelineUsd: z.number().nonnegative().nullable(),
  equivalentPaidMediaValueUsd: z.number().nonnegative().nullable(),
  assumptions: z.array(z.string()),
  confidenceNote: z.string(),
});
export type EstimatedPipeline = z.infer<typeof EstimatedPipelineSchema>;

export const CommercialValueSummarySchema = z.object({
  measuredActuals: MeasuredActualsSchema,
  estimatedPipeline: EstimatedPipelineSchema,
});
export type CommercialValueSummary = z.infer<typeof CommercialValueSummarySchema>;

export const ExecutiveBriefSchema = z.object({
  generatedAt: z.string(),
  campaignName: z.string().min(1),
  q1WhyCompetitorsWin: z.array(z.string()),
  q2MissingVerifiableInfo: z.array(z.string()),
  q3ActionPlanSummary: z.array(z.string()),
  q4CommercialValueSummary: z.array(z.string()),
  markdownReport: z.string(),
});
export type ExecutiveBrief = z.infer<typeof ExecutiveBriefSchema>;
