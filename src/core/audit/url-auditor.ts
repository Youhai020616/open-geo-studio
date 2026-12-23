import { parseHTML } from "linkedom";
import {
  AI_CRAWLER_BOTS,
  type AiCrawlerBot,
  type CrawlerAccessResult,
  type GeoAuditBreakdown,
  type GeoAuditFix,
  type GeoAuditReport,
  GeoAuditReportSchema,
  type JsonLdAudit,
  type LlmsTxtAudit,
  type MetaAudit,
  type StructureAudit,
} from "../../shared/schemas/audit.js";
import {
  assertSafeUrl,
  BuiltinHtmlScraper,
  type SafeFetcher,
  SsrfBlockedError,
  type SsrfFetchResult,
  ssrfSafeFetch,
} from "../scraper/index.js";

export interface AuditUrlOptions {
  fetcher?: SafeFetcher;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
}

export interface RobotsRule {
  directive: "allow" | "disallow";
  pattern: string;
}

export interface RobotsGroup {
  userAgents: string[];
  rules: RobotsRule[];
}

const LANDMARK_TAGS = ["main", "article", "header", "nav", "section", "aside", "footer"] as const;

const ORG_OR_PERSON_TYPES = new Set([
  "Organization",
  "Corporation",
  "LocalBusiness",
  "NGO",
  "EducationalOrganization",
  "GovernmentOrganization",
  "NewsMediaOrganization",
  "OnlineBusiness",
  "ResearchOrganization",
  "Person",
]);

const ARTICLE_OR_FAQ_TYPES = new Set([
  "Article",
  "BlogPosting",
  "NewsArticle",
  "TechArticle",
  "ScholarlyArticle",
  "Report",
  "FAQPage",
  "QAPage",
  "HowTo",
]);

const RICH_SECONDARY_TYPES = new Set([
  "WebSite",
  "WebPage",
  "BreadcrumbList",
  "Product",
  "SoftwareApplication",
  "ItemList",
]);

interface DomElementLike {
  readonly tagName: string;
  readonly textContent: string | null;
  getAttribute(name: string): string | null;
  remove(): void;
}

interface DomQueryableLike {
  querySelectorAll(selector: string): Iterable<unknown>;
}

function queryAll(root: DomQueryableLike, selector: string): DomElementLike[] {
  return Array.from(root.querySelectorAll(selector)) as DomElementLike[];
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function cleanText(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(/\s+/g, " ").trim();
}

function looksLikeHtml(contentType: string, body: string): boolean {
  if (contentType.toLowerCase().includes("text/html")) {
    return true;
  }
  return /^\s*(?:<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>])/i.test(body);
}

function normalizeUserAgentToken(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  const slashIdx = trimmed.indexOf("/");
  return slashIdx === -1 ? trimmed : trimmed.slice(0, slashIdx).trim();
}

/**
 * Parses a `robots.txt` document into RFC 9309 user-agent groups and rules.
 */
export function parseRobotsTxt(content: string): RobotsGroup[] {
  const withoutBom = content.startsWith("\uFEFF") ? content.slice(1) : content;
  const lines = withoutBom.split(/\r?\n/);

  const groups: RobotsGroup[] = [];
  let currentGroup: RobotsGroup | null = null;
  let seenRuleInCurrentGroup = false;

  for (const rawLine of lines) {
    const commentIdx = rawLine.indexOf("#");
    const line = (commentIdx === -1 ? rawLine : rawLine.slice(0, commentIdx)).trim();
    if (line.length === 0) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;

    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === "user-agent") {
      if (value.length === 0) continue;
      if (currentGroup === null || seenRuleInCurrentGroup) {
        currentGroup = { userAgents: [value], rules: [] };
        groups.push(currentGroup);
        seenRuleInCurrentGroup = false;
      } else {
        currentGroup.userAgents.push(value);
      }
      continue;
    }

    if (directive === "allow" || directive === "disallow") {
      if (currentGroup === null) {
        // Ignore orphan rules before any User-agent directive
        continue;
      }
      currentGroup.rules.push({ directive, pattern: value });
      seenRuleInCurrentGroup = true;
    }
  }

  return groups;
}

function matchesRobotsPattern(pattern: string, targetPath: string): boolean {
  if (pattern === "") return false;

  const endAnchored = pattern.endsWith("$");
  const core = endAnchored ? pattern.slice(0, -1) : pattern;
  const escaped = core.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  const regex = new RegExp(`^${escaped}${endAnchored ? "$" : ""}`);
  return regex.test(targetPath);
}

function evaluateBotAgainstRules(
  bot: AiCrawlerBot,
  userAgentSection: string,
  rules: readonly RobotsRule[],
  targetPath: string,
): CrawlerAccessResult {
  let bestMatch: { directive: "allow" | "disallow"; pattern: string; length: number } | null = null;
  let hasEmptyDisallow = false;

  for (const rule of rules) {
    if (rule.pattern === "") {
      if (rule.directive === "disallow") {
        hasEmptyDisallow = true;
      }
      continue;
    }

    if (!matchesRobotsPattern(rule.pattern, targetPath)) {
      continue;
    }

    const specificity = rule.pattern.length;
    if (
      bestMatch === null ||
      specificity > bestMatch.length ||
      (specificity === bestMatch.length &&
        rule.directive === "allow" &&
        bestMatch.directive === "disallow")
    ) {
      bestMatch = {
        directive: rule.directive,
        pattern: rule.pattern,
        length: specificity,
      };
    }
  }

  if (bestMatch !== null) {
    const label = bestMatch.directive === "allow" ? "Allow" : "Disallow";
    return {
      bot,
      status: bestMatch.directive === "allow" ? "allowed" : "disallowed",
      matchedRule: `${label}: ${bestMatch.pattern}`,
      userAgentSection,
    };
  }

  if (hasEmptyDisallow) {
    return {
      bot,
      status: "allowed",
      matchedRule: "Disallow:",
      userAgentSection,
      notes: "Empty Disallow permits full access.",
    };
  }

  return {
    bot,
    status: "allowed",
    matchedRule: null,
    userAgentSection,
    notes: "No Disallow rule matched the target URL path.",
  };
}

