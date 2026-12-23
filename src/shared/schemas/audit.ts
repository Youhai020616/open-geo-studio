import { z } from "zod";

export const AI_CRAWLER_BOTS = [
  "GPTBot",
  "OAI-SearchBot",
  "PerplexityBot",
  "ClaudeBot",
  "Bytespider",
  "Baiduspider",
] as const;

export const AiCrawlerBotSchema = z.enum(AI_CRAWLER_BOTS);
export type AiCrawlerBot = z.infer<typeof AiCrawlerBotSchema>;

export const CrawlerBotStatusSchema = z.enum(["allowed", "disallowed", "unspecified"]);
export type CrawlerBotStatus = z.infer<typeof CrawlerBotStatusSchema>;

export const CrawlerAccessResultSchema = z.object({
  bot: AiCrawlerBotSchema,
  status: CrawlerBotStatusSchema,
  matchedRule: z.string().nullable(),
  userAgentSection: z.string().nullable(),
  notes: z.string().optional(),
});
export type CrawlerAccessResult = z.infer<typeof CrawlerAccessResultSchema>;

export const LlmsTxtAuditSchema = z.object({
  present: z.boolean(),
  url: z.string(),
  status: z.number().int().nullable(),
  sizeBytes: z.number().int().nonnegative(),
  hasTitle: z.boolean(),
  linkCount: z.number().int().nonnegative(),
  excerpt: z.string().optional(),
});
export type LlmsTxtAudit = z.infer<typeof LlmsTxtAuditSchema>;

export const JsonLdAuditSchema = z.object({
  present: z.boolean(),
  count: z.number().int().nonnegative(),
  types: z.array(z.string()),
  validBlocks: z.number().int().nonnegative(),
  invalidBlocks: z.number().int().nonnegative(),
  hasOrganizationOrPerson: z.boolean(),
  hasArticleOrFaq: z.boolean(),
});
export type JsonLdAudit = z.infer<typeof JsonLdAuditSchema>;

export const StructureAuditSchema = z.object({
  h1Count: z.number().int().nonnegative(),
  h2Count: z.number().int().nonnegative(),
  h3Count: z.number().int().nonnegative(),
  hasSingleH1: z.boolean(),
  headingOrderValid: z.boolean(),
  wordCount: z.number().int().nonnegative(),
  hasTables: z.boolean(),
  hasLists: z.boolean(),
  hasFaqPattern: z.boolean(),
  imageCount: z.number().int().nonnegative(),
  imagesWithAlt: z.number().int().nonnegative(),
  semanticLandmarks: z.array(z.string()),
});
export type StructureAudit = z.infer<typeof StructureAuditSchema>;

export const MetaAuditSchema = z.object({
  title: z.string().nullable(),
  titleLength: z.number().int().nonnegative(),
  description: z.string().nullable(),
  descriptionLength: z.number().int().nonnegative(),
  canonical: z.string().nullable(),
  lang: z.string().nullable(),
  robotsMeta: z.string().nullable(),
  openGraphComplete: z.boolean(),
  twitterCardPresent: z.boolean(),
});
export type MetaAudit = z.infer<typeof MetaAuditSchema>;

export const GeoAuditFixSchema = z.object({
  id: z.string().min(1),
  category: z.enum(["crawler", "llms_txt", "json_ld", "structure", "meta"]),
  severity: z.enum(["critical", "warning", "info"]),
  title: z.string().min(1),
  description: z.string().min(1),
  impactPoints: z.number().int().nonnegative(),
  snippet: z.string().optional(),
});
export type GeoAuditFix = z.infer<typeof GeoAuditFixSchema>;

export const GeoAuditBreakdownSchema = z.object({
  crawlerAccess: z.number().int().min(0).max(25),
  llmsTxt: z.number().int().min(0).max(15),
  jsonLd: z.number().int().min(0).max(20),
  structure: z.number().int().min(0).max(25),
  meta: z.number().int().min(0).max(15),
});
export type GeoAuditBreakdown = z.infer<typeof GeoAuditBreakdownSchema>;

export const GeoAuditRequestSchema = z.object({
  url: z.string().url(),
});
export type GeoAuditRequest = z.infer<typeof GeoAuditRequestSchema>;

export const GeoAuditReportSchema = z.object({
  url: z.string(),
  finalUrl: z.string(),
  fetchedAt: z.string(),
  httpStatus: z.number().int(),
  score: z.number().int().min(0).max(100),
  grade: z.enum(["A", "B", "C", "D", "F"]),
  breakdown: GeoAuditBreakdownSchema,
  robotsTxtUrl: z.string(),
  robotsTxtFound: z.boolean(),
  crawlerAccess: z.array(CrawlerAccessResultSchema),
  llmsTxt: LlmsTxtAuditSchema,
  jsonLd: JsonLdAuditSchema,
  structure: StructureAuditSchema,
  meta: MetaAuditSchema,
  fixes: z.array(GeoAuditFixSchema),
  historyId: z.string().optional(),
});
export type GeoAuditReport = z.infer<typeof GeoAuditReportSchema>;
