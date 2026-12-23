import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, Copy, ExternalLink, Loader2, Send, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  type ArticleBundle,
  type BrandDna,
  type ContentLanguage,
  getPlatformFreeToolLink,
  lintPlatformPost,
  listPlatformRules,
  type PlatformId,
  type PublishDraft,
  type RepurposeDraft,
  type RepurposeResult,
} from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { ApiError, api, copyTextToClipboard } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";
import { PlatformLintBar } from "../common/PlatformLintBar.js";

export interface RepurposeStepProps {
  bundle: ArticleBundle | null;
  brandDna: BrandDna;
  language: ContentLanguage;
  restoredResult?: RepurposeResult | null;
  prefilledPlatforms?: PlatformId[];
  prefillHint?: string;
  onPushFreepost: (draft: PublishDraft) => void;
}

const POPULAR_PLATFORMS: readonly PlatformId[] = [
  "zhihu",
  "xiaohongshu",
  "twitter",
  "reddit",
  "linkedin",
  "instagram",
  "douyin",
  "threads",
  "xueqiu",
];

export function RepurposeStep({
  bundle,
  brandDna,
  language,
  restoredResult,
  prefilledPlatforms,
  prefillHint,
  onPushFreepost,
}: RepurposeStepProps) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();

  const allRules = useMemo(() => listPlatformRules(), []);
  const [selectedPlatforms, setSelectedPlatforms] = useState<PlatformId[]>(
    prefilledPlatforms && prefilledPlatforms.length > 0
      ? prefilledPlatforms
      : ["zhihu", "xiaohongshu", "twitter", "reddit", "linkedin"],
  );
  const [showAllPlatforms, setShowAllPlatforms] = useState(
    Boolean(prefilledPlatforms?.some((p) => !POPULAR_PLATFORMS.includes(p))),
  );
  const [customMarkdown, setCustomMarkdown] = useState("");
  const [drafts, setDrafts] = useState<RepurposeDraft[]>(restoredResult?.drafts ?? []);
  const [historyId, setHistoryId] = useState<string | undefined>(restoredResult?.historyId);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (prefilledPlatforms && prefilledPlatforms.length > 0) {
      setSelectedPlatforms(prefilledPlatforms);
      if (prefilledPlatforms.some((p) => !POPULAR_PLATFORMS.includes(p))) {
        setShowAllPlatforms(true);
      }
    }
  }, [prefilledPlatforms]);

  useEffect(() => {
    if (restoredResult) {
      setDrafts(restoredResult.drafts);
      setHistoryId(restoredResult.historyId);
    }
  }, [restoredResult]);

  const displayedRules = useMemo(() => {
    if (showAllPlatforms) {
      return allRules;
    }
    return allRules.filter((r) => POPULAR_PLATFORMS.includes(r.id));
  }, [allRules, showAllPlatforms]);

  const sourceMarkdown = customMarkdown.trim() || bundle?.markdown || "";

  const repurposeMutation = useMutation({
    mutationFn: () =>
      api.repurposeArticle({
        historyId: customMarkdown.trim() ? undefined : bundle?.historyId,
        markdown: sourceMarkdown,
        title: bundle?.title,
        brandDna: brandDna.name.trim() ? brandDna : undefined,
        platforms: selectedPlatforms,
        language,
        mediaCount: bundle?.assets.length ?? 0,
        mediaKinds: bundle?.assets.length ? bundle.assets.map(() => "image") : undefined,
      }),
    onSuccess: (res) => {
      setDrafts(res.result.drafts);
      setHistoryId(res.historyId ?? res.result.historyId);
      void queryClient.invalidateQueries({ queryKey: ["history"] });
    },
  });

  const togglePlatform = (platform: PlatformId) => {
    setSelectedPlatforms((prev) =>
      prev.includes(platform) ? prev.filter((p) => p !== platform) : [...prev, platform],
    );
  };

  const updateDraftField = (index: number, patch: Partial<RepurposeDraft>) => {
    setDrafts((prev) => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  };

  const handleCopyDraft = async (draft: RepurposeDraft, index: number) => {
    const text = draft.title ? `${draft.title}\n\n${draft.content}` : draft.content;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(`${draft.platform}-${index}`);
      window.setTimeout(() => setCopiedId(null), 1800);
    }
  };

  const buildFreepostDraft = (draft: RepurposeDraft, index: number): PublishDraft => ({
    draftId: `${historyId ?? "repurpose"}-${draft.platform}-${index}`,
    historyItemId: historyId ?? bundle?.historyId,
    title: draft.title,
    content: draft.content,
    contentFormat: draft.contentFormat,
    platform: draft.platform,
    tags: draft.tags,
    assets:
      bundle?.assets.map((asset) => ({
        assetId: asset.assetId,
        apiUrl: asset.url,
        mimeType: "image/png",
        sizeBytes: 0,
        alt: asset.alt,
      })) ?? [],
    metadata: {
      targetSettings: draft.targetSettings,
    },
  });

  const similarityLink = getPlatformFreeToolLink("xiaohongshu", {
    locale,
    context: "similarity",
  });

  return (
    <div className="space-y-5">
      {/* Platform selector card */}
      <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              {t("writer.repurposeTitle")}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t("writer.repurposeSubtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAllPlatforms((prev) => !prev)}
            className="text-xs font-medium text-primary-600 hover:underline dark:text-primary-400"
          >
            {showAllPlatforms ? t("writer.repurposeShowLess") : t("writer.repurposeShowAll")}
          </button>
        </div>

        {prefillHint && (
          <div className="rounded-xl border border-primary-200/80 bg-primary-50/60 px-3.5 py-2.5 text-xs text-primary-900 dark:border-primary-500/30 dark:bg-primary-500/10 dark:text-primary-100">
            <div className="font-semibold">{t("writer.actionPlanPrefillTitle")}</div>
            <p className="mt-0.5 whitespace-pre-wrap text-[11px] opacity-90">{prefillHint}</p>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          {displayedRules.map((rule) => {
            const active = selectedPlatforms.includes(rule.id);
            return (
              <button
                key={rule.id}
                type="button"
                onClick={() => togglePlatform(rule.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all",
                  active
                    ? "border-primary-500 bg-primary-50 text-primary-800 dark:border-primary-400 dark:bg-primary-500/15 dark:text-primary-200"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-300",
                )}
              >
                <span>{locale === "zh" ? rule.zhName : rule.name}</span>
                <span className="font-mono text-[10px] uppercase opacity-60">{rule.region}</span>
              </button>
            );
          })}
        </div>

        {!bundle && (
          <div>
            <label
              htmlFor="repurpose-custom-md"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              {t("writer.repurposeCustomMdLabel")}
            </label>
            <textarea
              id="repurpose-custom-md"
              rows={4}
              value={customMarkdown}
              onChange={(e) => setCustomMarkdown(e.target.value)}
              placeholder={t("writer.repurposeCustomMdPlaceholder")}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        )}

        {repurposeMutation.isError && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {repurposeMutation.error instanceof ApiError
                ? repurposeMutation.error.message
                : "Repurpose failed."}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3.5 dark:border-slate-800">
          {drafts.length >= 2 ? (
            <a
              href={similarityLink.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 hover:underline dark:text-primary-400"
            >
              {t("writer.repurposeSimilarityLink")}
              <ExternalLink className="h-3 w-3" />
            </a>
          ) : (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {sourceMarkdown
                ? `${sourceMarkdown.length} chars ready`
                : t("writer.repurposeNeedArticle")}
            </span>
          )}

          <button
            type="button"
            id="run-repurpose-btn"
            disabled={
              repurposeMutation.isPending ||
              selectedPlatforms.length === 0 ||
              sourceMarkdown.length === 0
            }
            onClick={() => repurposeMutation.mutate()}
            className="inline-flex items-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
          >
            {repurposeMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {repurposeMutation.isPending
              ? t("writer.repurposing", { count: selectedPlatforms.length })
              : t("writer.repurposeBtn", { count: selectedPlatforms.length })}
          </button>
        </div>
      </div>

      {/* Per-Platform Draft Cards */}
      {drafts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-12 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400">
          {t("writer.repurposeNoDrafts")}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {drafts.map((draft, index) => {
            const liveLint = lintPlatformPost({
              platform: draft.platform,
              title: draft.title,
              content: draft.content,
              tags: draft.tags,
              mediaCount: bundle?.assets.length ?? 0,
              mediaKinds: bundle?.assets.length ? bundle.assets.map(() => "image") : undefined,
              targetSettings: draft.targetSettings,
            });
            const cardKey = `${draft.platform}-${index}`;
            const rule = liveLint.rule;

            return (
              <div
                key={cardKey}
                className="flex flex-col space-y-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      {locale === "zh" ? rule.zhName : rule.name}
                    </span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {draft.contentFormat === "markdown"
                        ? t("writer.repurposeFormatMarkdown")
                        : t("writer.repurposeFormatPlain")}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleCopyDraft(draft, index)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      {copiedId === cardKey ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === cardKey ? t("common.copied") : t("common.copy")}
                    </button>

                    <button
                      type="button"
                      onClick={() => onPushFreepost(buildFreepostDraft(draft, index))}
                      className="inline-flex items-center gap-1 rounded-lg bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-primary-700"
                    >
                      <Send className="h-3 w-3" />
                      {t("writer.pushFreepost")}
                    </button>
                  </div>
                </div>

                {rule.titleRule !== "none" && (
                  <input
                    type="text"
                    value={draft.title ?? ""}
                    onChange={(e) => updateDraftField(index, { title: e.target.value })}
                    placeholder={t("zeroKey.linterTitlePlaceholder")}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 text-xs font-semibold text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                  />
                )}

                <textarea
                  rows={7}
                  value={draft.content}
                  onChange={(e) => updateDraftField(index, { content: e.target.value })}
                  className="w-full flex-1 rounded-xl border border-slate-200 bg-slate-50/40 p-3 text-xs leading-relaxed text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                />

                {draft.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {draft.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                      >
                        {tag.startsWith("#") ? tag : `#${tag}`}
                      </span>
                    ))}
                  </div>
                )}

                <PlatformLintBar lint={liveLint} compact />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
