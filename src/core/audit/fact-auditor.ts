import { parseHTML } from "linkedom";
import {
  type FactEvidenceItem,
  type FactImpact,
  type FactStatus,
  VERIFIABLE_FACT_CATEGORIES,
  type VerifiableFactAudit,
  type VerifiableFactAuditRequest,
  VerifiableFactAuditRequestSchema,
  VerifiableFactAuditSchema,
  type VerifiableFactCategory,
} from "../../shared/schemas/diagnostic.js";
import {
  assertSafeUrl,
  BuiltinHtmlScraper,
  extractHtmlContent,
  type SafeFetcher,
  SsrfBlockedError,
  type SsrfFetchResult,
  ssrfSafeFetch,
} from "../scraper/index.js";
import { analyzeJsonLd, analyzeLlmsTxt } from "./url-auditor.js";

export interface AuditVerifiableFactsOptions {
  fetcher?: SafeFetcher;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
}

export interface ScannedPageRecord {
  url: string;
  title: string;
  description: string;
  markdown: string;
  plainText: string;
  rawHtml: string;
  isMarkdownAsset: boolean;
  segments: string[];
  jsonLdTypes: string[];
  jsonLdObjects: Record<string, unknown>[];
  hasComparisonTable: boolean;
  hasSpecTable: boolean;
  hasBenchmarkTable: boolean;
  hasFaqMarkup: boolean;
  extractedFaqItems: Array<{ question: string; answer: string }>;
  outboundLinks: string[];
  hasTimeTagWithDate: boolean;
  hasMailtoOrLegalLinks: boolean;
}

export interface GenerateAiInfoSheetInput {
  brandName: string;
  url: string;
  auditedAt: string;
  scannedUrls: readonly string[];
  description?: string;
  categories: readonly FactEvidenceItem[];
  extractedApplicationCategory?: string;
  extractedOffers?: Array<{ price: string; priceCurrency: string }>;
  extractedFaqItems?: Array<{ question: string; answer: string }>;
}

const STANDARD_SUBPAGE_PROBES = [
  "/pricing",
  "/compare",
  "/docs",
  "/faq",
  "/about",
  "/ai-info",
  "/ai-info.md",
] as const;

const HIGH_SIGNAL_PATH_WEIGHTS: ReadonlyArray<{ pattern: RegExp; weight: number }> = [
  { pattern: /\/(?:pricing|plans|price|billing)(?:\/|$)/i, weight: 100 },
  { pattern: /\/ai-info(?:\.md)?(?:\/|$)/i, weight: 98 },
  { pattern: /\/(?:compare|comparison|vs|versus|alternatives?)(?:\/|-|$)/i, weight: 95 },
  { pattern: /\/(?:docs|documentation|specs?|api|features|limits)(?:\/|$)/i, weight: 90 },
  { pattern: /\/(?:faq|faqs|questions|help)(?:\/|$)/i, weight: 85 },
  { pattern: /\/(?:benchmarks?|performance|case-stud|customers)(?:\/|$)/i, weight: 82 },
  { pattern: /\/(?:about|company|changelog|releases|security)(?:\/|$)/i, weight: 75 },
];

const IGNORED_ASSET_EXT_RE =
  /\.(?:png|jpe?g|gif|svg|webp|ico|avif|css|js|mjs|cjs|map|pdf|zip|tar|gz|mp4|mp3|webm|woff2?|ttf|eot|xml|rss)$/i;

const RICH_ENTITY_JSONLD_TYPES = new Set([
  "Product",
  "SoftwareApplication",
  "WebApplication",
  "MobileApplication",
  "FAQPage",
  "QAPage",
  "Organization",
  "Corporation",
  "Service",
  "Offer",
  "HowTo",
]);

interface DomElementLike {
  readonly tagName: string;
  readonly textContent: string | null;
  getAttribute(name: string): string | null;
  querySelectorAll(selector: string): Iterable<unknown>;
  querySelector(selector: string): DomElementLike | null;
  remove(): void;
}

interface DomQueryableLike {
  querySelectorAll(selector: string): Iterable<unknown>;
}

function queryAll(root: DomQueryableLike, selector: string): DomElementLike[] {
  return Array.from(root.querySelectorAll(selector)) as DomElementLike[];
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

function normalizeUrlForDedup(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  parsed.hash = "";
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
    parsed.pathname = parsed.pathname.slice(0, -1);
  }
  return parsed.toString();
}

function ensureHtmlDocument(rawHtml: string): string {
  const trimmed = rawHtml.trim();
  if (trimmed.length === 0) {
    return "<!doctype html><html><head></head><body></body></html>";
  }
  if (/<html[\s>]/i.test(trimmed)) {
    return rawHtml;
  }
  return `<!doctype html><html><head></head><body>${rawHtml}</body></html>`;
}

function extractSegments(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const rawLines = text
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 6);

  for (const line of rawLines) {
    const cleanedLine = line
      .replace(/^#{1,6}\s+/, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleanedLine.length < 6) continue;

    // Preserve markdown table rows intact, otherwise split long paragraphs into sentences.
    if (cleanedLine.includes("|") || cleanedLine.length <= 180) {
      const snippet = truncateSnippet(cleanedLine, 160);
      if (!seen.has(snippet)) {
        seen.add(snippet);
        out.push(snippet);
      }
      continue;
    }

    const sentences = cleanedLine
      .split(/(?<=[.!?。！？;；])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 6);

    for (const sentence of sentences) {
      const snippet = truncateSnippet(sentence, 160);
      if (!seen.has(snippet)) {
        seen.add(snippet);
        out.push(snippet);
      }
    }
  }

  return out;
}

function truncateSnippet(value: string, maxLen: number): string {
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function collectEvidence(
  segments: readonly string[],
  patterns: readonly RegExp[],
  maxItems = 3,
): string[] {
  const found: string[] = [];
  const seen = new Set<string>();

  for (const segment of segments) {
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      if (pattern.test(segment)) {
        const snippet = truncateSnippet(segment, 160);
        const key = snippet.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          found.push(snippet);
        }
        break;
      }
    }
    if (found.length >= maxItems) break;
  }

  return found;
}

