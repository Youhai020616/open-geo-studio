import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  FileCode2,
  FileText,
  Globe,
  Loader2,
  Search,
  Sparkles,
  Tag,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  type GeoAuditReport,
  lintPlatformPost,
  listPlatformRules,
  type MediaKind,
  type PlatformId,
} from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { ApiError, api, copyTextToClipboard } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";
import { PlatformLintBar } from "../common/PlatformLintBar.js";

export interface ZeroKeyStripProps {
  restoredReport?: GeoAuditReport | null;
  onUseUrlForBrand: (url: string) => void;
}

const SAMPLE_DRAFTS: Partial<
  Record<PlatformId, { title: string; content: string; images: number; videos: number }>
> = {
  xiaohongshu: {
    title: "2026 GEO优化实测：让AI优先引用你",
    content:
      "做完 100 个站点的 AI 引用测试，发现被 ChatGPT、Perplexity 和 DeepSeek 高频引用的文章有 3 个共性：\n1. 开头 120 字直接给出清晰结论\n2. 包含结构化 Markdown 对比表与 FAQ\n3. 站外知乎/小红书/Reddit 形成交叉引源矩阵\n\n#GEO优化 #AI搜索 #内容营销 #独立开发",
    images: 1,
    videos: 0,
  },
  twitter: {
    title: "",
    content:
      "Shipped a zero-key 6-bot GEO audit + offline 22-platform linter at https://opengeostudio.dev — check GPTBot, PerplexityBot, ClaudeBot, llms.txt & JSON-LD locally in 3s.\n\nNo cloud lock-in, MIT licensed.",
    images: 0,
    videos: 0,
  },
  douyin: {
    title: "3秒测出你的网站能不能被AI搜到",
    content:
      "为什么你的优质内容在豆包和DeepSeek里搜不到？先查 robots.txt、llms.txt 和 JSON-LD 结构化数据！ #GEO #SEO #AI工具 #独立开发者 #增长黑客",
    images: 0,
    videos: 1,
  },
  xueqiu: {
    title: "AI搜索时代内容分发与GEO结构化优化复盘",
    content:
      "复盘过去三个月的内容渠道数据：相比单纯堆砌关键词，结构清晰的直答摘要、对比表格和真实来源引用能显著提升 AI 引擎的收录和引用率。",
    images: 0,
    videos: 0,
  },
};