/**
 * Evaluates all 6 AI crawler bots against `robots.txt` for a given target path.
 */
export function evaluateRobotsTxt(
  robotsTxtContent: string | null,
  targetPath: string,
): { robotsTxtFound: boolean; crawlerAccess: CrawlerAccessResult[]; score: number } {
  if (robotsTxtContent === null) {
    const crawlerAccess: CrawlerAccessResult[] = AI_CRAWLER_BOTS.map((bot) => ({
      bot,
      status: "unspecified",
      matchedRule: null,
      userAgentSection: null,
      notes: "No robots.txt found; crawlers are permitted by default.",
    }));
    const score = clampInt(((crawlerAccess.length * 0.8) / AI_CRAWLER_BOTS.length) * 25, 0, 25);
    return { robotsTxtFound: false, crawlerAccess, score };
  }

  const groups = parseRobotsTxt(robotsTxtContent);
  const wildcardRules: RobotsRule[] = [];
  let hasWildcardGroup = false;

  for (const group of groups) {
    if (group.userAgents.some((ua) => ua.trim() === "*")) {
      hasWildcardGroup = true;
      wildcardRules.push(...group.rules);
    }
  }

  const normalizedPath = targetPath.startsWith("/") ? targetPath : `/${targetPath}`;

  const crawlerAccess: CrawlerAccessResult[] = AI_CRAWLER_BOTS.map((bot) => {
    const botLower = bot.toLowerCase();
    const specificRules: RobotsRule[] = [];
    let matchedSection: string | null = null;

    for (const group of groups) {
      const matchedUa = group.userAgents.find((ua) => normalizeUserAgentToken(ua) === botLower);
      if (matchedUa !== undefined) {
        matchedSection ??= matchedUa;
        specificRules.push(...group.rules);
      }
    }

    if (matchedSection !== null) {
      return evaluateBotAgainstRules(bot, matchedSection, specificRules, normalizedPath);
    }

    if (hasWildcardGroup) {
      return evaluateBotAgainstRules(bot, "*", wildcardRules, normalizedPath);
    }

    return {
      bot,
      status: "unspecified",
      matchedRule: null,
      userAgentSection: null,
      notes: "No matching User-agent group in robots.txt; permitted by default.",
    };
  });

  const weightedSum = crawlerAccess.reduce((acc, entry) => {
    if (entry.status === "allowed") return acc + 1;
    if (entry.status === "unspecified") return acc + 0.8;
    return acc;
  }, 0);

  const score = clampInt((weightedSum / AI_CRAWLER_BOTS.length) * 25, 0, 25);
  return { robotsTxtFound: true, crawlerAccess, score };
}

export interface LlmsTxtAnalysis {
  audit: LlmsTxtAudit;
  score: number;
  hasSummary: boolean;
  hasSections: boolean;
}

/**
 * Analyzes `/llms.txt` response presence, format validity (non-HTML), title,
 * sections, and markdown link density.
 */
export function analyzeLlmsTxt(
  llmsTxtUrl: string,
  response: SsrfFetchResult | null,
): LlmsTxtAnalysis {
  if (response === null || response.status < 200 || response.status >= 300) {
    return {
      audit: {
        present: false,
        url: llmsTxtUrl,
        status: response?.status ?? null,
        sizeBytes: 0,
        hasTitle: false,
        linkCount: 0,
      },
      score: 0,
      hasSummary: false,
      hasSections: false,
    };
  }

  const trimmed = response.text.trim();
  if (trimmed.length === 0 || looksLikeHtml(response.contentType, trimmed)) {
    return {
      audit: {
        present: false,
        url: llmsTxtUrl,
        status: response.status,
        sizeBytes: 0,
        hasTitle: false,
        linkCount: 0,
      },
      score: 0,
      hasSummary: false,
      hasSections: false,
    };
  }

  const sizeBytes = Buffer.byteLength(response.text, "utf8");
  const hasTitle = /^#\s+\S+/m.test(trimmed);
  const hasSummary = /^>\s+\S+/m.test(trimmed);
  const hasSections = /^##\s+\S+/m.test(trimmed);
  const links = trimmed.match(/\[[^\]]+\]\((?:https?:\/\/|\/)[^)\s]+\)/g) ?? [];
  const linkCount = links.length;
  const excerpt = trimmed.slice(0, 240).trim();

  let score = 6;
  if (hasTitle) score += 3;
  if (hasSummary || hasSections) score += 2;
  if (linkCount >= 3) {
    score += 4;
  } else if (linkCount >= 1) {
    score += 2;
  }

  return {
    audit: {
      present: true,
      url: llmsTxtUrl,
      status: response.status,
      sizeBytes,
      hasTitle,
      linkCount,
      excerpt,
    },
    score: clampInt(score, 0, 15),
    hasSummary,
    hasSections,
  };
}

