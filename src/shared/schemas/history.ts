import { z } from "zod";

export const HISTORY_TYPES = [
  "geo_audit",
  "article",
  "repurpose",
  "visual_card",
  "competitor_gap",
  "fact_audit",
  "action_plan",
  "impact_snapshot",
] as const;
export const HistoryTypeSchema = z.enum(HISTORY_TYPES);
export type HistoryType = z.infer<typeof HistoryTypeSchema>;

export const HistorySummarySchema = z.object({
  id: z.string().min(1),
  type: HistoryTypeSchema,
  title: z.string(),
  summary: z.string().nullable(),
  score: z.number().int().min(0).max(100).nullable(),
  platform: z.string().nullable(),
  brandProfileId: z.string().nullable(),
  createdAt: z.string(),
});
export type HistorySummary = z.infer<typeof HistorySummarySchema>;

export const HistoryDetailSchema = HistorySummarySchema.extend({
  payload: z.unknown(),
});
export type HistoryDetail = z.infer<typeof HistoryDetailSchema>;

export const HistoryListQuerySchema = z.object({
  type: HistoryTypeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
  search: z.string().optional(),
});
export type HistoryListQuery = z.infer<typeof HistoryListQuerySchema>;

export const HistoryListResponseSchema = z.object({
  items: z.array(HistorySummarySchema),
  nextCursor: z.string().nullable(),
  total: z.number().int().nonnegative().optional(),
});
export type HistoryListResponse = z.infer<typeof HistoryListResponseSchema>;
