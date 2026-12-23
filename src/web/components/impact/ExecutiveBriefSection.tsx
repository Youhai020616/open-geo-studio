import { useMutation } from "@tanstack/react-query";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FileText,
  Loader2,
  Printer,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
import type {
  ContentLanguage,
  ExecutiveBrief,
  FreepostImpactSummary,
  GeoCampaign,
} from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { ApiError, api, copyTextToClipboard, triggerTextDownload } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";
import type { DiagnosticsSessionState } from "../../pages/GeoIntelligencePage.js";
import { SafeMarkdown } from "../common/SafeMarkdown.js";

export interface ExecutiveBriefSectionProps {
  campaign: GeoCampaign;
  diagnosticsSession: DiagnosticsSessionState;
  freepostImpact: FreepostImpactSummary | null;
}

export function ExecutiveBriefSection({
  campaign,
  diagnosticsSession,
  freepostImpact,
}: ExecutiveBriefSectionProps) {
  const { locale, t } = useI18n();
  const [language, setLanguage] = useState<ContentLanguage>(locale);
  const [brief, setBrief] = useState<ExecutiveBrief | null>(null);
  const [copied, setCopied] = useState(false);

  const attachedEvidenceLabels: string[] = [];
  if (diagnosticsSession.factAudit) {
    attachedEvidenceLabels.push(t("intelligence.planEvidenceFacts"));
  }
  if (diagnosticsSession.competitorDiff) {
    attachedEvidenceLabels.push(t("intelligence.planEvidenceDiff"));
  }
  if (diagnosticsSession.citationProbe) {
    attachedEvidenceLabels.push(t("intelligence.planEvidenceProbe"));
  }
  if (diagnosticsSession.actionPlan) {
    attachedEvidenceLabels.push(t("library.filterActionPlan"));
  }
  if (freepostImpact) {
    attachedEvidenceLabels.push("Freepost");
  }

  const briefMutation = useMutation({
    mutationFn: () =>
      api.generateExecutiveBrief(campaign.id, {
        language,
        factAudit: diagnosticsSession.factAudit ?? undefined,
        competitorDiff: diagnosticsSession.competitorDiff ?? undefined,
        citationProbe: diagnosticsSession.citationProbe ?? undefined,
        actionPlan: diagnosticsSession.actionPlan ?? undefined,
        freepostImpact: freepostImpact ?? undefined,
      }),
    onSuccess: (res) => {
      setBrief(res.brief);
    },
  });

  const handleCopyMarkdown = async () => {
    if (!brief) {
      return;
    }
    const ok = await copyTextToClipboard(brief.markdownReport);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownloadMd = () => {
    if (!brief) {
      return;
    }
    const slug = campaign.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    triggerTextDownload(
      brief.markdownReport,
      `${slug || "geo"}-executive-brief.md`,
      "text/markdown;charset=utf-8",
    );
  };

  return (
    <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
      <div className="no-print flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-primary-600 dark:text-primary-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {t("impact.briefTitle")}
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {t("impact.briefSubtitle")}
          </p>
          {attachedEvidenceLabels.length > 0 && (
            <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              {t("impact.briefSessionEvidenceNote", {
                items: attachedEvidenceLabels.join(" · "),
              })}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-100 p-0.5 dark:bg-slate-800">
            {(["en", "zh"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setLanguage(lang)}
                className={cn(
                  "rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors",
                  language === lang
                    ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400",
                )}
              >
                {lang === "en" ? "EN" : "中文"}
              </button>
            ))}
          </div>

          <button
            type="button"
            id="generate-executive-brief-btn"
            disabled={briefMutation.isPending}
            onClick={() => briefMutation.mutate()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
          >
            {briefMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {briefMutation.isPending ? t("impact.briefGenerating") : t("impact.briefGenerateBtn")}
          </button>
        </div>
      </div>

      {briefMutation.isError && (
        <div className="no-print flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {briefMutation.error instanceof ApiError
              ? briefMutation.error.message
              : "Failed to generate executive brief."}
          </span>
        </div>
      )}

      {!brief ? (
        <div className="no-print rounded-xl border border-dashed border-slate-300 bg-slate-50/50 px-5 py-8 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-950/40 dark:text-slate-400">
          {t("impact.briefEmptyHint")}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Action bar */}
          <div className="no-print flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied ? t("common.copied") : t("writer.exportCopyMd")}
            </button>

            <button
              type="button"
              onClick={handleDownloadMd}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              {t("impact.briefDownloadMd")}
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600"
            >
              <Printer className="h-3.5 w-3.5" />
              {t("impact.briefPrintPdf")}
            </button>
          </div>

          {/* 4-Question Highlights Grid */}
          <div className="no-print grid gap-3 md:grid-cols-2">
            {(
              [
                { title: t("impact.briefQ1"), items: brief.q1WhyCompetitorsWin },
                { title: t("impact.briefQ2"), items: brief.q2MissingVerifiableInfo },
                { title: t("impact.briefQ3"), items: brief.q3ActionPlanSummary },
                { title: t("impact.briefQ4"), items: brief.q4CommercialValueSummary },
              ] as const
            ).map((block) => (
              <div
                key={block.title}
                className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/50"
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  {block.title}
                </div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-600 dark:text-slate-300">
                  {block.items.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          {/* Full 1-Page Print-Ready Markdown Report via SafeMarkdown */}
          <div className="print-article-surface rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-950">
            <SafeMarkdown className="prose-sm">{brief.markdownReport}</SafeMarkdown>
          </div>
        </div>
      )}
    </div>
  );
}
