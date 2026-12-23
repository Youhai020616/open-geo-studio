import { useMutation } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  FileArchive,
  FileCode2,
  FileText,
  LayoutGrid,
  Loader2,
  Printer,
  Send,
  Webhook,
} from "lucide-react";
import { useState } from "react";
import type { ArticleBundle, ArticleStage, PublishDraft } from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { ApiError, api, copyTextToClipboard, triggerBlobDownload } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";
import { SafeMarkdown } from "../common/SafeMarkdown.js";

export interface ArticleOutputStepProps {
  bundle: ArticleBundle | null;
  streamingMarkdown: string;
  stage: ArticleStage | null;
  stageMessage?: string;
  isGenerating: boolean;
  streamError: string | null;
  onUpdateMarkdown: (markdown: string) => void;
  onCreateCoverCard: (bundle: ArticleBundle) => void;
  onGoRepurpose: () => void;
  onPushFreepost: (draft: PublishDraft) => void;
}

const STAGES: ArticleStage[] = ["crawling", "writing", "imaging", "scoring", "saving"];

function buildPublishDraftFromBundle(bundle: ArticleBundle): PublishDraft {
  return {
    draftId: bundle.historyId ?? `article-${bundle.slug || Date.now()}`,
    historyItemId: bundle.historyId,
    title: bundle.title,
    content: bundle.markdown,
    contentFormat: "markdown",
    platform: "zhihu",
    tags: [],
    assets: bundle.assets.map((asset) => ({
      assetId: asset.assetId,
      apiUrl: asset.url,
      mimeType: "image/png",
      sizeBytes: 0,
      alt: asset.alt,
    })),
    metadata: {
      jsonLd: bundle.jsonLd,
      llmsTxt: bundle.llmsTxt,
      geoScore: bundle.evaluation.overallScore,
    },
  };
}

