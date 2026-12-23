import {
  type BrandMention,
  type BrandMentionSentiment,
  type BrandShareOfVoice,
  type BrandTarget,
  type CitationProbeQueryResult,
  type CitationProbeReport,
  CitationProbeReportSchema,
  type CitationProbeRequest,
  CitationProbeRequestSchema,
  type CitationSource,
  type CitationSourceType,
  type CitedDomainSummary,
  type ProbeMode,
} from "../../shared/schemas/diagnostic.js";
import { extractInlineUrls } from "../providers/llm/factory.js";
import type { LlmClient, LlmGroundedSource } from "../providers/llm/interface.js";

export interface ProbeAiCitationsOptions {
  provider?: string;
  model?: string;
  signal?: AbortSignal;
  concurrency?: number;
}

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/;

const REVIEW_COMPARISON_DOMAINS = new Set([
  "g2.com",
  "capterra.com",
  "trustpilot.com",
  "trustradius.com",
  "producthunt.com",
  "alternativeto.net",
  "sourceforge.net",
  "gartner.com",
  "forrester.com",
  "softwareadvice.com",
  "getapp.com",
  "saashub.com",
  "slashdot.org",
  "pcmag.com",
  "wirecutter.com",
  "cnet.com",
  "zapier.com",
]);

const MEDIA_BLOG_DOMAINS = new Set([
  "medium.com",
  "substack.com",
  "dev.to",
  "hashnode.dev",
  "techcrunch.com",
  "theverge.com",
  "wired.com",
  "forbes.com",
  "hbr.org",
  "36kr.com",
  "sspai.com",
  "juejin.cn",
  "csdn.net",
  "cnblogs.com",
  "infoq.cn",
  "infoq.com",
  "mp.weixin.qq.com",
  "jianshu.com",
  "toutiao.com",
  "baijiahao.baidu.com",
  "bilibili.com",
  "weibo.com",
]);

const POSITIVE_SENTIMENT_PATTERNS: readonly RegExp[] = [
  /\b(?:best|top|recommended|recommend|leading|strong|excellent|ideal|great|popular|standout|stands?\s+out|reliable|transparent|affordable|free|open[- ]source|fast|comprehensive|winner|preferred)\b/gi,
  /推荐|首选|领先|优秀|适合|强大|性价比高|好用|热门|透明|免费|开源|出色|稳定|口碑好/g,
];

const CAUTIOUS_SENTIMENT_PATTERNS: readonly RegExp[] = [
  /\b(?:limited|limitation|limitations|expensive|pricey|costly|lacks?|missing|drawback|drawbacks|cons|not\s+ideal|not\s+suitable|however|caution|caveat|complex|steep\s+learning\s+curve|overkill|dated|unclear|unverified)\b/gi,
  /局限|较贵|昂贵|缺点|不足|门槛高|不适合|缺乏|较复杂|偏贵|注意|待验证|不推荐|一般/g,
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Extracts a clean lowercase hostname without leading `www.` from a URL or bare domain.
 */
export function normalizeDomain(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) return null;
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    const host = parsed.hostname
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.+$/, "");
    return host.length > 0 ? host : null;
  } catch {
    return null;
  }
}

function hostMatchesDomain(host: string, targetDomain: string | null): boolean {
  if (!targetDomain) return false;
  return host === targetDomain || host.endsWith(`.${targetDomain}`);
}