function countDistinctMatches(text: string, pattern: RegExp): number {
  const clone = new RegExp(
    pattern.source,
    pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`,
  );
  const matches = new Set<string>();
  for (const m of text.matchAll(clone)) {
    const val = (m[0] ?? "").trim().toLowerCase();
    if (val.length > 0) matches.add(val);
  }
  return matches.size;
}

function parseJsonLdBlocks(
  document: ReturnType<typeof parseHTML>["document"],
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const scripts = queryAll(document, "script");
  for (const script of scripts) {
    const typeAttr = (script.getAttribute("type") ?? "").trim().toLowerCase();
    if (!/^application\/ld\+json(?:\s*;.*)?$/.test(typeAttr)) continue;
    const raw = (script.textContent ?? "").trim();
    if (!raw) continue;
    try {
      const parsed: unknown = JSON.parse(raw);
      collectJsonLdObjects(parsed, out, 0);
    } catch {
      // Ignore malformed JSON-LD blocks safely.
    }
  }
  return out;
}

function collectJsonLdObjects(node: unknown, out: Record<string, unknown>[], depth: number): void {
  if (depth > 8 || node === null || node === undefined) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectJsonLdObjects(item, out, depth + 1);
    }
    return;
  }
  if (typeof node !== "object") return;
  const rec = node as Record<string, unknown>;
  out.push(rec);
  if (rec["@graph"] !== undefined) {
    collectJsonLdObjects(rec["@graph"], out, depth + 1);
  }
}

function inspectTables(document: ReturnType<typeof parseHTML>["document"]): {
  hasComparisonTable: boolean;
  hasSpecTable: boolean;
  hasBenchmarkTable: boolean;
  tableSegments: string[];
} {
  const tables = queryAll(document, "table");
  let hasComparisonTable = false;
  let hasSpecTable = false;
  let hasBenchmarkTable = false;
  const tableSegments: string[] = [];

  for (const table of tables) {
    const text = cleanText(table.textContent);
    if (text.length === 0) continue;

    const headerCells = queryAll(table, "th").map((cell) => cleanText(cell.textContent));
    const rows = queryAll(table, "tr");
    const firstRowCells =
      rows.length > 0 && rows[0]
        ? queryAll(rows[0], "th, td").map((c) => cleanText(c.textContent))
        : [];
    const columnCount = Math.max(headerCells.length, firstRowCells.length);

    if (
      /\b(?:vs\.?|versus|alternative|competitor|compared|feature|plan|tier)\b|对比|替代|竞品|方案|差异/i.test(
        text,
      ) ||
      (columnCount >= 3 && rows.length >= 2)
    ) {
      hasComparisonTable = true;
    }

    if (
      /\b(?:limit|quota|rate|version|platform|integration|format|sdk|api|latency|storage|memory|support)\b|限制|配额|版本|平台|支持|规格/i.test(
        text,
      )
    ) {
      hasSpecTable = true;
    }

    if (
      /\b(?:benchmark|latency|ms\b|throughput|accuracy|uptime|score|delta|p95|p99|rps|qps)\b|基准|实测|延迟|准确率|提升/i.test(
        text,
      ) &&
      /\d+(?:\.\d+)?\s*(?:%|ms|s\b|x\b|rps|qps|MB|GB)/i.test(text)
    ) {
      hasBenchmarkTable = true;
    }

    // Build compact row excerpts for evidence extraction.
    for (const row of rows.slice(0, 6)) {
      const cells = queryAll(row, "th, td")
        .map((c) => cleanText(c.textContent))
        .filter((c) => c.length > 0);
      if (cells.length >= 2) {
        tableSegments.push(truncateSnippet(cells.join(" | "), 160));
      }
    }
  }

  return { hasComparisonTable, hasSpecTable, hasBenchmarkTable, tableSegments };
}

function extractFaqFromPage(
  document: ReturnType<typeof parseHTML>["document"],
  jsonLdObjects: readonly Record<string, unknown>[],
): { hasFaqMarkup: boolean; items: Array<{ question: string; answer: string }> } {
  const items: Array<{ question: string; answer: string }> = [];
  const seenQ = new Set<string>();

  const pushItem = (q: string, a: string): void => {
    const cleanQ = cleanText(q);
    const cleanA = cleanText(a);
    if (cleanQ.length < 5 || cleanA.length < 8) return;
    const key = cleanQ.toLowerCase();
    if (seenQ.has(key)) return;
    seenQ.add(key);
    items.push({ question: truncateSnippet(cleanQ, 140), answer: truncateSnippet(cleanA, 240) });
  };

  for (const obj of jsonLdObjects) {
    const rawType = obj["@type"];
    const types = Array.isArray(rawType) ? rawType : [rawType];
    if (types.some((t) => typeof t === "string" && /FAQPage|QAPage/i.test(t))) {
      const mainEntity = obj.mainEntity;
      const entities = Array.isArray(mainEntity) ? mainEntity : mainEntity ? [mainEntity] : [];
      for (const entity of entities) {
        if (!entity || typeof entity !== "object") continue;
        const qRec = entity as Record<string, unknown>;
        const qName = typeof qRec.name === "string" ? qRec.name : "";
        const accepted = qRec.acceptedAnswer;
        const ansText =
          accepted &&
          typeof accepted === "object" &&
          typeof (accepted as Record<string, unknown>).text === "string"
            ? String((accepted as Record<string, unknown>).text)
            : "";
        pushItem(qName, ansText);
      }
    }
  }

  const detailsEls = queryAll(document, "details");
  for (const details of detailsEls) {
    const summary = details.querySelector("summary");
    if (!summary) continue;
    const question = cleanText(summary.textContent);
    const fullText = cleanText(details.textContent);
    const answer = fullText.startsWith(question)
      ? fullText.slice(question.length).trim()
      : fullText;
    pushItem(question, answer);
  }

  const hasFaqHeading = queryAll(document, "h1, h2, h3, h4").some((h) =>
    /\bfaq\b|frequently asked|常见问题|常见问答/i.test(cleanText(h.textContent)),
  );
  const questionHeadings = queryAll(document, "h2, h3, h4").filter((h) => {
    const t = cleanText(h.textContent);
    return t.endsWith("?") || t.endsWith("？");
  }).length;

  return {
    hasFaqMarkup: items.length > 0 || hasFaqHeading || questionHeadings >= 2,
    items: items.slice(0, 6),
  };
}

function analyzeHtmlPage(
  url: string,
  rawHtml: string,
  titleHint: string,
  descHint: string,
): ScannedPageRecord {
  const normalizedHtml = ensureHtmlDocument(rawHtml);
  const { document } = parseHTML(normalizedHtml);
  const jsonLdEval = analyzeJsonLd(document);
  const jsonLdObjects = parseJsonLdBlocks(document);
  const tables = inspectTables(document);
  const faq = extractFaqFromPage(document, jsonLdObjects);
  const extracted = extractHtmlContent(rawHtml);

  const outboundLinks: string[] = [];
  let hasMailtoOrLegalLinks = false;

  for (const anchor of queryAll(document, "a[href]")) {
    const href = (anchor.getAttribute("href") ?? "").trim();
    if (!href) continue;
    if (/^mailto:/i.test(href)) {
      hasMailtoOrLegalLinks = true;
      continue;
    }
    if (/\/(?:privacy|terms|legal|contact|support|security|status|docs)(?:\/|$)/i.test(href)) {
      hasMailtoOrLegalLinks = true;
    }
    try {
      const resolved = new URL(href, url);
      if (resolved.protocol === "http:" || resolved.protocol === "https:") {
        outboundLinks.push(resolved.toString());
      }
    } catch {
      // Skip malformed hrefs.
    }
  }

  const hasTimeTagWithDate = queryAll(document, "time[datetime]").some((el) =>
    /202[3-9]/.test(el.getAttribute("datetime") ?? ""),
  );

  // Build visible plain text without scripts/styles/svgs so CSS/JS numbers never pollute fact checks.
  const { document: textDoc } = parseHTML(normalizedHtml);
  let plainText = "";
  if (textDoc.body) {
    for (const nonContent of queryAll(
      textDoc.body,
      "script, style, noscript, template, iframe, svg",
    )) {
      nonContent.remove();
    }
    plainText = textDoc.body.textContent ?? "";
  }

  const combinedForSegments = `${extracted.markdown}\n${tables.tableSegments.join("\n")}\n${plainText}`;
  const segments = extractSegments(combinedForSegments);

  return {
    url,
    title: cleanText(titleHint || extracted.title),
    description: cleanText(descHint || extracted.description),
    markdown: extracted.markdown,
    plainText: cleanText(plainText),
    rawHtml,
    isMarkdownAsset: false,
    segments,
    jsonLdTypes: jsonLdEval.audit.types,
    jsonLdObjects,
    hasComparisonTable: tables.hasComparisonTable,
    hasSpecTable: tables.hasSpecTable,
    hasBenchmarkTable: tables.hasBenchmarkTable,
    hasFaqMarkup: faq.hasFaqMarkup,
    extractedFaqItems: faq.items,
    outboundLinks,
    hasTimeTagWithDate,
    hasMailtoOrLegalLinks,
  };
}

function analyzeMarkdownAsset(url: string, content: string): ScannedPageRecord {
  const trimmed = content.trim();
  const titleMatch = /^#\s+(.+)$/m.exec(trimmed);
  const title = cleanText(titleMatch?.[1] ?? "");
  const segments = extractSegments(trimmed);
  const hasMdTable = /^\|.+\|\s*\n\|(?:\s*:?-{2,}:?\s*\|)+/m.test(trimmed);
  const hasComparisonTable =
    hasMdTable &&
    /\b(?:vs\.?|versus|alternative|competitor|compared|plan|tier)\b|对比|替代|竞品/i.test(trimmed);
  const hasSpecTable =
    hasMdTable &&
    /\b(?:limit|quota|version|platform|api|integration|support)\b|限制|版本|支持|规格/i.test(
      trimmed,
    );
  const hasBenchmarkTable =
    hasMdTable &&
    /\d+(?:\.\d+)?\s*(?:%|ms|s\b|rps|qps)/i.test(trimmed) &&
    /\b(?:benchmark|latency|accuracy|uptime|score)\b|基准|实测|延迟/i.test(trimmed);
  const hasMailtoOrLegalLinks =
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(trimmed) ||
    /\/(?:privacy|terms|contact|support|docs)\b/i.test(trimmed);

  return {
    url,
    title,
    description: "",
    markdown: trimmed,
    plainText: cleanText(trimmed),
    rawHtml: "",
    isMarkdownAsset: true,
    segments,
    jsonLdTypes: [],
    jsonLdObjects: [],
    hasComparisonTable,
    hasSpecTable,
    hasBenchmarkTable,
    hasFaqMarkup: /\bfaq\b|frequently asked|常见问题/i.test(trimmed),
    extractedFaqItems: [],
    outboundLinks: [],
    hasTimeTagWithDate: false,
    hasMailtoOrLegalLinks,
  };
}

const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  // UK
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "me.uk",
  "net.uk",
  "ltd.uk",
  "plc.uk",
  // China / HK / TW / SG
  "com.cn",
  "net.cn",
  "org.cn",
  "gov.cn",
  "edu.cn",
  "ac.cn",
  "com.hk",
  "net.hk",
  "org.hk",
  "edu.hk",
  "gov.hk",
  "idv.hk",
  "com.tw",
  "net.tw",
  "org.tw",
  "edu.tw",
  "gov.tw",
  "idv.tw",
  "com.sg",
  "net.sg",
  "org.sg",
  "edu.sg",
  "gov.sg",
  // APAC
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "gov.au",
  "asn.au",
  "id.au",
  "co.jp",
  "ne.jp",
  "or.jp",
  "go.jp",
  "ac.jp",
  "ed.jp",
  "gr.jp",
  "lg.jp",
  "co.kr",
  "ne.kr",
  "or.kr",
  "go.kr",
  "re.kr",
  "pe.kr",
  "ac.kr",
  "co.in",
  "net.in",
  "org.in",
  "gen.in",
  "firm.in",
  "ind.in",
  "gov.in",
  "ac.in",
  "co.nz",
  "net.nz",
  "org.nz",
  "govt.nz",
  "ac.nz",
  "com.my",
  "net.my",
  "org.my",
  "edu.my",
  "gov.my",
  "co.id",
  "or.id",
  "ac.id",
  "go.id",
  "web.id",
  "co.th",
  "or.th",
  "ac.th",
  "go.th",
  "in.th",
  "com.vn",
  "net.vn",
  "org.vn",
  "edu.vn",
  "gov.vn",
  "com.ph",
  "net.ph",
  "org.ph",
  "gov.ph",
  // Americas / EMEA
  "com.br",
  "net.br",
  "org.br",
  "gov.br",
  "edu.br",
  "com.mx",
  "org.mx",
  "gob.mx",
  "edu.mx",
  "com.ar",
  "org.ar",
  "gob.ar",
  "co.za",
  "org.za",
  "net.za",
  "gov.za",
  "ac.za",
  "co.il",
  "org.il",
  "ac.il",
  "gov.il",
  "com.tr",
  "net.tr",
  "org.tr",
  "gov.tr",
  // Multi-tenant hosting platforms (prevent cross-tenant subdomain pivoting)
  "github.io",
  "gitlab.io",
  "vercel.app",
  "netlify.app",
  "pages.dev",
  "web.app",
  "firebaseapp.com",
  "herokuapp.com",
  "appspot.com",
  "azurewebsites.net",
  "cloudfront.net",
  "fly.dev",
  "workers.dev",
  "onrender.com",
  "readthedocs.io",
  "myshopify.com",
  "wordpress.com",
  "blogspot.com",
  "substack.com",
  "notion.site",
]);

export const TRUSTED_FIRST_PARTY_SUBDOMAINS = new Set([
  "docs",
  "help",
  "developer",
  "developers",
  "support",
  "api",
  "wiki",
]);

const IPV4_HOSTNAME_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Extracts a safe registrable root domain (eTLD+1) from a hostname.
 * Returns `null` for IPv4/IPv6 literals, `localhost`, single-label hosts, or bare public suffixes.
 */
export function getRegistrableRoot(hostname: string): string | null {
  const clean = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (clean.length === 0) return null;
  if (clean === "localhost" || clean.endsWith(".localhost")) return null;
  if (clean.includes(":") || clean.startsWith("[") || clean.endsWith("]")) return null;
  if (IPV4_HOSTNAME_RE.test(clean)) return null;

  const labels = clean.split(".");
  if (labels.length < 2) return null;
  if (labels.some((label) => label.length === 0)) return null;

  const tld = labels[labels.length - 1] ?? "";
  if (/^\d+$/.test(tld)) return null;

  const lastTwo = `${labels[labels.length - 2]}.${tld}`;
  if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo)) {
    if (labels.length < 3) return null;
    return labels.slice(-3).join(".");
  }

  return lastTwo;
}

function getTrustedSubdomainLabel(candidate: URL, mainUrl: URL): string | null {
  const mainRoot = getRegistrableRoot(mainUrl.hostname);
  const candidateRoot = getRegistrableRoot(candidate.hostname);
  if (!mainRoot || !candidateRoot || mainRoot !== candidateRoot) {
    return null;
  }
  const candidateHost = candidate.hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!candidateHost.endsWith(`.${candidateRoot}`)) {
    return null;
  }
  const prefix = candidateHost.slice(0, candidateHost.length - candidateRoot.length - 1);
  return TRUSTED_FIRST_PARTY_SUBDOMAINS.has(prefix) ? prefix : null;
}

/**
 * Returns `true` when `candidate` is strictly same-origin with `mainUrl` OR shares the same
 * protocol, port, and registrable root with a single trusted first-party doc subdomain prefix
 * (`docs`, `help`, `developer`, `developers`, `support`, `api`, `wiki`).
 */
export function isAllowedFirstPartyUrl(candidate: URL, mainUrl: URL): boolean {
  if (candidate.protocol !== "http:" && candidate.protocol !== "https:") {
    return false;
  }
  if (candidate.origin === mainUrl.origin) {
    return true;
  }
  if (candidate.protocol !== mainUrl.protocol || candidate.port !== mainUrl.port) {
    return false;
  }
  return getTrustedSubdomainLabel(candidate, mainUrl) !== null;
}

/**
 * Discovers up to `maxSubpages` safe first-party high-signal subpage URLs:
 * same-origin and trusted first-party doc subdomain (`docs.*`, `developers.*`, etc.) links
 * from the homepage first, then standard probes and a low-priority `https://docs.<root>/`
 * probe candidate when subpage budget remains and no `docs.*` link was already found.
 */
export function discoverSameOriginSubpages(
  mainFinalUrl: string,
  rawHtml: string,
  maxSubpages: number,
  alreadyExcludedUrls: ReadonlySet<string> = new Set(),
): string[] {
  const limit = Math.max(1, Math.min(4, Math.floor(maxSubpages)));
  const mainParsed = assertSafeUrl(mainFinalUrl);
  const mainOrigin = mainParsed.origin;
  const mainHost = mainParsed.hostname.trim().toLowerCase().replace(/\.+$/, "");
  const mainRoot = getRegistrableRoot(mainHost);
  const excluded = new Set<string>([normalizeUrlForDedup(mainParsed.toString())]);
  for (const ex of alreadyExcludedUrls) {
    try {
      excluded.add(normalizeUrlForDedup(ex));
    } catch {
      // Ignore malformed excluded URLs.
    }
  }

  const normalizedHtml = ensureHtmlDocument(rawHtml);
  const { document } = parseHTML(normalizedHtml);
  const scoredLinks = new Map<string, { url: string; weight: number }>();

  for (const anchor of queryAll(document, "a[href]")) {
    const rawHref = (anchor.getAttribute("href") ?? "").trim();
    if (!rawHref || rawHref.startsWith("#") || /^(?:mailto|tel|javascript):/i.test(rawHref)) {
      continue;
    }

    let resolved: URL;
    try {
      resolved = new URL(rawHref, mainParsed);
    } catch {
      continue;
    }

    // Enforce safe first-party policy (strict same-origin + trusted first-party doc subdomains only).
    if (!isAllowedFirstPartyUrl(resolved, mainParsed)) continue;
    if (IGNORED_ASSET_EXT_RE.test(resolved.pathname)) continue;

    resolved.hash = "";
    const dedupKey = normalizeUrlForDedup(resolved.toString());
    if (excluded.has(dedupKey)) continue;

    const trustedSubdomain =
      resolved.origin !== mainOrigin ? getTrustedSubdomainLabel(resolved, mainParsed) : null;
    if (
      trustedSubdomain &&
      /\/(?:login|signin|sign-in|signup|sign-up|register|auth)(?:\/|$)/i.test(resolved.pathname)
    ) {
      continue;
    }

    const anchorText = cleanText(anchor.textContent).toLowerCase();
    const pathAndText = `${resolved.pathname.toLowerCase()} ${anchorText}`;

    let bestWeight = 0;
    for (const { pattern, weight } of HIGH_SIGNAL_PATH_WEIGHTS) {
      if (pattern.test(resolved.pathname)) {
        bestWeight = Math.max(bestWeight, weight);
      }
    }
    if (bestWeight === 0) {
      if (/\b(?:pricing|plans)\b|价格|定价/i.test(pathAndText)) bestWeight = 92;
      else if (/\b(?:compare|vs|alternatives?)\b|对比|替代/i.test(pathAndText)) bestWeight = 88;
      else if (/\b(?:docs|documentation|api|specs?)\b|文档|规格/i.test(pathAndText))
        bestWeight = 84;
      else if (/\b(?:faq|questions)\b|常见问题/i.test(pathAndText)) bestWeight = 80;
      else if (/\b(?:about|company)\b|关于我们/i.test(pathAndText)) bestWeight = 72;
    }

    // Prioritize trusted first-party docs/developer/api subdomain links alongside core site pages.
    if (trustedSubdomain) {
      if (
        trustedSubdomain === "docs" ||
        trustedSubdomain === "developer" ||
        trustedSubdomain === "developers" ||
        trustedSubdomain === "api"
      ) {
        bestWeight = Math.max(bestWeight, bestWeight > 0 ? 94 : 91);
      } else {
        bestWeight = Math.max(bestWeight, bestWeight > 0 ? 88 : 86);
      }
    }

    if (bestWeight > 0) {
      const existing = scoredLinks.get(dedupKey);
      if (!existing || bestWeight > existing.weight) {
        scoredLinks.set(dedupKey, { url: resolved.toString(), weight: bestWeight });
      }
    }
  }

  const ordered: string[] = Array.from(scoredLinks.values())
    .sort((a, b) => b.weight - a.weight || a.url.localeCompare(b.url))
    .map((entry) => entry.url);

  const seenOrdered = new Set<string>(ordered.map((u) => normalizeUrlForDedup(u)));

  const hasDocsSubdomainLink =
    mainRoot !== null &&
    ordered.some((u) => {
      try {
        const host = new URL(u).hostname.trim().toLowerCase().replace(/\.+$/, "");
        return host === `docs.${mainRoot}`;
      } catch {
        return false;
      }
    });

  let docsProbeCandidate: string | null = null;
  if (mainRoot && mainHost !== `docs.${mainRoot}` && !hasDocsSubdomainLink) {
    const portSuffix = mainParsed.port ? `:${mainParsed.port}` : "";
    const rawDocsUrl = `${mainParsed.protocol}//docs.${mainRoot}${portSuffix}/`;
    try {
      const parsedDocs = new URL(rawDocsUrl);
      const docsDedupKey = normalizeUrlForDedup(parsedDocs.toString());
      if (
        isAllowedFirstPartyUrl(parsedDocs, mainParsed) &&
        !excluded.has(docsDedupKey) &&
        !seenOrdered.has(docsDedupKey)
      ) {
        docsProbeCandidate = parsedDocs.toString();
      }
    } catch {
      // Ignore malformed probe URL.
    }
  }

  // Reserve the final slot in remaining budget (when limit >= 2) for a low-priority `docs.<root>` probe.
  const shouldAppendDocsProbe = docsProbeCandidate !== null && ordered.length < limit && limit >= 2;
  const standardProbeLimit = shouldAppendDocsProbe ? limit - 1 : limit;

  // Append standard probes after homepage links to fill up to `standardProbeLimit`.
  for (const probePath of STANDARD_SUBPAGE_PROBES) {
    if (ordered.length >= standardProbeLimit) break;
    const candidate = `${mainOrigin}${probePath}`;
    const dedupKey = normalizeUrlForDedup(candidate);
    if (excluded.has(dedupKey) || seenOrdered.has(dedupKey)) continue;
    seenOrdered.add(dedupKey);
    ordered.push(candidate);
  }

  if (shouldAppendDocsProbe && docsProbeCandidate && ordered.length < limit) {
    const docsDedupKey = normalizeUrlForDedup(docsProbeCandidate);
    if (!excluded.has(docsDedupKey) && !seenOrdered.has(docsDedupKey)) {
      seenOrdered.add(docsDedupKey);
      ordered.push(docsProbeCandidate);
    }
  }

  return ordered.slice(0, limit);
}

// -----------------------------------------------------------------------------
// Deterministic Bilingual (EN + ZH) Patterns for all 8 Verifiable Fact Categories
// -----------------------------------------------------------------------------

const CURRENCY_PRICE_RE =
  /(?:(?:\$|€|£|¥|￥|USD\s*|EUR\s*|GBP\s*|RMB\s*|CNY\s*)\d[\d,]*(?:\.\d{1,2})?(?:\s*(?:\/|per\s*|每月|\/月|\/年)?\s*(?:mo(?:nth)?|yr|year|seat|user|credit|req(?:uest)?|k|m|月|年)?)?|\b\d[\d,]*(?:\.\d{1,2})?\s*(?:元|美元|人民币|块)\s*(?:\/月|\/年|每月|每年|起)?)/gi;

const FREE_OR_TRIAL_RE =
  /\b(?:free\s+(?:tier|plan|forever|trial|open[- ]source)|\$0(?:\s*\/\s*(?:mo|month))?|no\s+credit\s+card(?:\s+required)?|open[- ]source\s+(?:and\s+)?free)\b|0\s*元|免费版|永久免费|开源免费|无需信用卡/gi;

const PRICING_QUOTA_RE =
  /\b\d[\d,]*\s*(?:requests?|credits?|seats?|users?|projects?|pages?|queries|tokens?|calls?|GB|TB|MB|websites?|domains?|articles?)\s*(?:\/|per\s*)?(?:mo(?:nth)?|day|yr|year|seat)?\b|\d[\d,]*\s*(?:次|个项目|成员|席位|条|篇)\s*(?:\/月|\/天|\/年|每月)?/gi;

const VAGUE_PRICING_RE =
  /\b(?:contact\s+sales|custom\s+pricing|request\s+(?:a\s+)?(?:demo|quote)|talk\s+to\s+sales|get\s+a\s+quote|pricing\s+upon\s+request)\b|联系销售|咨询报价|定制报价|联系商务/gi;

const SPECS_INTEGRATION_RE =
  /\b(?:supports?|compatible\s+with|integrates?\s+with|works?\s+with|built\s+on|powered\s+by|connects?\s+to)\b[^.\n]{0,90}(?:\d+|API|REST|GraphQL|Webhook|SDK|CLI|Docker|Node\.?js|Python|SQLite|PostgreSQL|Postgres|OpenAI|Anthropic|Gemini|DeepSeek|Ollama|Slack|GitHub|Zapier|Chrome|Linux|macOS|Windows|JSON-LD|Markdown|HTML)|(?:支持|兼容|集成|接入)[^。\n]{0,40}(?:\d+|API|SDK|CLI|Docker|SQLite|OpenAI|DeepSeek|小红书|知乎|抖音|微信|Reddit|LinkedIn|Twitter)/gi;

const SPECS_LIMITS_RE =
  /\b(?:up\s+to|max(?:imum)?|limit(?:ed)?\s+to|rate\s+limit|quota|supports?\s+up\s+to)\s*[:：]?\s*\d[\d,.]*\s*(?:MB|GB|TB|KB|ms|sec(?:onds?)?|min(?:utes?)?|req(?:uests?)?\/?(?:s|min|hr|day)?|rpm|rps|qps|tokens?|chars?|characters?|words?|pages?|files?|users?|seats?|platforms?|channels?|bots?|concurrent)|(?:上限|最高支持|单次最多|并发|限额)\s*[:：]?\s*\d[\d,.]*\s*(?:MB|GB|KB|个|条|字|次|平台|并发)/gi;

const SPECS_VERSION_STD_RE =
  /\b(?:v\d+\.\d+(?:\.\d+)?|Node(?:\.js)?\s*>=?\s*\d+|Python\s*>=?\s*3\.\d+|REST\s+API\s+v\d+|OpenAPI\s+\d(?:\.\d)?|SOC\s*2(?:\s*Type\s*II)?|GDPR|HIPAA|ISO\s*27001|MIT\s+License|Apache[- ]2\.0)\b/gi;

const QUANT_LATENCY_RE =
  /\b\d[\d,.]*\s*(?:ms|milliseconds?|seconds?\s+(?:latency|audit|response|runtime)|rps|qps|MB\/s|GB\/s|tokens?\/s)\b|\d[\d,.]*\s*(?:毫秒|秒内完成|次\/秒)/gi;

const QUANT_PERCENT_RE =
  /(?:[+-]?\d{1,3}(?:\.\d{1,3})?%\s*(?:uptime|SLA|accuracy|faster|slower|reduction|increase|lift|improvement|citation|coverage|pass\s+rate|availability|成功率|准确率|可用性|提升|降低|覆盖率)|\b(?:uptime|SLA|accuracy|citation\s+rate|pass\s+rate|coverage)\s*(?:of|:|is)?\s*\d{1,3}(?:\.\d{1,3})?%|(?:成功率|准确率|可用性|提升|降低|覆盖率)\s*\d{1,3}(?:\.\d{1,3})?%)/gi;

const QUANT_SCALE_RE =
  /\b\d[\d,.]*\s*(?:\+|k|K|M|B)?\s*(?:installs?(?:\/mo)?|downloads?|GitHub\s+stars?|stars?|active\s+users?|teams?|companies|customers?|developers?|organizations?|pages?\s+(?:audited|tested|indexed|analyzed)|queries|benchmarks?|tests?\s+passing|platforms?|endpoints?)\b|\d[\d,.]*\s*(?:\+|万|千|亿)?\s*(?:用户|团队|企业|开发者|次调用|星标|下载|个平台|项测试)/gi;

const COMPARE_EN_RE =
  /\b(?:[A-Z0-9][\w.-]{1,28}\s+(?:vs\.?|versus)\s+[A-Z0-9][\w.-]{1,28}|alternatives?\s+to\s+[\w.-]+|compared\s+(?:to|with)\s+[\w.-]+|comparison\s+(?:with|table|matrix)|how\s+we\s+compare|why\s+switch\s+from)\b/gi;

const COMPARE_ZH_RE =
  /(?:与[^\s，。]{1,20}(?:相比|对比)|对比[^\s，。]{1,20}|替代[^\s，。]{1,20}|平替[^\s，。]{1,20}|竞品对比|功能对比表)/g;

const BOUNDARY_WHO_FOR_RE =
  /\b(?:built\s+for|designed\s+for|best\s+for|ideal\s+for|made\s+for|tailored\s+for|who\s+(?:it'?s|this\s+is)\s+for|target\s+audience|recommended\s+for)\b|适合[^，。]{2,30}|适用于|面向[^，。]{2,30}|专为[^，。]{2,30}/gi;

const BOUNDARY_LIMITATIONS_RE =
  /\b(?:does\s+not|doesn't|not\s+(?:built|designed|intended|meant|suitable|ideal)\s+for|limitations?|caveats?|non[- ]goals?|out\s+of\s+scope|trade[- ]?offs?|not\s+a\s+replacement\s+for|what\s+it\s+(?:won't|cannot|can't)\s+do)\b|不适合|不支持|局限性|适用边界|非适用场景|注意事项/gi;

const SOCIAL_THIRD_PARTY_RE =
  /\b(?:github\.com\/[\w.-]+\/[\w.-]+|npmjs\.com\/package\/|g2\.com|capterra\.com|producthunt\.com|trustpilot\.com|trustradius\.com|hacker\s*news|G2\s+(?:rating|reviews?|leader)|Product\s+Hunt|Trustpilot|Capterra|GitHub\s+stars?)\b|知乎实测|小红书实测|V2EX/gi;

const SOCIAL_NAMED_PROOF_RE =
  /(?:[—–-]\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}\s*,\s*(?:CTO|CEO|Founder|Co-Founder|VP|Head\s+of|Director|Lead|Engineer|Architect|Manager)|\b(?:case\s+study|customer\s+story|testimonial)\b[^.\n]{0,80}(?:at|from|with)\s+[A-Z][\w.-]+|客户案例|案例研究|创始人|技术负责人)/g;

const FRESHNESS_DATE_RE =
  /\b(?:202[4-7](?:-\d{2}-\d{2})?|(?:last\s+)?updated\s+(?:on\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|\d{4})|changelog|release\s+notes|effective\s+date)\b|更新于\s*202[4-7]|发布日期|更新日志|202[4-7]年\d{1,2}月/gi;

const PROVENANCE_CONTACT_RE =
  /(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b(?:privacy\s+policy|terms\s+of\s+service|security\s+policy|support\s+docs|contact\s+us)\b|©\s*202\d|\b(?:Inc\.|LLC|Ltd\.|GmbH)\b|隐私政策|服务条款|联系我们|官方支持)/gi;

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function deriveBrandName(
  requestedBrandName: string | undefined,
  mainPage: ScannedPageRecord,
  originHostname: string,
): string {
  if (requestedBrandName && requestedBrandName.trim().length > 0) {
    return requestedBrandName.trim();
  }
  for (const obj of mainPage.jsonLdObjects) {
    const rawType = obj["@type"];
    const types = Array.isArray(rawType) ? rawType : [rawType];
    if (
      types.some(
        (t) =>
          typeof t === "string" &&
          /^(?:Organization|SoftwareApplication|Product|WebSite)$/i.test(t),
      ) &&
      typeof obj.name === "string" &&
      obj.name.trim().length > 0 &&
      obj.name.trim().length <= 60
    ) {
      return obj.name.trim();
    }
  }
  if (mainPage.title.length > 0) {
    const firstChunk = mainPage.title.split(/\s*[|—–]\s*|\s+-\s+/)[0]?.trim();
    if (firstChunk && firstChunk.length >= 2 && firstChunk.length <= 50) {
      return firstChunk;
    }
  }
  return originHostname.replace(/^www\./i, "");
}

function extractVerifiedOffersFromText(
  evidenceSnippets: readonly string[],
): Array<{ price: string; priceCurrency: string }> {
  const offers: Array<{ price: string; priceCurrency: string }> = [];
  const seen = new Set<string>();
  const currencyMap: Record<string, string> = {
    $: "USD",
    "€": "EUR",
    "£": "GBP",
    "¥": "CNY",
    "￥": "CNY",
    USD: "USD",
    EUR: "EUR",
    GBP: "GBP",
    CNY: "CNY",
    RMB: "CNY",
  };

  for (const snippet of evidenceSnippets) {
    const re = /(\$|€|£|¥|￥|USD|EUR|GBP|CNY|RMB)\s*(\d[\d,]*(?:\.\d{1,2})?)/gi;
    for (const match of snippet.matchAll(re)) {
      const sym = (match[1] ?? "").toUpperCase();
      const rawNum = (match[2] ?? "").replace(/,/g, "");
      const currency = currencyMap[sym];
      if (!currency || !rawNum) continue;
      const key = `${currency}:${rawNum}`;
      if (seen.has(key)) continue;
      seen.add(key);
      offers.push({ price: rawNum, priceCurrency: currency });
      if (offers.length >= 3) return offers;
    }
  }

  return offers;
}

function extractApplicationCategoryFromJsonLd(
  pages: readonly ScannedPageRecord[],
): string | undefined {
  for (const page of pages) {
    for (const obj of page.jsonLdObjects) {
      if (
        typeof obj.applicationCategory === "string" &&
        obj.applicationCategory.trim().length > 0
      ) {
        return obj.applicationCategory.trim();
      }
    }
  }
  return undefined;
}

/**
 * Generates an anti-hallucination `/ai-info.md` sheet and ready-to-paste Schema.org
 * JSON-LD object populated STRICTLY from extracted first-party facts, inserting
 * explicit `[VERIFY_AND_FILL: ...]` placeholders for every missing or partial field.
 */
export function generateAiInfoSheet(input: GenerateAiInfoSheetInput): {
  aiInfoMd: string;
  productJsonLd: Record<string, unknown>;
} {
  const byCategory = new Map<VerifiableFactCategory, FactEvidenceItem>();
  for (const item of input.categories) {
    byCategory.set(item.category, item);
  }

  const formatEvidenceSection = (
    category: VerifiableFactCategory,
    placeholderPrompt: string,
  ): string[] => {
    const item = byCategory.get(category);
    const lines: string[] = [];
    if (item && item.evidenceFound.length > 0) {
      for (const excerpt of item.evidenceFound) {
        lines.push(`- Verified on-site excerpt: "${excerpt}"`);
      }
    }
    if (item?.status !== "present") {
      lines.push(`- [VERIFY_AND_FILL: ${placeholderPrompt}]`);
    }
    return lines;
  };

  const descriptionLine =
    input.description && input.description.trim().length > 0
      ? input.description.trim()
      : "[VERIFY_AND_FILL: 1-2 sentence factual description of what the product does and its primary output]";

  const mdLines: string[] = [
    `# ${input.brandName} — Official AI Info Sheet`,
    "",
    `> Canonical URL: ${input.url}`,
    `> Audited At: ${input.auditedAt}`,
    "> Anti-Hallucination Policy: Populated strictly from verified on-site excerpts. Replace every `[VERIFY_AND_FILL: ...]` marker with confirmed first-party facts before deploying to `/ai-info.md`.",
    "",
    "## 1. Summary",
    `- Product / Brand: ${input.brandName}`,
    `- Official URL: ${input.url}`,
    `- Summary: ${descriptionLine}`,
    "",
    "## 2. Verified Specs & Limits",
    ...formatEvidenceSection(
      "specs_limits",
      "List exact supported platforms, integrations, API/rate limits, file/tier caps, and runtime versions",
    ),
    "",
    "## 3. Pricing & Plans",
    ...formatEvidenceSection(
      "pricing_numbers",
      "Add exact plan names, verified currency prices, billing cycle, free-tier terms, and numeric tier quotas",
    ),
    "",
    "## 4. Quantitative Proof & Benchmarks",
    ...formatEvidenceSection(
      "quantitative_proof",
      "Add measured latency/uptime/accuracy metrics with units, benchmark methodology, sample size, and test date",
    ),
    "",
    "## 5. Comparisons & Alternatives",
    ...formatEvidenceSection(
      "competitor_comparisons",
      "Add an objective comparison table against key alternatives showing concrete feature and pricing differences",
    ),
    "",
    "## 6. Target Use Cases & Honest Boundaries",
    ...formatEvidenceSection(
      "boundaries_scope",
      "State explicitly who this product is built for AND what it does NOT do or known limitations",
    ),
    "",
    "## 7. Social Proof & Third-Party References",
    ...formatEvidenceSection(
      "social_proof",
      "Link verifiable third-party profiles (GitHub, npm, G2, Product Hunt, Trustpilot) and named customer case studies",
    ),
    "",
    "## 8. Official Links & Freshness",
    ...input.scannedUrls.map((u) => `- Scanned source: ${u}`),
    ...formatEvidenceSection(
      "freshness_provenance",
      "Add explicit last-updated date (YYYY-MM-DD), changelog link, support email, and privacy/terms URLs",
    ),
  ];

  const pricingItem = byCategory.get("pricing_numbers");
  const verifiedOffers =
    pricingItem && pricingItem.status !== "missing" && input.extractedOffers?.length
      ? input.extractedOffers.map((offer) => ({
          "@type": "Offer",
          price: offer.price,
          priceCurrency: offer.priceCurrency,
        }))
      : [
          {
            "@type": "Offer",
            price: "[VERIFY_AND_FILL: exact numeric price]",
            priceCurrency: "[VERIFY_AND_FILL: ISO 4217 currency code]",
          },
        ];

  const faqEntries =
    input.extractedFaqItems && input.extractedFaqItems.length > 0
      ? input.extractedFaqItems.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        }))
      : [
          {
            "@type": "Question",
            name: `What is ${input.brandName} and who is it built for?`,
            acceptedAnswer: {
              "@type": "Answer",
              text:
                input.description && input.description.trim().length > 0
                  ? input.description.trim()
                  : `[VERIFY_AND_FILL: Concise factual answer describing ${input.brandName} and its target users]`,
            },
          },
          {
            "@type": "Question",
            name: `How is ${input.brandName} priced and what are its limits?`,
            acceptedAnswer: {
              "@type": "Answer",
              text: "[VERIFY_AND_FILL: Exact plan tiers, currency pricing, and verifiable quotas]",
            },
          },
        ];

  const productJsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        name: input.brandName,
        url: input.url,
      },
      {
        "@type": "SoftwareApplication",
        name: input.brandName,
        url: input.url,
        description: descriptionLine,
        applicationCategory:
          input.extractedApplicationCategory ??
          "[VERIFY_AND_FILL: Schema.org applicationCategory, e.g. DeveloperApplication or BusinessApplication]",
        offers: verifiedOffers.length === 1 ? verifiedOffers[0] : verifiedOffers,
      },
      {
        "@type": "FAQPage",
        mainEntity: faqEntries,
      },
    ],
  };

  return {
    aiInfoMd: mdLines.join("\n"),
    productJsonLd,
  };
}

