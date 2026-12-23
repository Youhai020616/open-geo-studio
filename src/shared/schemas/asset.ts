import { z } from "zod";

export const AssetSourceSchema = z.enum(["upload", "article_ai", "card_satori", "card_ai"]);
export type AssetSource = z.infer<typeof AssetSourceSchema>;

export const AssetMimeTypeSchema = z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]);
export type AssetMimeType = z.infer<typeof AssetMimeTypeSchema>;

export const AssetRecordSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  url: z.string().min(1),
  diskPath: z.string().optional(),
  mimeType: AssetMimeTypeSchema,
  sizeBytes: z.number().int().nonnegative(),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
  sha256: z.string().min(1),
  tags: z.array(z.string()).default([]),
  source: AssetSourceSchema.default("upload"),
  createdAt: z.string(),
});
export type AssetRecord = z.infer<typeof AssetRecordSchema>;

export const AssetListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
  tag: z.string().optional(),
  search: z.string().optional(),
  source: AssetSourceSchema.optional(),
});
export type AssetListQuery = z.infer<typeof AssetListQuerySchema>;

export const AssetListResponseSchema = z.object({
  assets: z.array(AssetRecordSchema),
  nextCursor: z.string().nullable(),
  total: z.number().int().nonnegative(),
});
export type AssetListResponse = z.infer<typeof AssetListResponseSchema>;