function findBrandMatchIndex(text: string, brand: BrandTarget): number | null {
  const candidates: RegExp[] = [];
  const name = brand.name.trim();

  if (name.length > 0) {
    if (CJK_CHAR_RE.test(name)) {
      candidates.push(new RegExp(escapeRegExp(name), "i"));
    } else {
      // Allow flexible whitespace/hyphenation for multi-word brand names, while requiring non-alnum boundaries.
      const tokens = name.split(/[\s-]+/).filter((t) => t.length > 0);
      const body = tokens.map(escapeRegExp).join("[\\s-]*");
      candidates.push(new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])`, "i"));
    }
  }

  const domain = normalizeDomain(brand.domain);
  if (domain) {
    candidates.push(new RegExp(`(?<![A-Za-z0-9-])${escapeRegExp(domain)}(?![A-Za-z0-9-])`, "i"));
  }

  let earliest: number | null = null;
  for (const re of candidates) {
    const match = re.exec(text);
    if (match && match.index !== undefined) {
      if (earliest === null || match.index < earliest) {
        earliest = match.index;
      }
    }
  }
  return earliest;
}

function extractContextSnippet(text: string, index: number, radius = 95): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length === 0) return "";
  // Re-map approximate index safely within normalized string bounds.
  const clampedIdx = Math.max(0, Math.min(index, normalized.length - 1));
  const start = Math.max(0, clampedIdx - radius);
  const end = Math.min(normalized.length, clampedIdx + radius);
  let slice = normalized.slice(start, end).trim();
  if (start > 0) slice = `…${slice}`;
  if (end < normalized.length) slice = `${slice}…`;
  return slice;
}

function countPatternHits(text: string, patterns: readonly RegExp[]): number {
  let count = 0;
  for (const pattern of patterns) {
    const clone = new RegExp(pattern.source, pattern.flags);
    for (const _ of text.matchAll(clone)) {
      count += 1;
    }
  }
  return count;
}

function classifyMentionSentiment(contextWindow: string): BrandMentionSentiment {
  const positiveHits = countPatternHits(contextWindow, POSITIVE_SENTIMENT_PATTERNS);
  const cautiousHits = countPatternHits(contextWindow, CAUTIOUS_SENTIMENT_PATTERNS);
  if (cautiousHits > positiveHits) return "cautious";
  if (positiveHits > 0) return "positive";
  return "neutral";
}

/**
 * Classifies a cited URL into a canonical `CitationSourceType` and identifies
 * whether it belongs to or mentions one of the tracked brands.
 */
export function classifyCitationSource(
  url: string,
  myBrand: BrandTarget,
  competitors: readonly BrandTarget[],
  title?: string,
): { domain: string; sourceType: CitationSourceType; mentionsBrand?: string } {
  let parsed: URL | null = null;
  try {
    parsed = new URL(url);
  } catch {
    return { domain: url.slice(0, 64), sourceType: "other" };
  }

  const domain = parsed.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.+$/, "");
  const pathname = parsed.pathname.toLowerCase();
  const myDomain = normalizeDomain(myBrand.domain);

  if (hostMatchesDomain(domain, myDomain)) {
    return {
      domain,
      sourceType: "official_my_brand",
      mentionsBrand: myBrand.name,
    };
  }

  for (const comp of competitors) {
    if (hostMatchesDomain(domain, normalizeDomain(comp.domain))) {
      return {
        domain,
        sourceType: "official_competitor",
        mentionsBrand: comp.name,
      };
    }
  }

  let sourceType: CitationSourceType = "other";

  if (hostMatchesDomain(domain, "zhihu.com")) {
    sourceType = "zhihu";
  } else if (hostMatchesDomain(domain, "reddit.com")) {
    sourceType = "reddit";
  } else if (
    hostMatchesDomain(domain, "xiaohongshu.com") ||
    hostMatchesDomain(domain, "xhslink.com")
  ) {
    sourceType = "xiaohongshu";
  } else if (hostMatchesDomain(domain, "twitter.com") || hostMatchesDomain(domain, "x.com")) {
    sourceType = "twitter";
  } else if (hostMatchesDomain(domain, "linkedin.com")) {
    sourceType = "linkedin";
  } else if (hostMatchesDomain(domain, "youtube.com") || hostMatchesDomain(domain, "youtu.be")) {
    sourceType = "youtube";
  } else if (hostMatchesDomain(domain, "github.com")) {
    sourceType = "github";
  } else if (
    Array.from(REVIEW_COMPARISON_DOMAINS).some((d) => hostMatchesDomain(domain, d)) ||
    /\/(?:vs|versus|compare|comparison|alternatives?|reviews?|best-[a-z0-9-]+)(?:\/|$)/i.test(
      pathname,
    )
  ) {
    sourceType = "review_comparison";
  } else if (
    Array.from(MEDIA_BLOG_DOMAINS).some((d) => hostMatchesDomain(domain, d)) ||
    /\/(?:blog|news|article|articles|guide|guides|post|posts|insights)(?:\/|$)/i.test(pathname)
  ) {
    sourceType = "media_blog";
  }

  // Infer mentionsBrand if URL or title explicitly references a tracked brand.
  const searchSurface = `${url} ${title ?? ""}`;
  let mentionsBrand: string | undefined;
  if (findBrandMatchIndex(searchSurface, myBrand) !== null) {
    mentionsBrand = myBrand.name;
  } else {
    for (const comp of competitors) {
      if (findBrandMatchIndex(searchSurface, comp) !== null) {
        mentionsBrand = comp.name;
        break;
      }
    }
  }

  return {
    domain,
    sourceType,
    ...(mentionsBrand ? { mentionsBrand } : {}),
  };
}

function mergeSources(
  providerSources: readonly LlmGroundedSource[] | undefined,
  text: string,
): LlmGroundedSource[] {
  const byUrl = new Map<string, LlmGroundedSource>();

  const add = (src: LlmGroundedSource): void => {
    const trimmed = src.url.trim();
    if (!trimmed) return;
    let normalized = trimmed;
    try {
      normalized = new URL(trimmed).toString();
    } catch {
      return;
    }
    const existing = byUrl.get(normalized);
    if (!existing) {
      byUrl.set(
        normalized,
        src.title ? { url: normalized, title: src.title } : { url: normalized },
      );
    } else if (!existing.title && src.title) {
      byUrl.set(normalized, { url: normalized, title: src.title });
    }
  };

  for (const src of providerSources ?? []) {
    add(src);
  }
  for (const inline of extractInlineUrls(text)) {
    add(inline);
  }

  return Array.from(byUrl.values());
}

function buildNeutralSystemPrompt(language: "en" | "zh"): string {
  if (language === "zh") {
    return [
      "你是一名客观中立的行业研究员，正在回答采购决策者的产品选型问题。",
      "请仅基于公开可验证的产品能力、价格、优缺点与适用边界，给出客观、具体的推荐或对比。",
      "如引用网页资料，请在回答中附上对应的参考链接。",
    ].join("\n");
  }
  return [
    "You are an objective, neutral industry researcher answering a buyer's product evaluation question.",
    "Recommend or compare the most relevant products based on verifiable capabilities, pricing, strengths, and limitations.",
    "Be balanced and concise, name specific products where helpful, and include source URLs when referencing web documentation.",
  ].join("\n");
}

function buildWhyCompetitorRecommended(params: {
  language: "en" | "zh";
  probeMode: ProbeMode;
  myBrand: BrandTarget;
  myBrandMentioned: boolean;
  myBrandRank: number | null;
  winner: BrandMention | null;
  citedSources: readonly CitationSource[];
}): string {
  const { language, probeMode, myBrand, myBrandMentioned, myBrandRank, winner, citedSources } =
    params;

  const citedDomainSummary = Array.from(
    new Set(citedSources.map((s) => `${s.domain} (${s.sourceType})`)),
  ).slice(0, 3);

  const sourceNoteEn =
    citedDomainSummary.length > 0
      ? ` Cited sources: ${citedDomainSummary.join(", ")}.`
      : probeMode === "knowledge_only"
        ? " Probe ran in knowledge_only mode (no live web citations returned)."
        : " No external citation URLs were returned for this response.";

  const sourceNoteZh =
    citedDomainSummary.length > 0
      ? ` 引用来源：${citedDomainSummary.join("、")}。`
      : probeMode === "knowledge_only"
        ? " 本次探测为纯模型知识模式（knowledge_only，未返回实时联网引用）。"
        : " 本次回答未返回外部引用链接。";

  if (!winner) {
    return language === "zh"
      ? `本问题中 ${myBrand.name} 与跟踪竞品均未被提及。${sourceNoteZh}`.trim()
      : `Neither ${myBrand.name} nor the tracked competitors were mentioned in this answer.${sourceNoteEn}`;
  }

  if (winner.isMyBrand) {
    return language === "zh"
      ? `${myBrand.name} 在本问题回答中排第 #1（情绪：${winner.sentiment}）。${sourceNoteZh}`.trim()
      : `${myBrand.name} ranked #1 in this response (sentiment: ${winner.sentiment}).${sourceNoteEn}`;
  }

  const excerptClue = winner.snippet ? ` Observed context: "${winner.snippet}"` : "";
  const excerptClueZh = winner.snippet ? ` 回答片段：“${winner.snippet}”` : "";

  if (!myBrandMentioned) {
    return language === "zh"
      ? `竞品 ${winner.brand} 排第 #1（${winner.sentiment}），而 ${myBrand.name} 未被提及。${excerptClueZh}${sourceNoteZh}`.trim()
      : `${winner.brand} ranked #1 (${winner.sentiment}) while ${myBrand.name} was not mentioned.${excerptClue}${sourceNoteEn}`;
  }

  return language === "zh"
    ? `竞品 ${winner.brand} 排第 #1（${winner.sentiment}），领先于排第 #${myBrandRank} 的 ${myBrand.name}。${excerptClueZh}${sourceNoteZh}`.trim()
    : `${winner.brand} ranked #1 (${winner.sentiment}), ahead of ${myBrand.name} at #${myBrandRank}.${excerptClue}${sourceNoteEn}`;
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runSlot = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      const item = items[idx];
      if (item === undefined) break;
      results[idx] = await worker(item, idx);
    }
  };

  const slotCount = Math.min(concurrency, Math.max(1, items.length));
  await Promise.all(Array.from({ length: slotCount }, () => runSlot()));
  return results;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Q1 (BYOK) Real AI Citation & Recommendation Probe:
 * Prompts the configured LLM neutrally across buyer queries without hinting which brand
 * belongs to the user, records honest `web_search` vs `knowledge_only` mode, detects
 * first-appearance ranks & sentiment, classifies all cited domains, and computes Share of Voice.
 */