function evaluateCategories(params: {
  pages: readonly ScannedPageRecord[];
  hasLlmsTxt: boolean;
  llmsTxtUrl: string;
  hasAiInfoFile: boolean;
  aiInfoUrl: string | null;
}): FactEvidenceItem[] {
  const { pages, hasLlmsTxt, llmsTxtUrl, hasAiInfoFile, aiInfoUrl } = params;

  const combinedText = pages.map((p) => `${p.markdown}\n${p.plainText}`).join("\n\n");
  const allSegments: string[] = [];
  const seenSeg = new Set<string>();
  for (const page of pages) {
    for (const seg of page.segments) {
      const key = seg.toLowerCase();
      if (!seenSeg.has(key)) {
        seenSeg.add(key);
        allSegments.push(seg);
      }
    }
  }

  const allJsonLdTypes = Array.from(new Set(pages.flatMap((p) => p.jsonLdTypes)));
  const allOutboundLinks = pages.flatMap((p) => p.outboundLinks);
  const hasComparisonTable = pages.some((p) => p.hasComparisonTable);
  const hasSpecTable = pages.some((p) => p.hasSpecTable);
  const hasBenchmarkTable = pages.some((p) => p.hasBenchmarkTable);
  const hasComparePage = pages.some((p) => /\/(?:compare|vs|versus|alternatives?)/i.test(p.url));

  const items: FactEvidenceItem[] = [];

  // 1. pricing_numbers
  {
    const currencyCount = countDistinctMatches(combinedText, CURRENCY_PRICE_RE);
    const freeCount = countDistinctMatches(combinedText, FREE_OR_TRIAL_RE);
    const quotaCount = countDistinctMatches(combinedText, PRICING_QUOTA_RE);
    const vagueCount = countDistinctMatches(combinedText, VAGUE_PRICING_RE);

    const evidenceFound = collectEvidence(
      allSegments,
      [CURRENCY_PRICE_RE, FREE_OR_TRIAL_RE, PRICING_QUOTA_RE],
      3,
    );

    let status: FactStatus = "missing";
    let score = 0;
    const missingDetails: string[] = [];

    if (currencyCount >= 2 || (currencyCount >= 1 && (freeCount >= 1 || quotaCount >= 1))) {
      status = "present";
      score = clampScore(82 + Math.min(18, currencyCount * 4 + freeCount * 4 + quotaCount * 3));
      if (freeCount === 0) {
        missingDetails.push(
          "Clarify whether a free tier, trial, or credit-card-free entry exists.",
        );
      }
    } else if (currencyCount >= 1 || freeCount >= 1) {
      status = "partial";
      score = currencyCount >= 1 ? 58 : 48;
      if (currencyCount === 0) {
        missingDetails.push(
          "Free/trial wording appears, but explicit currency pricing for paid tiers is missing.",
        );
      }
      if (quotaCount === 0) {
        missingDetails.push("Numeric plan limits/quotas per tier are not explicitly stated.");
      }
    } else if (vagueCount >= 1) {
      status = "partial";
      score = 20;
      const vagueEvidence = collectEvidence(allSegments, [VAGUE_PRICING_RE], 1);
      if (evidenceFound.length === 0 && vagueEvidence.length > 0) {
        evidenceFound.push(...vagueEvidence);
      }
      missingDetails.push(
        "Only vague 'contact sales' / custom quote phrasing found; publish verifiable currency figures, billing cycles, and tier quotas.",
      );
    } else {
      status = "missing";
      score = 0;
      missingDetails.push(
        "No concrete currency pricing, free-tier terms, or numeric plan quotas found across scanned pages.",
      );
    }

    items.push({
      category: "pricing_numbers",
      status,
      score,
      impact: "high",
      evidenceFound,
      missingDetails,
      suggestedSources: ["/pricing", "/ai-info.md", "SoftwareApplication/Product JSON-LD offers"],
    });
  }

  // 2. specs_limits
  {
    const integrationCount = countDistinctMatches(combinedText, SPECS_INTEGRATION_RE);
    const limitCount = countDistinctMatches(combinedText, SPECS_LIMITS_RE);
    const versionCount = countDistinctMatches(combinedText, SPECS_VERSION_STD_RE);
    const evidenceFound = collectEvidence(
      allSegments,
      [SPECS_LIMITS_RE, SPECS_INTEGRATION_RE, SPECS_VERSION_STD_RE],
      3,
    );

    const signalTypes =
      (integrationCount > 0 ? 1 : 0) +
      (limitCount > 0 ? 1 : 0) +
      (versionCount > 0 ? 1 : 0) +
      (hasSpecTable ? 1 : 0);
    const totalSignals = integrationCount + limitCount + versionCount + (hasSpecTable ? 2 : 0);

    let status: FactStatus = "missing";
    let score = 0;
    const missingDetails: string[] = [];

    if (signalTypes >= 2 && totalSignals >= 3) {
      status = "present";
      score = clampScore(80 + Math.min(20, totalSignals * 3));
    } else if (totalSignals >= 1) {
      status = "partial";
      score = clampScore(38 + Math.min(27, totalSignals * 10));
    } else {
      status = "missing";
      score = 0;
    }

    if (limitCount === 0) {
      missingDetails.push(
        "Missing explicit numeric limits (rate limits, file sizes, seat/tier caps, or context quotas).",
      );
    }
    if (integrationCount === 0) {
      missingDetails.push(
        "Missing concrete list/count of supported platforms, APIs, SDKs, or integrations.",
      );
    }
    if (versionCount === 0 && !hasSpecTable) {
      missingDetails.push(
        "Add a structured specification table with runtime/API versions or compliance standards.",
      );
    }

    items.push({
      category: "specs_limits",
      status,
      score,
      impact: "high",
      evidenceFound,
      missingDetails: status === "present" ? missingDetails.slice(0, 1) : missingDetails,
      suggestedSources: ["/docs", "/ai-info.md", "Technical specifications table"],
    });
  }

  // 3. quantitative_proof
  {
    const latencyCount = countDistinctMatches(combinedText, QUANT_LATENCY_RE);
    const percentCount = countDistinctMatches(combinedText, QUANT_PERCENT_RE);
    const scaleCount = countDistinctMatches(combinedText, QUANT_SCALE_RE);
    const evidenceFound = collectEvidence(
      allSegments,
      [QUANT_LATENCY_RE, QUANT_PERCENT_RE, QUANT_SCALE_RE],
      3,
    );

    const signalTypes =
      (latencyCount > 0 ? 1 : 0) +
      (percentCount > 0 ? 1 : 0) +
      (scaleCount > 0 ? 1 : 0) +
      (hasBenchmarkTable ? 1 : 0);
    const totalSignals = latencyCount + percentCount + scaleCount + (hasBenchmarkTable ? 2 : 0);

    let status: FactStatus = "missing";
    let score = 0;
    const missingDetails: string[] = [];

    if (signalTypes >= 2 || (hasBenchmarkTable && totalSignals >= 2) || totalSignals >= 3) {
      status = "present";
      score = clampScore(82 + Math.min(18, totalSignals * 3));
    } else if (totalSignals >= 1) {
      status = "partial";
      score = 50;
      missingDetails.push(
        "Only isolated metric(s) found; add reproducible benchmark tables or measured datasets with units and sample sizes.",
      );
    } else {
      status = "missing";
      score = 0;
      missingDetails.push(
        "No verifiable quantitative proof (latency in ms, uptime/accuracy %, measured benchmarks, or adoption counts) detected.",
      );
    }

    items.push({
      category: "quantitative_proof",
      status,
      score,
      impact: "high",
      evidenceFound,
      missingDetails,
      suggestedSources: ["/benchmarks", "Homepage proof section", "/ai-info.md"],
    });
  }

  // 4. competitor_comparisons
  {
    const compareEnCount = countDistinctMatches(combinedText, COMPARE_EN_RE);
    const compareZhCount = countDistinctMatches(combinedText, COMPARE_ZH_RE);
    const totalCompareMentions = compareEnCount + compareZhCount;
    const evidenceFound = collectEvidence(allSegments, [COMPARE_EN_RE, COMPARE_ZH_RE], 3);

    if (hasComparisonTable && evidenceFound.length < 3) {
      const tableMatch = allSegments.find((s) => s.includes("|"));
      if (tableMatch && !evidenceFound.includes(tableMatch)) {
        evidenceFound.push(tableMatch);
      }
    }

    let status: FactStatus = "missing";
    let score = 0;
    const missingDetails: string[] = [];

    if (
      hasComparisonTable ||
      (hasComparePage && totalCompareMentions >= 1) ||
      totalCompareMentions >= 2
    ) {
      status = "present";
      score = clampScore(
        82 +
          (hasComparisonTable ? 10 : 0) +
          (hasComparePage ? 5 : 0) +
          Math.min(3, totalCompareMentions),
      );
    } else if (totalCompareMentions >= 1 || hasComparePage) {
      status = "partial";
      score = 50;
      missingDetails.push(
        "Brief comparison mention found, but lacks a structured side-by-side comparison table against named alternatives.",
      );
    } else {
      status = "missing";
      score = 0;
      missingDetails.push(
        "No explicit 'vs' / 'alternative to' positioning or side-by-side comparison table found.",
      );
    }

    items.push({
      category: "competitor_comparisons",
      status,
      score,
      impact: "high",
      evidenceFound,
      missingDetails,
      suggestedSources: ["/compare", "'Brand vs Competitor' landing page", "/ai-info.md"],
    });
  }

  // 5. boundaries_scope
  {
    const whoForCount = countDistinctMatches(combinedText, BOUNDARY_WHO_FOR_RE);
    const limitationsCount = countDistinctMatches(combinedText, BOUNDARY_LIMITATIONS_RE);
    const whoForEvidence = collectEvidence(allSegments, [BOUNDARY_WHO_FOR_RE], 2);
    const limitEvidence = collectEvidence(allSegments, [BOUNDARY_LIMITATIONS_RE], 2);
    const evidenceFound = Array.from(new Set([...whoForEvidence, ...limitEvidence])).slice(0, 3);

    let status: FactStatus = "missing";
    let score = 0;
    const missingDetails: string[] = [];

    if (whoForCount >= 1 && limitationsCount >= 1) {
      status = "present";
      score = clampScore(88 + Math.min(12, (whoForCount + limitationsCount) * 3));
    } else if (whoForCount >= 1) {
      status = "partial";
      score = 50;
      missingDetails.push(
        "Target audience is stated, but honest limitations / what the product does NOT do are missing.",
      );
    } else if (limitationsCount >= 1) {
      status = "partial";
      score = 50;
      missingDetails.push(
        "Limitations are noted, but explicit ideal target persona ('built for...') is missing.",
      );
    } else {
      status = "missing";
      score = 0;
      missingDetails.push(
        "Missing both clear target persona ('who it is built for') and honest product scope/limitations.",
      );
    }

    items.push({
      category: "boundaries_scope",
      status,
      score,
      impact: "medium",
      evidenceFound,
      missingDetails,
      suggestedSources: ["Homepage 'Who it is for' section", "/faq", "/ai-info.md"],
    });
  }

  // 6. social_proof
  {
    const thirdPartyTextCount = countDistinctMatches(combinedText, SOCIAL_THIRD_PARTY_RE);
    const thirdPartyLinks = allOutboundLinks.filter((href) =>
      /(?:github\.com\/|npmjs\.com\/|g2\.com|capterra\.com|producthunt\.com|trustpilot\.com|trustradius\.com|news\.ycombinator\.com)/i.test(
        href,
      ),
    );
    const namedProofCount = countDistinctMatches(combinedText, SOCIAL_NAMED_PROOF_RE);

    const evidenceFound = collectEvidence(
      allSegments,
      [SOCIAL_NAMED_PROOF_RE, SOCIAL_THIRD_PARTY_RE],
      3,
    );
    if (evidenceFound.length < 3) {
      for (const link of thirdPartyLinks) {
        const entry = `Third-party profile link: ${truncateSnippet(link, 120)}`;
        if (!evidenceFound.includes(entry)) {
          evidenceFound.push(entry);
        }
        if (evidenceFound.length >= 3) break;
      }
    }

    const thirdPartyTotal = thirdPartyTextCount + (thirdPartyLinks.length > 0 ? 1 : 0);
    const totalSignals = thirdPartyTotal + namedProofCount;

    let status: FactStatus = "missing";
    let score = 0;
    const missingDetails: string[] = [];

    if ((thirdPartyTotal >= 1 && namedProofCount >= 1) || totalSignals >= 2) {
      status = "present";
      score = clampScore(82 + Math.min(18, totalSignals * 4));
    } else if (totalSignals >= 1) {
      status = "partial";
      score = 50;
      if (namedProofCount === 0) {
        missingDetails.push(
          "Add named customer testimonials (with role/company) or verifiable case studies.",
        );
      }
      if (thirdPartyTotal === 0) {
        missingDetails.push(
          "Link verifiable third-party profiles (GitHub, npm, G2, Product Hunt, Trustpilot).",
        );
      }
    } else {
      status = "missing";
      score = 0;
      missingDetails.push(
        "No verifiable third-party profiles (GitHub/G2/Product Hunt/Trustpilot) or named customer testimonials detected.",
      );
    }

    items.push({
      category: "social_proof",
      status,
      score,
      impact: "medium",
      evidenceFound,
      missingDetails,
      suggestedSources: ["/customers", "GitHub / G2 / Product Hunt links", "/ai-info.md"],
    });
  }

  // 7. machine_readable_facts
  {
    const richTypes = allJsonLdTypes.filter((t) => RICH_ENTITY_JSONLD_TYPES.has(t));
    const hasRichJsonLd = richTypes.length > 0;
    const evidenceFound: string[] = [];
    const missingDetails: string[] = [];

    if (hasAiInfoFile && aiInfoUrl) {
      evidenceFound.push(`Verified machine-readable AI fact sheet found at ${aiInfoUrl}`);
    } else {
      missingDetails.push("Publish a canonical `/ai-info.md` fact sheet at the site root.");
    }

    if (hasLlmsTxt) {
      evidenceFound.push(`Verified Markdown /llms.txt directory found at ${llmsTxtUrl}`);
    } else {
      missingDetails.push("Publish a root `/llms.txt` directory linking your authoritative pages.");
    }

    if (hasRichJsonLd) {
      evidenceFound.push(`Detected Schema.org JSON-LD types: ${richTypes.join(", ")}`);
    } else {
      missingDetails.push(
        "Add Product / SoftwareApplication, Organization, and FAQPage JSON-LD structured data.",
      );
    }

    const presentSignals = (hasAiInfoFile ? 1 : 0) + (hasLlmsTxt ? 1 : 0) + (hasRichJsonLd ? 1 : 0);

    let status: FactStatus = "missing";
    let score = 0;
    if (presentSignals === 3) {
      status = "present";
      score = 100;
    } else if (hasAiInfoFile && presentSignals === 2) {
      status = "present";
      score = 85;
    } else if (presentSignals >= 1) {
      status = "partial";
      score = presentSignals === 2 ? 68 : 35;
    } else {
      status = "missing";
      score = 0;
    }

    items.push({
      category: "machine_readable_facts",
      status,
      score,
      impact: "high",
      evidenceFound: evidenceFound.slice(0, 3),
      missingDetails,
      suggestedSources: ["/ai-info.md", "/llms.txt", "<script type='application/ld+json'>"],
    });
  }

  // 8. freshness_provenance
  {
    const hasJsonLdDate = pages.some((p) =>
      p.jsonLdObjects.some(
        (obj) => typeof obj.dateModified === "string" || typeof obj.datePublished === "string",
      ),
    );
    const hasFreshnessDate =
      countDistinctMatches(combinedText, FRESHNESS_DATE_RE) > 0 ||
      pages.some((p) => p.hasTimeTagWithDate) ||
      hasJsonLdDate;

    const hasProvenance =
      countDistinctMatches(combinedText, PROVENANCE_CONTACT_RE) > 0 ||
      pages.some((p) => p.hasMailtoOrLegalLinks) ||
      allJsonLdTypes.includes("Organization");

    const freshnessEvidence = collectEvidence(allSegments, [FRESHNESS_DATE_RE], 2);
    const provenanceEvidence = collectEvidence(allSegments, [PROVENANCE_CONTACT_RE], 2);
    const evidenceFound = Array.from(new Set([...freshnessEvidence, ...provenanceEvidence])).slice(
      0,
      3,
    );

    if (hasJsonLdDate && evidenceFound.length < 3) {
      evidenceFound.push("JSON-LD includes explicit dateModified/datePublished provenance.");
    }
    if (pages.some((p) => p.hasMailtoOrLegalLinks) && evidenceFound.length < 3) {
      evidenceFound.push("Site includes explicit contact/support or legal policy links.");
    }

    let status: FactStatus = "missing";
    let score = 0;
    const missingDetails: string[] = [];

    if (hasFreshnessDate && hasProvenance) {
      status = "present";
      score = 92;
    } else if (hasFreshnessDate) {
      status = "partial";
      score = 50;
      missingDetails.push(
        "Dates/versioning found, but explicit support contact email, docs, or legal/company provenance links are missing.",
      );
    } else if (hasProvenance) {
      status = "partial";
      score = 50;
      missingDetails.push(
        "Provenance links found, but explicit last-updated dates (2025/2026) or changelog freshness signals are missing.",
      );
    } else {
      status = "missing";
      score = 0;
      missingDetails.push(
        "Missing both explicit update dates/changelog freshness and verifiable contact/legal provenance.",
      );
    }

    items.push({
      category: "freshness_provenance",
      status,
      score,
      impact: "medium",
      evidenceFound: evidenceFound.slice(0, 3),
      missingDetails,
      suggestedSources: ["/changelog", "Footer legal & contact links", "/ai-info.md"],
    });
  }

  return items;
}

