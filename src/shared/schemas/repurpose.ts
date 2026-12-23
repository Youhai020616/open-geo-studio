import { z } from "zod";
import { LintResultSchema, MediaKindSchema, PlatformIdSchema } from "../rules/schema.js";
import { ContentLanguageSchema } from "./article.js";
import { BrandDnaSchema } from "./brand.js";

export const RepurposeInputSchema = z
  .object({
    historyId: z.string().min(1).optional(),
    markdown: z.string().min(1).optional(),
    title: z.string().optional(),
    brandDna: BrandDnaSchema.optional(),
    platforms: z.array(PlatformIdSchema).min(1).max(22),
    language: ContentLanguageSchema.default("en"),
    mediaKinds: z.array(MediaKindSchema).optional(),
    mediaCount: z.number().int().nonnegative().optional(),
    targetSettings: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((value) => Boolean(value.historyId || value.markdown), {
    message: "Either historyId or markdown must be provided.",
  });
export type RepurposeInput = z.infer<typeof RepurposeInputSchema>;

export const RepurposeDraftSchema = z.object({
  platform: PlatformIdSchema,
  title: z.string().optional(),
  content: z.string(),
  contentFormat: z.enum(["markdown", "plain"]),
  tags: z.array(z.string()).default([]),
  lint: LintResultSchema,
  targetSettings: z.record(z.string(), z.unknown()).optional(),
});
export type RepurposeDraft = z.infer<typeof RepurposeDraftSchema>;

export const RepurposeResultSchema = z.object({
  historyId: z.string().optional(),
  sourceTitle: z.string().optional(),
  language: ContentLanguageSchema,
  drafts: z.array(RepurposeDraftSchema),
  createdAt: z.string().optional(),
});
export type RepurposeResult = z.infer<typeof RepurposeResultSchema>;
