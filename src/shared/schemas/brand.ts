import { z } from "zod";

export const BrandColorsSchema = z.object({
  primary: z.string().default("#0f172a"),
  secondary: z.string().default("#334155"),
  accent: z.string().default("#2563eb"),
  background: z.string().default("#ffffff"),
  text: z.string().default("#0f172a"),
});
export type BrandColors = z.infer<typeof BrandColorsSchema>;

export const BrandDnaSchema = z.object({
  name: z.string().min(1),
  tagline: z.string().optional(),
  url: z.string().optional(),
  product: z.string().default(""),
  advantages: z.array(z.string()).default([]),
  audience: z.string().default(""),
  voice: z.string().default(""),
  keywords: z.array(z.string()).default([]),
  colors: BrandColorsSchema.optional(),
  logoAssetId: z.string().nullable().optional(),
  language: z.enum(["en", "zh"]).optional(),
});
export type BrandDna = z.infer<typeof BrandDnaSchema>;

export const BrandProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  url: z.string().nullable().optional(),
  dna: BrandDnaSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BrandProfile = z.infer<typeof BrandProfileSchema>;

export const BrandProfileUpsertInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  url: z.string().nullable().optional(),
  dna: BrandDnaSchema,
});
export type BrandProfileUpsertInput = z.infer<typeof BrandProfileUpsertInputSchema>;

export const CrawlRequestSchema = z.object({
  url: z.string().url(),
  extractBrand: z.boolean().optional().default(false),
});
export type CrawlRequest = z.infer<typeof CrawlRequestSchema>;

export const CrawlResponseSchema = z.object({
  url: z.string(),
  finalUrl: z.string(),
  title: z.string(),
  description: z.string().optional(),
  markdown: z.string(),
  extractedBy: z.enum(["builtin", "firecrawl"]),
  brandDna: BrandDnaSchema.optional(),
});
export type CrawlResponse = z.infer<typeof CrawlResponseSchema>;
