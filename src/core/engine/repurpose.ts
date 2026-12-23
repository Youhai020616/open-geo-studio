import { z } from "zod";
import {
  getPlatformContentFormat,
  getPlatformRule,
  lintPlatformPost,
  type PlatformId,
  PlatformIdSchema,
  type PlatformRule,
  type RepurposeDraft,
  type RepurposeInput,
  RepurposeInputSchema,
  type RepurposeResult,
  RepurposeResultSchema,
} from "../../shared/index.js";
import type { LlmClient } from "../providers/llm/interface.js";
import { extractArticleTitle } from "./article-gen.js";

const MAX_REPURPOSE_SOURCE_CHARS = 18_000;
const MAX_PLATFORMS_PER_BATCH = 6;

const RawRepurposeDraftSchema = z.object({
  platform: PlatformIdSchema,
  title: z.string().optional(),
  content: z.string().min(1),
  tags: z.array(z.string()).optional(),
  targetSettings: z.record(z.string(), z.unknown()).optional(),
});

const RawRepurposeBatchSchema = z.object({
  drafts: z.array(RawRepurposeDraftSchema).min(1),
});

export interface RepurposeArticleOptions {
  signal?: AbortSignal;
  resolveHistoryMarkdown?: (
    historyId: string,
  ) => Promise<{ markdown: string; title?: string } | null>;
}

