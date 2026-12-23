import { z } from "zod";
import { BrandDnaSchema } from "./brand.js";

export const ContentLanguageSchema = z.enum(["en", "zh"]);
export type ContentLanguage = z.infer<typeof ContentLanguageSchema>;

export const ArticleStageSchema = z.enum(["crawling", "writing", "imaging", "scoring", "saving"]);
export type ArticleStage = z.infer<typeof ArticleStageSchema>;

export const ArticleGenerateInputSchema = z.object({
  topic: z.string().min(1),
  keywords: z.array(z.string()).optional().default([]),
  language: ContentLanguageSchema.default("en"),
  tone: z.string().optional(),
  targetWords: z.number().int().min(300).max(10000).optional(),
  brandUrl: z.string().url().optional(),
  brandDna: BrandDnaSchema.optional(),
  brandProfileId: z.string().optional(),
  includeFaq: z.boolean().optional().default(true),
  includeComparisonTable: z.boolean().optional().default(true),
  includeImages: z.boolean().optional().default(false),
  stream: z.boolean().optional().default(true),
});
export type ArticleGenerateInput = z.infer<typeof ArticleGenerateInputSchema>;

export const SeoDimensionScoreSchema = z.object({
  score: z.number().min(0).max(100),
  maxScore: z.number().optional().default(100),
  feedback: z.array(z.string()).default([]),
});
export type SeoDimensionScore = z.infer<typeof SeoDimensionScoreSchema>;

export const SeoEvaluationSchema = z.object({
  overallScore: z.number().int().min(0).max(100),
  language: ContentLanguageSchema,
  wordCount: z.number().int().nonnegative(),
  characterCount: z.number().int().nonnegative(),
  readingTimeMinutes: z.number().nonnegative(),
  keywordDensity: z.number().min(0).max(100),
  dimensions: z.object({
    keywordOptimization: SeoDimensionScoreSchema,
    contentStructure: SeoDimensionScoreSchema,
    eeatAuthority: SeoDimensionScoreSchema,
    geoCitationReadiness: SeoDimensionScoreSchema,
  }),
  checks: z.object({
    hasH1: z.boolean(),
    h2Count: z.number().int().nonnegative(),
    hasTable: z.boolean(),
    hasFaq: z.boolean(),
    hasLists: z.boolean(),
    hasStatsOrCitations: z.boolean(),
    hasCta: z.boolean(),
  }),
  suggestions: z.array(z.string()).default([]),
});
export type SeoEvaluation = z.infer<typeof SeoEvaluationSchema>;

export const ArticleAssetRefSchema = z.object({
  placeholder: z.string().optional(),
  assetId: z.string().min(1),
  url: z.string().min(1),
  alt: z.string().optional(),
});
export type ArticleAssetRef = z.infer<typeof ArticleAssetRefSchema>;

export const ArticleBundleSchema = z.object({
  historyId: z.string().optional(),
  title: z.string(),
  slug: z.string(),
  summary: z.string(),
  language: ContentLanguageSchema,
  markdown: z.string(),
  evaluation: SeoEvaluationSchema,
  jsonLd: z.record(z.string(), z.unknown()),
  llmsTxt: z.string(),
  assets: z.array(ArticleAssetRefSchema).default([]),
  createdAt: z.string().optional(),
});
export type ArticleBundle = z.infer<typeof ArticleBundleSchema>;

export const ArticleSseStageEventSchema = z.object({
  event: z.literal("stage"),
  data: z.object({
    stage: ArticleStageSchema,
    message: z.string().optional(),
  }),
});

export const ArticleSseDeltaEventSchema = z.object({
  event: z.literal("delta"),
  data: z.object({
    text: z.string(),
  }),
});

export const ArticleSseImageEventSchema = z.object({
  event: z.literal("image"),
  data: z.object({
    placeholder: z.string(),
    assetId: z.string().min(1),
    url: z.string().min(1),
    alt: z.string().optional(),
  }),
});

export const ArticleSseBundleEventSchema = z.object({
  event: z.literal("bundle"),
  data: ArticleBundleSchema,
});

export const ArticleSseDoneEventSchema = z.object({
  event: z.literal("done"),
  data: z.object({
    historyId: z.string().optional(),
  }),
});

export const ArticleSseErrorEventSchema = z.object({
  event: z.literal("error"),
  data: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
  }),
});

export const ArticleSseEventSchema = z.discriminatedUnion("event", [
  ArticleSseStageEventSchema,
  ArticleSseDeltaEventSchema,
  ArticleSseImageEventSchema,
  ArticleSseBundleEventSchema,
  ArticleSseDoneEventSchema,
  ArticleSseErrorEventSchema,
]);
export type ArticleSseEvent = z.infer<typeof ArticleSseEventSchema>;

export const PromptFanoutInputSchema = z.object({
  seedTopic: z.string().min(1),
  language: ContentLanguageSchema.default("en"),
  brandDna: BrandDnaSchema.optional(),
  count: z.number().int().min(3).max(20).optional().default(8),
});
export type PromptFanoutInput = z.infer<typeof PromptFanoutInputSchema>;

export const PromptFanoutSuggestionSchema = z.object({
  prompt: z.string().min(1),
  articleTitle: z.string().min(1),
  intent: z.enum([
    "informational",
    "comparative",
    "transactional",
    "navigational",
    "troubleshooting",
  ]),
  angle: z.string().min(1),
  targetKeywords: z.array(z.string()).default([]),
  citationOpportunity: z.string().optional(),
});
export type PromptFanoutSuggestion = z.infer<typeof PromptFanoutSuggestionSchema>;

export const PromptFanoutResultSchema = z.object({
  seedTopic: z.string().min(1),
  language: ContentLanguageSchema,
  suggestions: z.array(PromptFanoutSuggestionSchema),
  generatedAt: z.string(),
});
export type PromptFanoutResult = z.infer<typeof PromptFanoutResultSchema>;