export function ArticleOutputStep({
  bundle,
  streamingMarkdown,
  stage,
  stageMessage,
  isGenerating,
  streamError,
  onUpdateMarkdown,
  onCreateCoverCard,
  onGoRepurpose,
  onPushFreepost,
}: ArticleOutputStepProps) {
  const { t } = useI18n();
  const [contentTab, setContentTab] = useState<"article" | "jsonld" | "llms">("article");
  const [rawMode, setRawMode] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [webhookMessage, setWebhookMessage] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const displayedMarkdown = bundle?.markdown ?? streamingMarkdown;

  const zipMutation = useMutation({
    mutationFn: async () => {
      if (!bundle) {
        return;
      }
      const draft = buildPublishDraftFromBundle(bundle);
      const blob = await api.downloadLocalZip(draft);
      const filename = `${bundle.slug || "open-geo-studio-bundle"}.zip`;
      triggerBlobDownload(blob, filename);
    },
    onError: (err) => {
      setExportError(err instanceof ApiError ? err.message : "ZIP export failed.");
    },
  });

  const webhookMutation = useMutation({
    mutationFn: async () => {
      if (!bundle) {
        return null;
      }
      const draft = buildPublishDraftFromBundle(bundle);
      return api.publishDraft("webhook", { draft, dryRun: false });
    },
    onSuccess: (res) => {
      setExportError(null);
      if (res?.ok) {
        setWebhookMessage(t("writer.webhookSent"));
        window.setTimeout(() => setWebhookMessage(null), 3000);
      } else if (res?.errorMessage) {
        setExportError(res.errorMessage);
      }
    },
    onError: (err) => {
      setExportError(err instanceof ApiError ? err.message : "Webhook delivery failed.");
    },
  });

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const stageLabel = (s: ArticleStage): string => {
    switch (s) {
      case "crawling":
        return t("writer.stageCrawling");
      case "writing":
        return t("writer.stageWriting");
      case "imaging":
        return t("writer.stageImaging");
      case "scoring":
        return t("writer.stageScoring");
      case "saving":
        return t("writer.stageSaving");
    }
  };

  const formattedJsonLd = bundle
    ? `<script type="application/ld+json">\n${JSON.stringify(bundle.jsonLd, null, 2)}\n</script>`
    : "";

  const currentStageIndex = stage ? STAGES.indexOf(stage) : -1;

  return (
    <div className="space-y-4">
      {/* Live Stage Progress Strip */}
      {isGenerating && (
        <div className="no-print rounded-2xl border border-primary-200/80 bg-primary-50/50 p-4 dark:border-primary-500/30 dark:bg-primary-500/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-primary-900 dark:text-primary-200">
              <Loader2 className="h-4 w-4 animate-spin text-primary-600 dark:text-primary-400" />
              <span>{stage ? stageLabel(stage) : t("writer.generating")}</span>
              {stageMessage && (
                <span className="font-normal text-primary-700/80 dark:text-primary-300/80">
                  — {stageMessage}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {STAGES.map((s, idx) => (
                <span
                  key={s}
                  className={cn(
                    "h-2 w-6 rounded-full transition-colors",
                    idx < currentStageIndex
                      ? "bg-emerald-500"
                      : idx === currentStageIndex
                        ? "bg-primary-600 dark:bg-primary-400"
                        : "bg-slate-200 dark:bg-slate-700",
                  )}
                  title={stageLabel(s)}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {streamError && (
        <div className="no-print flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{streamError}</span>
        </div>
      )}

      {!displayedMarkdown && !isGenerating ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-14 text-center dark:border-slate-700 dark:bg-slate-900/50">
          <FileText className="mx-auto h-8 w-8 text-slate-400" />
          <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
            {t("writer.emptyArticleTitle")}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
            {t("writer.emptyArticleDesc")}
          </p>
        </div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-12">
          {/* Main Article / JSON-LD / llms.txt Pane */}
          <div className="print-article-surface flex flex-col rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900 xl:col-span-8">
            {/* Tabs header */}
            <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-5 py-3 dark:border-slate-800">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setContentTab("article")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors",
                    contentTab === "article"
                      ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                      : "text-slate-600 hover:text-slate-900 dark:text-slate-400",
                  )}
                >
                  <FileText className="h-3.5 w-3.5" />
                  {t("writer.tabArticle")}
                </button>
                <button
                  type="button"
                  disabled={!bundle}
                  onClick={() => setContentTab("jsonld")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors disabled:opacity-40",
                    contentTab === "jsonld"
                      ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                      : "text-slate-600 hover:text-slate-900 dark:text-slate-400",
                  )}
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  {t("writer.tabJsonLd")}
                </button>
                <button
                  type="button"
                  disabled={!bundle}
                  onClick={() => setContentTab("llms")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors disabled:opacity-40",
                    contentTab === "llms"
                      ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                      : "text-slate-600 hover:text-slate-900 dark:text-slate-400",
                  )}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  {t("writer.tabLlmsTxt")}
                </button>
              </div>

              {contentTab === "article" && (
                <div className="inline-flex rounded-lg border border-slate-200 p-0.5 text-[11px] dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setRawMode(false)}
                    className={cn(
                      "rounded-md px-2 py-0.5 font-medium",
                      !rawMode
                        ? "bg-slate-900 text-white dark:bg-slate-200 dark:text-slate-900"
                        : "text-slate-500 dark:text-slate-400",
                    )}
                  >
                    {t("writer.viewRendered")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRawMode(true)}
                    className={cn(
                      "rounded-md px-2 py-0.5 font-medium",
                      rawMode
                        ? "bg-slate-900 text-white dark:bg-slate-200 dark:text-slate-900"
                        : "text-slate-500 dark:text-slate-400",
                    )}
                  >
                    {t("writer.viewMarkdown")}
                  </button>
                </div>
              )}

              {contentTab === "jsonld" && bundle && (
                <button
                  type="button"
                  onClick={() => handleCopy("jsonld", formattedJsonLd)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  {copiedKey === "jsonld" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedKey === "jsonld" ? t("common.copied") : t("common.copy")}
                </button>
              )}

              {contentTab === "llms" && bundle && (
                <button
                  type="button"
                  onClick={() => handleCopy("llms", bundle.llmsTxt)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  {copiedKey === "llms" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedKey === "llms" ? t("common.copied") : t("common.copy")}
                </button>
              )}
            </div>

            {/* Content Area */}
            <div className="p-6">
              {contentTab === "article" &&
                (rawMode ? (
                  <textarea
                    rows={22}
                    value={displayedMarkdown}
                    onChange={(e) => onUpdateMarkdown(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                ) : (
                  <SafeMarkdown>{displayedMarkdown}</SafeMarkdown>
                ))}

              {contentTab === "jsonld" && bundle && (
                <pre className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 dark:border-slate-800">
                  {formattedJsonLd}
                </pre>
              )}

              {contentTab === "llms" && bundle && (
                <pre className="overflow-x-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 dark:border-slate-800">
                  {bundle.llmsTxt}
                </pre>
              )}
            </div>

            {/* Unified Equal-Footing Export Bar */}
            {bundle && (
              <div className="no-print space-y-2 border-t border-slate-200/80 bg-slate-50/60 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950/40">
                {exportError && (
                  <div className="flex items-center gap-1.5 text-xs text-rose-600 dark:text-rose-400">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{exportError}</span>
                  </div>
                )}
                {webhookMessage && (
                  <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>{webhookMessage}</span>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setExportError(null);
                      zipMutation.mutate();
                    }}
                    disabled={zipMutation.isPending}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 shadow-2xs transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                  >
                    {zipMutation.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FileArchive className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" />
                    )}
                    {zipMutation.isPending ? t("writer.exportingZip") : t("writer.exportZip")}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCopy("md", bundle.markdown)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    {copiedKey === "md" ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedKey === "md" ? t("common.copied") : t("writer.exportCopyMd")}
                  </button>

                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    {t("writer.exportPrintPdf")}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setExportError(null);
                      webhookMutation.mutate();
                    }}
                    disabled={webhookMutation.isPending}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    {webhookMutation.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Webhook className="h-3.5 w-3.5" />
                    )}
                    {t("writer.exportWebhook")}
                  </button>

                  <button
                    type="button"
                    onClick={() => onPushFreepost(buildPublishDraftFromBundle(bundle))}
                    className="ml-auto inline-flex items-center gap-2 rounded-xl border border-primary-200 bg-primary-50 px-3.5 py-2 text-xs font-semibold text-primary-800 transition-colors hover:bg-primary-100 dark:border-primary-500/35 dark:bg-primary-500/15 dark:text-primary-200 dark:hover:bg-primary-500/25"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{t("writer.pushFreepost")}</span>
                    <span className="hidden rounded-full bg-white/80 px-1.5 py-0.5 text-[10px] font-medium text-primary-700 sm:inline dark:bg-slate-900/80 dark:text-primary-300">
                      {t("writer.freepostSubBadge")}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right Rail: 4-Dimension GEO Score Card + Handoffs */}
          <div className="no-print space-y-4 xl:col-span-4">
            {bundle ? (
              <>
                <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t("writer.geoScoreTitle")}
                    </h3>
                    <span
                      className={cn(
                        "rounded-full px-3 py-1 text-sm font-bold tabular-nums",
                        bundle.evaluation.overallScore >= 80
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                          : bundle.evaluation.overallScore >= 60
                            ? "bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300"
                            : "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
                      )}
                    >
                      {bundle.evaluation.overallScore}/100
                    </span>
                  </div>

                  {/* Key metrics */}
                  <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center dark:bg-slate-950/60">
                    <div>
                      <div className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                        {bundle.evaluation.wordCount}
                      </div>
                      <div className="text-[10px] text-slate-500">{t("writer.wordCount")}</div>
                    </div>
                    <div>
                      <div className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                        {bundle.evaluation.readingTimeMinutes}m
                      </div>
                      <div className="text-[10px] text-slate-500">{t("writer.readingTime")}</div>
                    </div>
                    <div>
                      <div className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                        {bundle.evaluation.keywordDensity.toFixed(1)}%
                      </div>
                      <div className="text-[10px] text-slate-500">{t("writer.keywordDensity")}</div>
                    </div>
                  </div>

                  {/* 4 Dimensions Breakdown */}
                  <div className="mt-4 space-y-3">
                    {(
                      [
                        {
                          label: t("writer.dimKeyword"),
                          dim: bundle.evaluation.dimensions.keywordOptimization,
                        },
                        {
                          label: t("writer.dimStructure"),
                          dim: bundle.evaluation.dimensions.contentStructure,
                        },
                        {
                          label: t("writer.dimEeat"),
                          dim: bundle.evaluation.dimensions.eeatAuthority,
                        },
                        {
                          label: t("writer.dimCitation"),
                          dim: bundle.evaluation.dimensions.geoCitationReadiness,
                        },
                      ] as const
                    ).map((item) => (
                      <div key={item.label} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            {item.label}
                          </span>
                          <span className="font-mono text-[11px] font-semibold text-slate-900 dark:text-white">
                            {Math.round(item.dim.score)}/100
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all",
                              item.dim.score >= 80
                                ? "bg-emerald-500"
                                : item.dim.score >= 60
                                  ? "bg-primary-500"
                                  : "bg-amber-500",
                            )}
                            style={{ width: `${Math.min(100, Math.max(0, item.dim.score))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Structural Checks */}
                  <div className="mt-4 border-t border-slate-200/80 pt-3.5 dark:border-slate-800">
                    <div className="mb-2 text-[11px] font-semibold text-slate-500 uppercase dark:text-slate-400">
                      {t("writer.checksTitle")}
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      {[
                        { label: "H1", ok: bundle.evaluation.checks.hasH1 },
                        {
                          label: `H2 (${bundle.evaluation.checks.h2Count})`,
                          ok: bundle.evaluation.checks.h2Count >= 2,
                        },
                        { label: "Table", ok: bundle.evaluation.checks.hasTable },
                        { label: "FAQ", ok: bundle.evaluation.checks.hasFaq },
                        { label: "Lists", ok: bundle.evaluation.checks.hasLists },
                        {
                          label: "Stats/Citations",
                          ok: bundle.evaluation.checks.hasStatsOrCitations,
                        },
                        { label: "CTA", ok: bundle.evaluation.checks.hasCta },
                      ].map((chk) => (
                        <span
                          key={chk.label}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium",
                            chk.ok
                              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                              : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400",
                          )}
                        >
                          {chk.ok ? "✓" : "·"} {chk.label}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Suggestions */}
                  {bundle.evaluation.suggestions.length > 0 && (
                    <div className="mt-4 border-t border-slate-200/80 pt-3.5 dark:border-slate-800">
                      <div className="mb-1.5 text-[11px] font-semibold text-slate-500 uppercase dark:text-slate-400">
                        {t("writer.suggestionsTitle")}
                      </div>
                      <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                        {bundle.evaluation.suggestions.slice(0, 5).map((sug) => (
                          <li key={sug} className="leading-relaxed">
                            • {sug}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Handoff Cards */}
                <div className="space-y-2.5 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                  <button
                    type="button"
                    id="handoff-cover-card-btn"
                    onClick={() => onCreateCoverCard(bundle)}
                    className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-2.5 text-xs font-semibold text-slate-900 transition-colors hover:border-primary-400 hover:bg-primary-50/40 dark:border-slate-700 dark:bg-slate-800/60 dark:text-white dark:hover:border-primary-500"
                  >
                    <span className="inline-flex items-center gap-2">
                      <LayoutGrid className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                      {t("writer.createCoverCard")}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={onGoRepurpose}
                    className="flex w-full items-center justify-between rounded-xl bg-primary-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700"
                  >
                    <span>{t("writer.step3")}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>

                  {bundle.assets.length > 0 && (
                    <div className="pt-1">
                      {bundle.assets.map((asset) => (
                        <a
                          key={asset.assetId}
                          href={asset.url}
                          download
                          className="mt-1 flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-[11px] font-medium text-slate-600 hover:text-primary-600 dark:bg-slate-800/60 dark:text-slate-300"
                        >
                          <span className="truncate">{asset.alt || asset.assetId}</span>
                          <Download className="h-3 w-3 shrink-0" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="rounded-2xl border border-slate-200/80 bg-white p-5 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                <div className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-primary-500" />
                  <span>{t("writer.stageScoring")}...</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