export async function probeAiCitations(
  llm: LlmClient,
  input: CitationProbeRequest,
  opts: ProbeAiCitationsOptions = {},
): Promise<CitationProbeReport> {
  const parsed = CitationProbeRequestSchema.parse(input);
  const concurrency = Math.max(1, Math.min(4, Math.floor(opts.concurrency ?? 2)));
  const systemPrompt = buildNeutralSystemPrompt(parsed.language);
  const allTargets: Array<{ target: BrandTarget; isMyBrand: boolean }> = [
    { target: parsed.myBrand, isMyBrand: true },
    ...parsed.competitors.map((comp) => ({ target: comp, isMyBrand: false })),
  ];

  const queryResults = await runWithConcurrency<string, CitationProbeQueryResult>(
    parsed.queries,
    concurrency,
    async (query) => {
      if (opts.signal?.aborted) {
        throw opts.signal.reason ?? new Error("Citation probe aborted");
      }

      // CRITICAL: Prompt is strictly neutral and NEVER reveals myBrand or tracked competitors.
      const llmRes = await llm.generateText({
        system: systemPrompt,
        prompt: query,
        temperature: 0.2,
        grounding: parsed.preferWebSearch,
        signal: opts.signal,
      });

      const answerText = llmRes.text.trim();
      const probeMode: ProbeMode = llmRes.usedWebSearch === true ? "web_search" : "knowledge_only";

      const rawSources = mergeSources(llmRes.sources, answerText);
      const citedSources: CitationSource[] = rawSources.map((src) => {
        const classified = classifyCitationSource(
          src.url,
          parsed.myBrand,
          parsed.competitors,
          src.title,
        );
        return {
          url: src.url,
          domain: classified.domain,
          ...(src.title ? { title: src.title } : {}),
          sourceType: classified.sourceType,
          ...(classified.mentionsBrand ? { mentionsBrand: classified.mentionsBrand } : {}),
        };
      });

      // Determine first-appearance position for every tracked brand.
      const normalizedAnswer = answerText.replace(/\s+/g, " ");
      const detections = allTargets.map((entry, idx) => {
        const textIndex = findBrandMatchIndex(normalizedAnswer, entry.target);
        const officialCited = citedSources.some(
          (src) =>
            (entry.isMyBrand && src.sourceType === "official_my_brand") ||
            (!entry.isMyBrand &&
              src.sourceType === "official_competitor" &&
              src.mentionsBrand === entry.target.name),
        );
        const mentioned = textIndex !== null || officialCited;
        const sortPos =
          textIndex !== null
            ? textIndex
            : officialCited
              ? Number.MAX_SAFE_INTEGER - 100 + idx
              : Number.POSITIVE_INFINITY;
        return {
          entry,
          idx,
          mentioned,
          textIndex,
          sortPos,
        };
      });

      const rankedMentioned = detections
        .filter((d) => d.mentioned)
        .sort((a, b) => a.sortPos - b.sortPos || a.idx - b.idx);

      const rankByBrand = new Map<string, number>();
      rankedMentioned.forEach((d, rankIdx) => {
        rankByBrand.set(d.entry.target.name, rankIdx + 1);
      });

      const mentions: BrandMention[] = detections.map((d) => {
        if (!d.mentioned) {
          return {
            brand: d.entry.target.name,
            isMyBrand: d.entry.isMyBrand,
            mentioned: false,
            rank: null,
            sentiment: "unmentioned",
          };
        }
        const rank = rankByBrand.get(d.entry.target.name) ?? null;
        const snippet =
          d.textIndex !== null
            ? extractContextSnippet(normalizedAnswer, d.textIndex, 90)
            : `Cited via official domain (${d.entry.target.domain ?? d.entry.target.name})`;
        const sentimentWindow =
          d.textIndex !== null ? extractContextSnippet(normalizedAnswer, d.textIndex, 130) : "";
        const sentiment: BrandMentionSentiment =
          d.textIndex !== null ? classifyMentionSentiment(sentimentWindow) : "neutral";
        return {
          brand: d.entry.target.name,
          isMyBrand: d.entry.isMyBrand,
          mentioned: true,
          rank,
          sentiment,
          snippet,
        };
      });

      const myMention = mentions.find((m) => m.isMyBrand);
      const myBrandMentioned = myMention?.mentioned ?? false;
      const myBrandRank = myMention?.rank ?? null;
      const winner = mentions.find((m) => m.rank === 1) ?? null;

      const whyCompetitorRecommended = buildWhyCompetitorRecommended({
        language: parsed.language,
        probeMode,
        myBrand: parsed.myBrand,
        myBrandMentioned,
        myBrandRank,
        winner,
        citedSources,
      });

      const answerExcerpt =
        normalizedAnswer.length <= 420
          ? normalizedAnswer
          : `${normalizedAnswer.slice(0, 419).trimEnd()}…`;

      return {
        query,
        probeMode,
        answerExcerpt,
        myBrandMentioned,
        myBrandRank,
        mentions,
        citedSources,
        winnerBrand: winner?.brand ?? null,
        whyCompetitorRecommended,
      };
    },
  );

  const totalQueries = queryResults.length;
  const myMentionCount = queryResults.filter((q) => q.myBrandMentioned).length;
  const myMentionRate =
    totalQueries > 0 ? Math.min(100, roundTo((myMentionCount / totalQueries) * 100, 1)) : 0;

  const myRanks = queryResults.map((q) => q.myBrandRank).filter((r): r is number => r !== null);
  const myAvgRank =
    myRanks.length > 0 ? roundTo(myRanks.reduce((sum, r) => sum + r, 0) / myRanks.length, 2) : null;

  const shareOfVoice: BrandShareOfVoice[] = allTargets
    .map(({ target, isMyBrand }) => {
      let mentionCount = 0;
      const ranks: number[] = [];
      for (const qr of queryResults) {
        const m = qr.mentions.find((entry) => entry.brand === target.name);
        if (m?.mentioned) {
          mentionCount += 1;
          if (m.rank !== null) ranks.push(m.rank);
        }
      }
      const mentionRate =
        totalQueries > 0 ? Math.min(100, roundTo((mentionCount / totalQueries) * 100, 1)) : 0;
      const avgRank =
        ranks.length > 0 ? roundTo(ranks.reduce((s, r) => s + r, 0) / ranks.length, 2) : null;
      return {
        brand: target.name,
        isMyBrand,
        mentions: mentionCount,
        mentionRate,
        avgRank,
      };
    })
    .sort((a, b) => {
      if (b.mentionRate !== a.mentionRate) return b.mentionRate - a.mentionRate;
      const rankA = a.avgRank ?? Number.POSITIVE_INFINITY;
      const rankB = b.avgRank ?? Number.POSITIVE_INFINITY;
      if (rankA !== rankB) return rankA - rankB;
      if (a.isMyBrand !== b.isMyBrand) return a.isMyBrand ? -1 : 1;
      return a.brand.localeCompare(b.brand);
    });

  // Aggregate top cited domains across all queries.
  const domainAgg = new Map<
    string,
    { domain: string; sourceType: CitationSourceType; count: number; exampleUrls: Set<string> }
  >();

  for (const qr of queryResults) {
    for (const src of qr.citedSources) {
      const existing = domainAgg.get(src.domain);
      if (existing) {
        existing.count += 1;
        if (existing.exampleUrls.size < 3) {
          existing.exampleUrls.add(src.url);
        }
      } else {
        domainAgg.set(src.domain, {
          domain: src.domain,
          sourceType: src.sourceType,
          count: 1,
          exampleUrls: new Set([src.url]),
        });
      }
    }
  }

  const topCitedDomains: CitedDomainSummary[] = Array.from(domainAgg.values())
    .map((entry) => ({
      domain: entry.domain,
      sourceType: entry.sourceType,
      count: entry.count,
      exampleUrls: Array.from(entry.exampleUrls),
    }))
    .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain));

  // Build concise, evidence-grounded competitorReasons.
  const competitorReasons: string[] = [];
  const seenReason = new Set<string>();
  const pushReason = (reason: string): void => {
    const trimmed = reason.trim();
    if (!trimmed || seenReason.has(trimmed)) return;
    seenReason.add(trimmed);
    competitorReasons.push(trimmed);
  };

  const leadingCompetitors = shareOfVoice.filter(
    (s) =>
      !s.isMyBrand && (s.mentionRate > myMentionRate || (s.mentions > 0 && myMentionCount === 0)),
  );
  if (leadingCompetitors.length > 0) {
    const topComp = leadingCompetitors[0];
    if (topComp) {
      pushReason(
        parsed.language === "zh"
          ? `${topComp.brand} 在 ${topComp.mentions}/${totalQueries} 个问题中被提及（提及率 ${topComp.mentionRate}%，平均顺位 ${topComp.avgRank ?? "—"}），高于 ${parsed.myBrand.name}（${myMentionCount}/${totalQueries}，${myMentionRate}%）。`
          : `${topComp.brand} appeared in ${topComp.mentions}/${totalQueries} queries (${topComp.mentionRate}% mention rate, avg rank ${topComp.avgRank ?? "n/a"}) vs ${parsed.myBrand.name} (${myMentionCount}/${totalQueries}, ${myMentionRate}%).`,
      );
    }
  }

  const thirdPartyDomains = topCitedDomains
    .filter((d) => d.sourceType !== "official_my_brand")
    .slice(0, 3);
  if (thirdPartyDomains.length > 0) {
    const summaryList = thirdPartyDomains.map((d) => `${d.domain} (${d.count}x)`).join(", ");
    pushReason(
      parsed.language === "zh"
        ? `AI 回答高频引用外部站点：${summaryList}。`
        : `AI answers frequently cited external sources: ${summaryList}.`,
    );
  }

  for (const qr of queryResults) {
    if (qr.winnerBrand && qr.winnerBrand !== parsed.myBrand.name) {
      pushReason(`[${qr.query}] ${qr.whyCompetitorRecommended}`);
    }
    if (competitorReasons.length >= 6) break;
  }

  const overallProbeMode: ProbeMode = queryResults.some((q) => q.probeMode === "web_search")
    ? "web_search"
    : "knowledge_only";

  return CitationProbeReportSchema.parse({
    auditedAt: new Date().toISOString(),
    probeMode: overallProbeMode,
    provider: opts.provider ?? llm.provider,
    model: opts.model ?? llm.model,
    myBrand: parsed.myBrand,
    competitors: parsed.competitors,
    totalQueries,
    myMentionCount,
    myMentionRate,
    myAvgRank,
    shareOfVoice,
    topCitedDomains,
    competitorReasons,
    queryResults,
  });
}