const IMPACT_WEIGHT: Record<FactImpact, number> = {
  high: 1.25,
  medium: 1.0,
  low: 0.75,
};

function computeWeightedOverallScore(categories: readonly FactEvidenceItem[]): number {
  let weightedSum = 0;
  let totalWeight = 0;
  for (const item of categories) {
    const w = IMPACT_WEIGHT[item.impact];
    weightedSum += item.score * w;
    totalWeight += w;
  }
  return totalWeight > 0 ? clampScore(weightedSum / totalWeight) : 0;
}

function buildCriticalGaps(categories: readonly FactEvidenceItem[]): string[] {
  const highPriorityGaps = categories
    .filter((c) => c.impact === "high" && c.status !== "present")
    .sort((a, b) => a.score - b.score)
    .map((c) => {
      const detail = c.missingDetails[0] ?? `Improve verifiable evidence for ${c.category}.`;
      return `[${c.category}] (${c.status}): ${detail}`;
    });

  if (highPriorityGaps.length > 0) {
    return highPriorityGaps;
  }

  return categories
    .filter((c) => c.status !== "present")
    .sort((a, b) => a.score - b.score)
    .map((c) => {
      const detail = c.missingDetails[0] ?? `Improve verifiable evidence for ${c.category}.`;
      return `[${c.category}] (${c.status}): ${detail}`;
    });
}