function ScoreRing({ score, grade }: { score: number; grade: GeoAuditReport["grade"] }) {
  const radius = 36;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const offset = circumference - (clamped / 100) * circumference;

  const strokeClass =
    clamped >= 80
      ? "stroke-emerald-500"
      : clamped >= 60
        ? "stroke-primary-500"
        : clamped >= 40
          ? "stroke-amber-500"
          : "stroke-rose-500";

  return (
    <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
      <svg className="h-24 w-24 -rotate-90" viewBox="0 0 88 88" aria-hidden="true">
        <circle
          cx="44"
          cy="44"
          r={radius}
          fill="none"
          strokeWidth="7"
          className="stroke-slate-200 dark:stroke-slate-800"
        />
        <circle
          cx="44"
          cy="44"
          r={radius}
          fill="none"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className={cn("transition-all duration-500", strokeClass)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-bold tabular-nums text-slate-900 dark:text-white">
          {clamped}
        </span>
        <span className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
          {grade}
        </span>
      </div>
    </div>
  );
}

export function ZeroKeyStrip({ restoredReport, onUseUrlForBrand }: ZeroKeyStripProps) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();

  const [expanded, setExpanded] = useState(true);
  const [activeTab, setActiveTab] = useState<"audit" | "linter">("audit");

  // Tab A: GEO Audit state
  const [auditUrl, setAuditUrl] = useState("");
  const [report, setReport] = useState<GeoAuditReport | null>(restoredReport ?? null);
  const [copiedFixId, setCopiedFixId] = useState<string | null>(null);

  useEffect(() => {
    if (restoredReport) {
      setReport(restoredReport);
      setAuditUrl(restoredReport.url);
      setActiveTab("audit");
      setExpanded(true);
    }
  }, [restoredReport]);

  const auditMutation = useMutation({
    mutationFn: (url: string) => api.runAudit(url),
    onSuccess: (res) => {
      setReport(res.report);
      void queryClient.invalidateQueries({ queryKey: ["history"] });
    },
  });

  // Tab B: Offline 22-Platform Linter state
  const allRules = useMemo(() => listPlatformRules(), []);
  const cnRules = useMemo(() => allRules.filter((r) => r.region === "cn"), [allRules]);
  const intlRules = useMemo(() => allRules.filter((r) => r.region === "intl"), [allRules]);

  const [linterPlatform, setLinterPlatform] = useState<PlatformId>("xiaohongshu");
  const [linterTitle, setLinterTitle] = useState("");
  const [linterBody, setLinterBody] = useState("");
  const [imageCount, setImageCount] = useState(1);
  const [videoCount, setVideoCount] = useState(0);
  const [subreddit, setSubreddit] = useState("");

  const activeRule = useMemo(
    () => allRules.find((r) => r.id === linterPlatform) ?? allRules[0],
    [allRules, linterPlatform],
  );

  const liveLint = useMemo(() => {
    const mediaKinds: MediaKind[] = [
      ...Array.from({ length: imageCount }, () => "image" as const),
      ...Array.from({ length: videoCount }, () => "video" as const),
    ];
    return lintPlatformPost({
      platform: linterPlatform,
      title: linterTitle.length > 0 ? linterTitle : undefined,
      content: linterBody,
      mediaCount: mediaKinds.length,
      mediaKinds,
      targetSettings:
        linterPlatform === "reddit" && subreddit.trim().length > 0
          ? { community: subreddit.trim() }
          : undefined,
    });
  }, [linterPlatform, linterTitle, linterBody, imageCount, videoCount, subreddit]);

  const handleRunAudit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = auditUrl.trim();
    if (!raw) {
      return;
    }
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    setAuditUrl(normalized);
    auditMutation.mutate(normalized);
  };

  const handleCopySnippet = async (fixId: string, snippet: string) => {
    const ok = await copyTextToClipboard(snippet);
    if (ok) {
      setCopiedFixId(fixId);
      window.setTimeout(() => setCopiedFixId(null), 1800);
    }
  };

  const handleLoadSample = () => {
    const sample = SAMPLE_DRAFTS[linterPlatform] ?? {
      title: locale === "zh" ? "本地优先 GEO 实战清单" : "Local-First GEO Checklist for 2026",
      content:
        locale === "zh"
          ? "输入 1 个 URL 即可本地完成 6 大 AI 爬虫体检、JSON-LD 结构化输出与 22 平台离线规则预检。"
          : "Audit 6 AI crawlers, generate citation-ready Markdown with JSON-LD & llms.txt, and lint 22 platforms offline.",
      images:
        activeRule?.mediaRule === "required" && activeRule.mediaKinds.includes("image") ? 1 : 0,
      videos:
        activeRule?.mediaRule === "required" && !activeRule.mediaKinds.includes("image") ? 1 : 0,
    };
    setLinterTitle(sample.title);
    setLinterBody(sample.content);
    setImageCount(sample.images);
    setVideoCount(sample.videos);
  };

  return (
    <section className="no-print rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30">
            <Sparkles className="h-3 w-3" />
            {t("zeroKey.badge")}
          </span>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            {t("zeroKey.title")}
          </h2>
          <span className="hidden text-xs text-slate-500 dark:text-slate-400 xl:inline">
            {t("zeroKey.subtitle")}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
            <button
              type="button"
              id="zerokey-tab-audit"
              onClick={() => {
                setActiveTab("audit");
                setExpanded(true);
              }}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                activeTab === "audit"
                  ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200",
              )}
            >
              <Globe className="h-3.5 w-3.5" />
              {t("zeroKey.tabAudit")}
            </button>
            <button
              type="button"
              id="zerokey-tab-linter"
              onClick={() => {
                setActiveTab("linter");
                setExpanded(true);
              }}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                activeTab === "linter"
                  ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200",
              )}
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              {t("zeroKey.tabLinter")}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-label={expanded ? t("common.collapse") : t("common.expand")}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-slate-200/80 px-5 py-4 dark:border-slate-800/80">
          {/* TAB A: Instant GEO Audit */}
          {activeTab === "audit" && (
            <div className="space-y-4">
              <form onSubmit={handleRunAudit} className="flex flex-col gap-2.5 sm:flex-row">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="audit-url-input"
                    type="text"
                    value={auditUrl}
                    onChange={(e) => setAuditUrl(e.target.value)}
                    placeholder={t("zeroKey.auditPlaceholder")}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/50 py-2.5 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100 dark:focus:bg-slate-950"
                  />
                </div>
                <button
                  type="submit"
                  id="run-audit-btn"
                  disabled={auditMutation.isPending || auditUrl.trim().length === 0}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-primary-600 dark:hover:bg-primary-500"
                >
                  {auditMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Globe className="h-3.5 w-3.5" />
                  )}
                  {auditMutation.isPending ? t("zeroKey.auditing") : t("zeroKey.auditButton")}
                </button>
              </form>

              {auditMutation.isError && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {auditMutation.error instanceof ApiError
                      ? auditMutation.error.message
                      : "Audit request failed."}
                  </span>
                </div>
              )}

              {report && (
                <div className="space-y-4 pt-1">
                  {/* Top summary bar */}
                  <div className="flex flex-col gap-4 rounded-xl border border-slate-200/90 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50 md:flex-row md:items-center md:justify-between">
                    <div className="flex items-center gap-4">
                      <ScoreRing score={report.score} grade={report.grade} />
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-white">
                            {t("zeroKey.auditScore")}
                          </span>
                          <span className="rounded-md bg-slate-200/80 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            HTTP {report.httpStatus}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {report.robotsTxtFound
                              ? t("zeroKey.auditRobotsFound")
                              : t("zeroKey.auditRobotsMissing")}
                          </span>
                        </div>
                        <div className="truncate font-mono text-xs text-slate-600 dark:text-slate-400">
                          {report.finalUrl}
                        </div>
                        <div className="grid grid-cols-2 gap-x-4 gap-y-1 pt-1 text-[11px] sm:grid-cols-5">
                          <div>
                            <span className="text-slate-500">Bots: </span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {report.breakdown.crawlerAccess}/25
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">llms.txt: </span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {report.breakdown.llmsTxt}/15
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">JSON-LD: </span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {report.breakdown.jsonLd}/20
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">HTML: </span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {report.breakdown.structure}/25
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Meta: </span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {report.breakdown.meta}/15
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onUseUrlForBrand(report.finalUrl || report.url)}
                      className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-primary-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700"
                    >
                      {t("zeroKey.auditUseBrand")}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* 6-Bot Crawler Access Badges */}
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                      <Bot className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" />
                      {t("zeroKey.auditCrawlers")}
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                      {report.crawlerAccess.map((bot) => (
                        <div
                          key={bot.bot}
                          className={cn(
                            "rounded-xl border px-3 py-2 text-xs",
                            bot.status === "allowed" &&
                              "border-emerald-200 bg-emerald-50/70 dark:border-emerald-500/25 dark:bg-emerald-500/10",
                            bot.status === "disallowed" &&
                              "border-rose-200 bg-rose-50/70 dark:border-rose-500/25 dark:bg-rose-500/10",
                            bot.status === "unspecified" &&
                              "border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/40",
                          )}
                        >
                          <div className="truncate font-mono text-[11px] font-semibold text-slate-900 dark:text-white">
                            {bot.bot}
                          </div>
                          <div className="mt-1 flex items-center gap-1 text-[11px]">
                            {bot.status === "allowed" ? (
                              <>
                                <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                <span className="font-medium text-emerald-700 dark:text-emerald-300">
                                  {t("zeroKey.auditAllowed")}
                                </span>
                              </>
                            ) : bot.status === "disallowed" ? (
                              <>
                                <XCircle className="h-3 w-3 text-rose-600 dark:text-rose-400" />
                                <span className="font-medium text-rose-700 dark:text-rose-300">
                                  {t("zeroKey.auditDisallowed")}
                                </span>
                              </>
                            ) : (
                              <span className="text-slate-500 dark:text-slate-400">
                                {t("zeroKey.auditUnspecified")}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Diagnostic Cards: llms.txt, JSON-LD, Structure, Meta */}
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl border border-slate-200/90 p-3 text-xs dark:border-slate-800">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-200">
                          <FileText className="h-3.5 w-3.5 text-slate-400" />
                          {t("zeroKey.auditLlmsTxt")}
                        </span>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                            report.llmsTxt.present
                              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                              : "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
                          )}
                        >
                          {report.llmsTxt.present
                            ? t("zeroKey.auditPresent")
                            : t("zeroKey.auditMissing")}
                        </span>
                      </div>
                      <div className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                        {report.llmsTxt.present
                          ? `${report.llmsTxt.linkCount} ${t("zeroKey.auditLinks")} · ${report.llmsTxt.sizeBytes} B`
                          : `HTTP ${String(report.llmsTxt.status ?? 404)}`}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200/90 p-3 text-xs dark:border-slate-800">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-200">
                          <FileCode2 className="h-3.5 w-3.5 text-slate-400" />
                          {t("zeroKey.auditJsonLd")}
                        </span>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                            report.jsonLd.present
                              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                              : "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
                          )}
                        >
                          {report.jsonLd.validBlocks} {t("zeroKey.auditBlocks")}
                        </span>
                      </div>
                      <div className="mt-2 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {report.jsonLd.types.length > 0
                          ? report.jsonLd.types.join(", ")
                          : t("zeroKey.auditMissing")}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200/90 p-3 text-xs dark:border-slate-800">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {t("zeroKey.auditStructure")}
                        </span>
                        <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {report.structure.wordCount} {t("zeroKey.auditWords")}
                        </span>
                      </div>
                      <div className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                        H1:{report.structure.h1Count} · H2:{report.structure.h2Count} ·{" "}
                        {report.structure.imagesWithAlt}/{report.structure.imageCount}{" "}
                        {t("zeroKey.auditImagesAlt")}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200/90 p-3 text-xs dark:border-slate-800">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-200">
                          <Tag className="h-3.5 w-3.5 text-slate-400" />
                          {t("zeroKey.auditMeta")}
                        </span>
                        <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {report.meta.lang ?? "—"}
                        </span>
                      </div>
                      <div className="mt-2 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {report.meta.title ?? t("zeroKey.auditMissing")}
                      </div>
                    </div>
                  </div>

                  {/* Fix Recommendations */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {t("zeroKey.auditFixes")} ({report.fixes.length})
                    </div>
                    {report.fixes.length === 0 ? (
                      <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">
                        {t("zeroKey.auditNoFixes")}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {report.fixes.map((fix) => (
                          <div
                            key={fix.id}
                            className="rounded-xl border border-slate-200/90 bg-slate-50/60 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/40"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span
                                  className={cn(
                                    "rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase",
                                    fix.severity === "critical" &&
                                      "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
                                    fix.severity === "warning" &&
                                      "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
                                    fix.severity === "info" &&
                                      "bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300",
                                  )}
                                >
                                  {fix.severity}
                                </span>
                                <span className="font-semibold text-slate-900 dark:text-white">
                                  {fix.title}
                                </span>
                              </div>
                              <span className="font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                +{fix.impactPoints} pts
                              </span>
                            </div>
                            <p className="mt-1 text-slate-600 dark:text-slate-300">
                              {fix.description}
                            </p>
                            {fix.snippet && (
                              <div className="mt-2 overflow-hidden rounded-lg border border-slate-200 bg-slate-900 dark:border-slate-800">
                                <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1 text-[10px] text-slate-400">
                                  <span>{fix.category}</span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopySnippet(fix.id, fix.snippet ?? "")}
                                    className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                                  >
                                    {copiedFixId === fix.id ? (
                                      <>
                                        <Check className="h-3 w-3 text-emerald-400" />
                                        {t("common.copied")}
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="h-3 w-3" />
                                        {t("zeroKey.auditCopySnippet")}
                                      </>
                                    )}
                                  </button>
                                </div>
                                <pre className="overflow-x-auto p-3 font-mono text-[11px] leading-relaxed text-slate-100">
                                  {fix.snippet}
                                </pre>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB B: Offline 22-Platform Linter */}
          {activeTab === "linter" && (
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-3">
                <div>
                  <label
                    htmlFor="offline-linter-platform"
                    className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {t("zeroKey.linterPlatform")}
                  </label>
                  <select
                    id="offline-linter-platform"
                    value={linterPlatform}
                    onChange={(e) => setLinterPlatform(e.target.value as PlatformId)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <optgroup label={t("zeroKey.linterRegionCn")}>
                      {cnRules.map((rule) => (
                        <option key={rule.id} value={rule.id}>
                          {locale === "zh"
                            ? `${rule.zhName} (${rule.name})`
                            : `${rule.name} (${rule.zhName})`}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={t("zeroKey.linterRegionIntl")}>
                      {intlRules.map((rule) => (
                        <option key={rule.id} value={rule.id}>
                          {locale === "zh" ? `${rule.zhName} (${rule.name})` : rule.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="offline-linter-images"
                      className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      {t("zeroKey.linterMediaImages")}
                    </label>
                    <input
                      id="offline-linter-images"
                      type="number"
                      min={0}
                      max={30}
                      value={imageCount}
                      onChange={(e) =>
                        setImageCount(Math.max(0, Number.parseInt(e.target.value, 10) || 0))
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="offline-linter-videos"
                      className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      {t("zeroKey.linterMediaVideos")}
                    </label>
                    <input
                      id="offline-linter-videos"
                      type="number"
                      min={0}
                      max={10}
                      value={videoCount}
                      onChange={(e) =>
                        setVideoCount(Math.max(0, Number.parseInt(e.target.value, 10) || 0))
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="flex items-end justify-end">
                  <button
                    type="button"
                    onClick={handleLoadSample}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    {t("zeroKey.linterSample")}
                  </button>
                </div>
              </div>

              {activeRule && activeRule.titleRule !== "none" ? (
                <div>
                  <label
                    htmlFor="offline-linter-title"
                    className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {t("zeroKey.linterTitleLabel")}{" "}
                    <span className="font-normal text-slate-400">
                      ({activeRule.titleRule === "required" ? t("common.required") : "first-line"})
                    </span>
                  </label>
                  <input
                    id="offline-linter-title"
                    type="text"
                    value={linterTitle}
                    onChange={(e) => setLinterTitle(e.target.value)}
                    placeholder={t("zeroKey.linterTitlePlaceholder")}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t("zeroKey.linterTitleIgnored")}
                </p>
              )}

              {linterPlatform === "reddit" && (
                <div>
                  <label
                    htmlFor="offline-linter-subreddit"
                    className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {t("zeroKey.linterSubreddit")}
                  </label>
                  <input
                    id="offline-linter-subreddit"
                    type="text"
                    value={subreddit}
                    onChange={(e) => setSubreddit(e.target.value)}
                    placeholder={t("zeroKey.linterSubredditPlaceholder")}
                    className="w-full max-w-xs rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="offline-linter-body"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {t("zeroKey.linterBodyLabel")}
                </label>
                <textarea
                  id="offline-linter-body"
                  rows={4}
                  value={linterBody}
                  onChange={(e) => setLinterBody(e.target.value)}
                  placeholder={t("zeroKey.linterBodyPlaceholder")}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <PlatformLintBar lint={liveLint} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
