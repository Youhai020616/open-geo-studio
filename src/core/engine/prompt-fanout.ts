import { z } from "zod";
import {
  type PromptFanoutInput,
  PromptFanoutInputSchema,
  type PromptFanoutResult,
  PromptFanoutResultSchema,
  PromptFanoutSuggestionSchema,
} from "../../shared/index.js";
import type { LlmClient } from "../providers/llm/interface.js";

const PromptFanoutPayloadSchema = z.object({
  suggestions: z.array(PromptFanoutSuggestionSchema).min(1),
});

export interface GeneratePromptFanoutOptions {
  signal?: AbortSignal;
}

export async function generatePromptFanout(
  llm: LlmClient,
  rawInput: PromptFanoutInput,
  opts?: GeneratePromptFanoutOptions,
): Promise<PromptFanoutResult> {
  const input = PromptFanoutInputSchema.parse(rawInput);
  const isZh = input.language === "zh";

  const system = isZh
    ? [
        "你是面向 ChatGPT、Perplexity、DeepSeek、豆包（Doubao）、Kimi 与通义千问的 GEO（生成式引擎优化）选题顾问。",
        "请围绕种子主题拆解真实用户会向 AI 搜索引擎提出的自然语言问题（AI Prompt Fan-out）。",
        "覆盖多元意图（informational / comparative / transactional / navigational / troubleshooting），每条给出适合产出高引用 GEO 长文的标题、切入角度、核心关键词和 AI 引用机会说明。",
        "所有文本字段请使用自然地道的简体中文（专业技术术语可保留英文）。",
      ].join("\n")
    : [
        "You are a GEO (Generative Engine Optimization) editorial strategist targeting ChatGPT Search, Perplexity, Google AI Overviews, Claude, DeepSeek, and Doubao.",
        "Expand the seed topic into real natural-language prompts users ask AI answer engines (AI Prompt Fan-out).",
        "Cover diverse intents (informational, comparative, transactional, navigational, troubleshooting), and pair each prompt with a citation-worthy pillar article title, clear editorial angle, target keywords, and why AI engines cite this angle.",
      ].join("\n");

  const brandContext = input.brandDna
    ? [
        `Brand Name: ${input.brandDna.name}`,
        input.brandDna.product ? `Product: ${input.brandDna.product}` : "",
        input.brandDna.audience ? `Target Audience: ${input.brandDna.audience}` : "",
        input.brandDna.advantages.length > 0
          ? `Key Differentiators: ${input.brandDna.advantages.join("; ")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  const prompt = [
    `Seed Topic: ${input.seedTopic}`,
    `Language: ${input.language}`,
    `Requested Count: ${input.count}`,
    brandContext ? `\nBrand Context:\n${brandContext}` : "",
    `\nReturn exactly ${input.count} high-value, non-overlapping AI search prompt suggestions.`,
  ]
    .filter(Boolean)
    .join("\n");

  const payload = await llm.generateObject({
    system,
    prompt,
    schema: PromptFanoutPayloadSchema,
    schemaName: "PromptFanoutSuggestions",
    schemaDescription: "Real AI search questions and citation-worthy GEO article angles.",
    temperature: 0.6,
    signal: opts?.signal,
  });

  return PromptFanoutResultSchema.parse({
    seedTopic: input.seedTopic,
    language: input.language,
    suggestions: payload.suggestions.slice(0, input.count),
    generatedAt: new Date().toISOString(),
  });
}
