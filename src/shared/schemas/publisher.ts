import { z } from "zod";

export const PublishAssetRefSchema = z.object({
  assetId: z.string().min(1),
  diskPath: z.string().optional(),
  apiUrl: z.string().min(1),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  alt: z.string().optional(),
});
export type PublishAssetRef = z.infer<typeof PublishAssetRefSchema>;

export const PublishDraftMetadataSchema = z.object({
  jsonLd: z.record(z.string(), z.unknown()).optional(),
  llmsTxt: z.string().optional(),
  geoScore: z.number().optional(),
  targetAccountId: z.string().optional(),
  targetSettings: z.record(z.string(), z.unknown()).optional(),
});
export type PublishDraftMetadata = z.infer<typeof PublishDraftMetadataSchema>;

export const PublishDraftSchema = z.object({
  draftId: z.string().min(1),
  historyItemId: z.string().optional(),
  title: z.string().optional(),
  content: z.string(),
  contentFormat: z.enum(["markdown", "plain"]).default("plain"),
  platform: z.string().optional(),
  tags: z.array(z.string()).optional().default([]),
  assets: z.array(PublishAssetRefSchema).default([]),
  targetAccountIds: z.array(z.string().min(1)).optional(),
  metadata: PublishDraftMetadataSchema.optional(),
});
export type PublishDraft = z.infer<typeof PublishDraftSchema>;

export const ValidationProblemSchema = z.object({
  code: z.string().min(1),
  field: z.string().min(1),
  message: z.string().min(1),
  severity: z.enum(["error", "warning", "info"]).default("error"),
});
export type ValidationProblem = z.infer<typeof ValidationProblemSchema>;

export const PUBLISH_ERROR_CODES = [
  "UNAUTHORIZED",
  "QUOTA_EXCEEDED",
  "FORBIDDEN_SCOPE",
  "NOT_FOUND",
  "CONFLICT",
  "GONE",
  "VALIDATION_FAILED",
  "RATE_LIMITED",
  "NETWORK_ERROR",
] as const;

export const PublishErrorCodeSchema = z.enum(PUBLISH_ERROR_CODES);
export type PublishErrorCode = z.infer<typeof PublishErrorCodeSchema>;

export const PublishModeSchema = z.enum(["export", "draft", "published"]);
export type PublishMode = z.infer<typeof PublishModeSchema>;

export const PublishAccountResultSchema = z.object({
  accountId: z.string().min(1),
  platform: z.string().optional(),
  ok: z.boolean(),
  idempotencyKey: z.string().optional(),
  replayed: z.boolean().optional(),
  externalId: z.string().optional(),
  externalUrl: z.string().optional(),
  problems: z.array(ValidationProblemSchema).optional(),
  errorCode: PublishErrorCodeSchema.optional(),
  errorMessage: z.string().optional(),
  retryAfterSeconds: z.number().int().nonnegative().optional(),
  missingScopes: z.array(z.string()).optional(),
});
export type PublishAccountResult = z.infer<typeof PublishAccountResultSchema>;

export const PublishResultSchema = z.object({
  ok: z.boolean(),
  adapterId: z.string().min(1),
  mode: PublishModeSchema,
  idempotencyKey: z.string().optional(),
  replayed: z.boolean().optional(),
  externalId: z.string().optional(),
  externalUrl: z.string().optional(),
  outputPath: z.string().optional(),
  problems: z.array(ValidationProblemSchema).optional(),
  errorCode: PublishErrorCodeSchema.optional(),
  errorMessage: z.string().optional(),
  retryAfterSeconds: z.number().int().nonnegative().optional(),
  missingScopes: z.array(z.string()).optional(),
  accountResults: z.array(PublishAccountResultSchema).optional(),
});
export type PublishResult = z.infer<typeof PublishResultSchema>;

export const FreepostCredentialCheckSchema = z.object({
  connected: z.boolean(),
  plan: z.string().nullable(),
  scopes: z.array(z.string()).nullable(),
  missingScopes: z.array(z.string()),
  overprivilegedScopes: z.array(z.string()),
  postsLeftToday: z.number().int().nonnegative().nullable(),
  accountsCount: z.number().int().nonnegative(),
  errorCode: PublishErrorCodeSchema.optional(),
  errorMessage: z.string().optional(),
});
export type FreepostCredentialCheck = z.infer<typeof FreepostCredentialCheckSchema>;

export const FreepostAccountSchema = z.object({
  id: z.string().min(1),
  provider: z.string().optional(),
  externalId: z.string().optional(),
  name: z.string().optional(),
  handle: z.string().optional(),
  platform: z.string().min(1),
  status: z.string().min(1),
  canPublishNow: z.boolean().optional(),
  postsLeftToday: z.number().int().nonnegative().nullable().optional(),
  nextAllowedPublishAt: z.string().nullable().optional(),
  capabilities: z.record(z.string(), z.unknown()).optional(),
});
export type FreepostAccount = z.infer<typeof FreepostAccountSchema>;

export const FreepostAccountsResponseSchema = z.object({
  accounts: z.array(FreepostAccountSchema),
  supportedPlatforms: z.array(z.string()).default([]),
  postCreationsLeftToday: z.number().int().nonnegative().nullable().optional(),
});
export type FreepostAccountsResponse = z.infer<typeof FreepostAccountsResponseSchema>;

export const PublisherCapabilitiesSchema = z.object({
  supportsMarkdown: z.boolean(),
  supportsMedia: z.boolean(),
  supportsValidate: z.boolean(),
  supportsAccounts: z.boolean().optional().default(false),
  draftOnlyDefault: z.boolean(),
});
export type PublisherCapabilities = z.infer<typeof PublisherCapabilitiesSchema>;

export const PublisherStatusSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  configured: z.boolean(),
  source: z.enum(["config", "env", "none"]).optional(),
  capabilities: PublisherCapabilitiesSchema,
  baseUrl: z.string().optional(),
});
export type PublisherStatus = z.infer<typeof PublisherStatusSchema>;

export const PublisherTestRequestSchema = z.object({
  apiKey: z.string().min(1).optional(),
  baseUrl: z.string().url().optional(),
  requireMediaScope: z.boolean().optional().default(false),
});
export type PublisherTestRequest = z.infer<typeof PublisherTestRequestSchema>;

export const PublisherValidateRequestSchema = z.object({
  draft: PublishDraftSchema,
  accountIds: z.array(z.string().min(1)).optional(),
});
export type PublisherValidateRequest = z.infer<typeof PublisherValidateRequestSchema>;

export const PublisherPublishRequestSchema = z.object({
  draft: PublishDraftSchema,
  accountId: z.string().min(1).optional(),
  accountIds: z.array(z.string().min(1)).optional(),
  dryRun: z.boolean().optional().default(false),
});
export type PublisherPublishRequest = z.infer<typeof PublisherPublishRequestSchema>;
