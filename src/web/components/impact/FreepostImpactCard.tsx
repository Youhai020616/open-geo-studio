import { useMutation } from "@tanstack/react-query";
import {
  AlertCircle,
  ExternalLink,
  Eye,
  Heart,
  Info,
  Loader2,
  MessageSquare,
  RefreshCw,
  Share2,
  UserCheck,
} from "lucide-react";
import { useState } from "react";
import type { CommercialValueSummary, FreepostImpactSummary } from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { ApiError, api, type FreepostImpactPeriod } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";
import { safeUrlTransform } from "../../lib/markdown.js";

export interface FreepostImpactCardProps {
  campaignId: string;
  freepostImpact: FreepostImpactSummary | null;
  onSynced: (summary: FreepostImpactSummary, commercialValue?: CommercialValueSummary) => void;
}

const FREEPOST_PRICING_URL =
  "https://freepost.io/pricing?utm_source=open_geo_studio_app&utm_medium=impact_panel&utm_campaign=open-geo-studio";

function formatSyncTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function FreepostImpactCard({
  campaignId,
  freepostImpact,
  onSynced,
}: FreepostImpactCardProps) {
  const { t } = useI18n();
  const [period, setPeriod] = useState<FreepostImpactPeriod>("30d");

  // Explicit on-demand mutation ONLY — NEVER called automatically on mount!
  const syncMutation = useMutation({
    mutationFn: () => api.syncCampaignFreepost(campaignId, { period }),
    onSuccess: (res) => {
      onSynced(res.freepostImpact, res.commercialValue);
    },
  });

  const hasMetrics = Boolean(
    freepostImpact?.connected &&
      (freepostImpact.analyticsAvailable || freepostImpact.commentsAvailable),
  );

  return (
    <div className="no-print space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {t("impact.freepostTitle")}
            </h2>
            {freepostImpact?.plan && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {freepostImpact.plan}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {t("impact.freepostSubtitle")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-100 p-0.5 dark:bg-slate-800">
            {(
              [
                { id: "7d", label: t("impact.freepostPeriod7d") },
                { id: "30d", label: t("impact.freepostPeriod30d") },
                { id: "90d", label: t("impact.freepostPeriod90d") },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className={cn(
                  "rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors",
                  period === opt.id
                    ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            id="sync-freepost-impact-btn"
            disabled={syncMutation.isPending}
            onClick={() => syncMutation.mutate()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
          >
            {syncMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            {syncMutation.isPending ? t("impact.freepostSyncing") : t("impact.freepostSyncBtn")}
          </button>
        </div>
      </div>

      {syncMutation.isError && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {syncMutation.error instanceof ApiError
              ? syncMutation.error.message
              : "Freepost sync failed."}
          </span>
        </div>
      )}

      {!freepostImpact ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/50 px-5 py-7 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-950/40 dark:text-slate-400">
          {t("impact.freepostNotSynced")}
        </div>
      ) : (
        <div className="space-y-4">
          {hasMetrics && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <Eye className="h-3.5 w-3.5" />
                    {t("impact.freepostViewsLabel")}
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-white">
                    {freepostImpact.totalViews.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <Heart className="h-3.5 w-3.5" />
                    {t("impact.freepostLikesLabel")}
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-white">
                    {freepostImpact.totalLikes.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <MessageSquare className="h-3.5 w-3.5" />
                    {t("impact.freepostCommentsLabel")}
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-white">
                    {freepostImpact.totalComments.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <Share2 className="h-3.5 w-3.5" />
                    {t("impact.freepostSharesLabel")}
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-white">
                    {freepostImpact.totalShares.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl bg-emerald-50/70 p-3 ring-1 ring-emerald-200/80 dark:bg-emerald-500/15 dark:ring-emerald-500/30">
                  <div className="flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                    <UserCheck className="h-3.5 w-3.5" />
                    {t("impact.freepostLeadsLabel")}
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-emerald-800 dark:text-emerald-200">
                    {freepostImpact.buyingLeadsCount.toLocaleString()}
                  </div>
                </div>
              </div>

              {/* Sample Buying Leads */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {t("impact.freepostSampleLeadsTitle")}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {t("impact.freepostSyncedAt", {
                      time: formatSyncTime(freepostImpact.syncedAt),
                    })}
                  </span>
                </div>

                {freepostImpact.sampleBuyingLeads.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t("impact.freepostNoLeads")}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {freepostImpact.sampleBuyingLeads.map((lead) => {
                      const safePostUrl = lead.postUrl ? safeUrlTransform(lead.postUrl) : "";
                      return (
                        <div
                          key={`${lead.platform}:${lead.author ?? ""}:${lead.excerpt.slice(0, 32)}`}
                          className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/50"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded bg-primary-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                                {lead.platform}
                              </span>
                              {lead.author && (
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  {lead.author}
                                </span>
                              )}
                              {lead.postTitle && (
                                <span className="truncate text-[11px] text-slate-500">
                                  · {lead.postTitle}
                                </span>
                              )}
                            </div>
                            <p className="text-slate-700 dark:text-slate-200">“{lead.excerpt}”</p>
                          </div>

                          {safePostUrl && (
                            <a
                              href={safePostUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary-600 hover:underline dark:text-primary-400"
                            >
                              {t("impact.freepostViewPost")}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {/* Calm upgrade / setup note when not connected or on Free/Starter tier */}
          {freepostImpact.upgradeHint && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3 text-xs text-slate-700 dark:border-slate-700/80 dark:bg-slate-800/60 dark:text-slate-200">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary-600 dark:text-primary-400" />
                <span>{freepostImpact.upgradeHint}</span>
              </div>
              <a
                href={FREEPOST_PRICING_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                {t("impact.freepostUpgradeBtn")}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
