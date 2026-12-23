import { z } from "zod";

export const PLATFORM_IDS = [
  "xiaohongshu",
  "douyin",
  "tencent",
  "weibo",
  "kuaishou",
  "bilibili",
  "zhihu",
  "baijiahao",
  "alipay",
  "hupu",
  "xueqiu",
  "dayu",
  "twitter",
  "instagram",
  "tiktok",
  "youtube",
  "facebook",
  "facebook_page",
  "linkedin",
  "threads",
  "pinterest",
  "reddit",
] as const;

export const PlatformIdSchema = z.enum(PLATFORM_IDS);
export type PlatformId = z.infer<typeof PlatformIdSchema>;

export const MediaKindSchema = z.enum(["image", "video"]);
export type MediaKind = z.infer<typeof MediaKindSchema>;

export const TitleRuleSchema = z.enum(["required", "first-line", "none"]);
export type TitleRule = z.infer<typeof TitleRuleSchema>;

export const CountingModeSchema = z.enum(["characters", "utf16", "x-weighted"]);
export type CountingMode = z.infer<typeof CountingModeSchema>;

export const MediaRuleSchema = z.enum(["required", "optional"]);
export type MediaRule = z.infer<typeof MediaRuleSchema>;

export const RuleBasisSchema = z.enum(["measured", "researched", "configured"]);
export type RuleBasis = z.infer<typeof RuleBasisSchema>;

export const PlatformRuleSchema = z.object({
  id: PlatformIdSchema,
  name: z.string().min(1),
  zhName: z.string().min(1),
  region: z.enum(["cn", "intl"]),
  channelUrl: z.string().url(),
  titleRule: TitleRuleSchema,
  titleMin: z.number().int().positive().nullable(),
  titleMax: z.number().int().positive().nullable(),
  bodyMax: z.number().int().positive(),
  counting: CountingModeSchema,
  mediaRule: MediaRuleSchema,
  mediaKinds: z.array(MediaKindSchema),
  mediaMax: z.number().int().nonnegative(),
  measuredTopicMax: z.number().int().positive().nullable(),
  hashWarning: z.boolean(),
  basis: RuleBasisSchema,
  verifiedAsOf: z.string().nullable(),
});
export type PlatformRule = z.infer<typeof PlatformRuleSchema>;

export const PlatformRulesSummarySchema = z.object({
  totalPlatforms: z.number().int().nonnegative(),
  chinesePlatforms: z.number().int().nonnegative(),
  globalPlatforms: z.number().int().nonnegative(),
  measuredCount: z.number().int().nonnegative(),
  researchedCount: z.number().int().nonnegative(),
  configuredCount: z.number().int().nonnegative(),
  mediaRequiredCount: z.number().int().nonnegative(),
  specialCountingCount: z.number().int().nonnegative(),
});
export type PlatformRulesSummary = z.infer<typeof PlatformRulesSummarySchema>;

export const PlatformRulesDatasetSchema = z.object({
  schemaVersion: z.literal(1),
  title: z.string().min(1),
  license: z.string().min(1),
  publishedAt: z.string().min(1),
  sourceUrl: z.string().url(),
  csvUrl: z.string().url().optional(),
  jsonUrl: z.string().url().optional(),
  summary: PlatformRulesSummarySchema.optional(),
  platforms: z.array(PlatformRuleSchema).min(22),
});
export type PlatformRulesDataset = z.infer<typeof PlatformRulesDatasetSchema>;

export const LintSeveritySchema = z.enum(["error", "warning", "info"]);
export type LintSeverity = z.infer<typeof LintSeveritySchema>;

export const LintFieldSchema = z.enum(["title", "content", "media", "topics", "settings"]);
export type LintField = z.infer<typeof LintFieldSchema>;

export const LintIssueSchema = z.object({
  severity: LintSeveritySchema,
  code: z.string().min(1),
  field: LintFieldSchema,
  messageKey: z.string().min(1),
  message: z.string().min(1),
  actual: z.number().optional(),
  limit: z.number().optional(),
});
export type LintIssue = z.infer<typeof LintIssueSchema>;

export const LintInputSchema = z.object({
  platform: PlatformIdSchema,
  title: z.string().optional(),
  content: z.string(),
  tags: z.array(z.string()).optional(),
  mediaCount: z.number().int().nonnegative().optional(),
  mediaKinds: z.array(MediaKindSchema).optional(),
  mediaSizes: z.array(z.number().int().nonnegative()).optional(),
  targetSettings: z.record(z.string(), z.unknown()).optional(),
  hasExplicitVideoCover: z.boolean().optional(),
});
export type LintInput = z.infer<typeof LintInputSchema>;

export const LintMetricsSchema = z.object({
  titleLength: z.number().int().nonnegative(),
  titleLimitMin: z.number().int().positive().nullable(),
  titleLimitMax: z.number().int().positive().nullable(),
  bodyLength: z.number().int().nonnegative(),
  bodyUtf16Length: z.number().int().nonnegative(),
  bodyLimit: z.number().int().positive(),
  counting: CountingModeSchema,
  topicCount: z.number().int().nonnegative(),
  topicLimit: z.number().int().positive().nullable(),
  hashCount: z.number().int().nonnegative(),
  mediaCount: z.number().int().nonnegative(),
  mediaLimit: z.number().int().nonnegative(),
});
export type LintMetrics = z.infer<typeof LintMetricsSchema>;

export const LintResultSchema = z.object({
  valid: z.boolean(),
  status: z.enum(["ready", "warning", "error"]),
  platform: PlatformIdSchema,
  rule: PlatformRuleSchema,
  metrics: LintMetricsSchema,
  issues: z.array(LintIssueSchema),
  errorCount: z.number().int().nonnegative(),
  warningCount: z.number().int().nonnegative(),
  infoCount: z.number().int().nonnegative(),
});
export type LintResult = z.infer<typeof LintResultSchema>;
