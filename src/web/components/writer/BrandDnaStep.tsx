import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Globe,
  KeyRound,
  Lightbulb,
  Loader2,
  Play,
  Save,
  Sparkles,
  Square,
} from "lucide-react";
import { useEffect, useState } from "react";
import type {
  BrandDna,
  ContentLanguage,
  PromptFanoutResult,
  PromptFanoutSuggestion,
} from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { ApiError, api } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";

export interface BrandDnaStepProps {
  brandUrl: string;
  onBrandUrlChange: (url: string) => void;
  brandDna: BrandDna;
  onBrandDnaChange: (dna: BrandDna) => void;
  topic: string;
  onTopicChange: (topic: string) => void;
  keywordsText: string;
  onKeywordsTextChange: (val: string) => void;
  language: ContentLanguage;
  onLanguageChange: (lang: ContentLanguage) => void;
  tone: string;
  onToneChange: (tone: string) => void;
  targetWords: number;
  onTargetWordsChange: (words: number) => void;
  includeFaq: boolean;
  onIncludeFaqChange: (v: boolean) => void;
  includeTable: boolean;
  onIncludeTableChange: (v: boolean) => void;
  includeImages: boolean;
  onIncludeImagesChange: (v: boolean) => void;
  llmConfigured: boolean;
  isGenerating: boolean;
  onGenerate: () => void;
  onStopGenerate: () => void;
  onOpenSettings: () => void;
}

