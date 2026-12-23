import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Calculator,
  CheckCircle2,
  Info,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import type {
  CommercialValueSummary,
  FreepostImpactSummary,
  GeoCampaign,
  ImpactMetricRecord,
} from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { ApiError, api } from "../../lib/api.js";

export interface CommercialValueSectionProps {
  campaign: GeoCampaign;
  commercialValue: CommercialValueSummary;
  metrics: ImpactMetricRecord[];
  syncedFreepostImpact: FreepostImpactSummary | null;
}

function formatUsd(val: number): string {
  return `$${val.toLocaleString("en-US", {
    minimumFractionDigits: val % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysAgoIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

function parseNonNegInt(raw: string): number {
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function parseNonNegFloat(raw: string): number {
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function CommercialValueSection({
  campaign,
  commercialValue,
  metrics,
  syncedFreepostImpact,
}: CommercialValueSectionProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const [showLogForm, setShowLogForm] = useState(false);
  const [periodStart, setPeriodStart] = useState(() => daysAgoIso(30));
  const [periodEnd, setPeriodEnd] = useState(() => todayIso());
  const [aiReferralVisits, setAiReferralVisits] = useState("0");
  const [socialReferralVisits, setSocialReferralVisits] = useState("0");
  const [signups, setSignups] = useState("0");
  const [paidConversions, setPaidConversions] = useState("0");
  const [actualRevenueUsd, setActualRevenueUsd] = useState("0");
  const [campaignCostUsd, setCampaignCostUsd] = useState("0");
  const [avgCustomerValueUsd, setAvgCustomerValueUsd] = useState(
    campaign.defaultAcvUsd != null ? String(campaign.defaultAcvUsd) : "",
  );
  const [leadToPaidPercent, setLeadToPaidPercent] = useState("");
  const [notes, setNotes] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const recordMetricMutation = useMutation({
    mutationFn: () => {
      const parsedAcv =
        avgCustomerValueUsd.trim().length > 0 ? Number.parseFloat(avgCustomerValueUsd) : null;
      const parsedRatePct =
        leadToPaidPercent.trim().length > 0 ? Number.parseFloat(leadToPaidPercent) : null;
      const estimatedLeadToPaidRate =
        parsedRatePct !== null && Number.isFinite(parsedRatePct)
          ? Math.max(0, Math.min(1, parsedRatePct / 100))
          : null;

      return api.recordCampaignMetric(campaign.id, {
        periodStart,
        periodEnd,
        aiReferralVisits: parseNonNegInt(aiReferralVisits),
        socialReferralVisits: parseNonNegInt(socialReferralVisits),
        signups: parseNonNegInt(signups),
        paidConversions: parseNonNegInt(paidConversions),
        actualRevenueUsd: parseNonNegFloat(actualRevenueUsd),
        campaignCostUsd: parseNonNegFloat(campaignCostUsd),
        avgCustomerValueUsd:
          parsedAcv !== null && Number.isFinite(parsedAcv) && parsedAcv >= 0 ? parsedAcv : null,
        estimatedLeadToPaidRate,
        notes: notes.trim() || null,
      });
    },
    onSuccess: () => {
      setShowLogForm(false);
      setAiReferralVisits("0");
      setSocialReferralVisits("0");
      setSignups("0");
      setPaidConversions("0");
      setActualRevenueUsd("0");
      setCampaignCostUsd("0");
      setNotes("");
      void queryClient.invalidateQueries({ queryKey: ["impact", "summary", campaign.id] });
    },
  });

  const deleteMetricMutation = useMutation({
    mutationFn: (metricId: string) => api.deleteCampaignMetric(campaign.id, metricId),
    onSuccess: () => {
      setConfirmDeleteId(null);
      void queryClient.invalidateQueries({ queryKey: ["impact", "summary", campaign.id] });
    },
  });

  const actuals = commercialValue.measuredActuals;
  const estimated = commercialValue.estimatedPipeline;

  const hasFreepostNumbers = Boolean(
    syncedFreepostImpact?.connected &&
      (syncedFreepostImpact.analyticsAvailable || syncedFreepostImpact.commentsAvailable),
  );
  const displayedFreepostViews = hasFreepostNumbers
    ? (syncedFreepostImpact?.totalViews ?? actuals.freepostViews)
    : 0;
  const displayedFreepostLeads = hasFreepostNumbers
    ? (syncedFreepostImpact?.buyingLeadsCount ?? actuals.freepostBuyingLeads)
    : 0;

  return (
    <div className="no-print space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
          {t("impact.valueTitle")}
        </h2>
        <button
          type="button"
          id="toggle-log-metrics-btn"
          onClick={() => setShowLogForm((prev) => !prev)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 dark:bg-primary-600 dark:hover:bg-primary-700"
        >
          <Plus className="h-3.5 w-3.5" />
          {t("impact.logMetricsBtn")}
        </button>
      </div>

      {/* Side-by-Side STRICT Separation: Measured Actuals (SOLID) vs Estimated Pipeline (DASHED) */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* LEFT CARD: MEASURED ACTUALS (SOLID BORDER) */}
        <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {t("impact.actualsTitle")}
                </h3>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {t("impact.actualsDesc")}
              </p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30">
              <CheckCircle2 className="h-3 w-3" />
              {t("impact.actualsBadge")}
            </span>
          </div>

          {/* Primary Financial Row */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {t("impact.actualRevenue")}
              </div>
              <div className="mt-1 font-mono text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                {formatUsd(actuals.actualRevenueUsd)}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {t("impact.campaignCost")}
              </div>
              <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                {formatUsd(actuals.totalCostUsd)}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {t("impact.netRoi")}
              </div>
              <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                {actuals.netRoiPercent !== null
                  ? `${actuals.netRoiPercent >= 0 ? "+" : ""}${actuals.netRoiPercent.toFixed(1)}%`
                  : "—"}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {t("impact.cac")}
              </div>
              <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                {actuals.cacUsd !== null ? formatUsd(actuals.cacUsd) : "—"}
              </div>
            </div>
          </div>

          {/* Funnel & Referral Counters */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-xl border border-slate-100 p-2.5 dark:border-slate-800">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {t("impact.aiReferralVisits")}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-white">
                {actuals.totalAiReferralVisits.toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl border border-slate-100 p-2.5 dark:border-slate-800">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {t("impact.socialReferralVisits")}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-white">
                {actuals.totalSocialReferralVisits.toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl border border-slate-100 p-2.5 dark:border-slate-800">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {t("impact.signups")}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-white">
                {actuals.totalSignups.toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl border border-slate-100 p-2.5 dark:border-slate-800">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {t("impact.paidConversions")}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-white">
                {actuals.totalPaidConversions.toLocaleString()}
              </div>
            </div>
            <div className="rounded-xl border border-slate-100 p-2.5 dark:border-slate-800">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {t("impact.citationLift")}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-white">
                {actuals.citationLiftPercent !== null
                  ? `${actuals.citationLiftPercent >= 0 ? "+" : ""}${actuals.citationLiftPercent.toFixed(1)}%`
                  : "—"}
              </div>
            </div>
          </div>

          {hasFreepostNumbers && (
            <div className="grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-3 dark:border-slate-800">
              <div className="rounded-xl bg-primary-50/60 px-3 py-2 dark:bg-primary-500/10">
                <div className="text-[10px] font-medium text-primary-700 dark:text-primary-300">
                  {t("impact.freepostViews")}
                </div>
                <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-white">
                  {displayedFreepostViews.toLocaleString()}
                </div>
              </div>
              <div className="rounded-xl bg-primary-50/60 px-3 py-2 dark:bg-primary-500/10">
                <div className="text-[10px] font-medium text-primary-700 dark:text-primary-300">
                  {t("impact.freepostLeads")}
                </div>
                <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-white">
                  {displayedFreepostLeads.toLocaleString()}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT CARD: ESTIMATED PIPELINE (DASHED BORDER — STRICT MODEL SEPARATION) */}
        <div className="flex flex-col justify-between space-y-4 rounded-2xl border-2 border-dashed border-amber-300/90 bg-amber-50/25 p-5 dark:border-amber-500/40 dark:bg-amber-500/5 lg:col-span-5">
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-amber-200/70 pb-3 dark:border-amber-500/20">
              <div>
                <div className="flex items-center gap-2">
                  <Calculator className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {t("impact.estimatedTitle")}
                  </h3>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                  {t("impact.estimatedDesc")}
                </p>
              </div>
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                {t("impact.estimatedBadge")}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-dashed border-amber-300/80 bg-white/80 p-3 dark:border-amber-500/30 dark:bg-slate-900/70">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {t("impact.estimatedPipeline")}
                </div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-amber-800 dark:text-amber-300">
                  {estimated.estimatedPipelineUsd !== null
                    ? formatUsd(estimated.estimatedPipelineUsd)
                    : t("impact.notEnoughInputs")}
                </div>
              </div>

              <div className="rounded-xl border border-dashed border-amber-300/80 bg-white/80 p-3 dark:border-amber-500/30 dark:bg-slate-900/70">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {t("impact.equivalentPaidMedia")}
                </div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-amber-800 dark:text-amber-300">
                  {estimated.equivalentPaidMediaValueUsd !== null
                    ? formatUsd(estimated.equivalentPaidMediaValueUsd)
                    : "—"}
                </div>
              </div>
            </div>

            {/* Confidence Note */}
            <div className="flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50/80 p-3 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>{estimated.confidenceNote}</span>
            </div>

            {/* Transparent Assumptions */}
            {estimated.assumptions.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                  {t("impact.assumptionsTitle")}
                </div>
                <ul className="list-disc space-y-1 pl-4 text-xs text-slate-600 dark:text-slate-300">
                  {estimated.assumptions.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Inline Log Period Metrics Form */}
      {showLogForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            recordMetricMutation.mutate();
          }}
          className="space-y-4 rounded-2xl border border-primary-200 bg-white p-5 shadow-xs dark:border-primary-500/30 dark:bg-slate-900"
        >
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            {t("impact.logMetricsTitle")}
          </h3>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label
                htmlFor="metric-start"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("impact.periodStart")}
              </label>
              <input
                id="metric-start"
                type="date"
                value={periodStart}
                onChange={(e) => setPeriodStart(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="metric-end"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("impact.periodEnd")}
              </label>
              <input
                id="metric-end"
                type="date"
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="metric-ai-visits"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("impact.aiReferralVisits")}
              </label>
              <input
                id="metric-ai-visits"
                type="number"
                min={0}
                value={aiReferralVisits}
                onChange={(e) => setAiReferralVisits(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="metric-social-visits"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("impact.socialReferralVisits")}
              </label>
              <input
                id="metric-social-visits"
                type="number"
                min={0}
                value={socialReferralVisits}
                onChange={(e) => setSocialReferralVisits(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="metric-signups"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("impact.signups")}
              </label>
              <input
                id="metric-signups"
                type="number"
                min={0}
                value={signups}
                onChange={(e) => setSignups(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="metric-paid"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("impact.paidConversions")}
              </label>
              <input
                id="metric-paid"
                type="number"
                min={0}
                value={paidConversions}
                onChange={(e) => setPaidConversions(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="metric-revenue"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("impact.actualRevenue")} (USD)
              </label>
              <input
                id="metric-revenue"
                type="number"
                min={0}
                step="any"
                value={actualRevenueUsd}
                onChange={(e) => setActualRevenueUsd(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="metric-cost"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("impact.campaignCost")} (USD)
              </label>
              <input
                id="metric-cost"
                type="number"
                min={0}
                step="any"
                value={campaignCostUsd}
                onChange={(e) => setCampaignCostUsd(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="metric-acv"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("impact.avgCustomerValue")}
              </label>
              <input
                id="metric-acv"
                type="number"
                min={0}
                step="any"
                value={avgCustomerValueUsd}
                onChange={(e) => setAvgCustomerValueUsd(e.target.value)}
                placeholder="1200"
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="metric-lead-rate"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("impact.leadToPaidPercent")}
              </label>
              <input
                id="metric-lead-rate"
                type="number"
                min={0}
                max={100}
                step="0.5"
                value={leadToPaidPercent}
                onChange={(e) => setLeadToPaidPercent(e.target.value)}
                placeholder="10"
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="metric-notes"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("impact.notesLabel")}
              </label>
              <input
                id="metric-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t("impact.notesPlaceholder")}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>
          </div>

          {recordMetricMutation.isError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {recordMetricMutation.error instanceof ApiError
                  ? recordMetricMutation.error.message
                  : "Failed to record metrics."}
              </span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowLogForm(false)}
              className="rounded-xl border border-slate-200 px-3.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={recordMetricMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
            >
              {recordMetricMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t("impact.recordMetricBtn")}
            </button>
          </div>
        </form>
      )}

      {/* Historical Metric Periods Table */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 text-xs font-semibold text-slate-800 dark:text-slate-200">
          {t("impact.metricsHistoryTitle", { count: metrics.length })}
        </div>

        {metrics.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
            {t("impact.metricsEmptyHint")}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                  <th className="px-3 py-2 font-semibold">Period</th>
                  <th className="px-3 py-2 font-semibold">{t("impact.aiReferralVisits")}</th>
                  <th className="px-3 py-2 font-semibold">{t("impact.socialReferralVisits")}</th>
                  <th className="px-3 py-2 font-semibold">{t("impact.signups")}</th>
                  <th className="px-3 py-2 font-semibold">{t("impact.paidConversions")}</th>
                  <th className="px-3 py-2 font-semibold">{t("impact.actualRevenue")}</th>
                  <th className="px-3 py-2 font-semibold">{t("impact.campaignCost")}</th>
                  <th className="px-3 py-2 font-semibold">{t("impact.notesLabel")}</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {metrics.map((m) => {
                  const confirming = confirmDeleteId === m.id;
                  return (
                    <tr key={m.id}>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                        {m.periodStart} → {m.periodEnd}
                      </td>
                      <td className="px-3 py-2 font-mono">{m.aiReferralVisits.toLocaleString()}</td>
                      <td className="px-3 py-2 font-mono">
                        {m.socialReferralVisits.toLocaleString()}
                      </td>
                      <td className="px-3 py-2 font-mono">{m.signups.toLocaleString()}</td>
                      <td className="px-3 py-2 font-mono">{m.paidConversions.toLocaleString()}</td>
                      <td className="px-3 py-2 font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                        {formatUsd(m.actualRevenueUsd)}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-300">
                        {formatUsd(m.campaignCostUsd)}
                      </td>
                      <td className="max-w-[200px] truncate px-3 py-2 text-slate-500 dark:text-slate-400">
                        {m.notes || "—"}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {confirming ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deleteMetricMutation.isPending}
                              onClick={() => deleteMetricMutation.mutate(m.id)}
                              className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              {t("common.confirmDelete")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-500 dark:border-slate-700"
                            >
                              {t("common.cancel")}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={t("common.delete")}
                            onClick={() => setConfirmDeleteId(m.id)}
                            className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