async function fetchRootTextAsset(
  fetcher: SafeFetcher,
  url: string,
  mainUrl: URL,
  opts: AuditVerifiableFactsOptions,
): Promise<SsrfFetchResult | null> {
  try {
    const res = await fetcher(url, {
      timeoutMs: opts.timeoutMs,
      maxBytes: Math.min(opts.maxBytes ?? 512 * 1024, 512 * 1024),
      headers: { Accept: "text/plain,text/markdown,*/*;q=0.5" },
      signal: opts.signal,
    });
    const finalParsed = assertSafeUrl(res.finalUrl);
    if (!isAllowedFirstPartyUrl(finalParsed, mainUrl)) {
      return null;
    }
    return res;
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      throw err;
    }
    return null;
  }
}

/**
 * Audits a product website (plus up to `maxSubpages` safe first-party high-signal
 * subpages including trusted `docs.<root>` subdomains) across all 8
 * `VERIFIABLE_FACT_CATEGORIES` with zero LLM keys, and produces an
 * anti-hallucination `/ai-info.md` template + Schema.org JSON-LD.
 */
export async function auditVerifiableFacts(
  input: VerifiableFactAuditRequest,
  opts: AuditVerifiableFactsOptions = {},
): Promise<VerifiableFactAudit> {
  const parsed = VerifiableFactAuditRequestSchema.parse(input);
  const parsedUrl = assertSafeUrl(parsed.url);
  const fetcher: SafeFetcher = opts.fetcher ?? ssrfSafeFetch;
  const scraper = new BuiltinHtmlScraper(fetcher);

  const mainScrape = await scraper.scrape(parsedUrl.toString(), {
    timeoutMs: opts.timeoutMs,
    maxBytes: opts.maxBytes,
    signal: opts.signal,
  });

  const finalUrlObj = assertSafeUrl(mainScrape.finalUrl);
  const origin = finalUrlObj.origin;
  const mainPage = analyzeHtmlPage(
    mainScrape.finalUrl,
    mainScrape.rawHtml,
    mainScrape.title,
    mainScrape.description ?? "",
  );

  const llmsTxtUrl = `${origin}/llms.txt`;
  const aiInfoMdUrl = `${origin}/ai-info.md`;

  const subpageUrls = parsed.crawlSubpages
    ? discoverSameOriginSubpages(
        mainScrape.finalUrl,
        mainScrape.rawHtml,
        parsed.maxSubpages,
        new Set([llmsTxtUrl, aiInfoMdUrl]),
      )
    : [];

  const [llmsSettled, aiInfoSettled, ...subpageSettled] = await Promise.allSettled([
    fetchRootTextAsset(fetcher, llmsTxtUrl, finalUrlObj, opts),
    fetchRootTextAsset(fetcher, aiInfoMdUrl, finalUrlObj, opts),
    ...subpageUrls.map(async (subUrl): Promise<ScannedPageRecord | null> => {
      const res = await fetcher(subUrl, {
        timeoutMs: opts.timeoutMs,
        maxBytes: opts.maxBytes,
        headers: {
          Accept: "text/html,text/markdown,text/plain;q=0.9,*/*;q=0.5",
        },
        signal: opts.signal,
      });
      if (res.status < 200 || res.status >= 300 || res.text.trim().length === 0) {
        return null;
      }
      const subFinal = assertSafeUrl(res.finalUrl);
      // Re-verify post-redirect finalUrl against allowed first-party policy so
      // redirects to external or untrusted domains are never absorbed as evidence.
      if (!isAllowedFirstPartyUrl(subFinal, finalUrlObj)) {
        return null;
      }
      if (!looksLikeHtml(res.contentType, res.text) && /\.md(?:$|\?)/i.test(subFinal.pathname)) {
        return analyzeMarkdownAsset(subFinal.toString(), res.text);
      }
      return analyzeHtmlPage(subFinal.toString(), res.text, "", "");
    }),
  ]);

  if (llmsSettled.status === "rejected" && llmsSettled.reason instanceof SsrfBlockedError) {
    throw llmsSettled.reason;
  }
  if (aiInfoSettled.status === "rejected" && aiInfoSettled.reason instanceof SsrfBlockedError) {
    throw aiInfoSettled.reason;
  }

  const llmsResponse = llmsSettled.status === "fulfilled" ? llmsSettled.value : null;
  const llmsEval = analyzeLlmsTxt(llmsTxtUrl, llmsResponse);

  const aiInfoResponse = aiInfoSettled.status === "fulfilled" ? aiInfoSettled.value : null;
  const validAiInfoMd =
    aiInfoResponse !== null &&
    aiInfoResponse.status >= 200 &&
    aiInfoResponse.status < 300 &&
    aiInfoResponse.text.trim().length > 0 &&
    !looksLikeHtml(aiInfoResponse.contentType, aiInfoResponse.text);

  const pages: ScannedPageRecord[] = [mainPage];
  const seenScanned = new Set<string>([normalizeUrlForDedup(mainPage.url)]);

  let hasAiInfoFile = validAiInfoMd;
  let aiInfoUrl: string | null = validAiInfoMd ? aiInfoResponse.finalUrl : null;

  if (validAiInfoMd && aiInfoResponse) {
    const aiPage = analyzeMarkdownAsset(aiInfoResponse.finalUrl, aiInfoResponse.text);
    const dedup = normalizeUrlForDedup(aiPage.url);
    if (!seenScanned.has(dedup)) {
      seenScanned.add(dedup);
      pages.push(aiPage);
    }
  }

  const maxAllowedSubpages = parsed.crawlSubpages ? Math.min(4, parsed.maxSubpages) : 0;

  for (const settled of subpageSettled) {
    if (pages.length - 1 >= maxAllowedSubpages) break;
    if (settled.status !== "fulfilled" || settled.value === null) continue;
    const subPage = settled.value;
    const dedup = normalizeUrlForDedup(subPage.url);
    if (seenScanned.has(dedup)) continue;
    seenScanned.add(dedup);
    pages.push(subPage);
    if (/\/ai-info(?:\.md)?(?:\/|$)/i.test(new URL(subPage.url).pathname)) {
      hasAiInfoFile = true;
      aiInfoUrl ??= subPage.url;
    }
  }

  const categories = evaluateCategories({
    pages,
    hasLlmsTxt: llmsEval.audit.present,
    llmsTxtUrl,
    hasAiInfoFile,
    aiInfoUrl,
  });

  // Guarantee exact canonical category ordering matching VERIFIABLE_FACT_CATEGORIES.
  const orderedCategories = VERIFIABLE_FACT_CATEGORIES.map((cat) => {
    const match = categories.find((c) => c.category === cat);
    if (match) return match;
    return {
      category: cat,
      status: "missing" as const,
      score: 0,
      impact: "medium" as const,
      evidenceFound: [],
      missingDetails: [`No verifiable facts found for ${cat}.`],
      suggestedSources: ["/ai-info.md"],
    };
  });

  const presentCount = orderedCategories.filter((c) => c.status === "present").length;
  const partialCount = orderedCategories.filter((c) => c.status === "partial").length;
  const missingCount = orderedCategories.filter((c) => c.status === "missing").length;
  const overallScore = computeWeightedOverallScore(orderedCategories);
  const criticalGaps = buildCriticalGaps(orderedCategories);
  const auditedAt = new Date().toISOString();
  const scannedUrls = pages.map((p) => p.url);
  const brandName = deriveBrandName(parsed.brandName, mainPage, finalUrlObj.hostname);

  const pricingEvidence =
    orderedCategories.find((c) => c.category === "pricing_numbers")?.evidenceFound ?? [];
  const extractedOffers = extractVerifiedOffersFromText(pricingEvidence);
  const extractedFaqItems = pages.flatMap((p) => p.extractedFaqItems).slice(0, 5);
  const extractedApplicationCategory = extractApplicationCategoryFromJsonLd(pages);

  const { aiInfoMd, productJsonLd } = generateAiInfoSheet({
    brandName,
    url: mainPage.url,
    auditedAt,
    scannedUrls,
    description: mainPage.description,
    categories: orderedCategories,
    extractedApplicationCategory,
    extractedOffers,
    extractedFaqItems,
  });

  return VerifiableFactAuditSchema.parse({
    url: parsed.url,
    auditedAt,
    scannedUrls,
    overallScore,
    presentCount,
    partialCount,
    missingCount,
    categories: orderedCategories,
    criticalGaps,
    aiInfoMd,
    productJsonLd,
  });
}
