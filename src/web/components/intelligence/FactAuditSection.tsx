import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Code2,
  Copy,
  Download,
  FileText,
  Globe,
  Loader2,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import type {
  FactEvidenceItem,
  FactImpact,
  FactStatus,
  VerifiableFactAudit,
  VerifiableFactCategory,
} from "../../../shared/index.js";
import { type TranslationKey, useI18n } from "../../i18n/I18nProvider.js";
import { ApiError, api, copyTextToClipboard, triggerTextDownload } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";

export interface FactAuditSectionProps {
  url: string;
  onUrlChange: (url: string) => void;
  brandName: string;
  onBrandNameChange: (name: string) => void;
  audit: VerifiableFactAudit | null;
  onAuditComplete: (audit: VerifiableFactAudit) => void;
  onNextCompetitors: () => void;
}

function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function categoryTranslationKey(category: VerifiableFactCategory): TranslationKey {
  return `intelligence.cat_${category}` as TranslationKey;
}

function EvidenceScoreRing({ score }: { score: number }) {
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const offset = circumference - (clamped / 100) * circumference;

  const strokeClass =
    clamped >= 75 ? "stroke-emerald-500" : clamped >= 50 ? "stroke-amber-500" : "stroke-rose-500";

  return (
    <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
      <svg className="h-24 w-24 -rotate-90" viewBox="0 0 92 92" aria-hidden="true">
        <circle
          cx="46"
          cy="46"
          r={radius}
          fill="none"
          strokeWidth="7"
          className="stroke-slate-200 dark:stroke-slate-800"
        />
        <circle
          cx="46"
          cy="46"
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
        <span className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
          {clamped}
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          / 100
        </span>
      </div>
    </div>
  );
}

function HighlightedAiInfo({ content }: { content: string }) {
  const parts = useMemo(() => {
    const regex = /(\[VERIFY_AND_FILL[^\]]*\])/g;
    const segments: Array<{ id: number; text: string; highlight: boolean }> = [];
    let lastIndex = 0;
    let id = 0;
    let match = regex.exec(content);
    while (match !== null) {
      if (match.index > lastIndex) {
        segments.push({
          id: id++,
          text: content.slice(lastIndex, match.index),
          highlight: false,
        });
      }
      segments.push({
        id: id++,
        text: match[0],
        highlight: true,
      });
      lastIndex = match.index + match[0].length;
      match = regex.exec(content);
    }
    if (lastIndex < content.length) {
      segments.push({
        id: id++,
        text: content.slice(lastIndex),
        highlight: false,
      });
    }
    return segments;
  }, [content]);

  return (
    <pre className="max-h-[460px] overflow-auto rounded-xl bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 whitespace-pre-wrap break-words">
      {parts.map((part) =>
        part.highlight ? (
          <mark
            key={part.id}
            className="rounded bg-amber-400/25 px-1 py-0.5 font-semibold text-amber-200 ring-1 ring-amber-400/60"
          >
            {part.text}
          </mark>
        ) : (
          <Fragment key={part.id}>{part.text}</Fragment>
        ),
      )}
    </pre>
  );
}

