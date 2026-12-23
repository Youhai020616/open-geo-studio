import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  Eye,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  ListChecks,
  Loader2,
  Radar,
  Search,
  Trash2,
  TrendingUp,
  UploadCloud,
  X,
} from "lucide-react";
import { useRef, useState } from "react";
import type {
  ArticleBundle,
  AssetRecord,
  AssetSource,
  CitationProbeReport,
  CitationSnapshot,
  CompetitorDiffReport,
  GeoActionPlan,
  GeoAuditReport,
  HistoryDetail,
  HistoryType,
  RepurposeResult,
  VerifiableFactAudit,
  VisualCardResult,
} from "../../shared/index.js";
import { SafeMarkdown } from "../components/common/SafeMarkdown.js";
import { useI18n } from "../i18n/I18nProvider.js";
import { ApiError, api, copyTextToClipboard, formatBytes } from "../lib/api.js";
import { cn } from "../lib/cn.js";

export interface LibraryPageProps {
  onRestoreHistory: (item: HistoryDetail) => void;
}

const ALLOWED_IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function formatDate(iso: string): string {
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

export function LibraryPage({ onRestoreHistory }: LibraryPageProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<"history" | "assets">("history");

  // History state
  const [historyType, setHistoryType] = useState<HistoryType | "all">("all");
  const [historySearch, setHistorySearch] = useState("");
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);
  const [confirmDeleteHistoryId, setConfirmDeleteHistoryId] = useState<string | null>(null);

  // Assets state
  const [assetSearch, setAssetSearch] = useState("");
  const [assetTag, setAssetTag] = useState("");
  const [assetSource, setAssetSource] = useState<AssetSource | "all">("all");
  const [uploadTagsText, setUploadTagsText] = useState("");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [previewAsset, setPreviewAsset] = useState<AssetRecord | null>(null);
  const [copiedAssetId, setCopiedAssetId] = useState<string | null>(null);
  const [confirmDeleteAssetId, setConfirmDeleteAssetId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // History cursor-paginated query (zero polling)
  const historyQuery = useInfiniteQuery({
    queryKey: ["history", historyType, historySearch.trim()],
    queryFn: ({ pageParam }) =>
      api.listHistory({
        type: historyType === "all" ? undefined : historyType,
        search: historySearch.trim() || undefined,
        cursor: pageParam ?? undefined,
        limit: 20,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: activeTab === "history",
  });

  const historyDetailQuery = useQuery({
    queryKey: ["history", "detail", selectedHistoryId],
    queryFn: () => api.getHistoryItem(selectedHistoryId ?? ""),
    enabled: selectedHistoryId !== null,
  });

  const deleteHistoryMutation = useMutation({
    mutationFn: (id: string) => api.deleteHistoryItem(id),
    onSuccess: (_res, deletedId) => {
      if (selectedHistoryId === deletedId) {
        setSelectedHistoryId(null);
      }
      setConfirmDeleteHistoryId(null);
      void queryClient.invalidateQueries({ queryKey: ["history"] });
    },
  });

  // Assets cursor-paginated query (zero polling)
  const assetsQuery = useInfiniteQuery({
    queryKey: ["assets", assetSearch.trim(), assetTag.trim(), assetSource],
    queryFn: ({ pageParam }) =>
      api.listAssets({
        search: assetSearch.trim() || undefined,
        tag: assetTag.trim() || undefined,
        source: assetSource === "all" ? undefined : assetSource,
        cursor: pageParam ?? undefined,
        limit: 24,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: activeTab === "assets",
  });

  const uploadMutation = useMutation({
    mutationFn: async (files: File[]) => {
      const tags = uploadTagsText
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      for (const file of files) {
        await api.uploadAsset(file, { name: file.name, tags });
      }
    },
    onSuccess: () => {
      setUploadError(null);
      void queryClient.invalidateQueries({ queryKey: ["assets"] });
    },
    onError: (err) => {
      setUploadError(err instanceof ApiError ? err.message : "Upload failed.");
    },
  });

  const deleteAssetMutation = useMutation({
    mutationFn: (id: string) => api.deleteAsset(id),
    onSuccess: (_res, deletedId) => {
      if (previewAsset?.id === deletedId) {
        setPreviewAsset(null);
      }
      setConfirmDeleteAssetId(null);
      void queryClient.invalidateQueries({ queryKey: ["assets"] });
    },
  });

  const historyItems = historyQuery.data?.pages.flatMap((page) => page.items) ?? [];
  const assetsList = assetsQuery.data?.pages.flatMap((page) => page.assets) ?? [];
  const assetsTotal = assetsQuery.data?.pages[0]?.total ?? assetsList.length;

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) {
      return;
    }
    const valid: File[] = [];
    for (const file of Array.from(fileList)) {
      if (file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg")) {
        setUploadError(t("library.uploadSvgBlocked"));
        return;
      }
      if (file.type && !ALLOWED_IMAGE_MIME.has(file.type)) {
        setUploadError(t("library.uploadSvgBlocked"));
        return;
      }
      valid.push(file);
    }
    setUploadError(null);
    uploadMutation.mutate(valid);
  };

  const handleCopyAssetUrl = async (asset: AssetRecord) => {
    const absoluteUrl = asset.url.startsWith("http")
      ? asset.url
      : `${window.location.origin}${asset.url}`;
    const ok = await copyTextToClipboard(absoluteUrl);
    if (ok) {
      setCopiedAssetId(asset.id);
      window.setTimeout(() => setCopiedAssetId(null), 1800);
    }
  };

  const historyTypeIcon = (type: HistoryType) => {
    switch (type) {
      case "geo_audit":
        return Globe;
      case "article":
        return FileText;
      case "repurpose":
        return Layers;
      case "visual_card":
        return LayoutGrid;
      case "competitor_gap":
        return Radar;
      case "fact_audit":
        return ClipboardCheck;
      case "action_plan":
        return ListChecks;
      case "impact_snapshot":
        return TrendingUp;
    }
  };

  const historyTypeLabel = (type: HistoryType): string => {
    switch (type) {
      case "geo_audit":
        return t("library.filterAudit");
      case "article":
        return t("library.filterArticle");
      case "repurpose":
        return t("library.filterRepurpose");
      case "visual_card":
        return t("library.filterCard");
      case "competitor_gap":
        return t("library.filterCompetitorGap");
      case "fact_audit":
        return t("library.filterFactAudit");
      case "action_plan":
        return t("library.filterActionPlan");
      case "impact_snapshot":
        return t("library.filterImpactSnapshot");
    }
  };

  const restoreButtonLabel = (type: HistoryType): string => {
    switch (type) {
      case "visual_card":
        return t("library.restoreToCards");
      case "fact_audit":
      case "competitor_gap":
      case "action_plan":
        return t("library.restoreToIntelligence");
      case "impact_snapshot":
        return t("library.restoreToImpact");
      case "geo_audit":
      case "article":
      case "repurpose":
        return t("library.restoreToWriter");
    }
  };

  const renderDetailBody = (detail: HistoryDetail) => {
    const payload = detail.payload as Record<string, unknown> | null;
    if (!payload) {
      return null;
    }

    if (detail.type === "article") {
      const bundle = (payload.bundle ?? payload) as Partial<ArticleBundle>;
      if (typeof bundle.markdown === "string") {
        return <SafeMarkdown className="text-sm">{bundle.markdown}</SafeMarkdown>;
      }
    }

    if (detail.type === "visual_card") {
      const card = (payload.card ?? payload) as Partial<VisualCardResult>;
      return (
        <div className="space-y-3">
          {card.imageUrl && (
            <img
              src={card.imageUrl}
              alt={detail.title}
              className="max-h-96 rounded-xl border border-slate-200 object-contain dark:border-slate-800"
            />
          )}
          {card.caption && (
            <p className="whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-xs text-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
              {card.caption}
            </p>
          )}
        </div>
      );
    }

    if (detail.type === "geo_audit") {
      const report = (payload.report ?? payload) as Partial<GeoAuditReport>;
      return (
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap gap-2">
            {typeof report.score === "number" && (
              <span className="rounded-lg bg-primary-50 px-2.5 py-1 font-bold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                Score: {report.score}/100 ({report.grade ?? "—"})
              </span>
            )}
            {report.finalUrl && (
              <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {report.finalUrl}
              </span>
            )}
          </div>
          {Array.isArray(report.fixes) && report.fixes.length > 0 && (
            <ul className="space-y-1.5">
              {report.fixes.map((fix) => (
                <li
                  key={fix.id}
                  className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-800"
                >
                  <div className="font-semibold text-slate-900 dark:text-white">{fix.title}</div>
                  <div className="mt-0.5 text-slate-600 dark:text-slate-300">{fix.description}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    }

    if (detail.type === "fact_audit") {
      const audit = (payload.audit ?? payload) as Partial<VerifiableFactAudit>;
      return (
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap gap-2">
            {typeof audit.overallScore === "number" && (
              <span className="rounded-lg bg-primary-50 px-2.5 py-1 font-bold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                {Math.round(audit.overallScore)}/100
              </span>
            )}
            {typeof audit.presentCount === "number" && (
              <span className="rounded-lg bg-emerald-50 px-2 py-1 font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                {audit.presentCount} {t("intelligence.factsPresent")}
              </span>
            )}
            {typeof audit.missingCount === "number" && (
              <span className="rounded-lg bg-rose-50 px-2 py-1 font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                {audit.missingCount} {t("intelligence.factsMissing")}
              </span>
            )}
          </div>
          {Array.isArray(audit.criticalGaps) && audit.criticalGaps.length > 0 && (
            <ul className="list-disc space-y-1 pl-4 text-slate-600 dark:text-slate-300">
              {audit.criticalGaps.map((gap) => (
                <li key={gap}>{gap}</li>
              ))}
            </ul>
          )}
          {typeof audit.aiInfoMd === "string" && (
            <pre className="max-h-72 overflow-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-slate-100">
              {audit.aiInfoMd}
            </pre>
          )}
        </div>
      );
    }

    if (detail.type === "competitor_gap") {
      const raw = (payload.report ?? payload) as Record<string, unknown>;
      if (Array.isArray(raw.queryResults)) {
        const probe = raw as unknown as Partial<CitationProbeReport>;
        return (
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-2">
              {typeof probe.myMentionRate === "number" && (
                <span className="rounded-lg bg-primary-50 px-2.5 py-1 font-bold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                  SOV: {probe.myMentionRate.toFixed(0)}%
                </span>
              )}
              {probe.probeMode && (
                <span className="rounded-lg bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {probe.probeMode}
                </span>
              )}
            </div>
            {Array.isArray(probe.competitorReasons) && probe.competitorReasons.length > 0 && (
              <ul className="list-disc space-y-1 pl-4 text-slate-600 dark:text-slate-300">
                {probe.competitorReasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            )}
          </div>
        );
      }
      const diff = raw as unknown as Partial<CompetitorDiffReport>;
      return (
        <div className="space-y-3 text-xs">
          {diff.summary && <p className="text-slate-700 dark:text-slate-200">{diff.summary}</p>}
          {Array.isArray(diff.advantages) && diff.advantages.length > 0 && (
            <ul className="space-y-1.5">
              {diff.advantages.slice(0, 6).map((adv) => (
                <li
                  key={`${adv.competitorUrl}:${adv.category}`}
                  className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-800"
                >
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {adv.competitorName} · {adv.category}
                  </div>
                  <div className="mt-0.5 text-slate-600 dark:text-slate-300">
                    {adv.whyCompetitorWins}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    }

    if (detail.type === "action_plan") {
      const plan = (payload.plan ?? payload) as Partial<GeoActionPlan>;
      return (
        <div className="space-y-3 text-xs">
          {plan.executiveSummary && (
            <p className="text-slate-700 dark:text-slate-200">{plan.executiveSummary}</p>
          )}
          {plan.nextBestAction && (
            <div className="rounded-xl bg-primary-50/70 p-3 text-primary-900 dark:bg-primary-500/15 dark:text-primary-200">
              <div className="font-semibold">{t("intelligence.planNextBestAction")}</div>
              <p className="mt-0.5">{plan.nextBestAction}</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2 font-mono text-[11px]">
            {Array.isArray(plan.modifySiteTasks) && (
              <span className="rounded-lg bg-slate-100 px-2 py-1 dark:bg-slate-800">
                {t("intelligence.planTabModify")}: {plan.modifySiteTasks.length}
              </span>
            )}
            {Array.isArray(plan.createContentTasks) && (
              <span className="rounded-lg bg-slate-100 px-2 py-1 dark:bg-slate-800">
                {t("intelligence.planTabCreate")}: {plan.createContentTasks.length}
              </span>
            )}
            {Array.isArray(plan.offsiteChannels) && (
              <span className="rounded-lg bg-slate-100 px-2 py-1 dark:bg-slate-800">
                {t("intelligence.planTabOffsite")}: {plan.offsiteChannels.length}
              </span>
            )}
          </div>
        </div>
      );
    }

    if (detail.type === "impact_snapshot") {
      const snap = (payload.snapshot ?? payload) as Partial<CitationSnapshot>;
      return (
        <div className="space-y-2.5 text-xs">
          <div className="flex flex-wrap gap-2">
            {snap.label && (
              <span className="rounded-lg bg-primary-50 px-2.5 py-1 font-semibold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                {snap.label}
              </span>
            )}
            {typeof snap.myMentionRate === "number" && (
              <span className="rounded-lg bg-emerald-50 px-2.5 py-1 font-mono font-bold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                {snap.myMentionRate.toFixed(0)}% ({snap.myMentionCount ?? 0}/
                {snap.totalQueries ?? 0})
              </span>
            )}
            {snap.myAvgRank != null && (
              <span className="rounded-lg bg-slate-100 px-2 py-1 font-mono dark:bg-slate-800">
                Rank #{snap.myAvgRank.toFixed(1)}
              </span>
            )}
          </div>
          {snap.report?.competitorReasons && snap.report.competitorReasons.length > 0 && (
            <ul className="list-disc space-y-1 pl-4 text-slate-600 dark:text-slate-300">
              {snap.report.competitorReasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
        </div>
      );
    }

    if (detail.type === "repurpose") {
      const rep = (payload.result ?? payload) as Partial<RepurposeResult>;
      if (Array.isArray(rep.drafts)) {
        return (
          <div className="space-y-3">
            {rep.drafts.map((draft) => (
              <div
                key={`${draft.platform}:${draft.title ?? ""}:${draft.content.slice(0, 32)}`}
                className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800"
              >
                <div className="font-semibold uppercase text-primary-600 dark:text-primary-400">
                  {draft.platform}
                </div>
                {draft.title && (
                  <div className="mt-1 font-semibold text-slate-900 dark:text-white">
                    {draft.title}
                  </div>
                )}
                <p className="mt-1 whitespace-pre-wrap text-slate-600 dark:text-slate-300">
                  {draft.content}
                </p>
              </div>
            ))}
          </div>
        );
      }
    }

    return (
      <pre className="overflow-x-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-slate-100">
        {JSON.stringify(payload, null, 2)}
      </pre>
    );
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-20 lg:pb-8">
      {/* Header + Sub-tabs */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t("library.title")}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t("library.subtitle")}</p>
        </div>

        <div className="inline-flex rounded-xl bg-slate-200/70 p-1 dark:bg-slate-800">
          <button
            type="button"
            id="library-tab-history"
            onClick={() => setActiveTab("history")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors",
              activeTab === "history"
                ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400",
            )}
          >
            <Clock className="h-3.5 w-3.5" />
            {t("library.tabHistory")}
          </button>
          <button
            type="button"
            id="library-tab-assets"
            onClick={() => setActiveTab("assets")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors",
              activeTab === "assets"
                ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400",
            )}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            {t("library.tabAssets")}
          </button>
        </div>
      </div>

      {/* HISTORY SUB-TAB */}
      {activeTab === "history" && (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            {/* Filters */}
            <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: "all", label: t("library.filterAll") },
                    { id: "fact_audit", label: t("library.filterFactAudit") },
                    { id: "competitor_gap", label: t("library.filterCompetitorGap") },
                    { id: "action_plan", label: t("library.filterActionPlan") },
                    { id: "impact_snapshot", label: t("library.filterImpactSnapshot") },
                    { id: "geo_audit", label: t("library.filterAudit") },
                    { id: "article", label: t("library.filterArticle") },
                    { id: "repurpose", label: t("library.filterRepurpose") },
                    { id: "visual_card", label: t("library.filterCard") },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setHistoryType(pill.id)}
                    className={cn(
                      "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                      historyType === pill.id
                        ? "bg-primary-600 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700",
                    )}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder={t("library.searchHistoryPlaceholder")}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/50 py-2 pr-3 pl-8 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                />
              </div>
            </div>

            {/* List */}
            {historyQuery.isLoading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t("common.loading")}
              </div>
            ) : historyItems.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-12 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400">
                {t("library.emptyHistory")}
              </div>
            ) : (
              <div className="space-y-2.5">
                {historyItems.map((item) => {
                  const Icon = historyTypeIcon(item.type);
                  const selected = selectedHistoryId === item.id;
                  const confirming = confirmDeleteHistoryId === item.id;

                  return (
                    <div
                      key={item.id}
                      className={cn(
                        "rounded-2xl border p-4 transition-all",
                        selected
                          ? "border-primary-500 bg-primary-50/40 dark:border-primary-400 dark:bg-primary-500/10"
                          : "border-slate-200/90 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700",
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => setSelectedHistoryId(item.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                              <Icon className="h-3 w-3 text-primary-600 dark:text-primary-400" />
                              {historyTypeLabel(item.type)}
                            </span>
                            {item.score !== null && (
                              <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                                {item.score}/100
                              </span>
                            )}
                            {item.platform && (
                              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                {item.platform}
                              </span>
                            )}
                            <span className="text-[11px] text-slate-400">
                              {formatDate(item.createdAt)}
                            </span>
                          </div>
                          <div className="mt-1.5 truncate text-sm font-semibold text-slate-900 dark:text-white">
                            {item.title}
                          </div>
                          {item.summary && (
                            <p className="mt-1 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                              {item.summary}
                            </p>
                          )}
                        </button>

                        <div className="flex shrink-0 items-center gap-1">
                          {confirming ? (
                            <>
                              <button
                                type="button"
                                disabled={deleteHistoryMutation.isPending}
                                onClick={() => deleteHistoryMutation.mutate(item.id)}
                                className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                              >
                                {t("common.confirmDelete")}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteHistoryId(null)}
                                className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-600 dark:border-slate-700 dark:text-slate-300"
                              >
                                {t("common.cancel")}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              aria-label={t("common.delete")}
                              onClick={() => setConfirmDeleteHistoryId(item.id)}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10 dark:hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {historyQuery.hasNextPage && (
                  <button
                    type="button"
                    disabled={historyQuery.isFetchingNextPage}
                    onClick={() => historyQuery.fetchNextPage()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {historyQuery.isFetchingNextPage && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    {t("common.loadMore")}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Right Inspection Pane */}
          <div className="lg:col-span-5">
            <div className="sticky top-6 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              {selectedHistoryId === null ? (
                <div className="py-16 text-center text-xs text-slate-400 dark:text-slate-500">
                  {t("library.inspectTitle")}
                </div>
              ) : historyDetailQuery.isLoading ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t("common.loading")}
                </div>
              ) : historyDetailQuery.data?.item ? (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2 border-b border-slate-200/80 pb-3 dark:border-slate-800">
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {historyDetailQuery.data.item.title}
                      </h3>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {formatDate(historyDetailQuery.data.item.createdAt)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRestoreHistory(historyDetailQuery.data.item)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700"
                    >
                      {restoreButtonLabel(historyDetailQuery.data.item.type)}
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="max-h-[60vh] overflow-y-auto pr-1">
                    {renderDetailBody(historyDetailQuery.data.item)}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* ASSETS SUB-TAB */}
      {activeTab === "assets" && (
        <div className="space-y-5">
          {/* Drag-and-Drop Upload Card */}
          <div className="space-y-3 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <label
              htmlFor="library-asset-upload"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFilesSelected(e.dataTransfer.files);
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors",
                isDragging
                  ? "border-primary-500 bg-primary-50/60 dark:bg-primary-500/10"
                  : "border-slate-300 bg-slate-50/50 hover:border-primary-400 dark:border-slate-700 dark:bg-slate-950/50",
              )}
            >
              <input
                id="library-asset-upload"
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={(e) => {
                  handleFilesSelected(e.target.files);
                  e.target.value = "";
                }}
                className="sr-only"
              />
              {uploadMutation.isPending ? (
                <Loader2 className="h-7 w-7 animate-spin text-primary-600" />
              ) : (
                <UploadCloud className="h-7 w-7 text-slate-400" />
              )}
              <span className="mt-2 text-xs font-semibold text-slate-900 hover:text-primary-600 dark:text-white dark:hover:text-primary-400">
                {uploadMutation.isPending ? t("library.uploading") : t("library.uploadDropTitle")}
              </span>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {t("library.uploadDropHint")}
              </p>
            </label>

            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={uploadTagsText}
                onChange={(e) => setUploadTagsText(e.target.value)}
                placeholder={t("library.uploadTagsPlaceholder")}
                className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            {uploadError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{uploadError}</span>
              </div>
            )}
          </div>

          {/* Search & Filters */}
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={assetSearch}
                onChange={(e) => setAssetSearch(e.target.value)}
                placeholder={t("library.searchAssetsPlaceholder")}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 py-2 pr-3 pl-8 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </div>

            <input
              type="text"
              value={assetTag}
              onChange={(e) => setAssetTag(e.target.value)}
              placeholder={t("library.filterTagPlaceholder")}
              className="w-40 rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
            />

            <select
              value={assetSource}
              onChange={(e) => setAssetSource(e.target.value as AssetSource | "all")}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="all">{t("library.sourceAll")}</option>
              <option value="upload">{t("library.sourceUpload")}</option>
              <option value="card_satori">{t("library.sourceCardSatori")}</option>
              <option value="article_ai">{t("library.sourceArticleAi")}</option>
            </select>

            <span className="text-xs text-slate-500 dark:text-slate-400">
              {t("library.totalItems", { count: assetsTotal })}
            </span>
          </div>

          {/* Assets Grid */}
          {assetsQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("common.loading")}
            </div>
          ) : assetsList.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-12 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400">
              {t("library.emptyAssets")}
            </div>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {assetsList.map((asset) => {
                  const confirming = confirmDeleteAssetId === asset.id;
                  return (
                    <div
                      key={asset.id}
                      className="flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <button
                        type="button"
                        onClick={() => setPreviewAsset(asset)}
                        className="group relative aspect-[4/3] w-full overflow-hidden bg-slate-100 dark:bg-slate-950"
                      >
                        <img
                          src={asset.url}
                          alt={asset.name}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                        />
                        <span className="absolute right-2 bottom-2 rounded-md bg-slate-900/75 px-1.5 py-0.5 font-mono text-[10px] text-white opacity-0 transition-opacity group-hover:opacity-100">
                          <Eye className="inline h-3 w-3" /> {t("library.previewAsset")}
                        </span>
                      </button>

                      <div className="flex flex-1 flex-col justify-between space-y-2.5 p-3.5">
                        <div>
                          <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                            {asset.name}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                            <span>{formatBytes(asset.sizeBytes)}</span>
                            {asset.width && asset.height && (
                              <span>
                                · {asset.width}×{asset.height}
                              </span>
                            )}
                            <span>· {asset.mimeType.replace("image/", "").toUpperCase()}</span>
                          </div>
                          {asset.tags.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1">
                              {asset.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                >
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-1 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleCopyAssetUrl(asset)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                            >
                              {copiedAssetId === asset.id ? (
                                <Check className="h-3 w-3 text-emerald-500" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              {copiedAssetId === asset.id
                                ? t("common.copied")
                                : t("library.copyUrl")}
                            </button>
                            <a
                              href={asset.url}
                              download={asset.name}
                              aria-label={t("common.download")}
                              className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </a>
                          </div>

                          {confirming ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={deleteAssetMutation.isPending}
                                onClick={() => deleteAssetMutation.mutate(asset.id)}
                                className="rounded-lg bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white"
                              >
                                {t("common.confirmDelete")}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteAssetId(null)}
                                className="rounded-lg border border-slate-200 px-1.5 py-1 text-[10px] text-slate-500 dark:border-slate-700"
                              >
                                {t("common.cancel")}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              aria-label={t("common.delete")}
                              onClick={() => setConfirmDeleteAssetId(asset.id)}
                              className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {assetsQuery.hasNextPage && (
                <button
                  type="button"
                  disabled={assetsQuery.isFetchingNextPage}
                  onClick={() => assetsQuery.fetchNextPage()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                >
                  {assetsQuery.isFetchingNextPage && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  {t("common.loadMore")}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Asset Preview Lightbox Modal */}
      {previewAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={() => setPreviewAsset(null)}
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-[2px]"
          />
          <div
            role="dialog"
            aria-modal="true"
            className="relative z-10 max-h-[90vh] w-full max-w-3xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3 dark:border-slate-800">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                  {previewAsset.name}
                </div>
                <div className="font-mono text-[11px] text-slate-500">
                  {formatBytes(previewAsset.sizeBytes)}
                  {previewAsset.width && previewAsset.height
                    ? ` · ${previewAsset.width}×${previewAsset.height}`
                    : ""}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewAsset(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label={t("common.close")}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex max-h-[70vh] items-center justify-center bg-slate-100 p-4 dark:bg-slate-950">
              <img
                src={previewAsset.url}
                alt={previewAsset.name}
                className="max-h-[65vh] w-auto rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
