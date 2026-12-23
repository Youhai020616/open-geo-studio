import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  GitCompare,
  Globe,
  KeyRound,
  Loader2,
  Plus,
  Radar,
  Search,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import {
  type BrandMentionSentiment,
  type CitationProbeQueryResult,
  type CitationProbeReport,
  type CitationSourceType,
  type CompetitorAdvantage,
  type CompetitorDiffReport,
  type CompetitorSiteSummary,
  type ContentLanguage,
  type FactStatus,
  VERIFIABLE_FACT_CATEGORIES,
  type VerifiableFactCategory,
} from "../../../shared/index.js";
import { type TranslationKey, useI18n } from "../../i18n/I18nProvider.js";
import { ApiError, api } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";
import { safeUrlTransform } from "../../lib/markdown.js";
import { SafeMarkdown } from "../common/SafeMarkdown.js";

export interface CompetitorIntelligenceSectionProps {
  myUrl: string;
  onMyUrlChange: (url: string) => void;
  myBrandName: string;
  onMyBrandNameChange: (name: string) => void;
  llmConfigured: boolean;
  onOpenSettings: () => void;
  competitorDiff: CompetitorDiffReport | null;
  onCompetitorDiffComplete: (report: CompetitorDiffReport) => void;
  citationProbe: CitationProbeReport | null;
  onCitationProbeComplete: (report: CitationProbeReport) => void;
  initialSubTab?: "diff" | "probe";
}

interface CompetitorUrlRow {
  id: number;
  url: string;
  name: string;
}

interface ProbeCompetitorRow {
  id: number;
  name: string;
  domain: string;
}

const SAMPLE_EN_QUERIES = [
  "What is the best open-source GEO optimization tool for indie founders in 2026?",
  "Best tool to audit llms.txt, AI bot access, and ChatGPT citations locally",
  "How to compare AI search visibility and citation tracking platforms?",
  "Which tools generate verifiable ai-info.md and JSON-LD for Perplexity SEO?",
];

const SAMPLE_ZH_QUERIES = [
  "2026 年有哪些值得推荐的开源 GEO 优化和 AI 搜索诊断工具？",
  "如何检测官网是否允许 ChatGPT、DeepSeek 和 Perplexity 爬虫抓取并生成 llms.txt？",
  "做 AI 搜索推荐率提升，有哪些好用的竞品引用对比和内容拆条工具？",
  "怎么系统评估产品在豆包、DeepSeek 和 ChatGPT 中的推荐份额与 ROI？",
];

