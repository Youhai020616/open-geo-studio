import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FilePlus2,
  Globe,
  ListChecks,
  Loader2,
  Megaphone,
  Sparkles,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import {
  type ActionPlanTask,
  type ActionTaskPriority,
  type CitationProbeReport,
  type CompetitorDiffReport,
  type ContentLanguage,
  type GeoActionPlan,
  getPlatformRule,
  type NonSocialVenue,
  type NonSocialVenueType,
  type PlatformId,
  type RecommendedChannel,
  type VerifiableFactAudit,
} from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { ApiError, api, copyTextToClipboard } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";
import { isExternalHttpUrl, safeUrlTransform } from "../../lib/markdown.js";

export interface ActionPlanDraftHandoff {
  topic?: string;
  specialRequirements?: string;
  targetPlatforms?: PlatformId[];
  initialStep?: 1 | 3;
  sourceTitle?: string;
}

export interface ActionPlanSectionProps {
  myUrl: string;
  onMyUrlChange: (url: string) => void;
  myBrandName: string;
  onMyBrandNameChange: (name: string) => void;
  factAudit: VerifiableFactAudit | null;
  competitorDiff: CompetitorDiffReport | null;
  citationProbe: CitationProbeReport | null;
  actionPlan: GeoActionPlan | null;
  onActionPlanComplete: (plan: GeoActionPlan) => void;
  onDraftInWriter: (prefill: ActionPlanDraftHandoff) => void;
}

function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function priorityBadgeClass(priority: ActionTaskPriority): string {
  switch (priority) {
    case "P0":
      return "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30";
    case "P1":
      return "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30";
    case "P2":
      return "bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700";
  }
}

function venueTypeBadgeClass(venueType: NonSocialVenueType): string {
  switch (venueType) {
    case "github":
      return "bg-slate-100 text-slate-800 ring-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700";
    case "review_comparison":
      return "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30";
    case "media_blog":
      return "bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-500/30";
    case "other":
      return "bg-primary-50 text-primary-700 ring-primary-200 dark:bg-primary-500/15 dark:text-primary-300 dark:ring-primary-500/30";
  }
}

function venueTypeKey(
  venueType: NonSocialVenueType,
):
  | "intelligence.src_github"
  | "intelligence.src_review_comparison"
  | "intelligence.src_media_blog"
  | "intelligence.src_other" {
  switch (venueType) {
    case "github":
      return "intelligence.src_github";
    case "review_comparison":
      return "intelligence.src_review_comparison";
    case "media_blog":
      return "intelligence.src_media_blog";
    case "other":
      return "intelligence.src_other";
  }
}

