import { type BrandDna, BrandDnaSchema, type ContentLanguage } from "../../shared/index.js";
import { hasCjk } from "../providers/image/fonts.js";
import { type LlmClient, LlmProviderError } from "../providers/llm/interface.js";

const MAX_BRAND_SCRAPE_CHARS = 16_000;

export interface ExtractBrandDnaOptions {
  language?: ContentLanguage;
  fallbackTitle?: string;
  fallbackOnParseError?: boolean;
  signal?: AbortSignal;
}

function deriveNameFromUrl(url?: string): string {
  if (!url) {
    return "Brand";
  }
  try {
    const host = new URL(url).hostname.replace(/^www\./i, "");
    const firstPart = host.split(".")[0] ?? host;
    if (firstPart.length === 0) {
      return "Brand";
    }
    return firstPart
      .split(/[-_]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  } catch {
    return "Brand";
  }
}

function cleanLine(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Deterministic zero-LLM fallback Brand DNA extraction from scraped Markdown.
 */
export function extractBrandDnaHeuristic(
  scrapedMarkdown: string,
  url?: string,
  fallbackTitle?: string,
): BrandDna {
  const trimmed = scrapedMarkdown.trim();
  const lines = trimmed.split(/\r?\n/);

  const h1Line = lines.find((line) => /^#\s+\S+/.test(line.trim()));
  const rawHeading = h1Line ? cleanLine(h1Line.replace(/^#\s+/, "")) : "";
  const rawName = (fallbackTitle?.trim() || rawHeading || deriveNameFromUrl(url)).slice(0, 80);
  const name = rawName.length > 0 ? rawName : "Brand";

  const paragraphs = trimmed
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0 && !/^#{1,6}\s+/.test(block) && !/^[-*+]\s+/.test(block))
    .map(cleanLine)
    .filter((p) => p.length >= 16);

  const product = (paragraphs[0] ?? rawHeading ?? name).slice(0, 280);
  const tagline = paragraphs[0] ? paragraphs[0].slice(0, 120) : undefined;

  const bullets = lines
    .map((line) => line.trim())
    .filter((line) => /^[-*+]\s+\S+/.test(line))
    .map((line) => cleanLine(line.replace(/^[-*+]\s+/, "")))
    .filter((item) => item.length >= 6 && item.length <= 140)
    .slice(0, 5);

  const headingKeywords = lines
    .map((line) => line.trim())
    .filter((line) => /^#{1,3}\s+\S+/.test(line))
    .map((line) => cleanLine(line.replace(/^#{1,3}\s+/, "")))
    .filter((item) => item.length >= 2 && item.length <= 40)
    .slice(0, 6);

  const language: ContentLanguage = hasCjk(trimmed) ? "zh" : "en";

  return BrandDnaSchema.parse({
    name,
    tagline,
    url,
    product,
    advantages: bullets,
    audience:
      language === "zh" ? "目标行业用户与决策者" : "Target practitioners and decision-makers",
    voice:
      language === "zh"
        ? "专业、清晰、数据驱动、客观可信"
        : "Clear, authoritative, evidence-backed, and practical",
    keywords: headingKeywords.length > 0 ? headingKeywords : [name],
    language,
  });
}

export async function extractBrandDna(
  llm: LlmClient,
  scrapedMarkdown: string,
  url?: string,
  opts?: ExtractBrandDnaOptions,
): Promise<BrandDna> {
  const truncated = scrapedMarkdown.trim().slice(0, MAX_BRAND_SCRAPE_CHARS);
  if (truncated.length === 0) {
    return extractBrandDnaHeuristic("", url, opts?.fallbackTitle);
  }

  const languageHint: ContentLanguage = opts?.language ?? (hasCjk(truncated) ? "zh" : "en");

  const system =
    languageHint === "zh"
      ? [
          "你是资深品牌策略与 GEO（生成式引擎优化）专家。",
          "请仅根据提供的网站 Markdown 文本，提炼结构化 Brand DNA。",
          "严格忠实于原文，不得杜撰不存在的资质、客户或数据。",
          "colors 若无法从原文确定，请返回简洁协调的专业十六进制配色（如 #0f172a / #2563eb / #ffffff）。",
        ].join("\n")
      : [
          "You are a senior brand strategist and GEO (Generative Engine Optimization) analyst.",
          "Extract a structured, factual Brand DNA profile strictly from the provided website Markdown.",
          "Never fabricate metrics, certifications, or features absent from the source text.",
          "If explicit brand colors are not mentioned, provide clean high-contrast hex defaults.",
        ].join("\n");

  const prompt = [
    url ? `Source URL: ${url}` : "Source URL: (not provided)",
    opts?.fallbackTitle ? `Page Title Hint: ${opts.fallbackTitle}` : "",
    `Preferred Output Language: ${languageHint === "zh" ? "Simplified Chinese (zh)" : "English (en)"}`,
    "",
    "--- WEBSITE CONTENT (MARKDOWN) ---",
    truncated,
  ]
    .filter((line) => line !== "")
    .join("\n");

  try {
    const extracted = await llm.generateObject({
      system,
      prompt,
      schema: BrandDnaSchema,
      schemaName: "BrandDna",
      schemaDescription: "Structured Brand DNA extracted from website content.",
      temperature: 0.2,
      signal: opts?.signal,
    });

    return BrandDnaSchema.parse({
      ...extracted,
      url: extracted.url?.trim() || url,
      language: extracted.language ?? languageHint,
    });
  } catch (error) {
    // Always surface authentication, rate-limit, config, or explicit abort errors.
    if (
      error instanceof LlmProviderError &&
      (error.code === "LLM_UNAUTHORIZED" ||
        error.code === "LLM_RATE_LIMITED" ||
        error.code === "LLM_CONFIG_INVALID" ||
        error.code === "LLM_TIMEOUT")
    ) {
      throw error;
    }

    if (opts?.fallbackOnParseError === false) {
      throw error;
    }

    return extractBrandDnaHeuristic(truncated, url, opts?.fallbackTitle);
  }
}
