import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BookmarkPlus,
  Globe,
  KeyRound,
  Loader2,
  Minus,
  Play,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import type {
  CitationProbeReport,
  CitationSnapshot,
  GeoCampaign,
  QueryTransitionStatus,
  SnapshotComparison,
} from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { ApiError, api } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";

export interface CitationDeltaSectionProps {
  campaign: GeoCampaign;
  snapshots: CitationSnapshot[];
  comparison: SnapshotComparison | null;
  llmConfigured: boolean;
  sessionCitationProbe: CitationProbeReport | null;
  onOpenSettings: () => void;
}

function formatDateShort(iso: string): string {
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

function formatSigned(val: number, suffix = ""): string {
  const rounded = Math.round(val * 100) / 100;
  if (rounded > 0) {
    return `+${rounded}${suffix}`;
  }
  return `${rounded}${suffix}`;
}

export function CitationDeltaSection({
  campaign,
  snapshots,
  comparison,
  llmConfigured,
  sessionCitationProbe,
  onOpenSettings,
}: CitationDeltaSectionProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const suggestedLabel = snapshots.length === 0 ? "Baseline" : `Day ${snapshots.length * 14}`;
  const [label, setLabel] = useState(suggestedLabel);
  const [preferWebSearch, setPreferWebSearch] = useState(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const runSnapshotMutation = useMutation({
    mutationFn: () =>
      api.createCampaignSnapshot(campaign.id, {
        label: label.trim() || suggestedLabel,
        preferWebSearch,
      }),
    onSuccess: () => {
      setLabel(`Snapshot #${snapshots.length + 2}`);
      void queryClient.invalidateQueries({ queryKey: ["impact", "summary", campaign.id] });
      void queryClient.invalidateQueries({ queryKey: ["history"] });
    },
  });

  const saveSessionProbeMutation = useMutation({
    mutationFn: () => {
      if (!sessionCitationProbe) {
        throw new Error("No session probe available.");
      }
      return api.createCampaignSnapshot(campaign.id, {
        label: label.trim() || suggestedLabel,
        report: sessionCitationProbe,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["impact", "summary", campaign.id] });
    },
  });

  const deleteSnapshotMutation = useMutation({
    mutationFn: (snapshotId: string) => api.deleteCampaignSnapshot(campaign.id, snapshotId),
    onSuccess: () => {
      setConfirmDeleteId(null);
      void queryClient.invalidateQueries({ queryKey: ["impact", "summary", campaign.id] });
    },
  });

  const transitionBadge = (status: QueryTransitionStatus) => {
    switch (status) {
      case "new_mention":
        return {
          label: t("impact.statusNewMention"),
          cls: "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30",
        };
      case "improved":
        return {
          label: t("impact.statusImproved"),
          cls: "bg-teal-50 text-teal-700 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/30",
        };
      case "unchanged":
        return {
          label: t("impact.statusUnchanged"),
          cls: "bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700",
        };
      case "dropped":
        return {
          label: t("impact.statusDropped"),
          cls: "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30",
        };
    }
  };

  const canRunLive =
    llmConfigured &&
    campaign.trackedQueries.length > 0 &&
    campaign.competitors.length > 0 &&
    !runSnapshotMutation.isPending;

  return (
    <div className="no-print space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            {t("impact.snapshotsTitle")}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {t("impact.snapshotsSubtitle")}
          </p>
        </div>

        {/* Run New Snapshot Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t("impact.snapshotLabelPlaceholder")}
            className="w-40 rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
          />

          <button
            type="button"
            id="run-new-snapshot-btn"
            disabled={!canRunLive}
            onClick={() => runSnapshotMutation.mutate()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
          >
            {runSnapshotMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {runSnapshotMutation.isPending
              ? t("impact.runningSnapshot")
              : t("impact.runSnapshotBtn")}
          </button>

          {sessionCitationProbe && (
            <button
              type="button"
              disabled={saveSessionProbeMutation.isPending}
              onClick={() => saveSessionProbeMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-primary-200 bg-primary-50/70 px-3 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-100 disabled:opacity-50 dark:border-primary-500/30 dark:bg-primary-500/15 dark:text-primary-300"
            >
              {saveSessionProbeMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <BookmarkPlus className="h-3.5 w-3.5" />
              )}
              {saveSessionProbeMutation.isPending
                ? t("impact.savingSessionProbe")
                : t("impact.saveSessionProbeBtn")}
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <label className="inline-flex cursor-pointer items-center gap-2 text-slate-600 dark:text-slate-300">
          <input
            type="checkbox"
            checked={preferWebSearch}
            onChange={(e) => setPreferWebSearch(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
          />
          <span>{t("intelligence.probePreferWebSearch")}</span>
        </label>

        {!llmConfigured && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 hover:underline dark:text-amber-300"
          >
            <KeyRound className="h-3.5 w-3.5" />
            {t("impact.snapshotNeedLlm")}
          </button>
        )}
      </div>

      {(runSnapshotMutation.isError || saveSessionProbeMutation.isError) && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {runSnapshotMutation.error instanceof ApiError
              ? runSnapshotMutation.error.message
              : saveSessionProbeMutation.error instanceof ApiError
                ? saveSessionProbeMutation.error.message
                : "Snapshot action failed."}
          </span>
        </div>
      )}

      {/* Before -> After Delta Cards */}
      {comparison ? (
        <div className="space-y-4 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-900 dark:text-white">
              {t("impact.deltaTitle")}
            </span>
            <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] text-slate-600 ring-1 ring-slate-200/80 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
              {t("impact.deltaComparing", {
                baseline: comparison.baseline.label,
                latest: comparison.latest.label,
              })}
            </span>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {/* Mention Rate Delta */}
            <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {t("impact.deltaMentionRate")}
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-mono text-sm font-semibold text-slate-700 dark:text-slate-200">
                  {comparison.baseline.myMentionRate.toFixed(0)}% →{" "}
                  {comparison.latest.myMentionRate.toFixed(0)}%
                </span>
                <span
                  className={cn(
                    "inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 font-mono text-xs font-bold",
                    comparison.mentionRateDelta > 0
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                      : comparison.mentionRateDelta < 0
                        ? "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                        : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400",
                  )}
                >
                  {comparison.mentionRateDelta > 0 ? (
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  ) : comparison.mentionRateDelta < 0 ? (
                    <ArrowDownRight className="h-3.5 w-3.5" />
                  ) : (
                    <Minus className="h-3 w-3" />
                  )}
                  {formatSigned(comparison.mentionRateDelta, "%")}
                </span>
              </div>
            </div>

            {/* Avg Rank Delta (negative = improved because #1 beats #3!) */}
            <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {t("impact.deltaAvgRank")}
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-mono text-sm font-semibold text-slate-700 dark:text-slate-200">
                  {comparison.baseline.myAvgRank !== null
                    ? `#${comparison.baseline.myAvgRank.toFixed(1)}`
                    : "—"}{" "}
                  →{" "}
                  {comparison.latest.myAvgRank !== null
                    ? `#${comparison.latest.myAvgRank.toFixed(1)}`
                    : "—"}
                </span>
                {comparison.avgRankDelta !== null ? (
                  <span
                    className={cn(
                      "inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 text-[11px] font-bold",
                      comparison.avgRankDelta < 0
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                        : comparison.avgRankDelta > 0
                          ? "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                          : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400",
                    )}
                  >
                    {comparison.avgRankDelta < 0
                      ? t("impact.deltaRankImproved", {
                          delta: Math.abs(comparison.avgRankDelta).toFixed(1),
                        })
                      : comparison.avgRankDelta > 0
                        ? t("impact.deltaRankDeclined", {
                            delta: Math.abs(comparison.avgRankDelta).toFixed(1),
                          })
                        : t("impact.deltaRankUnchanged")}
                  </span>
                ) : (
                  <span className="font-mono text-xs text-slate-400">—</span>
                )}
              </div>
            </div>

            {/* Cited URLs Delta */}
            <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {t("impact.deltaCitedUrls")}
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-mono text-sm font-semibold text-slate-700 dark:text-slate-200">
                  {comparison.baseline.citedUrlCount} → {comparison.latest.citedUrlCount}
                </span>
                <span
                  className={cn(
                    "inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 font-mono text-xs font-bold",
                    comparison.citedUrlDelta > 0
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                      : comparison.citedUrlDelta < 0
                        ? "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                        : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400",
                  )}
                >
                  {formatSigned(comparison.citedUrlDelta)}
                </span>
              </div>
            </div>
          </div>

          {/* Per-Query Transitions */}
          {comparison.queryTransitions.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                    <th className="px-3.5 py-2 font-semibold">{t("impact.transQuery")}</th>
                    <th className="px-3.5 py-2 font-semibold">{t("impact.transBefore")}</th>
                    <th className="px-3.5 py-2 font-semibold">{t("impact.transAfter")}</th>
                    <th className="px-3.5 py-2 font-semibold">{t("impact.transStatus")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {comparison.queryTransitions.map((qt) => {
                    const badge = transitionBadge(qt.status);
                    return (
                      <tr key={qt.query}>
                        <td className="px-3.5 py-2 text-slate-800 dark:text-slate-200">
                          {qt.query}
                        </td>
                        <td className="px-3.5 py-2 font-mono text-slate-500">
                          {qt.beforeRank !== null ? `#${qt.beforeRank}` : "—"}
                        </td>
                        <td className="px-3.5 py-2 font-mono font-semibold text-slate-900 dark:text-white">
                          {qt.afterRank !== null ? `#${qt.afterRank}` : "—"}
                        </td>
                        <td className="px-3.5 py-2">
                          <span
                            className={cn(
                              "inline-flex rounded-md px-2 py-0.5 text-[10px] font-semibold ring-1",
                              badge.cls,
                            )}
                          >
                            {badge.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : snapshots.length === 1 && snapshots[0] ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 px-4 py-3 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-950/40 dark:text-slate-300">
          {t("impact.snapshotsNeedTwoHint", { label: snapshots[0].label })}
        </div>
      ) : null}

      {/* Snapshots Timeline */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          {t("impact.snapshotsHistoryTitle", { count: snapshots.length })}
        </div>

        {snapshots.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 px-5 py-8 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
            {t("impact.snapshotsEmptyHint")}
          </div>
        ) : (
          <div className="space-y-2">
            {snapshots.map((snap) => {
              const confirming = confirmDeleteId === snap.id;
              return (
                <div
                  key={snap.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/40 px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/40"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {snap.label}
                    </span>
                    {snap.probeMode === "web_search" ? (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                        <Globe className="h-3 w-3" />
                        Web Search
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                        <AlertTriangle className="h-3 w-3" />
                        Knowledge Only
                      </span>
                    )}
                    <span className="text-[11px] text-slate-400">
                      {formatDateShort(snap.createdAt)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      {snap.myMentionRate.toFixed(0)}% ({snap.myMentionCount}/{snap.totalQueries})
                    </span>
                    <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      Rank: {snap.myAvgRank !== null ? `#${snap.myAvgRank.toFixed(1)}` : "—"}
                    </span>
                    <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      {snap.citedUrlCount} URLs
                    </span>

                    {confirming ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={deleteSnapshotMutation.isPending}
                          onClick={() => deleteSnapshotMutation.mutate(snap.id)}
                          className="rounded-lg bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                        >
                          {t("common.confirmDelete")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-lg border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-500 dark:border-slate-700"
                        >
                          {t("common.cancel")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={t("common.delete")}
                        onClick={() => setConfirmDeleteId(snap.id)}
                        className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