export function ActionPlanSection({
  myUrl,
  onMyUrlChange,
  myBrandName,
  onMyBrandNameChange,
  factAudit,
  competitorDiff,
  citationProbe,
  actionPlan,
  onActionPlanComplete,
  onDraftInWriter,
}: ActionPlanSectionProps) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();

  const [language, setLanguage] = useState<ContentLanguage>(locale);
  const [activeBucket, setActiveBucket] = useState<"modify" | "create" | "offsite">("modify");
  const [copiedTaskId, setCopiedTaskId] = useState<string | null>(null);

  const planMutation = useMutation({
    mutationFn: () => {
      const normalized = normalizeUrlInput(myUrl);
      onMyUrlChange(normalized);
      return api.generateActionPlan({
        myUrl: normalized,
        myBrandName: myBrandName.trim(),
        language,
        factAudit: factAudit ?? undefined,
        competitorDiff: competitorDiff ?? undefined,
        citationProbe: citationProbe ?? undefined,
      });
    },
    onSuccess: (res) => {
      onActionPlanComplete(res.plan);
      void queryClient.invalidateQueries({ queryKey: ["history"] });
    },
  });

  const canBuild =
    myUrl.trim().length > 0 && myBrandName.trim().length > 0 && !planMutation.isPending;

  const handleCopySnippet = async (taskId: string, snippet: string) => {
    const ok = await copyTextToClipboard(snippet);
    if (ok) {
      setCopiedTaskId(taskId);
      window.setTimeout(() => setCopiedTaskId(null), 1800);
    }
  };

  const formatPlatformLabel = (platform: PlatformId): string => {
    const rule = getPlatformRule(platform);
    return locale === "zh" ? rule.zhName : rule.name;
  };

  const evidenceBadges = [
    {
      id: "facts",
      label: t("intelligence.planEvidenceFacts"),
      ready: factAudit !== null,
      detail: factAudit ? `${Math.round(factAudit.overallScore)}/100` : undefined,
    },
    {
      id: "diff",
      label: t("intelligence.planEvidenceDiff"),
      ready: competitorDiff !== null,
      detail: competitorDiff ? `${competitorDiff.advantages.length} gaps` : undefined,
    },
    {
      id: "probe",
      label: t("intelligence.planEvidenceProbe"),
      ready: citationProbe !== null,
      detail: citationProbe ? `${citationProbe.myMentionRate.toFixed(0)}% SOV` : undefined,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Control Card */}
      <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {t("intelligence.planTitle")}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t("intelligence.planSubtitle")}
            </p>
          </div>

          <div className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
            {(["en", "zh"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setLanguage(lang)}
                className={cn(
                  "rounded-lg px-3 py-1 text-xs font-semibold transition-colors",
                  language === lang
                    ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400",
                )}
              >
                {lang === "en" ? "English" : "中文"}
              </button>
            ))}
          </div>
        </div>

        {/* Direct Website URL & Brand Name Inputs (synced across Steps 1/2/3) */}
        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-7">
            <label
              htmlFor="plan-url-input"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              {t("intelligence.factsUrlLabel")}
            </label>
            <input
              id="plan-url-input"
              type="text"
              value={myUrl}
              onChange={(e) => onMyUrlChange(e.target.value)}
              placeholder={t("intelligence.factsUrlPlaceholder")}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
            />
          </div>

          <div className="md:col-span-5">
            <label
              htmlFor="plan-brand-input"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              {t("intelligence.factsBrandLabel")}
            </label>
            <input
              id="plan-brand-input"
              type="text"
              value={myBrandName}
              onChange={(e) => onMyBrandNameChange(e.target.value)}
              placeholder={t("intelligence.factsBrandPlaceholder")}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
            />
          </div>
        </div>

        {/* Evidence Readiness Pills */}
        <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/50">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            {t("intelligence.planEvidenceBar")}
          </div>
          <div className="flex flex-wrap gap-2">
            {evidenceBadges.map((item) => (
              <span
                key={item.id}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium ring-1",
                  item.ready
                    ? "bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30"
                    : "bg-white text-slate-500 ring-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-700",
                )}
              >
                <CheckCircle2
                  className={cn(
                    "h-3.5 w-3.5",
                    item.ready ? "text-emerald-500" : "text-slate-300 dark:text-slate-600",
                  )}
                />
                <span>{item.label}</span>
                <span className="font-mono text-[10px] opacity-80">
                  {item.ready
                    ? (item.detail ?? t("intelligence.planEvidenceIncluded"))
                    : t("intelligence.planEvidenceNotRun")}
                </span>
              </span>
            ))}
          </div>
        </div>

        {(!myUrl.trim() || !myBrandName.trim()) && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {t("intelligence.planNeedUrlBrand")}
          </p>
        )}

        {planMutation.isError && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {planMutation.error instanceof ApiError
                ? planMutation.error.message
                : "Failed to build action plan."}
            </span>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            id="build-action-plan-btn"
            disabled={!canBuild}
            onClick={() => planMutation.mutate()}
            className="inline-flex items-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
          >
            {planMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ListChecks className="h-3.5 w-3.5" />
            )}
            {planMutation.isPending
              ? t("intelligence.planBuilding")
              : t("intelligence.planBuildBtn")}
          </button>
        </div>
      </div>

      {/* Results */}
      {!actionPlan ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-12 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400">
          {t("intelligence.planEmptyHint")}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Executive Summary + Next Best Action */}
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {actionPlan.myBrandName} · {actionPlan.myUrl}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                {actionPlan.executiveSummary}
              </p>
            </div>

            <div className="flex flex-col justify-between rounded-2xl border border-primary-200/90 bg-primary-50/70 p-5 shadow-xs dark:border-primary-500/30 dark:bg-primary-500/15 lg:col-span-5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-primary-800 dark:text-primary-200">
                <Sparkles className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                {t("intelligence.planNextBestAction")}
              </div>
              <p className="mt-2 text-xs font-medium leading-relaxed text-slate-900 dark:text-white">
                {actionPlan.nextBestAction}
              </p>
            </div>
          </div>

          {/* 3 Prioritized Panels Selector */}
          <div className="grid grid-cols-1 gap-2 rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-3">
            <button
              type="button"
              id="plan-bucket-modify"
              onClick={() => setActiveBucket("modify")}
              className={cn(
                "flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all",
                activeBucket === "modify"
                  ? "bg-slate-900 text-white shadow-xs dark:bg-primary-600"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800",
              )}
            >
              <Wrench className="h-3.5 w-3.5" />
              <span>{t("intelligence.planTabModify")}</span>
              <span className="rounded-full bg-white/20 px-1.5 py-0.2 font-mono text-[10px]">
                {actionPlan.modifySiteTasks.length}
              </span>
            </button>

            <button
              type="button"
              id="plan-bucket-create"
              onClick={() => setActiveBucket("create")}
              className={cn(
                "flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all",
                activeBucket === "create"
                  ? "bg-slate-900 text-white shadow-xs dark:bg-primary-600"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800",
              )}
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              <span>{t("intelligence.planTabCreate")}</span>
              <span className="rounded-full bg-white/20 px-1.5 py-0.2 font-mono text-[10px]">
                {actionPlan.createContentTasks.length}
              </span>
            </button>

            <button
              type="button"
              id="plan-bucket-offsite"
              onClick={() => setActiveBucket("offsite")}
              className={cn(
                "flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all",
                activeBucket === "offsite"
                  ? "bg-slate-900 text-white shadow-xs dark:bg-primary-600"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800",
              )}
            >
              <Megaphone className="h-3.5 w-3.5" />
              <span>{t("intelligence.planTabOffsite")}</span>
              <span className="rounded-full bg-white/20 px-1.5 py-0.2 font-mono text-[10px]">
                {actionPlan.offsiteChannels.length + (actionPlan.nonSocialVenues?.length ?? 0)}
              </span>
            </button>
          </div>

          {/* Panel 1: Modify Existing Site */}
          {activeBucket === "modify" && (
            <div className="space-y-3">
              {actionPlan.modifySiteTasks.map((task: ActionPlanTask) => (
                <div
                  key={task.id}
                  className="space-y-3 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            "rounded-md px-2 py-0.5 font-mono text-[11px] font-bold ring-1",
                            priorityBadgeClass(task.priority),
                          )}
                        >
                          {task.priority}
                        </span>
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                          {task.title}
                        </h4>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {t("intelligence.planTargetLabel")}: {task.targetPathOrPlatform}
                      </div>
                    </div>

                    {task.draftPrefill?.snippet && (
                      <button
                        type="button"
                        onClick={() => handleCopySnippet(task.id, task.draftPrefill?.snippet ?? "")}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        {copiedTaskId === task.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedTaskId === task.id
                          ? t("common.copied")
                          : t("intelligence.planCopySnippet")}
                      </button>
                    )}
                  </div>

                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {task.rationale}
                  </p>

                  {task.evidenceBasis.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-semibold uppercase text-slate-400">
                        {t("intelligence.planEvidenceBasis")}:
                      </span>
                      {task.evidenceBasis.map((ev) => (
                        <span
                          key={ev}
                          className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        >
                          {ev}
                        </span>
                      ))}
                    </div>
                  )}

                  {task.draftPrefill?.snippet && (
                    <pre className="max-h-56 overflow-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-slate-100">
                      {task.draftPrefill.snippet}
                    </pre>
                  )}

                  <div className="border-t border-slate-100 pt-2.5 text-xs text-emerald-700 dark:border-slate-800 dark:text-emerald-300">
                    <span className="font-semibold">{t("intelligence.planExpectedImpact")}: </span>
                    {task.expectedImpact}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Panel 2: Create New Pillar Content */}
          {activeBucket === "create" && (
            <div className="grid gap-4 md:grid-cols-2">
              {actionPlan.createContentTasks.map((task: ActionPlanTask) => (
                <div
                  key={task.id}
                  className="flex flex-col justify-between space-y-3 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={cn(
                          "rounded-md px-2 py-0.5 font-mono text-[11px] font-bold ring-1",
                          priorityBadgeClass(task.priority),
                        )}
                      >
                        {task.priority}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {task.targetPathOrPlatform}
                      </span>
                    </div>

                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {task.title}
                    </h4>
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {task.rationale}
                    </p>

                    {task.evidenceBasis.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {task.evidenceBasis.map((ev) => (
                          <span
                            key={ev}
                            className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                          >
                            {ev}
                          </span>
                        ))}
                      </div>
                    )}

                    {task.draftPrefill?.targetPlatforms &&
                      task.draftPrefill.targetPlatforms.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {task.draftPrefill.targetPlatforms.map((plat) => (
                            <span
                              key={plat}
                              className="rounded-md bg-primary-50 px-2 py-0.5 text-[10px] font-semibold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300"
                            >
                              {formatPlatformLabel(plat)}
                            </span>
                          ))}
                        </div>
                      )}
                  </div>

                  <div className="space-y-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <div className="text-xs text-emerald-700 dark:text-emerald-300">
                      <span className="font-semibold">
                        {t("intelligence.planExpectedImpact")}:{" "}
                      </span>
                      {task.expectedImpact}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onDraftInWriter({
                          topic: task.draftPrefill?.topic || task.title,
                          specialRequirements:
                            task.draftPrefill?.specialRequirements || task.rationale,
                          targetPlatforms: task.draftPrefill?.targetPlatforms,
                          initialStep: 1,
                          sourceTitle: task.title,
                        })
                      }
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700"
                    >
                      <span>{t("intelligence.planDraftInWriter")}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Panel 3: Where to Publish Off-Site */}
          {activeBucket === "offsite" && (
            <div className="space-y-6">
              <div className="space-y-3">
                {(actionPlan.nonSocialVenues?.length ?? 0) > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      <Megaphone className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" />
                      <span>{t("intelligence.planSocialChannelsTitle")}</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {actionPlan.offsiteChannels.length}
                      </span>
                    </h3>
                  </div>
                )}

                <div className="grid gap-4 md:grid-cols-2">
                  {actionPlan.offsiteChannels.map((channel: RecommendedChannel, idx: number) => (
                    <div
                      key={`${channel.platform}:${channel.contentAngle}`}
                      className="flex flex-col justify-between space-y-3 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-slate-900 font-mono text-[11px] font-bold text-white dark:bg-primary-600">
                              #{idx + 1}
                            </span>
                            <span className="text-sm font-semibold text-slate-900 dark:text-white">
                              {formatPlatformLabel(channel.platform)}
                            </span>
                          </div>

                          {typeof channel.citationSharePercent === "number" && (
                            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30">
                              {t("intelligence.planCitationShare", {
                                percent: Math.round(channel.citationSharePercent),
                              })}
                            </span>
                          )}
                        </div>

                        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                          {channel.reason}
                        </p>

                        <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/60">
                          <div>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {t("intelligence.planContentAngle")}:{" "}
                            </span>
                            <span className="text-slate-600 dark:text-slate-300">
                              {channel.contentAngle}
                            </span>
                          </div>
                          <div>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {t("intelligence.planFormatHint")}:{" "}
                            </span>
                            <span className="text-slate-600 dark:text-slate-300">
                              {channel.formatHint}
                            </span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          onDraftInWriter({
                            targetPlatforms: [channel.platform],
                            specialRequirements: `${channel.contentAngle}\nFormat: ${channel.formatHint}`,
                            initialStep: 3,
                            sourceTitle: `${formatPlatformLabel(channel.platform)} · ${channel.contentAngle}`,
                          })
                        }
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-primary-200 bg-primary-50/70 px-4 py-2 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-100 dark:border-primary-500/30 dark:bg-primary-500/15 dark:text-primary-300 dark:hover:bg-primary-500/25"
                      >
                        <span>{t("intelligence.planRepurposeInWriter")}</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {(actionPlan.nonSocialVenues?.length ?? 0) > 0 && (
                <div className="space-y-3 border-t border-slate-200/80 pt-5 dark:border-slate-800">
                  <div>
                    <h3 className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                      <Globe className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>{t("intelligence.planNonSocialTitle")}</span>
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30">
                        {actionPlan.nonSocialVenues.length}
                      </span>
                    </h3>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {t("intelligence.planNonSocialSubtitle")}
                    </p>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    {(actionPlan.nonSocialVenues ?? []).map((venue: NonSocialVenue) => {
                      const safeLinks = Array.from(
                        new Set(
                          (venue.exampleUrls ?? [])
                            .map((rawUrl) => {
                              const href = safeUrlTransform(rawUrl);
                              return href && isExternalHttpUrl(href) ? href : null;
                            })
                            .filter((href): href is string => href !== null),
                        ),
                      );

                      return (
                        <div
                          key={`${venue.venueType}:${venue.domain}`}
                          className="flex flex-col justify-between space-y-3 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
                        >
                          <div className="space-y-2.5">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={cn(
                                      "rounded-md px-2 py-0.5 text-[10px] font-semibold ring-1",
                                      venueTypeBadgeClass(venue.venueType),
                                    )}
                                  >
                                    {t(venueTypeKey(venue.venueType))}
                                  </span>
                                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                                    {venue.label}
                                  </h4>
                                </div>
                                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  {venue.domain}
                                </div>
                              </div>

                              {typeof venue.citationSharePercent === "number" && (
                                <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30">
                                  {t("intelligence.planCitationShare", {
                                    percent: Number(venue.citationSharePercent.toFixed(1)),
                                  })}
                                </span>
                              )}
                            </div>

                            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                              {venue.reason}
                            </p>

                            <div className="rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/60">
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {t("intelligence.planVenueAction")}:{" "}
                              </span>
                              <span className="text-slate-600 dark:text-slate-300">
                                {venue.recommendedAction}
                              </span>
                            </div>
                          </div>

                          {safeLinks.length > 0 && (
                            <div className="space-y-1.5 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                                {t("intelligence.planVenueExamples")}
                              </div>
                              <div className="flex flex-col gap-1">
                                {safeLinks.map((href) => (
                                  <a
                                    key={href}
                                    href={href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-primary-600 hover:text-primary-700 hover:underline dark:text-primary-400 dark:hover:text-primary-300"
                                  >
                                    <ExternalLink className="h-3 w-3 shrink-0" />
                                    <span className="truncate">{href}</span>
                                  </a>
                                ))}
                              </div>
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
      )}
    </div>
  );
}
