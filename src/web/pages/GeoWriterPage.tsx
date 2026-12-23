import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileText, Layers, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type {
  ArticleBundle,
  ArticleStage,
  BrandDna,
  ContentLanguage,
  GeoAuditReport,
  HistoryDetail,
  PlatformId,
  PublishDraft,
  RepurposeResult,
} from "../../shared/index.js";
import type { ActionPlanDraftHandoff } from "../components/intelligence/ActionPlanSection.js";
import { FreepostDrawer } from "../components/publish/FreepostDrawer.js";
import { ArticleOutputStep } from "../components/writer/ArticleOutputStep.js";
import { BrandDnaStep } from "../components/writer/BrandDnaStep.js";
import { RepurposeStep } from "../components/writer/RepurposeStep.js";
import { ZeroKeyStrip } from "../components/writer/ZeroKeyStrip.js";
import { useI18n } from "../i18n/I18nProvider.js";
import { ApiError, api } from "../lib/api.js";
import { cn } from "../lib/cn.js";

export interface CardPrefillPayload {
  headline: string;
  subline?: string;
  brandName?: string;
  language?: ContentLanguage;
  accentColor?: string;
  backgroundColor?: string;
  textColor?: string;
}

export interface GeoWriterPageProps {
  llmConfigured: boolean;
  restoredItem?: HistoryDetail | null;
  onClearRestoredItem?: () => void;
  actionPlanPrefill?: ActionPlanDraftHandoff | null;
  onClearActionPlanPrefill?: () => void;
  onCreateCoverCard: (prefill: CardPrefillPayload) => void;
  onOpenSettings: () => void;
}

type PipelineStep = 1 | 2 | 3;

const EMPTY_BRAND_DNA: BrandDna = {
  name: "",
  tagline: "",
  url: "",
  product: "",
  advantages: [],
  audience: "",
  voice: "",
  keywords: [],
  colors: {
    primary: "#0f172a",
    secondary: "#334155",
    accent: "#4f46e5",
    background: "#ffffff",
    text: "#0f172a",
  },
};