export function FactAuditSection({
  url,
  onUrlChange,
  brandName,
  onBrandNameChange,
  audit,
  onAuditComplete,
  onNextCompetitors,
}: FactAuditSectionProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const [crawlSubpages, setCrawlSubpages] = useState(true);
  const [outputTab, setOutputTab] = useState<"ai-info" | "json-ld">("ai-info");
  const [copiedTarget, setCopiedTarget] = useState<"ai-info" | "json-ld" | null>(null);

  const factAuditMutation = useMutation({
    mutationFn: () => {
      const normalized = normalizeUrlInput(url);
      onUrlChange(normalized);
      return api.runFactAudit({
        url: normalized,
        crawlSubpages,
        maxSubpages: 4,
        brandName: brandName.trim() || undefined,
      });
    },
    onSuccess: (res) => {
      onAuditComplete(res.audit);
      void queryClient.invalidateQueries({ queryKey: ["history"] });
    },
  });

  const formattedJsonLd = useMemo(
    () => (audit ? JSON.stringify(audit.productJsonLd, null, 2) : ""),
    [audit],
  );

  const verifyMarkerCount = useMemo(() => {
    if (!audit) {
      return 0;
    }
    return (audit.aiInfoMd.match(/\[VERIFY_AND_FILL[^\]]*\]/g) ?? []).length;
  }, [audit]);

  const handleCopy = async (kind: "ai-info" | "json-ld") => {
    if (!audit) {
      return;
    }
    const text = kind === "ai-info" ? audit.aiInfoMd : formattedJsonLd;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedTarget(kind);
      window.setTimeout(() => setCopiedTarget(null), 1800);
    }
  };

  const handleDownload = (kind: "ai-info" | "json-ld") => {
    if (!audit) {
      return;
    }
    if (kind === "ai-info") {
      triggerTextDownload(audit.aiInfoMd, "ai-info.md", "text/markdown;charset=utf-8");
    } else {
      triggerTextDownload(formattedJsonLd, "product-jsonld.json", "application/json;charset=utf-8");
    }
  };

  const statusMeta = (status: FactStatus) => {
    switch (status) {
      case "present":
        return {
          label: t("intelligence.factsPresent"),
          icon: CheckCircle2,
          badgeClass:
            "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30",
          borderClass: "border-emerald-200/70 dark:border-emerald-500/25",
        };
      case "partial":
        return {
          label: t("intelligence.factsPartial"),
          icon: AlertTriangle,
          badgeClass:
            "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30",
          borderClass: "border-amber-200/70 dark:border-amber-500/25",
        };
      case "missing":
        return {
          label: t("intelligence.factsMissing"),
          icon: XCircle,
          badgeClass:
            "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30",
          borderClass: "border-rose-200/70 dark:border-rose-500/25",
        };
    }
  };

  const impactLabel = (impact: FactImpact) => {
    switch (impact) {
      case "high":
        return t("intelligence.impactHigh");
      case "medium":
        return t("intelligence.impactMedium");
      case "low":
        return t("intelligence.impactLow");
    }
  };

  const canRun = url.trim().length > 0 && !factAuditMutation.isPending;

  return (
    <div className="space-y-5">
      {/* Input Card */}
      <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {t("intelligence.factsTitle")}
              </h2>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30">
                {t("zeroKey.badge")}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {t("intelligence.factsSubtitle")}
            </p>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canRun) {
              factAuditMutation.mutate();
            }
          }}
          className="space-y-3"
        >
          <div className="grid gap-3 md:grid-cols-12">
            <div className="md:col-span-6">
              <label
                htmlFor="facts-url-input"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("intelligence.factsUrlLabel")}
              </label>
              <input
                id="facts-url-input"
                type="text"
                value={url}
                onChange={(e) => onUrlChange(e.target.value)}
                placeholder={t("intelligence.factsUrlPlaceholder")}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>

            <div className="md:col-span-4">
              <label
                htmlFor="facts-brand-input"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("intelligence.factsBrandLabel")}
              </label>
              <input
                id="facts-brand-input"
                type="text"
                value={brandName}
                onChange={(e) => onBrandNameChange(e.target.value)}
                placeholder={t("intelligence.factsBrandPlaceholder")}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>

            <div className="flex items-end md:col-span-2">
              <button
                type="submit"
                id="run-fact-audit-btn"
                disabled={!canRun}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
              >
                {factAuditMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ClipboardCheck className="h-3.5 w-3.5" />
                )}
                {factAuditMutation.isPending
                  ? t("intelligence.factsRunning")
                  : t("intelligence.factsRunBtn")}
              </button>
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={crawlSubpages}
              onChange={(e) => setCrawlSubpages(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
            />
            <span>{t("intelligence.factsCrawlSubpages")}</span>
          </label>
        </form>

        {factAuditMutation.isError && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {factAuditMutation.error instanceof ApiError
                ? factAuditMutation.error.message
                : "Verifiable fact audit failed."}
            </span>
          </div>
        )}
      </div>

      {/* Results */}
      {!audit ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-12 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400">
          {t("intelligence.factsEmptyHint")}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Score Overview + Critical Gaps */}
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="flex flex-wrap items-center gap-5 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
              <EvidenceScoreRing score={audit.overallScore} />
              <div className="min-w-0 flex-1 space-y-2.5">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    {t("intelligence.factsScoreTitle")}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-xs text-slate-700 dark:text-slate-300">
                    {audit.url}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {audit.presentCount} {t("intelligence.factsPresent")}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {audit.partialCount} {t("intelligence.factsPartial")}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                    <XCircle className="h-3.5 w-3.5" />
                    {audit.missingCount} {t("intelligence.factsMissing")}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-col justify-between space-y-3 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    <Globe className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" />
                    {t("intelligence.factsScannedUrls", { count: audit.scannedUrls.length })}
                  </span>
                  <button
                    type="button"
                    onClick={onNextCompetitors}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600 hover:underline dark:text-primary-400"
                  >
                    {t("intelligence.factsNextCompetitors")}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {audit.scannedUrls.map((scanned) => (
                    <span
                      key={scanned}
                      className="max-w-full truncate rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                    >
                      {scanned}
                    </span>
                  ))}
                </div>
              </div>

              {audit.criticalGaps.length > 0 && (
                <div className="rounded-xl border border-rose-200/80 bg-rose-50/70 p-3 dark:border-rose-500/25 dark:bg-rose-500/10">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-800 dark:text-rose-200">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                    {t("intelligence.factsCriticalGaps")}
                  </div>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-rose-900/90 dark:text-rose-100/90">
                    {audit.criticalGaps.map((gap) => (
                      <li key={gap}>{gap}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>

          {/* 8-Category Matrix */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              {t("intelligence.factsMatrixTitle")}
            </h3>
            <div className="grid gap-3 md:grid-cols-2">
              {audit.categories.map((item: FactEvidenceItem) => {
                const meta = statusMeta(item.status);
                const StatusIcon = meta.icon;
                return (
                  <div
                    key={item.category}
                    className={cn(
                      "flex flex-col justify-between space-y-3 rounded-2xl border bg-white p-4 shadow-xs dark:bg-slate-900",
                      meta.borderClass,
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-white">
                          {t(categoryTranslationKey(item.category))}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1",
                              meta.badgeClass,
                            )}
                          >
                            <StatusIcon className="h-3 w-3" />
                            {meta.label}
                          </span>
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {impactLabel(item.impact)}
                          </span>
                        </div>
                      </div>
                      <span className="rounded-lg bg-slate-100 px-2 py-1 font-mono text-xs font-bold tabular-nums text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                        {Math.round(item.score)}/100
                      </span>
                    </div>

                    {/* Evidence Found */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        {t("intelligence.factsEvidenceFound")}
                      </div>
                      {item.evidenceFound.length > 0 ? (
                        <ul className="space-y-1">
                          {item.evidenceFound.map((quote) => (
                            <li
                              key={quote}
                              className="rounded-lg border-l-2 border-emerald-400 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 dark:bg-slate-800/70 dark:text-slate-200"
                            >
                              “{quote}”
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs italic text-slate-400 dark:text-slate-500">
                          {t("intelligence.factsNoEvidence")}
                        </p>
                      )}
                    </div>

                    {/* Missing Details */}
                    {item.missingDetails.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400">
                          {t("intelligence.factsMissingDetails")}
                        </div>
                        <ul className="list-disc space-y-0.5 pl-4 text-xs text-slate-600 dark:text-slate-300">
                          {item.missingDetails.map((detail) => (
                            <li key={detail}>{detail}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Suggested Sources */}
                    {item.suggestedSources.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                        <span className="text-[10px] font-semibold uppercase text-slate-400">
                          {t("intelligence.factsSuggestedSources")}:
                        </span>
                        {item.suggestedSources.map((src) => (
                          <span
                            key={src}
                            className="rounded bg-primary-50 px-1.5 py-0.5 font-mono text-[10px] text-primary-700 dark:bg-primary-500/15 dark:text-primary-300"
                          >
                            {src}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Tabbed Machine-Readable Outputs: ai-info.md & Product JSON-LD */}
          <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {t("intelligence.factsOutputTitle")}
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setOutputTab("ai-info")}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-colors",
                      outputTab === "ai-info"
                        ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                        : "text-slate-600 hover:text-slate-900 dark:text-slate-400",
                    )}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    {t("intelligence.factsTabAiInfo")}
                    {verifyMarkerCount > 0 && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.2 font-mono text-[10px] text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                        {verifyMarkerCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOutputTab("json-ld")}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-colors",
                      outputTab === "json-ld"
                        ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                        : "text-slate-600 hover:text-slate-900 dark:text-slate-400",
                    )}
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    {t("intelligence.factsTabJsonLd")}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopy(outputTab)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {copiedTarget === outputTab ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedTarget === outputTab ? t("common.copied") : t("common.copy")}
                </button>

                <button
                  type="button"
                  onClick={() => handleDownload(outputTab)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-primary-600 dark:hover:bg-primary-700"
                >
                  <Download className="h-3.5 w-3.5" />
                  {outputTab === "ai-info"
                    ? t("intelligence.factsDownloadMd")
                    : t("intelligence.factsDownloadJson")}
                </button>
              </div>
            </div>

            {outputTab === "ai-info" ? (
              <div className="space-y-3">
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>{t("intelligence.factsVerifyBanner")}</span>
                </div>
                <HighlightedAiInfo content={audit.aiInfoMd} />
              </div>
            ) : (
              <pre className="max-h-[460px] overflow-auto rounded-xl bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100">
                {formattedJsonLd}
              </pre>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