function stripMarkdownForPlainSocial(content: string, platform: PlatformId): string {
  // Reddit natively parses Markdown even with contentFormat: "plain".
  if (platform === "reddit") {
    return content.trim();
  }
  return content
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function sanitizeXueqiuHashes(content: string): string {
  // Xueqiu turns text between any two '#' characters into broken topics.
  const hashes = content.match(/#/g) ?? [];
  if (hashes.length < 2) {
    return content;
  }
  // Remove markdown heading hashes or hashtags while preserving clean prose.
  return content.replace(/^#{1,6}\s+/gm, "").replace(/#/g, "");
}

function normalizeTags(rawTags: readonly string[], rule: PlatformRule): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const tag of rawTags) {
    const stripped = tag.trim().replace(/^#+/, "").replace(/\s+/g, "");
    if (!stripped) {
      continue;
    }
    const key = stripped.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      cleaned.push(stripped);
    }
  }
  if (rule.measuredTopicMax !== null) {
    return cleaned.slice(0, rule.measuredTopicMax);
  }
  return cleaned.slice(0, 8);
}

function describePlatformConstraint(platform: PlatformId): string {
  const rule = getPlatformRule(platform);
  const contentFormat = getPlatformContentFormat(platform);
  const titleHint =
    rule.titleRule === "required"
      ? `title REQUIRED (${rule.titleMin ?? 1}–${rule.titleMax ?? "unlimited"} chars)`
      : rule.titleRule === "first-line"
        ? `title optional or first line (max ${rule.titleMax ?? 300} chars)`
        : "NO separate title (omit title field; put hook inside content)";

  const extras: string[] = [];
  if (rule.measuredTopicMax !== null) {
    extras.push(`at most ${rule.measuredTopicMax} #hashtags`);
  }
  if (rule.hashWarning) {
    extras.push("AVOID bare '#' characters in body (Xueqiu breaks on 2+ '#')");
  }
  if (platform === "twitter") {
    extras.push("NO markdown headings or **bold**, keep <= 280 X-weighted chars (CJK counts as 2)");
  }
  if (platform === "reddit") {
    extras.push(
      "provide value-first discussion tone + optional targetSettings.community subreddit",
    );
  }
  if (contentFormat === "markdown") {
    extras.push("preserve rich Markdown headings, lists, and tables");
  } else if (platform !== "reddit") {
    extras.push("crisp plain text only (no Markdown **bold** or ## headings)");
  }

  return `- ${platform} (${rule.name} / ${rule.zhName}): format=${contentFormat}; ${titleHint}; bodyMax=${rule.bodyMax} (${rule.counting}); ${extras.join("; ")}`;
}

function chunkPlatforms(platforms: readonly PlatformId[]): PlatformId[][] {
  const chunks: PlatformId[][] = [];
  for (let i = 0; i < platforms.length; i += MAX_PLATFORMS_PER_BATCH) {
    chunks.push(platforms.slice(i, i + MAX_PLATFORMS_PER_BATCH));
  }
  return chunks;
}

export async function repurposeArticle(
  llm: LlmClient,
  rawInput: RepurposeInput,
  opts?: RepurposeArticleOptions,
): Promise<RepurposeResult> {
  const input = RepurposeInputSchema.parse(rawInput);

  let sourceMarkdown = input.markdown?.trim() ?? "";
  let sourceTitle = input.title?.trim();

  if (sourceMarkdown.length === 0 && input.historyId) {
    if (!opts?.resolveHistoryMarkdown) {
      throw new Error(
        `Repurpose input referenced historyId '${input.historyId}' without markdown or a resolveHistoryMarkdown hook.`,
      );
    }
    const resolved = await opts.resolveHistoryMarkdown(input.historyId);
    if (!resolved || resolved.markdown.trim().length === 0) {
      throw new Error(`Could not find article markdown for historyId '${input.historyId}'.`);
    }
    sourceMarkdown = resolved.markdown.trim();
    sourceTitle = sourceTitle || resolved.title;
  }

  if (sourceMarkdown.length === 0) {
    throw new Error("Article markdown is required to repurpose content.");
  }

  const resolvedTitle = sourceTitle || extractArticleTitle(sourceMarkdown, "GEO Article");
  const uniquePlatforms = Array.from(new Set(input.platforms));
  const truncatedArticle = sourceMarkdown.slice(0, MAX_REPURPOSE_SOURCE_CHARS);
  const isZh = input.language === "zh";

  const generatedMap = new Map<PlatformId, z.infer<typeof RawRepurposeDraftSchema>>();

  for (const batch of chunkPlatforms(uniquePlatforms)) {
    const constraints = batch.map(describePlatformConstraint).join("\n");

    const system = isZh
      ? [
          "你是跨平台 GEO 引源与社媒内容改写专家，擅长将深度长文拆条为 22 个中英文平台的原生高互动版本。",
          "严格遵守每个平台的字数、标题、格式与话题规则：",
          "- 知乎 / 雪球 / 大鱼号：保留高价值结构化 Markdown 长文（雪球严禁正文出现 2 个及以上 `#`）。",
          "- 小红书 / 抖音 / X (Twitter) / Instagram / LinkedIn / Threads 等短文社媒：输出紧凑自然的纯文本，杜绝残留 `##` 或 `**加粗**`。",
          "- Reddit：真诚社区讨论口吻，避免生硬广告。",
          "每个请求的 platform 必须精确返回 1 条 draft。",
        ].join("\n")
      : [
          "You are a multi-platform GEO citation and social distribution editor converting pillar articles into platform-native drafts.",
          "Strictly obey each platform's title, body length, formatting, and hashtag constraints:",
          "- Long-form Markdown platforms (zhihu, xueqiu, dayu): keep structured rich Markdown (avoid '#' characters on xueqiu).",
          "- Short social platforms (twitter, xiaohongshu, linkedin, instagram, threads, douyin, etc.): emit crisp plain text with zero Markdown syntax.",
          "- Reddit: authentic, value-first discussion format.",
          "Return exactly one draft object for every requested platform.",
        ].join("\n");

    const brandSummary = input.brandDna
      ? `Brand: ${input.brandDna.name}${input.brandDna.voice ? ` | Voice: ${input.brandDna.voice}` : ""}${input.brandDna.url ? ` | URL: ${input.brandDna.url}` : ""}`
      : "";

    const prompt = [
      `Source Title: ${resolvedTitle}`,
      `Output Language: ${input.language}`,
      brandSummary,
      "",
      "Target Platforms & Hard Limits:",
      constraints,
      "",
      "--- SOURCE GEO ARTICLE ---",
      truncatedArticle,
    ]
      .filter(Boolean)
      .join("\n");

    const batchResponse = await llm.generateObject({
      system,
      prompt,
      schema: RawRepurposeBatchSchema,
      schemaName: "RepurposeDraftBatch",
      schemaDescription: "Platform-native repurposed drafts conforming to each platform's limits.",
      temperature: 0.5,
      signal: opts?.signal,
    });

    for (const rawDraft of batchResponse.drafts) {
      if (batch.includes(rawDraft.platform) && !generatedMap.has(rawDraft.platform)) {
        generatedMap.set(rawDraft.platform, rawDraft);
      }
    }
  }

  const drafts: RepurposeDraft[] = uniquePlatforms.map((platform) => {
    const rule = getPlatformRule(platform);
    const contentFormat = getPlatformContentFormat(platform);
    const rawDraft = generatedMap.get(platform);

    const rawContent =
      rawDraft?.content?.trim() || truncatedArticle.slice(0, Math.min(400, rule.bodyMax));
    let content =
      contentFormat === "plain"
        ? stripMarkdownForPlainSocial(rawContent, platform)
        : rawContent.trim();

    if (rule.hashWarning) {
      content = sanitizeXueqiuHashes(content);
    }

    let title: string | undefined;
    if (rule.titleRule === "none") {
      title = undefined;
    } else {
      const candidateTitle = rawDraft?.title?.trim() || resolvedTitle;
      title =
        rule.titleMax !== null && candidateTitle.length > rule.titleMax
          ? candidateTitle.slice(0, rule.titleMax)
          : candidateTitle;
    }

    const tags = normalizeTags(rawDraft?.tags ?? [], rule);
    const mergedTargetSettings =
      input.targetSettings || rawDraft?.targetSettings
        ? {
            ...(rawDraft?.targetSettings ?? {}),
            ...(input.targetSettings ?? {}),
          }
        : undefined;

    const lint = lintPlatformPost({
      platform,
      title,
      content,
      tags,
      mediaCount: input.mediaCount,
      mediaKinds: input.mediaKinds,
      targetSettings: mergedTargetSettings,
    });

    return {
      platform,
      ...(title !== undefined ? { title } : {}),
      content,
      contentFormat,
      tags,
      lint,
      ...(mergedTargetSettings ? { targetSettings: mergedTargetSettings } : {}),
    };
  });

  return RepurposeResultSchema.parse({
    historyId: input.historyId,
    sourceTitle: resolvedTitle,
    language: input.language,
    drafts,
    createdAt: new Date().toISOString(),
  });
}
