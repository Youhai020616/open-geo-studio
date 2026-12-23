import {
  type ContentLanguage,
  type SeoEvaluation,
  SeoEvaluationSchema,
} from "../../shared/index.js";

export interface BilingualWordStats {
  wordCount: number;
  cjkCount: number;
  latinWordCount: number;
  characterCount: number;
  detectedLanguage: ContentLanguage;
}

export interface ScoreArticleOptions {
  topic?: string;
  keywords?: readonly string[];
  language?: ContentLanguage;
  brandName?: string;
}

export type ArticleQualityGate = "ready" | "needs_revision" | "draft";

export interface ArticleQualitySummary {
  totalScore: number;
  ready: boolean;
  qualityGate: ArticleQualityGate;
}

const HAN_CHAR_RE = /\p{Script=Han}/gu;
const LATIN_WORD_RE = /[A-Za-z0-9]+(?:['’._-][A-Za-z0-9]+)*/g;
const FENCED_CODE_BLOCK_RE =
  /(?:^|\n)(?:```|~~~)[^\n]*\n[\s\S]*?(?:\n(?:```|~~~)[ \t]*(?=\n|$)|$)/g;
const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\([^)]*\)/g;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
const ANY_MARKDOWN_LINK_RE = /\[([^\]]+)\]\([^)]*\)/g;
const HTML_TAG_RE = /<[^>]+>/g;
const INLINE_CODE_RE = /`([^`]+)`/g;

const EN_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "best",
  "by",
  "for",
  "from",
  "guide",
  "how",
  "in",
  "into",
  "is",
  "it",
  "of",
  "on",
  "or",
  "our",
  "that",
  "the",
  "their",
  "this",
  "to",
  "vs",
  "what",
  "when",
  "why",
  "with",
  "your",
]);

const ZH_STOP_SEGMENTS = new Set([
  "如何",
  "什么",
  "怎么",
  "指南",
  "教程",
  "攻略",
  "实战",
  "全面",
  "完整",
  "解析",
  "深度",
  "方法",
]);

const QUANTITATIVE_TOKEN_RE =
  /(?:\b20[12]\d\b|\b\d+(?:\.\d+)?\s*(?:%|x|ms|s|sec|min|hr|kb|mb|gb|k|m|b|\+)\b|\$\d+(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:%|倍|秒|分钟|小时|天|个月|年|万|亿|个|篇|条|家|元|字))/gi;

const CITATION_SIGNAL_RE =
  /\b(?:according to|study|studies|benchmark|benchmarks|report|reports|research|survey|measured|verified|dataset|whitepaper|source|sources|et al\.|documentation|analysis)\b|(?:根据|数据表明|数据显示|研究表明|研究|实测|测试结果|报告|调研|基准|实验|来源|统计|白皮书|对比测试|案例分析|官方数据)/gi;

const CTA_SIGNAL_RE =
  /\b(?:get started|try\s+\w+|run\s+`?npx|install\s+\w+|download|sign up|book a|explore|learn more|start free|next steps?|action plan|checklist|ready to)\b|(?:立即|开始使用|免费体验|马上体验|一键运行|下载|安装|预约|查看文档|行动清单|下一步|立刻|试一试|免费试用)/i;

const FAQ_HEADING_RE = /(?:faq|frequently asked|q\s*&\s*a|常见(?:问题|问答)|疑难解答)/i;
const SUMMARY_LEAD_RE =
  /(?:tl;?dr|key takeaways?|executive summary|quick answer|summary|核心结论|一句话总结|要点速览|速览|结论先行)/i;

function stripFencedCode(markdown: string): string {
  return markdown.replace(FENCED_CODE_BLOCK_RE, "\n");
}