function splitCsv(raw: string): string[] {
  return raw
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function BrandDnaStep({
  brandUrl,
  onBrandUrlChange,
  brandDna,
  onBrandDnaChange,
  topic,
  onTopicChange,
  keywordsText,
  onKeywordsTextChange,
  language,
  onLanguageChange,
  tone,
  onToneChange,
  targetWords,
  onTargetWordsChange,
  includeFaq,
  onIncludeFaqChange,
  includeTable,
  onIncludeTableChange,
  includeImages,
  onIncludeImagesChange,
  llmConfigured,
  isGenerating,
  onGenerate,
  onStopGenerate,
  onOpenSettings,
}: BrandDnaStepProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const [advantagesText, setAdvantagesText] = useState(brandDna.advantages.join(", "));
  const [brandKeywordsText, setBrandKeywordsText] = useState(brandDna.keywords.join(", "));
  const [savedBrandToast, setSavedBrandToast] = useState(false);
  const [fanoutResult, setFanoutResult] = useState<PromptFanoutResult | null>(null);

  const syncedAdvantages = brandDna.advantages.join(", ");
  const syncedKeywords = brandDna.keywords.join(", ");

  useEffect(() => {
    setAdvantagesText((prev) =>
      splitCsv(prev).join(", ") === syncedAdvantages ? prev : syncedAdvantages,
    );
  }, [syncedAdvantages]);

  useEffect(() => {
    setBrandKeywordsText((prev) =>
      splitCsv(prev).join(", ") === syncedKeywords ? prev : syncedKeywords,
    );
  }, [syncedKeywords]);

  const crawlMutation = useMutation({
    mutationFn: (url: string) => api.crawlUrl({ url, extractBrand: true }),
    onSuccess: (res) => {
      if (res.brandDna) {
        onBrandDnaChange(res.brandDna);
        setAdvantagesText(res.brandDna.advantages.join(", "));
        setBrandKeywordsText(res.brandDna.keywords.join(", "));
      } else {
        onBrandDnaChange({
          ...brandDna,
          name: res.title || brandDna.name,
          url: res.finalUrl,
          product: res.description || brandDna.product,
        });
      }
    },
  });

  const saveBrandMutation = useMutation({
    mutationFn: (dna: BrandDna) =>
      api.saveCurrentBrand({
        name: dna.name.trim() || "My Brand",
        url: dna.url || brandUrl || null,
        dna,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["brand", "current"] });
      setSavedBrandToast(true);
      window.setTimeout(() => setSavedBrandToast(false), 2500);
    },
  });

  const fanoutMutation = useMutation({
    mutationFn: () =>
      api.generateFanout({
        seedTopic: topic.trim() || brandDna.name || brandDna.product || "GEO optimization",
        language,
        brandDna: brandDna.name.trim() ? brandDna : undefined,
        count: 8,
      }),
    onSuccess: (res) => {
      setFanoutResult(res);
    },
  });

  const handleExtractBrand = () => {
    const raw = brandUrl.trim();
    if (!raw) {
      return;
    }
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    onBrandUrlChange(normalized);
    crawlMutation.mutate(normalized);
  };

  const handleSaveBrand = () => {
    const updated: BrandDna = {
      ...brandDna,
      name: brandDna.name.trim() || "My Brand",
      url: brandUrl.trim() || brandDna.url,
      advantages: splitCsv(advantagesText),
      keywords: splitCsv(brandKeywordsText),
    };
    onBrandDnaChange(updated);
    saveBrandMutation.mutate(updated);
  };

  const handleApplySuggestion = (item: PromptFanoutSuggestion) => {
    onTopicChange(item.articleTitle);
    if (item.targetKeywords.length > 0) {
      onKeywordsTextChange(item.targetKeywords.join(", "));
    }
  };

  const primaryColor = brandDna.colors?.primary ?? "#0f172a";
  const accentColor = brandDna.colors?.accent ?? "#4f46e5";

  return (
    <div className="space-y-5">
      {!llmConfigured && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <div className="flex items-start gap-2">
            <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>{t("writer.llmMissingBanner")}</span>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="shrink-0 rounded-lg bg-amber-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 dark:bg-amber-400 dark:text-slate-950 dark:hover:bg-amber-300"
          >
            {t("common.openSettings")}
          </button>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left: Brand DNA Card */}
        <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {t("writer.brandPanelTitle")}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {t("writer.brandSavedNote")}
              </p>
            </div>
            <button
              type="button"
              onClick={handleSaveBrand}
              disabled={saveBrandMutation.isPending}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {saveBrandMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : savedBrandToast ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {savedBrandToast ? t("common.saved") : t("writer.saveBrandBtn")}
            </button>
          </div>

          {/* URL Auto-Extract */}
          <div className="space-y-1.5">
            <label
              htmlFor="brand-crawl-url"
              className="block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              {t("writer.crawlUrlLabel")}
            </label>
            <div className="flex gap-2">
              <input
                id="brand-crawl-url"
                type="text"
                value={brandUrl}
                onChange={(e) => onBrandUrlChange(e.target.value)}
                placeholder={t("writer.crawlUrlPlaceholder")}
                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={handleExtractBrand}
                disabled={crawlMutation.isPending || brandUrl.trim().length === 0}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-700 dark:hover:bg-slate-600"
              >
                {crawlMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Globe className="h-3.5 w-3.5" />
                )}
                {crawlMutation.isPending ? t("writer.crawling") : t("writer.crawlExtractBtn")}
              </button>
            </div>
            {crawlMutation.isError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">
                {crawlMutation.error instanceof ApiError
                  ? crawlMutation.error.message
                  : "Crawl failed."}
              </p>
            )}
          </div>

          {/* Editable Brand Fields */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="brand-name-input"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("writer.brandName")}
              </label>
              <input
                id="brand-name-input"
                type="text"
                value={brandDna.name}
                onChange={(e) => onBrandDnaChange({ ...brandDna, name: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label
                htmlFor="brand-tagline-input"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("writer.brandTagline")}
              </label>
              <input
                id="brand-tagline-input"
                type="text"
                value={brandDna.tagline ?? ""}
                onChange={(e) => onBrandDnaChange({ ...brandDna, tagline: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="brand-product-input"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              {t("writer.brandProduct")}
            </label>
            <textarea
              id="brand-product-input"
              rows={2}
              value={brandDna.product}
              onChange={(e) => onBrandDnaChange({ ...brandDna, product: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="brand-audience-input"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("writer.brandAudience")}
              </label>
              <input
                id="brand-audience-input"
                type="text"
                value={brandDna.audience}
                onChange={(e) => onBrandDnaChange({ ...brandDna, audience: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label
                htmlFor="brand-voice-input"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("writer.brandVoice")}
              </label>
              <input
                id="brand-voice-input"
                type="text"
                value={brandDna.voice}
                onChange={(e) => onBrandDnaChange({ ...brandDna, voice: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="brand-advantages-input"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              {t("writer.brandAdvantages")}
            </label>
            <input
              id="brand-advantages-input"
              type="text"
              value={advantagesText}
              onChange={(e) => {
                setAdvantagesText(e.target.value);
                onBrandDnaChange({ ...brandDna, advantages: splitCsv(e.target.value) });
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="brand-keywords-input"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              {t("writer.brandKeywords")}
            </label>
            <input
              id="brand-keywords-input"
              type="text"
              value={brandKeywordsText}
              onChange={(e) => {
                setBrandKeywordsText(e.target.value);
                onBrandDnaChange({ ...brandDna, keywords: splitCsv(e.target.value) });
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="flex items-center gap-4 pt-1">
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <span>{t("writer.brandPrimaryColor")}</span>
              <input
                type="color"
                value={primaryColor}
                onChange={(e) =>
                  onBrandDnaChange({
                    ...brandDna,
                    colors: {
                      primary: e.target.value,
                      secondary: brandDna.colors?.secondary ?? "#334155",
                      accent: accentColor,
                      background: brandDna.colors?.background ?? "#ffffff",
                      text: brandDna.colors?.text ?? "#0f172a",
                    },
                  })
                }
                className="h-6 w-8 cursor-pointer rounded border border-slate-200 bg-transparent dark:border-slate-700"
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <span>{t("writer.brandAccentColor")}</span>
              <input
                type="color"
                value={accentColor}
                onChange={(e) =>
                  onBrandDnaChange({
                    ...brandDna,
                    colors: {
                      primary: primaryColor,
                      secondary: brandDna.colors?.secondary ?? "#334155",
                      accent: e.target.value,
                      background: brandDna.colors?.background ?? "#ffffff",
                      text: brandDna.colors?.text ?? "#0f172a",
                    },
                  })
                }
                className="h-6 w-8 cursor-pointer rounded border border-slate-200 bg-transparent dark:border-slate-700"
              />
            </label>
          </div>
        </div>

        {/* Right: Topic Brief + AI Prompt Fan-out */}
        <div className="space-y-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              {t("writer.topicSectionTitle")}
            </h3>
            <button
              type="button"
              id="prompt-fanout-btn"
              onClick={() => fanoutMutation.mutate()}
              disabled={fanoutMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-primary-200 bg-primary-50/70 px-3 py-1.5 text-xs font-semibold text-primary-700 transition-colors hover:bg-primary-100/80 disabled:opacity-50 dark:border-primary-500/30 dark:bg-primary-500/15 dark:text-primary-300"
            >
              {fanoutMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Lightbulb className="h-3.5 w-3.5" />
              )}
              {fanoutMutation.isPending ? t("writer.fanoutLoading") : t("writer.fanoutBtn")}
            </button>
          </div>

          {fanoutMutation.isError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {fanoutMutation.error instanceof ApiError
                  ? fanoutMutation.error.message
                  : "Failed to generate prompt fan-out suggestions."}
              </span>
            </div>
          )}

          {fanoutResult && fanoutResult.suggestions.length > 0 && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/50">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {t("writer.fanoutTitle")} ({fanoutResult.suggestions.length})
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {t("writer.fanoutHint")}
                </span>
              </div>
              <div className="grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2">
                {fanoutResult.suggestions.map((sug) => (
                  <button
                    key={`${sug.intent}:${sug.articleTitle}:${sug.prompt}`}
                    type="button"
                    onClick={() => handleApplySuggestion(sug)}
                    className="rounded-xl border border-slate-200 bg-white p-2.5 text-left transition-all hover:border-primary-400 hover:shadow-xs dark:border-slate-800 dark:bg-slate-900 dark:hover:border-primary-500"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="rounded bg-primary-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                        {sug.intent}
                      </span>
                    </div>
                    <div className="mt-1 line-clamp-2 text-xs font-semibold text-slate-900 dark:text-white">
                      {sug.articleTitle}
                    </div>
                    <div className="mt-0.5 line-clamp-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {sug.prompt}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="writer-topic-input"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              {t("writer.topicLabel")}
            </label>
            <textarea
              id="writer-topic-input"
              rows={2}
              value={topic}
              onChange={(e) => onTopicChange(e.target.value)}
              placeholder={t("writer.topicPlaceholder")}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="writer-keywords-input"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              {t("writer.keywordsLabel")}
            </label>
            <input
              id="writer-keywords-input"
              type="text"
              value={keywordsText}
              onChange={(e) => onKeywordsTextChange(e.target.value)}
              placeholder={t("writer.keywordsPlaceholder")}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200">
                {t("writer.languageLabel")}
              </span>
              <div className="inline-flex w-full rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                {(["en", "zh"] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => onLanguageChange(lang)}
                    className={cn(
                      "flex-1 rounded-lg py-1.5 text-xs font-semibold transition-colors",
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

            <div>
              <label
                htmlFor="writer-tone-input"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("writer.toneLabel")}
              </label>
              <input
                id="writer-tone-input"
                type="text"
                value={tone}
                onChange={(e) => onToneChange(e.target.value)}
                placeholder={t("writer.tonePlaceholder")}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="writer-words-input"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("writer.targetWordsLabel")}
              </label>
              <input
                id="writer-words-input"
                type="number"
                min={400}
                max={8000}
                step={200}
                value={targetWords}
                onChange={(e) =>
                  onTargetWordsChange(
                    Math.max(400, Math.min(8000, Number.parseInt(e.target.value, 10) || 1800)),
                  )
                }
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 pt-1 text-xs text-slate-700 dark:text-slate-200">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={includeFaq}
                onChange={(e) => onIncludeFaqChange(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
              />
              {t("writer.includeFaq")}
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={includeTable}
                onChange={(e) => onIncludeTableChange(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
              />
              {t("writer.includeTable")}
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={includeImages}
                onChange={(e) => onIncludeImagesChange(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
              />
              {t("writer.includeImages")}
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200/80 pt-4 dark:border-slate-800">
            {isGenerating ? (
              <button
                type="button"
                onClick={onStopGenerate}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-rose-700"
              >
                <Square className="h-3.5 w-3.5" />
                {t("writer.stopBtn")}
              </button>
            ) : (
              <button
                type="button"
                id="generate-article-btn"
                disabled={topic.trim().length === 0}
                onClick={onGenerate}
                className="inline-flex items-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {t("writer.generateBtn")}
                <Play className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