function normalizeSchemaType(rawType: string): string {
  const trimmed = rawType.trim();
  const stripped = trimmed.replace(/^https?:\/\/schema\.org\//i, "");
  return stripped;
}

function collectJsonLdTypes(node: unknown, out: Set<string>, depth = 0): void {
  if (depth > 10 || node === null || node === undefined) return;

  if (Array.isArray(node)) {
    for (const item of node) {
      collectJsonLdTypes(item, out, depth + 1);
    }
    return;
  }

  if (typeof node !== "object") return;

  const record = node as Record<string, unknown>;
  const rawType = record["@type"];
  if (typeof rawType === "string" && rawType.trim().length > 0) {
    out.add(normalizeSchemaType(rawType));
  } else if (Array.isArray(rawType)) {
    for (const entry of rawType) {
      if (typeof entry === "string" && entry.trim().length > 0) {
        out.add(normalizeSchemaType(entry));
      }
    }
  }

  if (record["@graph"] !== undefined) {
    collectJsonLdTypes(record["@graph"], out, depth + 1);
  }

  for (const [key, value] of Object.entries(record)) {
    if (key === "@type" || key === "@graph" || key === "@context") continue;
    if (value !== null && typeof value === "object") {
      collectJsonLdTypes(value, out, depth + 1);
    }
  }
}

export interface JsonLdAnalysis {
  audit: JsonLdAudit;
  score: number;
}

/**
 * Safely parses `<script type="application/ld+json">` blocks, supporting single
 * objects, arrays, `@graph`, nested entities, and resilient malformed-JSON handling.
 */
export function analyzeJsonLd(document: ReturnType<typeof parseHTML>["document"]): JsonLdAnalysis {
  const scripts = queryAll(document, "script");
  const ldScripts = scripts.filter((script) => {
    const typeAttr = (script.getAttribute("type") ?? "").trim().toLowerCase();
    return /^application\/ld\+json(?:\s*;.*)?$/.test(typeAttr);
  });

  let validBlocks = 0;
  let invalidBlocks = 0;
  const discoveredTypes = new Set<string>();

  for (const script of ldScripts) {
    const raw = (script.textContent ?? "").trim();
    if (raw.length === 0) {
      invalidBlocks += 1;
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed === null || typeof parsed !== "object") {
        invalidBlocks += 1;
        continue;
      }
      validBlocks += 1;
      collectJsonLdTypes(parsed, discoveredTypes);
    } catch {
      invalidBlocks += 1;
    }
  }

  const types = Array.from(discoveredTypes);
  const hasOrganizationOrPerson = types.some((t) => ORG_OR_PERSON_TYPES.has(t));
  const hasArticleOrFaq = types.some((t) => ARTICLE_OR_FAQ_TYPES.has(t));
  const hasRichSecondary = types.some((t) => RICH_SECONDARY_TYPES.has(t));

  let score = 0;
  if (validBlocks > 0) {
    score += 8;
    if (hasOrganizationOrPerson) score += 5;
    if (hasArticleOrFaq) score += 5;
    if ((types.length >= 2 || hasRichSecondary) && invalidBlocks === 0) {
      score += 2;
    }
    if (invalidBlocks > 0) {
      score = Math.max(0, score - 2);
    }
  }

  return {
    audit: {
      present: validBlocks > 0,
      count: ldScripts.length,
      types,
      validBlocks,
      invalidBlocks,
      hasOrganizationOrPerson,
      hasArticleOrFaq,
    },
    score: clampInt(score, 0, 20),
  };
}

function countBilingualWords(text: string): number {
  const cjkMatches = text.match(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/g) ?? [];
  const withoutCjk = text.replace(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/g, " ");
  const latinMatches = withoutCjk.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? [];
  return cjkMatches.length + latinMatches.length;
}

export interface StructureAnalysis {
  audit: StructureAudit;
  score: number;
  isLikelyJsOnlySpa: boolean;
  hasDirectAnswerOpening: boolean;
  extractabilityRatio: number;
}

/**
 * Analyzes HTML heading hierarchy, bilingual word count, lists, tables, FAQ
 * patterns, semantic landmarks, image alt coverage, direct-answer opening,
 * and raw HTML extractability vs JS-only SPA shell detection.
 */
