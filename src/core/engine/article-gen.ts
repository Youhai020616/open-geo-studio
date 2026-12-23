import { createHash } from "node:crypto";
import {
  type ArticleAssetRef,
  type ArticleBundle,
  ArticleBundleSchema,
  type ArticleGenerateInput,
  ArticleGenerateInputSchema,
  type ArticleStage,
  type BrandDna,
  type ContentLanguage,
} from "../../shared/index.js";
import type { LlmClient } from "../providers/llm/interface.js";
import { scoreArticle } from "./article-scorer.js";

export interface HeroCardHookContext {
  title: string;
  summary: string;
  language: ContentLanguage;
  brandDna?: BrandDna;
}

export interface GenerateArticleHooks {
  onStage?: (stage: ArticleStage, message?: string) => void | Promise<void>;
  onDelta?: (text: string) => void | Promise<void>;
  onImage?: (asset: ArticleAssetRef) => void | Promise<void>;
  onGenerateHeroCard?: (ctx: HeroCardHookContext) => Promise<ArticleAssetRef | null>;
  imageProvider?: "satori" | "noop";
  signal?: AbortSignal;
}

export interface ExtractedFaqItem {
  question: string;
  answer: string;
}

const AI_PREAMBLE_LINE_RE =
  /^(?:sure[!,.:\s]|certainly[!,.:\s]|of course[!,.:\s]|here(?:'s| is)\b|below is\b|absolutely[!,.:\s]|great[!,.:\s]|i(?:'ve| have)\s+(?:written|created|drafted|prepared)|好的[！!，,。:\s]|当然[！!，,。:\s]|没问题[！!，,。:\s]|以下(?:是|为您)|下面(?:是|为您)|这(?:是|篇)为您)/i;

const IMAGE_PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /<<\s*IMAGE_PROMPT\s*:[\s\S]*?>>/gi,
  /\[\s*IMAGE(?:_PROMPT)?\s*(?:_\d+|\d+|:\s*[^\]]*)\s*\]/gi,
  /<!--\s*IMAGE(?:_PROMPT)?[\s\S]*?-->/gi,
  /!\[[^\]]*\]\(\s*(?:<<[^>]+>>|placeholder|image_placeholder|TODO)[^)]*\)/gi,
];

const FAQ_SECTION_HEADING_RE = /(?:faq|frequently asked|q\s*&\s*a|常见(?:问题|问答)|疑难解答)/i;

/**
 * Strips outer markdown code fences and EN/ZH conversational LLM preambles
 * before the article's opening heading or first substantive paragraph.
 */
export function stripAiPreamble(raw: string): string {
  let text = raw.trim();

  // Unwrap an outer ```markdown ... ``` fence if the entire article is fenced.
  const fullFenceMatch = /^```(?:markdown|md)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(text);
  if (fullFenceMatch?.[1]) {
    text = fullFenceMatch[1].trim();
  }

  // If there is an H1 heading preceded only by conversational preamble / divider lines, slice from H1.
  const lines = text.split(/\r?\n/);
  const h1Index = lines.findIndex((line) => /^#\s+\S+/.test(line.trim()));
  if (h1Index > 0) {
    const beforeH1 = lines.slice(0, h1Index).filter((line) => line.trim().length > 0);
    const looksLikePreamble =
      beforeH1.length <= 4 &&
      beforeH1.every(
        (line) =>
          AI_PREAMBLE_LINE_RE.test(line.trim()) ||
          /^[-*_]{3,}$/.test(line.trim()) ||
          /^```/.test(line.trim()),
      );
    if (looksLikePreamble) {
      return lines.slice(h1Index).join("\n").trim();
    }
  }

  // Fallback when no H1 exists: drop leading single-line conversational chatter.
  while (lines.length > 1) {
    const first = (lines[0] ?? "").trim();
    if (first.length === 0) {
      lines.shift();
      continue;
    }
    if (AI_PREAMBLE_LINE_RE.test(first) || /^[-*_]{3,}$/.test(first)) {
      lines.shift();
      continue;
    }
    break;
  }

  return lines.join("\n").trim();
}