export function GeoWriterPage({
  llmConfigured,
  restoredItem,
  onClearRestoredItem,
  actionPlanPrefill,
  onClearActionPlanPrefill,
  onCreateCoverCard,
  onOpenSettings,
}: GeoWriterPageProps) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();

  const brandQuery = useQuery({
    queryKey: ["brand", "current"],
    queryFn: api.getCurrentBrand,
  });

  const [step, setStep] = useState<PipelineStep>(1);
  const [brandUrl, setBrandUrl] = useState("");
  const [brandDna, setBrandDna] = useState<BrandDna>(EMPTY_BRAND_DNA);
  const [brandHydrated, setBrandHydrated] = useState(false);

  const [topic, setTopic] = useState("");
  const [specialRequirements, setSpecialRequirements] = useState("");
  const [prefillSourceTitle, setPrefillSourceTitle] = useState<string | null>(null);
  const [prefilledPlatforms, setPrefilledPlatforms] = useState<PlatformId[] | undefined>(undefined);
  const [keywordsText, setKeywordsText] = useState("");
  const [language, setLanguage] = useState<ContentLanguage>(locale);
  const [tone, setTone] = useState("");
  const [targetWords, setTargetWords] = useState(1800);
  const [includeFaq, setIncludeFaq] = useState(true);
  const [includeTable, setIncludeTable] = useState(true);
  const [includeImages, setIncludeImages] = useState(true);

  const [isGenerating, setIsGenerating] = useState(false);
  const [stage, setStage] = useState<ArticleStage | null>(null);
  const [stageMessage, setStageMessage] = useState<string | undefined>(undefined);
  const [streamingMarkdown, setStreamingMarkdown] = useState("");
  const [bundle, setBundle] = useState<ArticleBundle | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);

  const [restoredAudit, setRestoredAudit] = useState<GeoAuditReport | null>(null);
  const [restoredRepurpose, setRestoredRepurpose] = useState<RepurposeResult | null>(null);

  const [freepostDraft, setFreepostDraft] = useState<PublishDraft | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Hydrate Brand DNA from persisted SQLite profile on initial load
  useEffect(() => {
    if (brandHydrated || !brandQuery.data?.profile) {
      return;
    }
    const profile = brandQuery.data.profile;
    setBrandDna(profile.dna);
    if (profile.url) {
      setBrandUrl(profile.url);
    } else if (profile.dna.url) {
      setBrandUrl(profile.dna.url);
    }
    setBrandHydrated(true);
  }, [brandHydrated, brandQuery.data]);

  // Receive Action Plan prefill from GEO Intelligence (Q3 -> GEO Writer handoff)
  useEffect(() => {
    if (!actionPlanPrefill) {
      return;
    }
    if (actionPlanPrefill.topic) {
      setTopic(actionPlanPrefill.topic);
    }
    if (actionPlanPrefill.specialRequirements) {
      setSpecialRequirements(actionPlanPrefill.specialRequirements);
    }
    if (actionPlanPrefill.targetPlatforms && actionPlanPrefill.targetPlatforms.length > 0) {
      setPrefilledPlatforms(actionPlanPrefill.targetPlatforms);
    }
    setPrefillSourceTitle(actionPlanPrefill.sourceTitle ?? actionPlanPrefill.topic ?? null);
    setStep(actionPlanPrefill.initialStep ?? 1);
    onClearActionPlanPrefill?.();
  }, [actionPlanPrefill, onClearActionPlanPrefill]);

  // Restore history item from Library
  useEffect(() => {
    if (!restoredItem) {
      return;
    }
    const payload = restoredItem.payload as Record<string, unknown> | null;
    if (restoredItem.type === "geo_audit" && payload) {
      const candidate = (payload.report ?? payload) as GeoAuditReport;
      if (candidate && typeof candidate.score === "number") {
        setRestoredAudit(candidate);
      }
    } else if (restoredItem.type === "article" && payload) {
      const candidate = (payload.bundle ?? payload) as ArticleBundle;
      if (candidate && typeof candidate.markdown === "string") {
        setBundle({ ...candidate, historyId: candidate.historyId ?? restoredItem.id });
        setStreamingMarkdown(candidate.markdown);
        setTopic(candidate.title || restoredItem.title);
        setStep(2);
      }
    } else if (restoredItem.type === "repurpose" && payload) {
      const candidate = (payload.result ?? payload) as RepurposeResult;
      if (candidate && Array.isArray(candidate.drafts)) {
        setRestoredRepurpose({ ...candidate, historyId: candidate.historyId ?? restoredItem.id });
        setStep(3);
      }
    }
    onClearRestoredItem?.();
  }, [restoredItem, onClearRestoredItem]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleUseUrlForBrand = (url: string) => {
    setBrandUrl(url);
    setStep(1);
    const input = document.getElementById("brand-crawl-url");
    input?.scrollIntoView({ behavior: "smooth", block: "center" });
    input?.focus();
  };

  const handleStopGenerate = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsGenerating(false);
  };

  const handleGenerate = async () => {
    if (!topic.trim() || isGenerating) {
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStep(2);
    setIsGenerating(true);
    setStreamError(null);
    setBundle(null);
    setStreamingMarkdown("");
    setStage("writing");
    setStageMessage(undefined);

    const keywords = keywordsText
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const trimmedUrl = brandUrl.trim();
    const normalizedUrl =
      trimmedUrl.length > 0
        ? /^https?:\/\//i.test(trimmedUrl)
          ? trimmedUrl
          : `https://${trimmedUrl}`
        : undefined;

    const effectiveTopic = specialRequirements.trim()
      ? `${topic.trim()}\n\n[Evidence & structural requirements: ${specialRequirements.trim()}]`
      : topic.trim();

    try {
      await api.streamArticle(
        {
          topic: effectiveTopic,
          keywords,
          language,
          tone: tone.trim() || undefined,
          targetWords,
          brandUrl: normalizedUrl,
          brandDna: brandDna.name.trim() ? brandDna : undefined,
          brandProfileId: brandQuery.data?.profile?.id,
          includeFaq,
          includeComparisonTable: includeTable,
          includeImages,
          stream: true,
        },
        (event) => {
          switch (event.event) {
            case "stage":
              setStage(event.data.stage);
              setStageMessage(event.data.message);
              break;
            case "delta":
              setStreamingMarkdown((prev) => prev + event.data.text);
              break;
            case "bundle":
              setBundle(event.data);
              setStreamingMarkdown(event.data.markdown);
              break;
            case "error":
              setStreamError(event.data.message);
              break;
            case "done":
              void queryClient.invalidateQueries({ queryKey: ["history"] });
              void queryClient.invalidateQueries({ queryKey: ["assets"] });
              break;
            case "image":
              void queryClient.invalidateQueries({ queryKey: ["assets"] });
              break;
          }
        },
        controller.signal,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        // User intentionally cancelled
      } else {
        setStreamError(err instanceof ApiError ? err.message : "Article generation failed.");
      }
    } finally {
      setIsGenerating(false);
      abortRef.current = null;
    }
  };

  const handleCreateCover = (activeBundle: ArticleBundle) => {
    onCreateCoverCard({
      headline: activeBundle.title,
      subline: activeBundle.summary,
      brandName: brandDna.name || undefined,
      language: activeBundle.language,
      accentColor: brandDna.colors?.accent,
      backgroundColor: brandDna.colors?.primary,
      textColor: "#ffffff",
    });
  };

  const steps: Array<{ id: PipelineStep; label: string; icon: typeof Sparkles; done: boolean }> = [
    {
      id: 1,
      label: t("writer.step1"),
      icon: Sparkles,
      done: topic.trim().length > 0 && bundle !== null,
    },
    {
      id: 2,
      label: t("writer.step2"),
      icon: FileText,
      done: bundle !== null,
    },
    {
      id: 3,
      label: t("writer.step3"),
      icon: Layers,
      done: restoredRepurpose !== null,
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-20 lg:pb-8">
      {/* Page Header */}
      <div className="no-print flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t("writer.title")}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t("writer.subtitle")}</p>
        </div>
      </div>

      {/* Zero-Key Instant Utility Strip */}
      <ZeroKeyStrip restoredReport={restoredAudit} onUseUrlForBrand={handleUseUrlForBrand} />

      {/* 3-Step Pipeline Navigation Bar */}
      <div className="no-print grid grid-cols-1 gap-2 rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-3">
        {steps.map((item) => {
          const Icon = item.icon;
          const active = step === item.id;
          return (
            <button
              key={item.id}
              type="button"
              id={`writer-step-${item.id}`}
              onClick={() => setStep(item.id)}
              className={cn(
                "flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all",
                active
                  ? "bg-primary-600 text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white",
              )}
            >
              {item.done && !active ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <Icon className="h-4 w-4" />
              )}
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Action Plan Prefill Brief Banner */}
      {(prefillSourceTitle || specialRequirements.trim().length > 0) && step === 1 && (
        <div className="no-print space-y-2.5 rounded-2xl border border-primary-200/90 bg-primary-50/60 p-4 dark:border-primary-500/30 dark:bg-primary-500/10">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-primary-900 dark:text-primary-200">
                {t("writer.actionPlanPrefillTitle")}
                {prefillSourceTitle ? ` · ${prefillSourceTitle}` : ""}
              </div>
              {prefilledPlatforms && prefilledPlatforms.length > 0 && (
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-primary-800 dark:text-primary-300">
                  <span>{t("writer.actionPlanPlatformsHint")}</span>
                  {prefilledPlatforms.map((plat) => (
                    <span
                      key={plat}
                      className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-primary-700 dark:bg-slate-900/70 dark:text-primary-300"
                    >
                      {plat}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setSpecialRequirements("");
                setPrefillSourceTitle(null);
              }}
              aria-label={t("writer.actionPlanDismiss")}
              className="rounded-lg p-1 text-primary-700/70 hover:bg-primary-100 hover:text-primary-900 dark:text-primary-300 dark:hover:bg-primary-500/20"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div>
            <label
              htmlFor="writer-special-requirements"
              className="mb-1 block text-[11px] font-medium text-primary-900 dark:text-primary-200"
            >
              {t("writer.actionPlanRequirementsLabel")}
            </label>
            <textarea
              id="writer-special-requirements"
              rows={2}
              value={specialRequirements}
              onChange={(e) => setSpecialRequirements(e.target.value)}
              placeholder={t("writer.actionPlanRequirementsPlaceholder")}
              className="w-full rounded-xl border border-primary-200/80 bg-white px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-primary-500/30 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>
      )}

      {/* Active Step Content */}
      {step === 1 && (
        <BrandDnaStep
          brandUrl={brandUrl}
          onBrandUrlChange={setBrandUrl}
          brandDna={brandDna}
          onBrandDnaChange={setBrandDna}
          topic={topic}
          onTopicChange={setTopic}
          keywordsText={keywordsText}
          onKeywordsTextChange={setKeywordsText}
          language={language}
          onLanguageChange={setLanguage}
          tone={tone}
          onToneChange={setTone}
          targetWords={targetWords}
          onTargetWordsChange={setTargetWords}
          includeFaq={includeFaq}
          onIncludeFaqChange={setIncludeFaq}
          includeTable={includeTable}
          onIncludeTableChange={setIncludeTable}
          includeImages={includeImages}
          onIncludeImagesChange={setIncludeImages}
          llmConfigured={llmConfigured}
          isGenerating={isGenerating}
          onGenerate={handleGenerate}
          onStopGenerate={handleStopGenerate}
          onOpenSettings={onOpenSettings}
        />
      )}

      {step === 2 && (
        <ArticleOutputStep
          bundle={bundle}
          streamingMarkdown={streamingMarkdown}
          stage={stage}
          stageMessage={stageMessage}
          isGenerating={isGenerating}
          streamError={streamError}
          onUpdateMarkdown={(nextMd) => {
            setStreamingMarkdown(nextMd);
            setBundle((prev) => (prev ? { ...prev, markdown: nextMd } : prev));
          }}
          onCreateCoverCard={handleCreateCover}
          onGoRepurpose={() => setStep(3)}
          onPushFreepost={(draft) => setFreepostDraft(draft)}
        />
      )}

      {step === 3 && (
        <RepurposeStep
          bundle={bundle}
          brandDna={brandDna}
          language={language}
          restoredResult={restoredRepurpose}
          prefilledPlatforms={prefilledPlatforms}
          prefillHint={specialRequirements.trim() || undefined}
          onPushFreepost={(draft) => setFreepostDraft(draft)}
        />
      )}

      {/* Freepost 5-State Inline Drawer */}
      <FreepostDrawer
        open={freepostDraft !== null}
        onClose={() => setFreepostDraft(null)}
        draft={freepostDraft}
        sourceContext="article_signup"
      />
    </div>
  );
}