export function analyzeStructure(
  rawHtml: string,
  jsonLdTypes: readonly string[],
): StructureAnalysis {
  const normalizedHtml =
    rawHtml.trim().length === 0
      ? "<!doctype html><html><body></body></html>"
      : /<html[\s>]/i.test(rawHtml)
        ? rawHtml
        : `<!doctype html><html><body>${rawHtml}</body></html>`;

  const { document } = parseHTML(normalizedHtml);

  const h1Count = document.querySelectorAll("h1").length;
  const h2Count = document.querySelectorAll("h2").length;
  const h3Count = document.querySelectorAll("h3").length;
  const hasSingleH1 = h1Count === 1;

  const allHeadings = queryAll(document, "h1, h2, h3, h4, h5, h6");
  let headingOrderValid = false;
  if (allHeadings.length > 0) {
    headingOrderValid = true;
    let prevLevel = 0;
    for (let i = 0; i < allHeadings.length; i += 1) {
      const heading = allHeadings[i];
      if (!heading) continue;
      const level = Number.parseInt(heading.tagName.slice(1), 10);
      if (i === 0 && level !== 1) {
        headingOrderValid = false;
        break;
      }
      if (prevLevel > 0 && level > prevLevel + 1) {
        headingOrderValid = false;
        break;
      }
      prevLevel = level;
    }
  }

  const hasTables = document.querySelectorAll("table").length > 0;
  const hasLists = document.querySelectorAll("ul, ol, dl").length > 0;

  const questionHeadingCount = allHeadings.filter((h) => {
    const text = cleanText(h.textContent);
    return text.endsWith("?") || text.endsWith("？");
  }).length;
  const hasFaqHeading = allHeadings.some((h) =>
    /\bfaq\b|frequently asked|常见问题|常见问答/i.test(cleanText(h.textContent)),
  );
  const hasFaqMicrodata =
    document.querySelector('[itemtype*="FAQPage"], details > summary') !== null;
  const hasFaqJsonLd = jsonLdTypes.includes("FAQPage") || jsonLdTypes.includes("QAPage");
  const hasFaqPattern =
    hasFaqJsonLd || hasFaqMicrodata || hasFaqHeading || questionHeadingCount >= 2;

  const images = queryAll(document, "img");
  const imageCount = images.length;
  const imagesWithAlt = images.filter(
    (img) => cleanText(img.getAttribute("alt")).length > 0,
  ).length;

  const semanticLandmarks: string[] = [];
  for (const tag of LANDMARK_TAGS) {
    if (document.querySelector(tag) !== null) {
      semanticLandmarks.push(tag);
    }
  }

  const scriptCount = document.querySelectorAll("script").length;
  const noscriptText = queryAll(document, "noscript")
    .map((el) => cleanText(el.textContent))
    .join(" ");
  const hasSpaMount =
    document.querySelector(
      "#root, #app, #__next, #__nuxt, [data-reactroot], [ng-app], [data-v-app]",
    ) !== null;

  // Measure visible text after stripping non-content nodes on a clean copy.
  const { document: textDoc } = parseHTML(normalizedHtml);
  const body = textDoc.body;
  let visibleText = "";
  let hasDirectAnswerOpening = false;

  if (body) {
    for (const nonContent of queryAll(body, "script, style, noscript, template, iframe, svg")) {
      nonContent.remove();
    }
    visibleText = cleanText(body.textContent);

    const primaryContainer = body.querySelector("article, main") ?? body;
    const paragraphs = queryAll(primaryContainer, "p");
    for (const p of paragraphs) {
      const pText = cleanText(p.textContent);
      if (pText.length >= 40) {
        hasDirectAnswerOpening = pText.length <= 420;
        break;
      }
    }
  }

  const wordCount = countBilingualWords(visibleText);
  const extractabilityRatio = rawHtml.length > 0 ? visibleText.length / rawHtml.length : 0;

  const hasEnableJsPrompt =
    /enable\s+javascript|javascript\s+is\s+required|需要开启\s*javascript/i.test(
      `${noscriptText} ${visibleText}`,
    );
  const isLikelyJsOnlySpa =
    wordCount < 40 &&
    (hasEnableJsPrompt ||
      (hasSpaMount && scriptCount >= 1) ||
      (scriptCount >= 2 && rawHtml.length >= 250 && extractabilityRatio < 0.03));

  let score = 0;
  if (wordCount >= 300) {
    score += 6;
  } else if (wordCount >= 100) {
    score += 4;
  } else if (wordCount >= 30) {
    score += 2;
  }

  if (hasSingleH1) score += 3;
  if (h2Count >= 2) {
    score += 3;
  } else if (h2Count >= 1) {
    score += 1;
  }
  if (headingOrderValid) score += 2;
  if (hasLists) score += 2;
  if (hasTables) score += 2;
  if (hasFaqPattern) score += 2;

  const hasPrimaryLandmark =
    semanticLandmarks.includes("main") || semanticLandmarks.includes("article");
  if (hasPrimaryLandmark) score += 2;
  if (semanticLandmarks.length >= 2) score += 1;

  if (wordCount >= 30) {
    if (imageCount === 0 || imagesWithAlt === imageCount || imagesWithAlt / imageCount >= 0.8) {
      score += 1;
    }
    if (hasDirectAnswerOpening) {
      score += 1;
    }
  }

  if (isLikelyJsOnlySpa) {
    score = Math.min(score, 4);
  }

  return {
    audit: {
      h1Count,
      h2Count,
      h3Count,
      hasSingleH1,
      headingOrderValid,
      wordCount,
      hasTables,
      hasLists,
      hasFaqPattern,
      imageCount,
      imagesWithAlt,
      semanticLandmarks,
    },
    score: clampInt(score, 0, 25),
    isLikelyJsOnlySpa,
    hasDirectAnswerOpening,
    extractabilityRatio,
  };
}

export interface MetaAnalysis {
  audit: MetaAudit;
  score: number;
  hasNoIndexOrNoAi: boolean;
}

function getMetaAttr(
  document: ReturnType<typeof parseHTML>["document"],
  selector: string,
  attr = "content",
): string | null {
  const el = document.querySelector(selector);
  const val = cleanText(el?.getAttribute(attr));
  return val.length > 0 ? val : null;
}

/**
 * Audits HTML `<head>` metadata: title, description, canonical, lang, robots
 * meta, Open Graph completeness, and Twitter Card presence.
 */