/**
 * Removes any accidental `<<IMAGE_PROMPT: ...>>`, `[IMAGE_1]`, or broken placeholder tokens.
 */
export function stripImagePlaceholders(markdown: string): string {
  let output = markdown;
  for (const pattern of IMAGE_PLACEHOLDER_PATTERNS) {
    output = output.replace(pattern, "");
  }
  return output.replace(/\n{3,}/g, "\n\n").trim();
}

export function extractArticleTitle(markdown: string, fallbackTopic: string): string {
  for (const line of markdown.split(/\r?\n/)) {
    const match = /^#\s+(.+?)\s*#*$/.exec(line.trim());
    if (match?.[1]) {
      return match[1].replace(/[*_`]/g, "").trim();
    }
  }
  return fallbackTopic.trim();
}

export function slugifyTitle(title: string): string {
  const ascii = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);

  if (ascii.length >= 3) {
    return ascii;
  }
  const shortHash = createHash("sha256").update(title).digest("hex").slice(0, 10);
  return ascii.length > 0 ? `${ascii}-${shortHash}` : `geo-article-${shortHash}`;
}

export function extractArticleSummary(markdown: string, maxLength = 220): string {
  const withoutCode = markdown.replace(/```[\s\S]*?```/g, "");
  const blocks = withoutCode.split(/\r?\n\s*\r?\n/);
  for (const block of blocks) {
    const trimmed = block.trim();
    if (
      trimmed.length === 0 ||
      /^#{1,6}\s+/.test(trimmed) ||
      /^!\[/.test(trimmed) ||
      /^\|/.test(trimmed) ||
      /^[-*_]{3,}$/.test(trimmed)
    ) {
      continue;
    }
    const clean = trimmed
      .replace(/^\s*>\s?/gm, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[*_`]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (clean.length >= 24) {
      return clean.length > maxLength ? `${clean.slice(0, maxLength - 1).trimEnd()}…` : clean;
    }
  }
  return extractArticleTitle(markdown, "GEO Article").slice(0, maxLength);
}

/**
 * Extracts structured Q&A pairs from FAQ headings (`## FAQ` -> `### Question?` + answer)
 * or standalone `### ...?` / `**Q:**` patterns for Schema.org FAQPage JSON-LD.
 */
export function extractFaqItems(markdown: string): ExtractedFaqItem[] {
  const withoutCode = markdown.replace(/```[\s\S]*?```/g, "");
  const lines = withoutCode.split(/\r?\n/);
  const items: ExtractedFaqItem[] = [];

  let inFaqSection = false;
  let currentQuestion: string | null = null;
  let currentAnswerLines: string[] = [];

  const flushCurrent = () => {
    if (!currentQuestion) {
      return;
    }
    const answer = currentAnswerLines
      .join(" ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[*_`]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (answer.length >= 8) {
      items.push({
        question: currentQuestion.replace(/^(?:Q\d*[:：]\s*|问\d*[:：]\s*)/i, "").trim(),
        answer,
      });
    }
    currentQuestion = null;
    currentAnswerLines = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const headingMatch = /^(#{2,4})\s+(.+?)\s*#*$/.exec(line);

    if (headingMatch?.[1] && headingMatch[2]) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].replace(/[*_`]/g, "").trim();

      if (level === 2) {
        flushCurrent();
        inFaqSection = FAQ_SECTION_HEADING_RE.test(headingText);
        continue;
      }

      if (level >= 3 && (inFaqSection || /[?？]\s*$/.test(headingText))) {
        flushCurrent();
        currentQuestion = headingText;
        continue;
      }

      if (inFaqSection) {
        flushCurrent();
      }
      continue;
    }

    // Handle inline **Q: ...** inside FAQ sections
    const boldQMatch = /^\*\*(?:Q\d*[:：]|问\d*[:：])\s*(.+?)\*\*$/i.exec(line);
    if (inFaqSection && boldQMatch?.[1]) {
      flushCurrent();
      currentQuestion = boldQMatch[1].trim();
      continue;
    }

    if (currentQuestion) {
      if (line.length === 0) {
        if (currentAnswerLines.length > 0) {
          flushCurrent();
        }
      } else if (!/^[-*_]{3,}$/.test(line)) {
        currentAnswerLines.push(line.replace(/^(?:\*\*A[:：]\*\*|A[:：]|答[:：])\s*/i, ""));
      }
    }
  }

  flushCurrent();
  return items.slice(0, 12);
}

export function buildArticleJsonLd(opts: {
  title: string;
  summary: string;
  slug: string;
  language: ContentLanguage;
  brandDna?: BrandDna;
  markdown: string;
  publishedAt: string;
  heroImageUrl?: string;
}): Record<string, unknown> {
  const brandName = opts.brandDna?.name?.trim() || "OpenGEO Studio";
  const brandUrl = opts.brandDna?.url?.trim();
  const orgNode: Record<string, unknown> = {
    "@type": "Organization",
    name: brandName,
    ...(brandUrl ? { url: brandUrl } : {}),
  };

  const articleNode: Record<string, unknown> = {
    "@type": "Article",
    headline: opts.title,
    description: opts.summary,
    inLanguage: opts.language === "zh" ? "zh-CN" : "en",
    datePublished: opts.publishedAt,
    dateModified: opts.publishedAt,
    author: orgNode,
    publisher: orgNode,
    ...(brandUrl ? { mainEntityOfPage: `${brandUrl.replace(/\/+$/, "")}/${opts.slug}` } : {}),
    ...(opts.heroImageUrl ? { image: opts.heroImageUrl } : {}),
  };

  const faqItems = extractFaqItems(opts.markdown);
  if (faqItems.length === 0) {
    return {
      "@context": "https://schema.org",
      ...articleNode,
    };
  }

  const faqNode: Record<string, unknown> = {
    "@type": "FAQPage",
    mainEntity: faqItems.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };

  return {
    "@context": "https://schema.org",
    "@graph": [articleNode, faqNode],
  };
}

export function buildLlmsTxtSnippet(opts: {
  title: string;
  summary: string;
  slug: string;
  brandDna?: BrandDna;
  markdown: string;
}): string {
  const siteName = opts.brandDna?.name?.trim() || opts.title;
  const baseUrl = opts.brandDna?.url?.trim().replace(/\/+$/, "");
  const articleUrl = baseUrl ? `${baseUrl}/${opts.slug}` : `/${opts.slug}`;
  const tagline = opts.brandDna?.tagline?.trim() || opts.summary;

  const h2Headings = opts.markdown
    .replace(/```[\s\S]*?```/g, "")
    .split(/\r?\n/)
    .map((line) => /^##\s+(.+?)\s*#*$/.exec(line.trim())?.[1])
    .filter((heading): heading is string => Boolean(heading))
    .map((heading) => heading.replace(/[*_`]/g, "").trim())
    .slice(0, 6);

  const lines: string[] = [
    `# ${siteName}`,
    "",
    `> ${tagline}`,
    "",
    "## Featured GEO Guide",
    `- [${opts.title}](${articleUrl}): ${opts.summary}`,
  ];

  if (h2Headings.length > 0) {
    lines.push("", "## Key Sections");
    for (const heading of h2Headings) {
      lines.push(`- ${heading}`);
    }
  }

  if (opts.brandDna && opts.brandDna.advantages.length > 0) {
    lines.push("", "## Verified Capabilities");
    for (const adv of opts.brandDna.advantages.slice(0, 5)) {
      lines.push(`- ${adv}`);
    }
  }

  return lines.join("\n");
}

function insertHeroImageMarkdown(
  markdown: string,
  asset: ArticleAssetRef,
  fallbackAlt: string,
): string {
  const alt = (asset.alt?.trim() || fallbackAlt).replace(/[\r\n\]]+/g, " ");
  const imageLine = `![${alt}](${asset.url})`;
  const lines = markdown.split(/\r?\n/);
  const h1Index = lines.findIndex((line) => /^#\s+\S+/.test(line.trim()));

  if (h1Index === -1) {
    return `${imageLine}\n\n${markdown}`;
  }

  const before = lines.slice(0, h1Index + 1);
  const after = lines.slice(h1Index + 1);
  while (after[0]?.trim() === "") {
    after.shift();
  }
  return [...before, "", imageLine, "", ...after].join("\n");
}

function buildArticlePrompts(
  input: ArticleGenerateInput,
  allowImagePlaceholders: boolean,
): { system: string; prompt: string } {
  const isZh = input.language === "zh";
  const targetWords = input.targetWords ?? (isZh ? 1600 : 1400);

  const system = isZh
    ? [
        "你是顶级 GEO（生成式引擎优化）与技术内容架构师，擅长创作易被 ChatGPT、Perplexity、DeepSeek、豆包、Kimi 与 Google AI Overviews 引用的权威长文。",
        "严格要求：",
        "1. 直接以单个 `# 标题`（H1）开始输出纯净 Markdown 正文，严禁输出任何寒暄语（如“好的，以下是...”或外层 ```markdown 围栏）。",
        "2. 开篇首段立即给出直答核心结论（TL;DR / 引用块），自然融入核心主题词。",
        "3. 使用清晰层级（1 个 H1 + 4–6 个 H2 + 必要 H3）、要点列表与可核验事实/量化对比数据。",
        input.includeComparisonTable ? "4. 必须包含至少 1 张结构清晰的 Markdown 对比表。" : "",
        input.includeFaq
          ? "5. 文末必须包含 `## 常见问题（FAQ）` 章节，至少 3 个 `### 问题？` 子标题与简明直答。"
          : "",
        "6. 结尾给出清晰、客观、可执行的下一步行动清单（CTA）。",
        allowImagePlaceholders
          ? "7. 严禁输出 Base64 图片或虚构外链图片。"
          : "7. 严禁输出任何 `<<IMAGE_PROMPT: ...>>` 或 `[IMAGE_1]` 图片占位符。",
      ]
        .filter(Boolean)
        .join("\n")
    : [
        "You are an expert GEO (Generative Engine Optimization) and technical editorial writer crafting authoritative pillar articles cited by ChatGPT Search, Perplexity, Google AI Overviews, Claude, and DeepSeek.",
        "Strict rules:",
        "1. Start IMMEDIATELY with a single `# Title` (H1) in clean Markdown. NEVER output conversational preamble (e.g. 'Sure! Here is...') or outer ```markdown fences.",
        "2. Open with a direct-answer summary paragraph or TL;DR blockquote incorporating the primary topic.",
        "3. Use crisp hierarchy (1 H1, 4–6 H2s, supporting H3s), scannable lists, and concrete numbers, benchmarks, dates, or source citations.",
        input.includeComparisonTable
          ? "4. Include at least one structured Markdown comparison or benchmark table."
          : "",
        input.includeFaq
          ? "5. Include a `## Frequently Asked Questions (FAQ)` section with at least 3 `### Question?` headings and concise direct answers."
          : "",
        "6. Conclude with a practical call-to-action (CTA) and actionable next steps.",
        allowImagePlaceholders
          ? "7. Never embed Base64 data URIs or broken external image URLs."
          : "7. Never emit any `<<IMAGE_PROMPT: ...>>` or `[IMAGE_1]` placeholders.",
      ]
        .filter(Boolean)
        .join("\n");

  const brandBlock = input.brandDna
    ? [
        `Brand Name: ${input.brandDna.name}`,
        input.brandDna.url ? `Website: ${input.brandDna.url}` : "",
        input.brandDna.product ? `Product / Offering: ${input.brandDna.product}` : "",
        input.brandDna.advantages.length > 0
          ? `Differentiators: ${input.brandDna.advantages.join("; ")}`
          : "",
        input.brandDna.audience ? `Target Audience: ${input.brandDna.audience}` : "",
        input.brandDna.voice ? `Brand Voice: ${input.brandDna.voice}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  const prompt = [
    `Topic: ${input.topic}`,
    input.keywords.length > 0 ? `Target Keywords: ${input.keywords.join(", ")}` : "",
    `Language: ${input.language}`,
    `Target Length: ~${targetWords} ${isZh ? "Chinese characters / bilingual tokens" : "words"}`,
    input.tone ? `Tone: ${input.tone}` : "",
    brandBlock ? `\nBrand DNA (weave naturally, never sound like spam):\n${brandBlock}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return { system, prompt };
}

export async function generateGeoArticle(
  llm: LlmClient,
  rawInput: ArticleGenerateInput,
  hooks?: GenerateArticleHooks,
): Promise<ArticleBundle> {
  const input = ArticleGenerateInputSchema.parse(rawInput);
  const effectiveImageProvider = hooks?.imageProvider ?? (input.includeImages ? "satori" : "noop");
  const shouldGenerateHero =
    input.includeImages &&
    effectiveImageProvider !== "noop" &&
    typeof hooks?.onGenerateHeroCard === "function";

  await hooks?.onStage?.("writing", "Generating GEO pillar article");

  const { system, prompt } = buildArticlePrompts(input, shouldGenerateHero);

  let rawMarkdown = "";
  if (input.stream) {
    for await (const chunk of llm.streamText({
      system,
      prompt,
      signal: hooks?.signal,
    })) {
      rawMarkdown += chunk;
      await hooks?.onDelta?.(chunk);
    }
  } else {
    const result = await llm.generateText({
      system,
      prompt,
      signal: hooks?.signal,
    });
    rawMarkdown = result.text;
  }

  let markdown = stripImagePlaceholders(stripAiPreamble(rawMarkdown));
  const title = extractArticleTitle(markdown, input.topic);
  const slug = slugifyTitle(title);
  const summary = extractArticleSummary(markdown);
  const assets: ArticleAssetRef[] = [];

  if (shouldGenerateHero && hooks?.onGenerateHeroCard) {
    await hooks.onStage?.("imaging", "Rendering deterministic hero visual card");
    const heroAsset = await hooks.onGenerateHeroCard({
      title,
      summary,
      language: input.language,
      brandDna: input.brandDna,
    });
    if (heroAsset) {
      assets.push(heroAsset);
      markdown = insertHeroImageMarkdown(markdown, heroAsset, title);
      await hooks.onImage?.(heroAsset);
    }
  }

  // Final guard so zero broken placeholders ever slip into the saved bundle.
  markdown = stripImagePlaceholders(markdown);

  await hooks?.onStage?.("scoring", "Evaluating bilingual GEO & SEO quality");
  const evaluation = scoreArticle(markdown, {
    topic: input.topic,
    keywords: input.keywords,
    language: input.language,
    brandName: input.brandDna?.name,
  });

  const createdAt = new Date().toISOString();
  const jsonLd = buildArticleJsonLd({
    title,
    summary,
    slug,
    language: input.language,
    brandDna: input.brandDna,
    markdown,
    publishedAt: createdAt,
    heroImageUrl: assets[0]?.url,
  });

  const llmsTxt = buildLlmsTxtSnippet({
    title,
    summary,
    slug,
    brandDna: input.brandDna,
    markdown,
  });

  return ArticleBundleSchema.parse({
    title,
    slug,
    summary,
    language: input.language,
    markdown,
    evaluation,
    jsonLd,
    llmsTxt,
    assets,
    createdAt,
  });
}
