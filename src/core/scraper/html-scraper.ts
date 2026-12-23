import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";
import { type SafeFetcher, ssrfSafeFetch } from "./ssrf.js";

export const DEFAULT_MAX_MARKDOWN_CHARS = 24_000;

export interface ScrapeOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxMarkdownChars?: number;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  fetcher?: SafeFetcher;
}

export interface ScrapeResult {
  url: string;
  finalUrl: string;
  status: number;
  title: string;
  description?: string;
  markdown: string;
  rawHtml: string;
  extractedBy: "builtin" | "firecrawl";
}

export interface ScraperProvider {
  readonly id: string;
  scrape(url: string, opts?: ScrapeOptions): Promise<ScrapeResult>;
}

export interface ExtractedHtmlContent {
  title: string;
  description?: string;
  markdown: string;
}

function cleanInlineText(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(/\s+/g, " ").trim();
}

function normalizeMarkdown(value: string): string {
  return value
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Truncates text to at most `maxChars` UTF-16 code units without splitting
 * a surrogate pair (e.g. emoji or supplementary CJK characters).
 */
export function truncateSafely(text: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text;

  let end = maxChars;
  const lastCode = text.charCodeAt(end - 1);
  // Avoid cutting between a high surrogate (0xD800-0xDBFF) and its low surrogate
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end).trimEnd();
}

function ensureHtmlDocument(rawHtml: string): string {
  const trimmed = rawHtml.trim();
  if (trimmed.length === 0) {
    return "<!doctype html><html><head></head><body></body></html>";
  }
  if (/<html[\s>]/i.test(trimmed)) {
    return rawHtml;
  }
  if (/<body[\s>]/i.test(trimmed)) {
    return `<!doctype html><html>${rawHtml}</html>`;
  }
  return `<!doctype html><html><head></head><body>${rawHtml}</body></html>`;
}

function createTurndown(): TurndownService {
  const service = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
    strongDelimiter: "**",
  });
  service.remove(["script", "style", "noscript", "iframe", "template"]);
  return service;
}

function readMetaContent(
  document: ReturnType<typeof parseHTML>["document"],
  selector: string,
): string {
  const el = document.querySelector(selector);
  return cleanInlineText(el?.getAttribute("content"));
}

function extractFallbackBodyMarkdown(normalizedHtml: string, turndown: TurndownService): string {
  const { document } = parseHTML(normalizedHtml);
  const body = document.body;
  if (!body) return "";

  const nonContentNodes = body.querySelectorAll(
    "script, style, noscript, iframe, template, svg, canvas",
  );
  for (const node of nonContentNodes) {
    node.remove();
  }

  const bodyHtml = body.innerHTML.trim();
  if (bodyHtml.length > 0) {
    try {
      const converted = normalizeMarkdown(turndown.turndown(bodyHtml));
      if (converted.length > 0) {
        return converted;
      }
    } catch {
      // Fall through to plain text fallback
    }
  }

  return normalizeMarkdown(cleanInlineText(body.textContent));
}

/**
 * Pure HTML -> clean Markdown/title/description extractor using `linkedom`,
 * `@mozilla/readability`, and `turndown`, with graceful body fallback when
 * Readability returns null (e.g. minimalist landing pages).
 */
export function extractHtmlContent(
  rawHtml: string,
  opts?: { maxMarkdownChars?: number },
): ExtractedHtmlContent {
  const maxMarkdownChars = opts?.maxMarkdownChars ?? DEFAULT_MAX_MARKDOWN_CHARS;
  const normalizedHtml = ensureHtmlDocument(rawHtml);

  // Extract metadata before Readability mutates the DOM.
  const { document: metaDoc } = parseHTML(normalizedHtml);
  const htmlTitle =
    cleanInlineText(metaDoc.title) ||
    readMetaContent(metaDoc, 'meta[property="og:title"]') ||
    readMetaContent(metaDoc, 'meta[name="twitter:title"]') ||
    cleanInlineText(metaDoc.querySelector("h1")?.textContent);

  const htmlDescription =
    readMetaContent(metaDoc, 'meta[name="description"]') ||
    readMetaContent(metaDoc, 'meta[property="og:description"]') ||
    readMetaContent(metaDoc, 'meta[name="twitter:description"]');

  const turndown = createTurndown();

  let readabilityTitle = "";
  let readabilityExcerpt = "";
  let markdown = "";

  try {
    const { document: readDoc } = parseHTML(normalizedHtml);
    if (readDoc.documentElement) {
      // linkedom's Document implements the DOM APIs Readability expects.
      const reader = new Readability(
        readDoc as unknown as ConstructorParameters<typeof Readability>[0],
      );
      const parsed = reader.parse();
      if (parsed) {
        readabilityTitle = cleanInlineText(parsed.title);
        readabilityExcerpt = cleanInlineText(parsed.excerpt);
        if (parsed.content && parsed.content.trim().length > 0) {
          markdown = normalizeMarkdown(turndown.turndown(parsed.content));
        } else if (parsed.textContent && parsed.textContent.trim().length > 0) {
          markdown = normalizeMarkdown(parsed.textContent);
        }
      }
    }
  } catch {
    // Gracefully fall back to cleaned body extraction below.
  }

  if (markdown.length === 0) {
    markdown = extractFallbackBodyMarkdown(normalizedHtml, turndown);
  }

  const title = readabilityTitle || htmlTitle;
  const description = htmlDescription || readabilityExcerpt || undefined;

  return {
    title,
    ...(description !== undefined ? { description } : {}),
    markdown: truncateSafely(markdown, maxMarkdownChars),
  };
}

export class BuiltinHtmlScraper implements ScraperProvider {
  readonly id = "builtin" as const;

  constructor(private readonly defaultFetcher: SafeFetcher = ssrfSafeFetch) {}

  async scrape(url: string, opts: ScrapeOptions = {}): Promise<ScrapeResult> {
    const fetcher = opts.fetcher ?? this.defaultFetcher;
    const response = await fetcher(url, {
      timeoutMs: opts.timeoutMs,
      maxBytes: opts.maxBytes,
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        ...opts.headers,
      },
      signal: opts.signal,
    });

    const extracted = extractHtmlContent(response.text, {
      maxMarkdownChars: opts.maxMarkdownChars,
    });

    return {
      url,
      finalUrl: response.finalUrl,
      status: response.status,
      title: extracted.title,
      ...(extracted.description !== undefined ? { description: extracted.description } : {}),
      markdown: extracted.markdown,
      rawHtml: response.text,
      extractedBy: "builtin",
    };
  }
}

export function createBuiltinScraper(fetcher: SafeFetcher = ssrfSafeFetch): BuiltinHtmlScraper {
  return new BuiltinHtmlScraper(fetcher);
}
