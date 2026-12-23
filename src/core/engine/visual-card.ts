import { createHash } from "node:crypto";
import {
  getPlatformRule,
  type LintResult,
  lintPlatformPost,
  type VisualCardInput,
  VisualCardInputSchema,
  type VisualCardResult,
  VisualCardResultSchema,
} from "../../shared/index.js";
import {
  createSatoriImageProvider,
  type ImageProvider,
  type ImageRendererOptions,
} from "../providers/image/index.js";
import type { LlmClient } from "../providers/llm/interface.js";

export interface SaveVisualCardAssetInput {
  buffer: Buffer;
  mimeType: "image/png";
  width: number;
  height: number;
  name: string;
  tags: string[];
}

export interface SaveVisualCardAssetResult {
  assetId: string;
  imageUrl: string;
}

export interface VisualCardDependencies {
  renderer?: ImageProvider;
  rendererOptions?: ImageRendererOptions;
  saveAsset?: (asset: SaveVisualCardAssetInput) => Promise<SaveVisualCardAssetResult>;
  llm?: LlmClient;
  signal?: AbortSignal;
}

export interface VisualCardGenerationOutput {
  result: VisualCardResult;
  buffer: Buffer;
  mimeType: "image/png";
  fontsUsed: string[];
}

function buildAssetFilename(input: VisualCardInput): string {
  const ratioSlug = input.ratio.replace(":", "x");
  return `${input.templateId}-${ratioSlug}.png`;
}

async function generateCardCaption(
  llm: LlmClient,
  input: VisualCardInput,
  signal?: AbortSignal,
): Promise<string> {
  const isZh = input.language === "zh";
  const targetRule = input.targetPlatform ? getPlatformRule(input.targetPlatform) : undefined;
  const maxChars = targetRule ? Math.min(targetRule.bodyMax, 450) : 260;

  const system = isZh
    ? "你是精炼的社媒视觉配文撰写专家。只输出纯文本配文，不要包含多余说明或 Markdown 标题语法。"
    : "You write concise, engaging social media captions paired with visual cards. Return plain text only without preamble or Markdown headings.";

  const prompt = [
    `Card Headline: ${input.headline}`,
    input.subline ? `Card Subline: ${input.subline}` : "",
    input.brandDna ? `Brand: ${input.brandDna.name}` : "",
    targetRule ? `Target Platform: ${targetRule.name} (limit <= ${maxChars} chars)` : "",
    `Language: ${input.language}`,
    "Write one crisp, high-signal caption to accompany this visual card.",
  ]
    .filter(Boolean)
    .join("\n");

  const response = await llm.generateText({
    system,
    prompt,
    temperature: 0.6,
    maxOutputTokens: 256,
    signal,
  });

  return response.text
    .replace(/^["“”'`]+|["“”'`]+$/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .trim();
}

export async function generateVisualCard(
  rawInput: VisualCardInput,
  deps: VisualCardDependencies = {},
): Promise<VisualCardGenerationOutput> {
  const input = VisualCardInputSchema.parse(rawInput);

  if (input.mode === "ai-edit") {
    throw new Error(
      "Visual card mode 'ai-edit' is scheduled for v0.1.1; use deterministic 'satori' mode in v0.1.0.",
    );
  }

  const renderer = deps.renderer ?? createSatoriImageProvider();
  const rendered = await renderer.renderCard(input, {
    ...deps.rendererOptions,
    signal: deps.signal ?? deps.rendererOptions?.signal,
  });

  let assetId: string;
  let imageUrl: string;

  if (deps.saveAsset) {
    const saved = await deps.saveAsset({
      buffer: rendered.buffer,
      mimeType: rendered.mimeType,
      width: rendered.width,
      height: rendered.height,
      name: buildAssetFilename(input),
      tags: ["visual-card", input.templateId, input.ratio],
    });
    assetId = saved.assetId;
    imageUrl = saved.imageUrl;
  } else {
    const digest = createHash("sha256").update(rendered.buffer).digest("hex").slice(0, 12);
    assetId = `card_${digest}`;
    imageUrl = `/api/assets/${assetId}`;
  }

  let caption: string | undefined;
  let lint: LintResult | undefined;

  if (input.generateCaption && deps.llm) {
    caption = await generateCardCaption(deps.llm, input, deps.signal);
    if (input.targetPlatform) {
      const rule = getPlatformRule(input.targetPlatform);
      const title =
        rule.titleRule === "required"
          ? rule.titleMax !== null
            ? input.headline.slice(0, rule.titleMax)
            : input.headline
          : undefined;
      lint = lintPlatformPost({
        platform: input.targetPlatform,
        title,
        content: caption,
        mediaCount: 1,
        mediaKinds: ["image"],
      });
    }
  } else if (input.targetPlatform) {
    const rule = getPlatformRule(input.targetPlatform);
    const title =
      rule.titleRule === "required"
        ? rule.titleMax !== null
          ? input.headline.slice(0, rule.titleMax)
          : input.headline
        : undefined;
    lint = lintPlatformPost({
      platform: input.targetPlatform,
      title,
      content: input.subline?.trim() || input.headline,
      mediaCount: 1,
      mediaKinds: ["image"],
    });
  }

  const result = VisualCardResultSchema.parse({
    assetId,
    imageUrl,
    width: rendered.width,
    height: rendered.height,
    ratio: rendered.ratio,
    templateId: rendered.templateId,
    ...(caption !== undefined ? { caption } : {}),
    ...(lint !== undefined ? { lint } : {}),
    createdAt: new Date().toISOString(),
  });

  return {
    result,
    buffer: rendered.buffer,
    mimeType: rendered.mimeType,
    fontsUsed: rendered.fontsUsed,
  };
}