function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function extractDomainFromUrl(raw: string): string {
  const normalized = normalizeUrlInput(raw);
  if (!normalized) {
    return "";
  }
  try {
    return new URL(normalized).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function factCategoryKey(cat: VerifiableFactCategory): TranslationKey {
  return `intelligence.cat_${cat}` as TranslationKey;
}

function sourceTypeKey(sourceType: CitationSourceType): TranslationKey {
  return `intelligence.src_${sourceType}` as TranslationKey;
}

function FactStatusDot({ status, label }: { status: FactStatus; label: string }) {
  const cls =
    status === "present"
      ? "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30"
      : status === "partial"
        ? "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30"
        : "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30";
  return (
    <span
      className={cn("inline-flex rounded-md px-1.5 py-0.5 text-[10px] font-semibold ring-1", cls)}
    >
      {label}
    </span>
  );
}

function sentimentBadgeClass(sentiment: BrandMentionSentiment): string {
  switch (sentiment) {
    case "positive":
      return "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300";
    case "neutral":
      return "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300";
    case "cautious":
      return "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300";
    case "unmentioned":
      return "bg-slate-100 text-slate-400 dark:bg-slate-800/60 dark:text-slate-500";
  }
}

export function CompetitorIntelligenceSection({
  myUrl,
  onMyUrlChange,
  myBrandName,
  onMyBrandNameChange,
  llmConfigured,
  onOpenSettings,
  competitorDiff,
  onCompetitorDiffComplete,
  citationProbe,
  onCitationProbeComplete,
  initialSubTab = "diff",
}: CompetitorIntelligenceSectionProps) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();

  const [subTab, setSubTab] = useState<"diff" | "probe">(initialSubTab);

  // Tab A: Zero-Key Competitor Diff state
  const [compRows, setCompRows] = useState<CompetitorUrlRow[]>([{ id: 1, url: "", name: "" }]);
  const [nextCompRowId, setNextCompRowId] = useState(2);
  const [diffCrawlSubpages, setDiffCrawlSubpages] = useState(true);

  // Tab B: Live Citation Probe state
  const [myDomain, setMyDomain] = useState("");
  const [probeCompetitors, setProbeCompetitors] = useState<ProbeCompetitorRow[]>([
    { id: 1, name: "", domain: "" },
  ]);
  const [nextProbeRowId, setNextProbeRowId] = useState(2);
  const [queriesText, setQueriesText] = useState("");
  const [probeLanguage, setProbeLanguage] = useState<ContentLanguage>(locale);
  const [preferWebSearch, setPreferWebSearch] = useState(true);
  const [selectedCampaignId, setSelectedCampaignId] = useState("");
  const [snapshotLabel, setSnapshotLabel] = useState("Baseline");
  const [savedSnapshotNotice, setSavedSnapshotNotice] = useState(false);
  const [expandedQueries, setExpandedQueries] = useState<Record<string, boolean>>({});

  // Load campaigns for optional snapshot linking (only when probe tab is active)
  const campaignsQuery = useQuery({
    queryKey: ["impact", "campaigns"],
    queryFn: api.listCampaigns,
    enabled: subTab === "probe",
  });

  const diffMutation = useMutation({
    mutationFn: () => {
      const normalizedMine = normalizeUrlInput(myUrl);
      onMyUrlChange(normalizedMine);
      const validCompetitors = compRows
        .map((row) => ({ url: normalizeUrlInput(row.url), name: row.name.trim() }))
        .filter((row) => row.url.length > 0)
        .slice(0, 3);

      const competitorNames = validCompetitors.map((c) => c.name);
      const hasAnyCompName = competitorNames.some((n) => n.length > 0);

      return api.runCompetitorDiff({
        myUrl: normalizedMine,
        competitorUrls: validCompetitors.map((c) => c.url),
        myBrandName: myBrandName.trim() || undefined,
        competitorNames: hasAnyCompName
          ? validCompetitors.map((c, idx) => c.name || `Competitor ${idx + 1}`)
          : undefined,
        crawlSubpages: diffCrawlSubpages,
      });
    },
    onSuccess: (res) => {
      onCompetitorDiffComplete(res.report);
      void queryClient.invalidateQueries({ queryKey: ["history"] });
    },
  });

  const probeMutation = useMutation({
    mutationFn: () => {
      const queries = queriesText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .slice(0, 12);

      const competitors = probeCompetitors
        .map((row) => ({
          name: row.name.trim(),
          domain: row.domain.trim() || undefined,
        }))
        .filter((row) => row.name.length > 0)
        .slice(0, 5);

      const resolvedDomain = myDomain.trim() || extractDomainFromUrl(myUrl) || undefined;

      return api.runCitationProbe({
        myBrand: {
          name: myBrandName.trim(),
          domain: resolvedDomain,
        },
        competitors,
        queries,
        language: probeLanguage,
        preferWebSearch,
        campaignId: selectedCampaignId || undefined,
        snapshotLabel: selectedCampaignId ? snapshotLabel.trim() || "Snapshot" : undefined,
      });
    },
    onSuccess: (res) => {
      onCitationProbeComplete(res.report);
      void queryClient.invalidateQueries({ queryKey: ["history"] });
      if (res.snapshotId) {
        setSavedSnapshotNotice(true);
        window.setTimeout(() => setSavedSnapshotNotice(false), 3500);
        void queryClient.invalidateQueries({ queryKey: ["impact"] });
      }
    },
  });

  const validDiffCompCount = compRows.filter((r) => r.url.trim().length > 0).length;
  const canRunDiff = myUrl.trim().length > 0 && validDiffCompCount >= 1 && !diffMutation.isPending;

  const validProbeCompCount = probeCompetitors.filter((r) => r.name.trim().length > 0).length;
  const validQueryCount = queriesText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0).length;
  const canRunProbe =
    myBrandName.trim().length > 0 &&
    validProbeCompCount >= 1 &&
    validQueryCount >= 1 &&
    !probeMutation.isPending;

  const factStatusLabel = (status: FactStatus): string => {
    switch (status) {
      case "present":
        return t("intelligence.factsPresent");
      case "partial":
        return t("intelligence.factsPartial");
      case "missing":
        return t("intelligence.factsMissing");
    }
  };

  const allDiffSites: Array<CompetitorSiteSummary & { isMine: boolean }> = competitorDiff
    ? [
        { ...competitorDiff.mySite, isMine: true },
        ...competitorDiff.competitors.map((c) => ({ ...c, isMine: false })),
      ]
    : [];

  const toggleQueryExpand = (query: string) => {
    setExpandedQueries((prev) => ({ ...prev, [query]: !prev[query] }));
  };

  return (
    <div className="space-y-5">
      {/* Sub-tab header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            {t("intelligence.compTitle")}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {t("intelligence.compSubtitle")}
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
          <button
            type="button"
            id="comp-tab-diff"
            onClick={() => setSubTab("diff")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
              subTab === "diff"
                ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400",
            )}
          >
            <GitCompare className="h-3.5 w-3.5" />
            {t("intelligence.compTabDiff")}
          </button>
          <button
            type="button"
            id="comp-tab-probe"
            onClick={() => setSubTab("probe")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
              subTab === "probe"
                ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400",
            )}
          >
            <Radar className="h-3.5 w-3.5" />
            {t("intelligence.compTabProbe")}
          </button>
        </div>
      </div>

      {/* =====================================================================
          TAB A: ZERO-KEY COMPETITOR DIFF
         ===================================================================== */}
      {subTab === "diff" && (
        <div className="space-y-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (canRunDiff) {
                diffMutation.mutate();
              }
            }}
            className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="grid gap-3 md:grid-cols-12">
              <div className="md:col-span-7">
                <label
                  htmlFor="diff-my-url"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {t("intelligence.diffMyUrl")}
                </label>
                <input
                  id="diff-my-url"
                  type="text"
                  value={myUrl}
                  onChange={(e) => onMyUrlChange(e.target.value)}
                  placeholder={t("intelligence.factsUrlPlaceholder")}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                />
              </div>
              <div className="md:col-span-5">
                <label
                  htmlFor="diff-my-brand"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {t("intelligence.diffMyBrand")}
                </label>
                <input
                  id="diff-my-brand"
                  type="text"
                  value={myBrandName}
                  onChange={(e) => onMyBrandNameChange(e.target.value)}
                  placeholder={t("intelligence.factsBrandPlaceholder")}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  {t("intelligence.diffCompUrls")}
                </span>
                {compRows.length < 3 && (
                  <button
                    type="button"
                    onClick={() => {
                      setCompRows((prev) => [...prev, { id: nextCompRowId, url: "", name: "" }]);
                      setNextCompRowId((id) => id + 1);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Plus className="h-3 w-3" />
                    {t("intelligence.diffAddComp")}
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {compRows.map((row) => (
                  <div key={row.id} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                    <input
                      type="text"
                      value={row.url}
                      onChange={(e) =>
                        setCompRows((prev) =>
                          prev.map((item) =>
                            item.id === row.id ? { ...item, url: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder={t("intelligence.diffCompUrlPlaceholder")}
                      className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                    />
                    <input
                      type="text"
                      value={row.name}
                      onChange={(e) =>
                        setCompRows((prev) =>
                          prev.map((item) =>
                            item.id === row.id ? { ...item, name: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder={t("intelligence.diffCompNamePlaceholder")}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100 sm:w-48"
                    />
                    {compRows.length > 1 && (
                      <button
                        type="button"
                        aria-label={t("common.delete")}
                        onClick={() =>
                          setCompRows((prev) => prev.filter((item) => item.id !== row.id))
                        }
                        className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3.5 dark:border-slate-800">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={diffCrawlSubpages}
                  onChange={(e) => setDiffCrawlSubpages(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                />
                <span>{t("intelligence.diffCrawlSubpages")}</span>
              </label>

              <button
                type="submit"
                id="run-competitor-diff-btn"
                disabled={!canRunDiff}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
              >
                {diffMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <GitCompare className="h-3.5 w-3.5" />
                )}
                {diffMutation.isPending
                  ? t("intelligence.diffRunning")
                  : t("intelligence.diffRunBtn")}
              </button>
            </div>

            {diffMutation.isError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {diffMutation.error instanceof ApiError
                    ? diffMutation.error.message
                    : "Competitor diff failed."}
                </span>
              </div>
            )}
          </form>

          {!competitorDiff ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-12 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400">
              {t("intelligence.diffEmptyHint")}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Summary banner */}
              {competitorDiff.summary && (
                <div className="rounded-2xl border border-primary-200/80 bg-primary-50/50 p-4 text-xs leading-relaxed text-slate-800 dark:border-primary-500/30 dark:bg-primary-500/10 dark:text-slate-100">
                  {competitorDiff.summary}
                </div>
              )}

              {/* Side-by-side comparison table */}
              <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
                <div className="border-b border-slate-200/80 px-5 py-3.5 dark:border-slate-800">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {t("intelligence.diffTableTitle")}
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-950/60">
                        <th className="px-4 py-3 font-semibold text-slate-600 dark:text-slate-300">
                          Metric
                        </th>
                        {allDiffSites.map((site) => (
                          <th
                            key={site.url}
                            className={cn(
                              "min-w-[160px] px-4 py-3 font-semibold",
                              site.isMine
                                ? "bg-primary-50/70 text-primary-900 dark:bg-primary-500/15 dark:text-white"
                                : "text-slate-900 dark:text-white",
                            )}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="truncate">{site.name}</span>
                              {site.isMine && (
                                <span className="rounded bg-primary-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                  {t("intelligence.diffMySiteBadge")}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[10px] font-normal text-slate-500 dark:text-slate-400">
                              {site.url}
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      <tr>
                        <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                          {t("intelligence.diffMetricGeoScore")}
                        </td>
                        {allDiffSites.map((site) => (
                          <td
                            key={site.url}
                            className={cn(
                              "px-4 py-2.5 font-mono font-bold tabular-nums",
                              site.isMine && "bg-primary-50/30 dark:bg-primary-500/5",
                            )}
                          >
                            {Math.round(site.geoScore)}/100
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                          {t("intelligence.diffMetricFactScore")}
                        </td>
                        {allDiffSites.map((site) => (
                          <td
                            key={site.url}
                            className={cn(
                              "px-4 py-2.5 font-mono font-bold tabular-nums",
                              site.isMine && "bg-primary-50/30 dark:bg-primary-500/5",
                            )}
                          >
                            {Math.round(site.factScore)}/100
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                          {t("intelligence.diffMetricCrawlers")}
                        </td>
                        {allDiffSites.map((site) => (
                          <td
                            key={site.url}
                            className={cn(
                              "px-4 py-2.5 font-mono tabular-nums",
                              site.isMine && "bg-primary-50/30 dark:bg-primary-500/5",
                            )}
                          >
                            {site.crawlerAllowedCount}/6
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                          {t("intelligence.diffMetricLlmsTxt")}
                        </td>
                        {allDiffSites.map((site) => (
                          <td
                            key={site.url}
                            className={cn(
                              "px-4 py-2.5",
                              site.isMine && "bg-primary-50/30 dark:bg-primary-500/5",
                            )}
                          >
                            {site.hasLlmsTxt ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {t("zeroKey.auditPresent")}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                                <XCircle className="h-3.5 w-3.5" />
                                {t("zeroKey.auditMissing")}
                              </span>
                            )}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                          {t("intelligence.diffMetricJsonLd")}
                        </td>
                        {allDiffSites.map((site) => (
                          <td
                            key={site.url}
                            className={cn(
                              "px-4 py-2.5",
                              site.isMine && "bg-primary-50/30 dark:bg-primary-500/5",
                            )}
                          >
                            {site.jsonLdTypes.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {site.jsonLdTypes.map((type) => (
                                  <span
                                    key={type}
                                    className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                  >
                                    {type}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                          {t("intelligence.diffMetricCompTable")}
                        </td>
                        {allDiffSites.map((site) => (
                          <td
                            key={site.url}
                            className={cn(
                              "px-4 py-2.5",
                              site.isMine && "bg-primary-50/30 dark:bg-primary-500/5",
                            )}
                          >
                            {site.hasComparisonTable ? (
                              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                            ) : (
                              <XCircle className="h-4 w-4 text-slate-300 dark:text-slate-600" />
                            )}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                          {t("intelligence.diffMetricFaq")}
                        </td>
                        {allDiffSites.map((site) => (
                          <td
                            key={site.url}
                            className={cn(
                              "px-4 py-2.5",
                              site.isMine && "bg-primary-50/30 dark:bg-primary-500/5",
                            )}
                          >
                            {site.hasFaq ? (
                              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                            ) : (
                              <XCircle className="h-4 w-4 text-slate-300 dark:text-slate-600" />
                            )}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                          {t("intelligence.diffMetricWords")}
                        </td>
                        {allDiffSites.map((site) => (
                          <td
                            key={site.url}
                            className={cn(
                              "px-4 py-2.5 font-mono tabular-nums text-slate-600 dark:text-slate-300",
                              site.isMine && "bg-primary-50/30 dark:bg-primary-500/5",
                            )}
                          >
                            {site.wordCount.toLocaleString()}
                          </td>
                        ))}
                      </tr>

                      {/* 8 Fact Category Status Rows */}
                      {VERIFIABLE_FACT_CATEGORIES.map((category) => (
                        <tr key={category}>
                          <td className="px-4 py-2 text-slate-600 dark:text-slate-300">
                            {t(factCategoryKey(category))}
                          </td>
                          {allDiffSites.map((site) => {
                            const status = site.factStatuses[category];
                            return (
                              <td
                                key={site.url}
                                className={cn(
                                  "px-4 py-2",
                                  site.isMine && "bg-primary-50/30 dark:bg-primary-500/5",
                                )}
                              >
                                <FactStatusDot status={status} label={factStatusLabel(status)} />
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Where Competitors Beat You */}
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {t("intelligence.diffAdvantagesTitle")} ({competitorDiff.advantages.length})
                </h3>
                {competitorDiff.advantages.length === 0 ? (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                    {t("intelligence.diffNoAdvantages")}
                  </div>
                ) : (
                  <div className="grid gap-3 md:grid-cols-2">
                    {competitorDiff.advantages.map((adv: CompetitorAdvantage) => (
                      <div
                        key={`${adv.competitorUrl}:${adv.category}:${adv.whyCompetitorWins.slice(0, 24)}`}
                        className="space-y-2.5 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                            {adv.competitorName}
                          </span>
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {adv.category}
                          </span>
                        </div>
                        <div className="space-y-1.5 text-xs">
                          <div>
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {t("intelligence.diffWhyWins")}:{" "}
                            </span>
                            <span className="text-slate-600 dark:text-slate-300">
                              {adv.whyCompetitorWins}
                            </span>
                          </div>
                          <div>
                            <span className="font-semibold text-rose-700 dark:text-rose-300">
                              {t("intelligence.diffMyGap")}:{" "}
                            </span>
                            <span className="text-slate-600 dark:text-slate-300">{adv.myGap}</span>
                          </div>
                          <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-800/60">
                            <span className="font-semibold text-primary-700 dark:text-primary-300">
                              {t("intelligence.diffFix")}:{" "}
                            </span>
                            <span className="text-slate-700 dark:text-slate-200">
                              {adv.recommendedFix}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB B: LIVE AI CITATION PROBE (BYOK)
         ===================================================================== */}
      {subTab === "probe" && (
        <div className="space-y-5">
          {!llmConfigured && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              <div className="flex items-start gap-2">
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>{t("intelligence.probeLlmNotice")}</span>
              </div>
              <button
                type="button"
                onClick={onOpenSettings}
                className="shrink-0 rounded-lg bg-amber-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300"
              >
                {t("common.openSettings")}
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (canRunProbe) {
                probeMutation.mutate();
              }
            }}
            className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            {/* My Brand & Domain */}
            <div className="grid gap-3 md:grid-cols-12">
              <div className="md:col-span-5">
                <label
                  htmlFor="probe-my-brand"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {t("intelligence.probeMyBrand")}
                </label>
                <input
                  id="probe-my-brand"
                  type="text"
                  value={myBrandName}
                  onChange={(e) => onMyBrandNameChange(e.target.value)}
                  placeholder={t("intelligence.factsBrandPlaceholder")}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                />
              </div>

              <div className="md:col-span-4">
                <label
                  htmlFor="probe-my-domain"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {t("intelligence.probeDomainOptional")}
                </label>
                <input
                  id="probe-my-domain"
                  type="text"
                  value={myDomain}
                  onChange={(e) => setMyDomain(e.target.value)}
                  placeholder={extractDomainFromUrl(myUrl) || "yourproduct.com"}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                />
              </div>

              <div className="md:col-span-3">
                <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200">
                  {t("writer.languageLabel")}
                </span>
                <div className="inline-flex w-full rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                  {(["en", "zh"] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setProbeLanguage(lang)}
                      className={cn(
                        "flex-1 rounded-lg py-1 text-xs font-semibold transition-colors",
                        probeLanguage === lang
                          ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                          : "text-slate-500 hover:text-slate-800 dark:text-slate-400",
                      )}
                    >
                      {lang === "en" ? "English" : "中文"}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Competitors 1-5 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  {t("intelligence.probeCompetitors")}
                </span>
                {probeCompetitors.length < 5 && (
                  <button
                    type="button"
                    onClick={() => {
                      setProbeCompetitors((prev) => [
                        ...prev,
                        { id: nextProbeRowId, name: "", domain: "" },
                      ]);
                      setNextProbeRowId((id) => id + 1);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Plus className="h-3 w-3" />
                    {t("intelligence.probeAddCompetitor")}
                  </button>
                )}
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                {probeCompetitors.map((row) => (
                  <div key={row.id} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={row.name}
                      onChange={(e) =>
                        setProbeCompetitors((prev) =>
                          prev.map((item) =>
                            item.id === row.id ? { ...item, name: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder={t("intelligence.diffCompNamePlaceholder")}
                      className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                    />
                    <input
                      type="text"
                      value={row.domain}
                      onChange={(e) =>
                        setProbeCompetitors((prev) =>
                          prev.map((item) =>
                            item.id === row.id ? { ...item, domain: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="domain.com"
                      className="w-36 rounded-xl border border-slate-200 bg-slate-50/50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                    />
                    {probeCompetitors.length > 1 && (
                      <button
                        type="button"
                        aria-label={t("common.delete")}
                        onClick={() =>
                          setProbeCompetitors((prev) => prev.filter((item) => item.id !== row.id))
                        }
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Buying-Intent Queries */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="probe-queries-textarea"
                  className="text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {t("intelligence.probeQueriesLabel")}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setProbeLanguage("en");
                      setQueriesText(SAMPLE_EN_QUERIES.join("\n"));
                    }}
                    className="rounded-lg border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    {t("intelligence.probePresetEn")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProbeLanguage("zh");
                      setQueriesText(SAMPLE_ZH_QUERIES.join("\n"));
                    }}
                    className="rounded-lg border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    {t("intelligence.probePresetZh")}
                  </button>
                </div>
              </div>
              <textarea
                id="probe-queries-textarea"
                rows={4}
                value={queriesText}
                onChange={(e) => setQueriesText(e.target.value)}
                placeholder={t("intelligence.probeQueriesPlaceholder")}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>

            {/* Optional Save to Campaign Snapshot */}
            <div className="grid gap-3 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-950/50 sm:grid-cols-12">
              <div className="sm:col-span-7">
                <label
                  htmlFor="probe-campaign-select"
                  className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                >
                  {t("intelligence.probeSaveCampaignLabel")}
                </label>
                <select
                  id="probe-campaign-select"
                  value={selectedCampaignId}
                  onChange={(e) => setSelectedCampaignId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="">{t("intelligence.probeSaveCampaignNone")}</option>
                  {(campaignsQuery.data?.campaigns ?? []).map((camp) => (
                    <option key={camp.id} value={camp.id}>
                      {camp.name} ({camp.myBrandName})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-5">
                <label
                  htmlFor="probe-snapshot-label"
                  className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                >
                  {t("intelligence.probeSnapshotLabel")}
                </label>
                <input
                  id="probe-snapshot-label"
                  type="text"
                  disabled={!selectedCampaignId}
                  value={snapshotLabel}
                  onChange={(e) => setSnapshotLabel(e.target.value)}
                  placeholder={t("intelligence.probeSnapshotPlaceholder")}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3.5 dark:border-slate-800">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={preferWebSearch}
                  onChange={(e) => setPreferWebSearch(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                />
                <span>{t("intelligence.probePreferWebSearch")}</span>
              </label>

              <button
                type="submit"
                id="run-citation-probe-btn"
                disabled={!canRunProbe}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
              >
                {probeMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Search className="h-3.5 w-3.5" />
                )}
                {probeMutation.isPending
                  ? t("intelligence.probeRunning")
                  : t("intelligence.probeRunBtn")}
              </button>
            </div>

            {savedSnapshotNotice && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{t("intelligence.probeSavedSnapshotToast")}</span>
              </div>
            )}

            {probeMutation.isError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {probeMutation.error instanceof ApiError
                    ? probeMutation.error.message
                    : "Citation probe failed."}
                </span>
              </div>
            )}
          </form>

          {/* Citation Probe Results */}
          {!citationProbe ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-12 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400">
              {t("intelligence.probeEmptyHint")}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Mode honesty banner + KPIs */}
              <div className="space-y-3 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {citationProbe.probeMode === "web_search" ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30">
                        <Globe className="h-3.5 w-3.5" />
                        {t("intelligence.probeModeWebSearch")}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {t("intelligence.probeModeKnowledgeOnly")}
                      </span>
                    )}
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {citationProbe.provider} · {citationProbe.model}
                    </span>
                  </div>
                </div>

                {citationProbe.probeMode === "knowledge_only" && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                    {t("intelligence.probeModeKnowledgeWarning")}
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl bg-slate-50 p-3.5 dark:bg-slate-800/60">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {t("intelligence.probeMyMentionRate")}
                    </div>
                    <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {citationProbe.myMentionRate.toFixed(0)}%
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {citationProbe.myMentionCount}/{citationProbe.totalQueries}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3.5 dark:bg-slate-800/60">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {t("intelligence.probeMyAvgRank")}
                    </div>
                    <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {citationProbe.myAvgRank !== null
                        ? `#${citationProbe.myAvgRank.toFixed(1)}`
                        : "—"}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3.5 dark:bg-slate-800/60">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {t("intelligence.probeTotalQueries")}
                    </div>
                    <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {citationProbe.totalQueries}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3.5 dark:bg-slate-800/60">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {t("intelligence.probeCitedDomainsCount")}
                    </div>
                    <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {citationProbe.topCitedDomains.length}
                    </div>
                  </div>
                </div>
              </div>

              {/* Share of Voice + Top Cited Domains */}
              <div className="grid gap-5 lg:grid-cols-12">
                <div className="space-y-3 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {t("intelligence.probeSovTitle")}
                  </h3>
                  <div className="space-y-3">
                    {citationProbe.shareOfVoice.map((row) => (
                      <div key={row.brand} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                            <span>{row.brand}</span>
                            {row.isMyBrand && (
                              <span className="rounded bg-primary-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                {t("intelligence.diffMySiteBadge")}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            <span>
                              {row.mentions}/{citationProbe.totalQueries} (
                              {row.mentionRate.toFixed(0)}%)
                            </span>
                            <span className="w-12 text-right">
                              {row.avgRank !== null ? `#${row.avgRank.toFixed(1)}` : "—"}
                            </span>
                          </div>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all duration-500",
                              row.isMyBrand ? "bg-primary-600" : "bg-slate-400 dark:bg-slate-500",
                            )}
                            style={{ width: `${Math.max(2, Math.min(100, row.mentionRate))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-3 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {t("intelligence.probeTopDomainsTitle")}
                  </h3>
                  {citationProbe.topCitedDomains.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">
                      {t("intelligence.probeNoDomains")}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {citationProbe.topCitedDomains.slice(0, 10).map((dom) => {
                        const firstUrl = dom.exampleUrls[0]
                          ? safeUrlTransform(dom.exampleUrls[0])
                          : "";
                        return (
                          <div
                            key={`${dom.domain}:${dom.sourceType}`}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/50"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="truncate font-mono font-semibold text-slate-900 dark:text-white">
                                  {dom.domain}
                                </span>
                                <span className="shrink-0 rounded bg-primary-50 px-1.5 py-0.5 text-[10px] font-semibold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                                  {t(sourceTypeKey(dom.sourceType))}
                                </span>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700 shadow-2xs dark:bg-slate-900 dark:text-slate-200">
                                ×{dom.count}
                              </span>
                              {firstUrl && (
                                <a
                                  href={firstUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-slate-400 hover:text-primary-600 dark:hover:text-primary-400"
                                  aria-label={dom.domain}
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Key Reasons Competitors Won */}
              {citationProbe.competitorReasons.length > 0 && (
                <div className="space-y-2 rounded-2xl border border-amber-200/80 bg-amber-50/60 p-4 dark:border-amber-500/25 dark:bg-amber-500/10">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
                    <Sparkles className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                    {t("intelligence.probeCompetitorReasonsTitle")}
                  </div>
                  <ul className="list-disc space-y-1 pl-5 text-xs text-amber-950/90 dark:text-amber-100/90">
                    {citationProbe.competitorReasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Per-Query Expandable Breakdown */}
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {t("intelligence.probeQueryResultsTitle")} ({citationProbe.queryResults.length})
                </h3>
                {citationProbe.queryResults.map((qr: CitationProbeQueryResult) => {
                  const isOpen = Boolean(expandedQueries[qr.query]);
                  return (
                    <div
                      key={qr.query}
                      className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <button
                        type="button"
                        onClick={() => toggleQueryExpand(qr.query)}
                        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">
                            {qr.query}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {qr.myBrandMentioned && qr.myBrandRank !== null ? (
                              <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                                {t("intelligence.probeRankBadge", { rank: qr.myBrandRank })}
                              </span>
                            ) : (
                              <span className="rounded-md bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                                {t("intelligence.probeUnmentioned")}
                              </span>
                            )}
                            {qr.winnerBrand && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                <Award className="h-3 w-3 text-amber-500" />
                                {t("intelligence.probeWinner", { brand: qr.winnerBrand })}
                              </span>
                            )}
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                              {qr.citedSources.length} URLs
                            </span>
                          </div>
                        </div>
                        {isOpen ? (
                          <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
                        ) : (
                          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                        )}
                      </button>

                      {isOpen && (
                        <div className="space-y-3 border-t border-slate-100 bg-slate-50/40 px-4 py-4 text-xs dark:border-slate-800 dark:bg-slate-950/40">
                          {/* Why Competitor Recommended */}
                          <div className="rounded-xl border border-amber-200/70 bg-amber-50/50 p-3 dark:border-amber-500/20 dark:bg-amber-500/10">
                            <div className="font-semibold text-amber-900 dark:text-amber-200">
                              {t("intelligence.probeWhyRecommended")}
                            </div>
                            <p className="mt-1 text-slate-700 dark:text-slate-200">
                              {qr.whyCompetitorRecommended}
                            </p>
                          </div>

                          {/* Mentions pills */}
                          <div className="flex flex-wrap gap-1.5">
                            {qr.mentions.map((m) => (
                              <span
                                key={m.brand}
                                className={cn(
                                  "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium",
                                  sentimentBadgeClass(m.sentiment),
                                )}
                              >
                                <span className="font-semibold">{m.brand}</span>
                                <span>{m.rank !== null ? `#${m.rank}` : "—"}</span>
                              </span>
                            ))}
                          </div>

                          {/* Cited Sources */}
                          {qr.citedSources.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                {t("intelligence.probeCitedSources")}
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {qr.citedSources.map((src) => {
                                  const safeHref = safeUrlTransform(src.url);
                                  return safeHref ? (
                                    <a
                                      key={src.url}
                                      href={safeHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-700 hover:border-primary-400 hover:text-primary-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                                    >
                                      <span className="rounded bg-slate-100 px-1 py-0.2 text-[9px] font-semibold dark:bg-slate-800">
                                        {t(sourceTypeKey(src.sourceType))}
                                      </span>
                                      <span className="truncate">{src.title || src.domain}</span>
                                      <ExternalLink className="h-3 w-3 shrink-0" />
                                    </a>
                                  ) : (
                                    <span
                                      key={src.url}
                                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-500 dark:border-slate-700 dark:bg-slate-900"
                                    >
                                      {src.domain}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Answer Excerpt rendered cleanly via SafeMarkdown */}
                          {qr.answerExcerpt && (
                            <div className="space-y-1">
                              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                {t("intelligence.probeAnswerExcerpt")}
                              </div>
                              <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                                <SafeMarkdown className="prose-xs text-xs">
                                  {qr.answerExcerpt}
                                </SafeMarkdown>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
