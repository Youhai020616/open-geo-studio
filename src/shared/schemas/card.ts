import { z } from "zod";
import { LintResultSchema, PlatformIdSchema } from "../rules/schema.js";
import { ContentLanguageSchema } from "./article.js";
import { BrandDnaSchema } from "./brand.js";

export const VISUAL_CARD_RATIOS = ["16:9", "3:4", "1:1"] as const;
export const VisualCardRatioSchema = z.enum(VISUAL_CARD_RATIOS);
export type VisualCardRatio = z.infer<typeof VisualCardRatioSchema>;

export const VISUAL_CARD_TEMPLATES = ["editorial-hero", "xhs-cover", "social-quote"] as const;
export const VisualCardTemplateIdSchema = z.enum(VISUAL_CARD_TEMPLATES);
export type VisualCardTemplateId = z.infer<typeof VisualCardTemplateIdSchema>;

export const VisualCardModeSchema = z.enum(["satori", "ai-edit"]);
export type VisualCardMode = z.infer<typeof VisualCardModeSchema>;

export const VisualCardInputSchema = z.object({
  mode: VisualCardModeSchema.default("satori"),
  ratio: VisualCardRatioSchema.default("3:4"),
  templateId: VisualCardTemplateIdSchema.default("xhs-cover"),
  headline: z.string().min(1).max(200),
  subline: z.string().max(400).optional(),
  eyebrow: z.string().max(80).optional(),
  badge: z.string().max(40).optional(),
  footerText: z.string().max(120).optional(),
  brandDna: BrandDnaSchema.optional(),
  accentColor: z.string().optional(),
  backgroundColor: z.string().optional(),
  textColor: z.string().optional(),
  theme: z.enum(["light", "dark", "brand"]).optional().default("brand"),
  language: ContentLanguageSchema.optional().default("en"),
  templateAssetId: z.string().optional(),
  generateCaption: z.boolean().optional().default(false),
  targetPlatform: PlatformIdSchema.optional(),
});
export type VisualCardInput = z.infer<typeof VisualCardInputSchema>;

export const VisualCardResultSchema = z.object({
  historyId: z.string().optional(),
  assetId: z.string().min(1),
  imageUrl: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  ratio: VisualCardRatioSchema,
  templateId: VisualCardTemplateIdSchema,
  caption: z.string().optional(),
  lint: LintResultSchema.optional(),
  createdAt: z.string().optional(),
});
export type VisualCardResult = z.infer<typeof VisualCardResultSchema>;