function toPlainProse(markdown: string): string {
  return stripFencedCode(markdown)
    .replace(MARKDOWN_IMAGE_RE, " $1 ")
    .replace(ANY_MARKDOWN_LINK_RE, " $1 ")
    .replace(INLINE_CODE_RE, " $1 ")
    .replace(HTML_TAG_RE, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/[*_~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function countBilingualWords(markdown: string): BilingualWordStats {
  const prose = toPlainProse(markdown);
  const hanMatches = prose.match(HAN_CHAR_RE) ?? [];
  const cjkCount = hanMatches.length;

  const withoutHan = prose.replace(HAN_CHAR_RE, " ");
  const latinMatches = withoutHan.match(LATIN_WORD_RE) ?? [];
  const latinWordCount = latinMatches.length;

  const wordCount = cjkCount + latinWordCount;
  const characterCount = prose.replace(/\s+/g, "").length;
  const cjkRatio = cjkCount / Math.max(1, wordCount);
  const detectedLanguage: ContentLanguage =
    (cjkCount >= 16 && cjkRatio >= 0.2) || (cjkCount >= 4 && cjkRatio >= 0.35) ? "zh" : "en";

  return {
    wordCount,
    cjkCount,
    latinWordCount,
    characterCount,
    detectedLanguage,
  };
}

interface ParsedHeading {
  level: number;
  text: string;
  lineIndex: number;
}

function parseHeadings(markdownWithoutCode: string): ParsedHeading[] {
  const headings: ParsedHeading[] = [];
  const lines = markdownWithoutCode.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const match = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line.trim());
    if (match?.[1] && match[2]) {
      headings.push({
        level: match[1].length,
        text: match[2].replace(/[*_`]/g, "").trim(),
        lineIndex: i,
      });
    }
  }
  return headings;
}

function extractParagraphs(markdownWithoutCode: string): string[] {
  const blocks = markdownWithoutCode.split(/\r?\n\s*\r?\n/);
  const paragraphs: string[] = [];
  for (const block of blocks) {
    const trimmed = block.trim();
    if (trimmed.length === 0) {
      continue;
    }
    // Skip pure heading, table, or horizontal rule blocks when finding prose paragraphs
    if (/^#{1,6}\s+/.test(trimmed) || /^\|/.test(trimmed) || /^[-*_]{3,}$/.test(trimmed)) {
      continue;
    }
    const clean = toPlainProse(trimmed);
    if (clean.length > 0) {
      paragraphs.push(clean);
    }
  }
  return paragraphs;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function termHasCjk(term: string): boolean {
  return /\p{Script=Han}/u.test(term);
}

function countTermOccurrences(haystack: string, term: string): number {
  const normalizedTerm = term.trim();
  if (normalizedTerm.length === 0) {
    return 0;
  }
  if (termHasCjk(normalizedTerm)) {
    const pattern = new RegExp(escapeRegExp(normalizedTerm), "gi");
    return (haystack.match(pattern) ?? []).length;
  }
  // For ASCII/Latin terms, respect word boundaries on alphanumeric edges.
  const startBoundary = /^[A-Za-z0-9]/.test(normalizedTerm) ? "\\b" : "";
  const endBoundary = /[A-Za-z0-9]$/.test(normalizedTerm) ? "\\b" : "";
  const pattern = new RegExp(`${startBoundary}${escapeRegExp(normalizedTerm)}${endBoundary}`, "gi");
  return (haystack.match(pattern) ?? []).length;
}

function extractTargetTerms(topic?: string, keywords?: readonly string[]): string[] {
  const terms: string[] = [];
  const seen = new Set<string>();

  const pushTerm = (raw: string) => {
    const cleaned = raw.trim();
    const key = cleaned.toLowerCase();
    if (cleaned.length < 2 || seen.has(key)) {
      return;
    }
    if (!termHasCjk(cleaned) && EN_STOPWORDS.has(key)) {
      return;
    }
    if (termHasCjk(cleaned) && ZH_STOP_SEGMENTS.has(cleaned)) {
      return;
    }
    seen.add(key);
    terms.push(cleaned);
  };

  if (keywords) {
    for (const kw of keywords) {
      pushTerm(kw);
    }
  }

  if (topic) {
    const trimmedTopic = topic.trim();
    if (trimmedTopic.length >= 2 && trimmedTopic.length <= 40) {
      pushTerm(trimmedTopic);
    }
    // Extract Latin phrases/words from topic
    for (const word of trimmedTopic.replace(HAN_CHAR_RE, " ").match(LATIN_WORD_RE) ?? []) {
      if (word.length >= 3) {
        pushTerm(word);
      }
    }
    // Extract CJK contiguous segments (split on punctuation & common particles)
    const cjkSegments = trimmedTopic
      .split(/[，。！？、：；“”‘’（）()[\]{}\s/|,.:;?!\-—的与和及在如何怎么]+/)
      .filter((seg) => termHasCjk(seg));
    for (const seg of cjkSegments) {
      if (seg.length >= 2 && seg.length <= 12) {
        pushTerm(seg);
      } else if (seg.length > 12) {
        pushTerm(seg.slice(0, 6));
      }
    }
  }

  return terms.slice(0, 12);
}

function hasAnyTerm(text: string, terms: readonly string[]): boolean {
  if (terms.length === 0) {
    return false;
  }
  return terms.some((term) => countTermOccurrences(text, term) > 0);
}

function detectMarkdownTable(markdownWithoutCode: string): boolean {
  const lines = markdownWithoutCode.split(/\r?\n/);
  for (let i = 0; i < lines.length - 1; i += 1) {
    const current = (lines[i] ?? "").trim();
    const next = (lines[i + 1] ?? "").trim();
    if (current.includes("|") && /^\|?[\s:]*-{2,}[\s:]*(?:\|[\s:]*-{2,}[\s:]*)+\|?$/.test(next)) {
      return true;
    }
  }
  return false;
}

function detectMarkdownLists(markdownWithoutCode: string): boolean {
  const listLines = markdownWithoutCode.match(/^\s*(?:[-*+]|\d+\.)\s+\S+/gm) ?? [];
  return listLines.length >= 2;
}

function detectFaqPattern(
  markdownWithoutCode: string,
  headings: readonly ParsedHeading[],
): boolean {
  if (headings.some((h) => FAQ_HEADING_RE.test(h.text))) {
    return true;
  }
  const questionHeadings = headings.filter((h) => h.level >= 2 && /[?？]\s*$/.test(h.text));
  if (questionHeadings.length >= 2) {
    return true;
  }
  const inlineQaMatches =
    markdownWithoutCode.match(/(?:^|\n)\s*(?:\*\*)?(?:Q\d*[:：]|问\d*[:：])/gi) ?? [];
  return inlineQaMatches.length >= 2;
}

export function isArticleReady(evaluation: SeoEvaluation): boolean {
  return evaluation.overallScore >= 80;
}

export function getArticleQualityGate(evaluation: SeoEvaluation): ArticleQualityGate {
  if (evaluation.overallScore >= 80) {
    return "ready";
  }
  if (evaluation.overallScore >= 65) {
    return "needs_revision";
  }
  return "draft";
}

export function evaluateArticleQuality(evaluation: SeoEvaluation): ArticleQualitySummary {
  return {
    totalScore: evaluation.overallScore,
    ready: isArticleReady(evaluation),
    qualityGate: getArticleQualityGate(evaluation),
  };
}

export function scoreArticle(markdown: string, opts?: ScoreArticleOptions): SeoEvaluation {
  const normalized = markdown.trim();
  const withoutCode = stripFencedCode(normalized);
  const stats = countBilingualWords(normalized);
  const language: ContentLanguage = opts?.language ?? stats.detectedLanguage;
  const isZh = language === "zh";

  const headings = parseHeadings(withoutCode);
  const h1Headings = headings.filter((h) => h.level === 1);
  const h2Headings = headings.filter((h) => h.level === 2);
  const h3Headings = headings.filter((h) => h.level === 3);
  const paragraphs = extractParagraphs(withoutCode);
  const openingText = paragraphs.slice(0, 2).join(" ").slice(0, 800);
  const prose = toPlainProse(normalized);

  const targetTerms = extractTargetTerms(opts?.topic, opts?.keywords);
  const coreTerms = targetTerms.slice(0, 4);

  // --- Dimension 1: keywordOptimization (0 - 30) ---
  let keywordScore = 0;
  const keywordFeedback: string[] = [];

  const h1Text = h1Headings[0]?.text ?? "";
  const hasKeywordInH1 = coreTerms.length > 0 ? hasAnyTerm(h1Text, coreTerms) : h1Text.length >= 6;
  if (hasKeywordInH1) {
    keywordScore += 8;
  } else {
    keywordFeedback.push(
      isZh
        ? "在主标题（H1）中自然融入核心主题词，提升 AI 引擎意图匹配度。"
        : "Include your primary topic or core keyword in the H1 heading.",
    );
  }

  const hasKeywordInOpening =
    coreTerms.length > 0 ? hasAnyTerm(openingText, coreTerms) : openingText.length >= 60;
  if (hasKeywordInOpening) {
    keywordScore += 7;
  } else {
    keywordFeedback.push(
      isZh
        ? "在开篇首段（前 150 字）直接点明核心主题词与直答结论。"
        : "Mention the core keyword naturally in the opening paragraph alongside a direct answer.",
    );
  }

  const h2Joined = h2Headings.map((h) => h.text).join(" | ");
  const hasKeywordInH2 =
    coreTerms.length > 0 ? hasAnyTerm(h2Joined, targetTerms) : h2Headings.length >= 2;
  if (hasKeywordInH2) {
    keywordScore += 6;
  } else {
    keywordFeedback.push(
      isZh
        ? "至少在 1 个二级标题（H2）中包含核心或长尾关键词。"
        : "Weave primary or long-tail keywords into at least one H2 subheading.",
    );
  }

  let matchedTermsCount = 0;
  let totalTargetHits = 0;
  for (const term of targetTerms) {
    const hits = countTermOccurrences(prose, term);
    if (hits > 0) {
      matchedTermsCount += 1;
      totalTargetHits += hits;
    }
  }

  if (targetTerms.length === 0) {
    keywordScore += stats.wordCount >= 300 ? 5 : 2;
  } else {
    const coverageRatio = matchedTermsCount / targetTerms.length;
    if (coverageRatio >= 0.6 || matchedTermsCount >= 3) {
      keywordScore += 5;
    } else if (coverageRatio >= 0.3 || matchedTermsCount >= 1) {
      keywordScore += 3;
      keywordFeedback.push(
        isZh
          ? "补充更多语义相关词与长尾词变体，覆盖用户多元 AI 提问。"
          : "Expand semantic and long-tail keyword variety across sections.",
      );
    } else {
      keywordFeedback.push(
        isZh
          ? "正文几乎未覆盖目标关键词，建议围绕核心问题重新组织段落。"
          : "Target keywords are missing from the article body; integrate them naturally.",
      );
    }
  }

  const primaryTerm = targetTerms[0];
  const primaryHits = primaryTerm ? countTermOccurrences(prose, primaryTerm) : 0;
  const rawDensity =
    stats.wordCount > 0
      ? ((primaryTerm ? primaryHits : totalTargetHits) / stats.wordCount) * 100
      : 0;
  const keywordDensity = Math.min(100, Math.round(rawDensity * 100) / 100);

  if (targetTerms.length === 0) {
    keywordScore += stats.wordCount >= 300 ? 4 : 1;
  } else if (totalTargetHits >= 2 && keywordDensity <= 6.5) {
    keywordScore += 4;
  } else if (keywordDensity > 6.5) {
    keywordScore += 1;
    keywordFeedback.push(
      isZh
        ? "核心关键词密度偏高，请减少机械堆砌以保持自然可读。"
        : "Keyword density is high; reduce repetition to avoid over-optimization.",
    );
  } else {
    keywordFeedback.push(
      isZh
        ? "适当增加核心主题词在正文中的自然出现频次（建议 2–5 次）。"
        : "Reinforce the primary topic naturally across body sections (2–5 mentions).",
    );
  }

  // --- Dimension 2: contentStructure (0 - 20) ---
  let structureScore = 0;
  const structureFeedback: string[] = [];

  const hasH1 = h1Headings.length > 0;
  if (h1Headings.length === 1) {
    structureScore += 4;
  } else if (h1Headings.length > 1) {
    structureScore += 2;
    structureFeedback.push(
      isZh
        ? "文章包含多个 H1 标题，建议仅保留 1 个主标题（其余改为 H2）。"
        : "Use exactly one H1 heading and demote additional top-level headings to H2.",
    );
  } else {
    structureFeedback.push(
      isZh
        ? "缺少 H1 主标题（`# 标题`），请补充清晰的主题标题。"
        : "Add a single clear H1 title (`# Title`) at the top of the article.",
    );
  }

  const h2Count = h2Headings.length;
  if (h2Count >= 3) {
    structureScore += 5;
  } else if (h2Count >= 1) {
    structureScore += 2;
    structureFeedback.push(
      isZh
        ? `当前仅有 ${h2Count} 个 H2 章节，建议拆分为 3–6 个清晰小节便于 AI 抽取。`
        : `Only ${h2Count} H2 section(s) found; aim for 3–6 structured H2 sections.`,
    );
  } else {
    structureFeedback.push(
      isZh
        ? "缺少 H2 二级标题，请使用清晰的层级结构拆分正文。"
        : "Break the content into scannable H2 sections for better readability and AI extraction.",
    );
  }

  if (h3Headings.length >= 1) {
    structureScore += 2;
  } else {
    structureFeedback.push(
      isZh
        ? "可在复杂章节下补充 H3 子标题，细化步骤与问答层级。"
        : "Add H3 subheadings inside deeper sections to sharpen hierarchy.",
    );
  }

  const hasLists = detectMarkdownLists(withoutCode);
  if (hasLists) {
    structureScore += 3;
  } else {
    structureFeedback.push(
      isZh
        ? "添加无序/有序列表总结要点或步骤，提升可读性与引用率。"
        : "Include bulleted or numbered lists for steps and takeaways.",
    );
  }

  const hasTable = detectMarkdownTable(withoutCode);
  if (hasTable) {
    structureScore += 4;
  } else {
    structureFeedback.push(
      isZh
        ? "增加至少 1 张 Markdown 对比表或参数表（AI 搜索引擎极偏好结构化表格）。"
        : "Add a Markdown comparison or benchmark table — AI search engines frequently cite structured tables.",
    );
  }

  if (paragraphs.length >= 3) {
    structureScore += 2;
  } else {
    structureFeedback.push(
      isZh
        ? "将大段文字拆分为更短的独立段落，增强扫描阅读体验。"
        : "Split dense blocks into concise, scannable paragraphs.",
    );
  }

  // --- Dimension 3: eeatAuthority (0 - 30) ---
  let eeatScore = 0;
  const eeatFeedback: string[] = [];

  if (stats.wordCount >= 800) {
    eeatScore += 10;
  } else if (stats.wordCount >= 500) {
    eeatScore += 6;
    eeatFeedback.push(
      isZh
        ? `当前双语有效词数为 ${stats.wordCount}，建议扩充至 900+ 字以建立权威深度。`
        : `Current length is ${stats.wordCount} words; expand to 800+ words for authoritative depth.`,
    );
  } else if (stats.wordCount >= 300) {
    eeatScore += 3;
    eeatFeedback.push(
      isZh
        ? `当前正文偏短（${stats.wordCount} 词/字），建议补充实操细节与案例至 900+ 字。`
        : `Article is thin (${stats.wordCount} words); add depth, examples, and benchmarks (800+ words recommended).`,
    );
  } else {
    eeatFeedback.push(
      isZh
        ? `文章内容严重不足（仅 ${stats.wordCount} 词/字），难以被 AI 搜索作为权威信源引用。`
        : `Article is too brief (${stats.wordCount} words) to serve as an authoritative citation source.`,
    );
  }

  const quantitativeTokens = Array.from(
    new Set((withoutCode.match(QUANTITATIVE_TOKEN_RE) ?? []).map((t) => t.toLowerCase())),
  );
  if (quantitativeTokens.length >= 4) {
    eeatScore += 8;
  } else if (quantitativeTokens.length >= 2) {
    eeatScore += 5;
    eeatFeedback.push(
      isZh
        ? "补充更多可验证的具体数字、百分比或年份指标以增强说服力。"
        : "Add more concrete numbers, percentages, or dated benchmarks to strengthen authority.",
    );
  } else if (quantitativeTokens.length >= 1) {
    eeatScore += 2;
    eeatFeedback.push(
      isZh
        ? "量化依据偏少，建议加入实测数据、耗时或对比百分比。"
        : "Include specific metrics, percentages, or benchmark figures to substantiate claims.",
    );
  } else {
    eeatFeedback.push(
      isZh
        ? "缺少具体数据与量化指标（如百分比、年份、实测结果），请补充可核验事实。"
        : "No concrete numbers, percentages, or dates detected; add verifiable quantitative evidence.",
    );
  }

  const citationSignals = withoutCode.match(CITATION_SIGNAL_RE) ?? [];
  if (citationSignals.length >= 3) {
    eeatScore += 7;
  } else if (citationSignals.length >= 1) {
    eeatScore += 4;
    eeatFeedback.push(
      isZh
        ? "增加实测依据、研究报告或行业基准引用表达（如“根据实测”“数据表明”）。"
        : "Cite additional studies, benchmarks, or primary documentation to boost E-E-A-T.",
    );
  } else {
    eeatFeedback.push(
      isZh
        ? "缺少证据与引用信号（如研究、报告、实测数据），请明确说明信息来源。"
        : "Add explicit evidence signals (studies, benchmarks, official docs, or test methodology).",
    );
  }

  const externalLinks = withoutCode.match(MARKDOWN_LINK_RE) ?? [];
  const blockquotes = withoutCode.match(/^\s*>\s+\S+/gm) ?? [];
  const codeBlocks = normalized.match(/```[\s\S]*?```/g) ?? [];
  const artifactSignals = externalLinks.length + blockquotes.length + codeBlocks.length;

  if (artifactSignals >= 2) {
    eeatScore += 5;
  } else if (artifactSignals >= 1) {
    eeatScore += 3;
    eeatFeedback.push(
      isZh
        ? "补充权威外部参考链接或引用块，提升可追溯性。"
        : "Add primary reference links or cited callout blockquotes for verifiability.",
    );
  } else {
    eeatFeedback.push(
      isZh
        ? "缺少外部来源链接或引用块，建议引用官方文档/研究来源。"
        : "Include authoritative external links or cited blockquotes to support key claims.",
    );
  }

  const hasStatsOrCitations =
    quantitativeTokens.length >= 2 || citationSignals.length >= 1 || externalLinks.length >= 1;

  // --- Dimension 4: geoCitationReadiness (0 - 20) ---
  let geoScore = 0;
  const geoFeedback: string[] = [];

  const hasFaq = detectFaqPattern(withoutCode, headings);
  if (hasFaq) {
    geoScore += 7;
  } else {
    geoFeedback.push(
      isZh
        ? "补充「常见问题（FAQ）」章节并用直答句式作答，便于自动生成 FAQPage JSON-LD。"
        : "Add a concise FAQ section with direct Q&A pairs so AI engines and FAQPage JSON-LD can cite it.",
    );
  }

  const hasDirectSummary =
    SUMMARY_LEAD_RE.test(withoutCode) ||
    blockquotes.length > 0 ||
    (paragraphs[0] !== undefined && paragraphs[0].length >= 60 && paragraphs[0].length <= 520);
  if (hasDirectSummary) {
    geoScore += 4;
  } else {
    geoFeedback.push(
      isZh
        ? "在开篇增加简明「核心结论 / TL;DR」摘要段，方便大模型直接引用。"
        : "Lead with a crisp direct-answer summary or TL;DR callout block for instant AI quotation.",
    );
  }

  const brandName = opts?.brandName?.trim();
  if (brandName) {
    if (countTermOccurrences(prose, brandName) >= 1) {
      geoScore += 4;
    } else {
      geoFeedback.push(
        isZh
          ? `正文中未自然提及品牌「${brandName}」，建议在方案或示例段落中客观介绍。`
          : `Mention '${brandName}' naturally in a relevant solution or example section.`,
      );
    }
  } else if (stats.wordCount >= 300) {
    geoScore += 4;
  } else {
    geoScore += 1;
  }

  const hasCta = CTA_SIGNAL_RE.test(withoutCode);
  if (hasCta) {
    geoScore += 5;
  } else {
    geoFeedback.push(
      isZh
        ? "文末补充清晰的行动建议（CTA）或下一步执行清单，提升读者转化。"
        : "End with a clear call-to-action (CTA) or actionable next-steps checklist.",
    );
  }

  const overallScore = Math.max(
    0,
    Math.min(100, Math.round(keywordScore + structureScore + eeatScore + geoScore)),
  );

  const readingTimeMinutes = Math.max(
    1,
    Math.round((stats.cjkCount / 400 + stats.latinWordCount / 220) * 10) / 10,
  );

  const suggestions = [
    ...keywordFeedback,
    ...structureFeedback,
    ...eeatFeedback,
    ...geoFeedback,
  ].slice(0, 8);

  return SeoEvaluationSchema.parse({
    overallScore,
    language,
    wordCount: stats.wordCount,
    characterCount: stats.characterCount,
    readingTimeMinutes,
    keywordDensity,
    dimensions: {
      keywordOptimization: {
        score: keywordScore,
        maxScore: 30,
        feedback: keywordFeedback,
      },
      contentStructure: {
        score: structureScore,
        maxScore: 20,
        feedback: structureFeedback,
      },
      eeatAuthority: {
        score: eeatScore,
        maxScore: 30,
        feedback: eeatFeedback,
      },
      geoCitationReadiness: {
        score: geoScore,
        maxScore: 20,
        feedback: geoFeedback,
      },
    },
    checks: {
      hasH1,
      h2Count,
      hasTable,
      hasFaq,
      hasLists,
      hasStatsOrCitations,
      hasCta,
    },
    suggestions,
  });
}