export function analyzeMeta(document: ReturnType<typeof parseHTML>["document"]): MetaAnalysis {
  const titleText = cleanText(document.title);
  const title = titleText.length > 0 ? titleText : null;
  const titleLength = title?.length ?? 0;

  const description = getMetaAttr(document, 'meta[name="description"]');
  const descriptionLength = description?.length ?? 0;

  const canonical = getMetaAttr(document, 'link[rel="canonical"]', "href");
  const langRaw = cleanText(document.documentElement?.getAttribute("lang"));
  const lang = langRaw.length > 0 ? langRaw : null;

  const robotsMeta = getMetaAttr(document, 'meta[name="robots"]');

  const ogTitle = getMetaAttr(document, 'meta[property="og:title"]');
  const ogDescription = getMetaAttr(document, 'meta[property="og:description"]');
  const ogUrlOrImage =
    getMetaAttr(document, 'meta[property="og:image"]') ??
    getMetaAttr(document, 'meta[property="og:url"]');
  const openGraphComplete = ogTitle !== null && ogDescription !== null && ogUrlOrImage !== null;

  const twitterCard =
    getMetaAttr(document, 'meta[name="twitter:card"]') ??
    getMetaAttr(document, 'meta[property="twitter:card"]');
  const twitterCardPresent = twitterCard !== null;

  const hasNoIndexOrNoAi = robotsMeta !== null && /\b(noindex|noai|noimageai)\b/i.test(robotsMeta);

  let score = 0;
  if (title !== null) {
    score += 2;
    if (titleLength >= 15 && titleLength <= 70) score += 1;
  }
  if (description !== null) {
    score += 2;
    if (descriptionLength >= 50 && descriptionLength <= 170) score += 1;
  }
  if (canonical !== null) score += 2;
  if (lang !== null) score += 2;
  if (openGraphComplete) score += 3;
  if (twitterCardPresent) score += 2;

  if (hasNoIndexOrNoAi) {
    score = Math.max(0, score - 5);
  }

  return {
    audit: {
      title,
      titleLength,
      description,
      descriptionLength,
      canonical,
      lang,
      robotsMeta,
      openGraphComplete,
      twitterCardPresent,
    },
    score: clampInt(score, 0, 15),
    hasNoIndexOrNoAi,
  };
}

function buildRobotsTxtSnippet(blockedBots: readonly AiCrawlerBot[]): string {
  const bots = blockedBots.length > 0 ? blockedBots : AI_CRAWLER_BOTS;
  const sections = bots.map((bot) => `User-agent: ${bot}\nAllow: /`).join("\n\n");
  return `${sections}\n\nUser-agent: *\nAllow: /`;
}

function buildLlmsTxtSnippet(
  siteTitle: string,
  siteDescription: string,
  origin: string,
  finalUrl: string,
): string {
  const safeTitle = siteTitle || new URL(origin).hostname;
  const safeDesc =
    siteDescription ||
    `Official documentation, product guides, and reference content for ${safeTitle}.`;
  return [
    `# ${safeTitle}`,
    "",
    `> ${safeDesc}`,
    "",
    "## Core Pages",
    `- [Home](${origin}/): Overview and key capabilities`,
    `- [Featured Page](${finalUrl}): Primary reference page`,
    `- [Documentation](${origin}/docs): Guides, specs, and FAQs`,
  ].join("\n");
}

function buildJsonLdSnippet(
  siteTitle: string,
  siteDescription: string,
  origin: string,
  finalUrl: string,
  includeOrganization: boolean,
  includeArticle: boolean,
): string {
  const hostname = new URL(origin).hostname;
  const safeTitle = siteTitle || hostname;
  const safeDesc = siteDescription || `Official information and guides from ${safeTitle}.`;
  const graph: Record<string, unknown>[] = [];

  if (includeOrganization) {
    graph.push({
      "@type": "Organization",
      name: safeTitle,
      url: origin,
    });
  }

  if (includeArticle) {
    graph.push({
      "@type": "Article",
      headline: safeTitle,
      description: safeDesc,
      mainEntityOfPage: finalUrl,
      publisher: {
        "@type": "Organization",
        name: safeTitle,
        url: origin,
      },
    });
  }

  const payload =
    graph.length === 1
      ? { "@context": "https://schema.org", ...graph[0] }
      : { "@context": "https://schema.org", "@graph": graph };

  return `<script type="application/ld+json">\n${JSON.stringify(payload, null, 2)}\n</script>`;
}

function computeGrade(score: number): GeoAuditReport["grade"] {
  if (score >= 90) return "A";
  if (score >= 80) return "B";
  if (score >= 70) return "C";
  if (score >= 55) return "D";
  return "F";
}

const SEVERITY_ORDER: Record<GeoAuditFix["severity"], number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

function buildFixes(params: {
  origin: string;
  finalUrl: string;
  robotsTxtFound: boolean;
  crawlerAccess: readonly CrawlerAccessResult[];
  llms: LlmsTxtAnalysis;
  jsonLd: JsonLdAnalysis;
  structure: StructureAnalysis;
  meta: MetaAnalysis;
  pageTitle: string;
  pageDescription: string;
}): GeoAuditFix[] {
  const {
    origin,
    finalUrl,
    robotsTxtFound,
    crawlerAccess,
    llms,
    jsonLd,
    structure,
    meta,
    pageTitle,
    pageDescription,
  } = params;

  const fixes: GeoAuditFix[] = [];

  // 1. Crawler access fixes
  const blockedBots = crawlerAccess
    .filter((entry) => entry.status === "disallowed")
    .map((entry) => entry.bot);

  if (blockedBots.length > 0) {
    const lostPoints = clampInt((blockedBots.length / AI_CRAWLER_BOTS.length) * 25, 1, 25);
    fixes.push({
      id: "unblock-ai-crawlers",
      category: "crawler",
      severity: "critical",
      title: `Unblock ${blockedBots.length} AI crawler(s) in robots.txt`,
      description: `The following AI search bots are currently disallowed for this URL: ${blockedBots.join(", ")}. Allow them in /robots.txt so generative engines can index and cite your content.`,
      impactPoints: lostPoints,
      snippet: buildRobotsTxtSnippet(blockedBots),
    });
  } else if (!robotsTxtFound) {
    fixes.push({
      id: "add-robots-txt",
      category: "crawler",
      severity: "info",
      title: "Publish an explicit /robots.txt for AI crawlers",
      description:
        "No /robots.txt file was found. While crawlers are permitted by default, explicitly allowing AI search crawlers documents your indexing policy clearly.",
      impactPoints: 5,
      snippet: buildRobotsTxtSnippet([]),
    });
  }

  // 2. llms.txt fixes
  if (!llms.audit.present) {
    fixes.push({
      id: "add-llms-txt",
      category: "llms_txt",
      severity: "warning",
      title: "Add /llms.txt at site root",
      description:
        "No valid Markdown /llms.txt file was found. Adding /llms.txt gives LLMs a concise, curated map of your most citable pages and documentation.",
      impactPoints: 15,
      snippet: buildLlmsTxtSnippet(pageTitle, pageDescription, origin, finalUrl),
    });
  } else if (!llms.audit.hasTitle || llms.audit.linkCount < 3) {
    fixes.push({
      id: "improve-llms-txt",
      category: "llms_txt",
      severity: "info",
      title: "Strengthen /llms.txt structure and links",
      description:
        "Ensure /llms.txt starts with an H1 title (# Site Name), includes a blockquote summary (> ...), and links to at least 3 key Markdown/documentation URLs.",
      impactPoints: Math.max(1, 15 - llms.score),
      snippet: buildLlmsTxtSnippet(pageTitle, pageDescription, origin, finalUrl),
    });
  }

  // 3. JSON-LD fixes
  if (!jsonLd.audit.present) {
    fixes.push({
      id: "add-json-ld",
      category: "json_ld",
      severity: "warning",
      title: "Add Schema.org JSON-LD structured data",
      description:
        "No valid application/ld+json blocks were detected. Adding Organization and Article/FAQPage JSON-LD helps AI engines verify entity identity and cite facts accurately.",
      impactPoints: 18,
      snippet: buildJsonLdSnippet(pageTitle, pageDescription, origin, finalUrl, true, true),
    });
  } else {
    if (jsonLd.audit.invalidBlocks > 0) {
      fixes.push({
        id: "fix-malformed-json-ld",
        category: "json_ld",
        severity: "warning",
        title: `Fix ${jsonLd.audit.invalidBlocks} malformed JSON-LD block(s)`,
        description:
          'One or more <script type="application/ld+json"> blocks failed JSON parsing. Validate syntax (no trailing commas or unescaped quotes) so crawlers can parse all entities.',
        impactPoints: 2,
      });
    }
    if (!jsonLd.audit.hasOrganizationOrPerson || !jsonLd.audit.hasArticleOrFaq) {
      const missingParts: string[] = [];
      if (!jsonLd.audit.hasOrganizationOrPerson) missingParts.push("Organization/Person");
      if (!jsonLd.audit.hasArticleOrFaq) missingParts.push("Article/FAQPage");
      fixes.push({
        id: "enrich-json-ld",
        category: "json_ld",
        severity: "info",
        title: `Add ${missingParts.join(" & ")} JSON-LD schema`,
        description: `Detected types (${jsonLd.audit.types.join(", ") || "none"}) lack ${missingParts.join(" and ")}. Adding explicit publisher and content schemas increases AI citation confidence.`,
        impactPoints: Math.max(1, 20 - jsonLd.score),
        snippet: buildJsonLdSnippet(
          pageTitle,
          pageDescription,
          origin,
          finalUrl,
          !jsonLd.audit.hasOrganizationOrPerson,
          !jsonLd.audit.hasArticleOrFaq,
        ),
      });
    }
  }

  // 4. Structure & extractability fixes
  if (structure.isLikelyJsOnlySpa) {
    fixes.push({
      id: "enable-ssr-html",
      category: "structure",
      severity: "critical",
      title: "Client-side JS-only SPA shell detected",
      description:
        "The initial HTML contains almost no readable body text and appears to depend on client-side JavaScript rendering. Most AI crawlers do not execute JS reliably—enable SSR, SSG, or static pre-rendering.",
      impactPoints: 20,
    });
  } else {
    if (!structure.audit.hasSingleH1) {
      fixes.push({
        id: "fix-h1-structure",
        category: "structure",
        severity: "warning",
        title:
          structure.audit.h1Count === 0
            ? "Add a single descriptive H1 heading"
            : `Reduce H1 headings from ${structure.audit.h1Count} to 1`,
        description:
          "A single clear H1 establishes the page's primary topic for both search engines and LLM extractors.",
        impactPoints: 3,
      });
    }
    if (!structure.audit.headingOrderValid || structure.audit.h2Count < 2) {
      fixes.push({
        id: "improve-heading-hierarchy",
        category: "structure",
        severity: "info",
        title: "Use sequential H1 -> H2 -> H3 section headings",
        description:
          "Break long content into scannable H2/H3 sections without skipping heading levels so LLMs can chunk and quote exact passages.",
        impactPoints: 3,
      });
    }
    if (!structure.audit.hasLists && !structure.audit.hasTables) {
      fixes.push({
        id: "add-structured-blocks",
        category: "structure",
        severity: "info",
        title: "Add comparison tables or bullet lists",
        description:
          "Concise bullet lists and structured HTML tables are significantly more likely to be extracted into AI summaries.",
        impactPoints: 4,
      });
    }
    if (!structure.audit.hasFaqPattern) {
      fixes.push({
        id: "add-faq-section",
        category: "structure",
        severity: "info",
        title: "Add an explicit FAQ or Q&A section",
        description:
          "Direct question-and-answer headings or <details>/<summary> blocks match conversational user prompts in ChatGPT Search and Perplexity.",
        impactPoints: 2,
      });
    }
    if (structure.audit.wordCount < 300) {
      fixes.push({
        id: "expand-extractable-content",
        category: "structure",
        severity: "warning",
        title: "Expand extractable body copy (300+ words recommended)",
        description: `Only ${structure.audit.wordCount} extractable words were detected in raw HTML. Provide authoritative explanations, data points, and direct answers.`,
        impactPoints: 4,
      });
    }
    if (
      structure.audit.imageCount > 0 &&
      structure.audit.imagesWithAlt < structure.audit.imageCount
    ) {
      const missingAlt = structure.audit.imageCount - structure.audit.imagesWithAlt;
      fixes.push({
        id: "add-image-alt-text",
        category: "structure",
        severity: "info",
        title: `Add alt text to ${missingAlt} image(s)`,
        description:
          "Descriptive alt attributes make visual diagrams and screenshots understandable to text-first crawlers.",
        impactPoints: 1,
      });
    }
  }

  // 5. Meta fixes
  if (meta.hasNoIndexOrNoAi) {
    fixes.push({
      id: "remove-blocking-robots-meta",
      category: "meta",
      severity: "critical",
      title: "Remove noindex/noai directive from meta robots",
      description: `Detected <meta name="robots" content="${meta.audit.robotsMeta ?? ""}">, which prevents search and AI indexing of this page.`,
      impactPoints: 5,
    });
  }
  if (meta.audit.title === null) {
    fixes.push({
      id: "add-page-title",
      category: "meta",
      severity: "warning",
      title: "Add a <title> tag (15-70 characters)",
      description: "Pages without a <title> tag lack a primary citation label in AI answer cards.",
      impactPoints: 3,
    });
  }
  if (meta.audit.description === null) {
    fixes.push({
      id: "add-meta-description",
      category: "meta",
      severity: "warning",
      title: 'Add a <meta name="description"> tag (50-170 characters)',
      description:
        "A clear meta description gives crawlers a concise summary of the page's core value.",
      impactPoints: 3,
    });
  }
  if (meta.audit.canonical === null) {
    fixes.push({
      id: "add-canonical-link",
      category: "meta",
      severity: "info",
      title: 'Add a <link rel="canonical"> tag',
      description:
        "Declaring a canonical URL consolidates citation authority across duplicate or parameterized URLs.",
      impactPoints: 2,
      snippet: `<link rel="canonical" href="${finalUrl}" />`,
    });
  }
  if (!meta.audit.openGraphComplete) {
    fixes.push({
      id: "complete-open-graph",
      category: "meta",
      severity: "info",
      title: "Complete Open Graph metadata (og:title, og:description, og:image/og:url)",
      description:
        "Complete Open Graph tags improve citation previews across AI browsers and social platforms.",
      impactPoints: 3,
    });
  }

  fixes.sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    if (b.impactPoints !== a.impactPoints) return b.impactPoints - a.impactPoints;
    return a.id.localeCompare(b.id);
  });

  return fixes;
}

/**
 * Performs a zero-API-key 0-100 GEO audit on a target URL:
 * parallel fetches of the target HTML, `/robots.txt` (6 AI crawler bots),
 * and `/llms.txt`, plus JSON-LD, HTML structure/SPA extractability, and meta analysis.
 */
export async function auditUrl(url: string, opts: AuditUrlOptions = {}): Promise<GeoAuditReport> {
  const parsedInput = assertSafeUrl(url);
  const fetcher: SafeFetcher = opts.fetcher ?? ssrfSafeFetch;
  const scraper = new BuiltinHtmlScraper(fetcher);

  const initialOrigin = parsedInput.origin;
  let robotsTxtUrl = `${initialOrigin}/robots.txt`;
  let llmsTxtUrl = `${initialOrigin}/llms.txt`;

  const [pageSettled, robotsSettled, llmsSettled] = await Promise.allSettled([
    scraper.scrape(parsedInput.toString(), {
      timeoutMs: opts.timeoutMs,
      maxBytes: opts.maxBytes,
      signal: opts.signal,
    }),
    fetcher(robotsTxtUrl, {
      timeoutMs: opts.timeoutMs,
      maxBytes: Math.min(opts.maxBytes ?? 512 * 1024, 512 * 1024),
      headers: { Accept: "text/plain,*/*;q=0.5" },
      signal: opts.signal,
    }),
    fetcher(llmsTxtUrl, {
      timeoutMs: opts.timeoutMs,
      maxBytes: Math.min(opts.maxBytes ?? 512 * 1024, 512 * 1024),
      headers: { Accept: "text/plain,text/markdown,*/*;q=0.5" },
      signal: opts.signal,
    }),
  ]);

  if (pageSettled.status === "rejected") {
    throw pageSettled.reason;
  }

  const page = pageSettled.value;
  const finalUrlObj = assertSafeUrl(page.finalUrl);

  let robotsResponse: SsrfFetchResult | null =
    robotsSettled.status === "fulfilled" ? robotsSettled.value : null;
  let llmsResponse: SsrfFetchResult | null =
    llmsSettled.status === "fulfilled" ? llmsSettled.value : null;

  // Propagate SSRF errors if robots/llms redirected into a blocked target.
  if (robotsSettled.status === "rejected" && robotsSettled.reason instanceof SsrfBlockedError) {
    throw robotsSettled.reason;
  }
  if (llmsSettled.status === "rejected" && llmsSettled.reason instanceof SsrfBlockedError) {
    throw llmsSettled.reason;
  }

  // If the target redirected to a different origin (e.g. apex -> www), check that origin too.
  if (finalUrlObj.origin !== initialOrigin) {
    const finalRobotsUrl = `${finalUrlObj.origin}/robots.txt`;
    const finalLlmsUrl = `${finalUrlObj.origin}/llms.txt`;
    const [finalRobotsSettled, finalLlmsSettled] = await Promise.allSettled([
      fetcher(finalRobotsUrl, {
        timeoutMs: opts.timeoutMs,
        maxBytes: Math.min(opts.maxBytes ?? 512 * 1024, 512 * 1024),
        headers: { Accept: "text/plain,*/*;q=0.5" },
        signal: opts.signal,
      }),
      fetcher(finalLlmsUrl, {
        timeoutMs: opts.timeoutMs,
        maxBytes: Math.min(opts.maxBytes ?? 512 * 1024, 512 * 1024),
        headers: { Accept: "text/plain,text/markdown,*/*;q=0.5" },
        signal: opts.signal,
      }),
    ]);

    if (finalRobotsSettled.status === "fulfilled") {
      robotsTxtUrl = finalRobotsUrl;
      robotsResponse = finalRobotsSettled.value;
    }
    if (finalLlmsSettled.status === "fulfilled") {
      llmsTxtUrl = finalLlmsUrl;
      llmsResponse = finalLlmsSettled.value;
    }
  }

  const validRobotsContent =
    robotsResponse !== null &&
    robotsResponse.status >= 200 &&
    robotsResponse.status < 300 &&
    !looksLikeHtml(robotsResponse.contentType, robotsResponse.text)
      ? robotsResponse.text
      : null;

  const targetPath = `${finalUrlObj.pathname}${finalUrlObj.search}`;
  const robotsEval = evaluateRobotsTxt(validRobotsContent, targetPath);
  const llmsEval = analyzeLlmsTxt(llmsTxtUrl, llmsResponse);

  const normalizedHtml =
    page.rawHtml.trim().length === 0
      ? "<!doctype html><html><head></head><body></body></html>"
      : /<html[\s>]/i.test(page.rawHtml)
        ? page.rawHtml
        : `<!doctype html><html><head></head><body>${page.rawHtml}</body></html>`;
  const { document } = parseHTML(normalizedHtml);

  const jsonLdEval = analyzeJsonLd(document);
  const structureEval = analyzeStructure(page.rawHtml, jsonLdEval.audit.types);
  const metaEval = analyzeMeta(document);

  const breakdown: GeoAuditBreakdown = {
    crawlerAccess: robotsEval.score,
    llmsTxt: llmsEval.score,
    jsonLd: jsonLdEval.score,
    structure: structureEval.score,
    meta: metaEval.score,
  };

  const score = clampInt(
    breakdown.crawlerAccess +
      breakdown.llmsTxt +
      breakdown.jsonLd +
      breakdown.structure +
      breakdown.meta,
    0,
    100,
  );

  const fixes = buildFixes({
    origin: finalUrlObj.origin,
    finalUrl: page.finalUrl,
    robotsTxtFound: robotsEval.robotsTxtFound,
    crawlerAccess: robotsEval.crawlerAccess,
    llms: llmsEval,
    jsonLd: jsonLdEval,
    structure: structureEval,
    meta: metaEval,
    pageTitle: metaEval.audit.title ?? page.title,
    pageDescription: metaEval.audit.description ?? page.description ?? "",
  });

  const report: GeoAuditReport = {
    url,
    finalUrl: page.finalUrl,
    fetchedAt: new Date().toISOString(),
    httpStatus: page.status,
    score,
    grade: computeGrade(score),
    breakdown,
    robotsTxtUrl,
    robotsTxtFound: robotsEval.robotsTxtFound,
    crawlerAccess: robotsEval.crawlerAccess,
    llmsTxt: llmsEval.audit,
    jsonLd: jsonLdEval.audit,
    structure: structureEval.audit,
    meta: metaEval.audit,
    fixes,
  };

  return GeoAuditReportSchema.parse(report);
}
