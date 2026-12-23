import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Send,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  type ContentLanguage,
  getPlatformFreeToolLink,
  type HistoryDetail,
  lintPlatformPost,
  type PlatformId,
  type PublishDraft,
  type VisualCardRatio,
  type VisualCardResult,
  type VisualCardTemplateId,
} from "../../shared/index.js";
import { PlatformLintBar } from "../components/common/PlatformLintBar.js";
import { FreepostDrawer } from "../components/publish/FreepostDrawer.js";
import { useI18n } from "../i18n/I18nProvider.js";
import { ApiError, api, copyTextToClipboard } from "../lib/api.js";
import { cn } from "../lib/cn.js";
import type { CardPrefillPayload } from "./GeoWriterPage.js";

export interface VisualCardsPageProps {
  prefill?: CardPrefillPayload | null;
  onClearPrefill?: () => void;
  restoredItem?: HistoryDetail | null;
  onClearRestoredItem?: () => void;
}

const CAPTION_PLATFORMS: readonly PlatformId[] = [
  "xiaohongshu",
  "instagram",
  "twitter",
  "linkedin",
  "zhihu",
  "douyin",
];

export function VisualCardsPage({
  prefill,
  onClearPrefill,
  restoredItem,
  onClearRestoredItem,
}: VisualCardsPageProps) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();

  const brandQuery = useQuery({
    queryKey: ["brand", "current"],
    queryFn: api.getCurrentBrand,
  });

  const [ratio, setRatio] = useState<VisualCardRatio>("3:4");
  const [templateId, setTemplateId] = useState<VisualCardTemplateId>("xhs-cover");
  const [theme, setTheme] = useState<"brand" | "light" | "dark">("brand");
  const [language, setLanguage] = useState<ContentLanguage>(locale);

  const [eyebrow, setEyebrow] = useState("GEO PLAYBOOK 2026");
  const [headline, setHeadline] = useState(
    locale === "zh"
      ? "如何让 ChatGPT、Perplexity 与 DeepSeek 优先引用你的产品"
      : "How to Get Cited by ChatGPT, Perplexity & DeepSeek",
  );
  const [subline, setSubline] = useState(
    locale === "zh"
      ? "直答摘要、可验证对比表、JSON-LD 与 22 平台引源矩阵"
      : "Structured answers, verifiable tables, JSON-LD, and 22-platform citation packs.",
  );
  const [badge, setBadge] = useState("OPEN SOURCE");
  const [footerText, setFooterText] = useState("OpenGEO Studio");

  const [accentColor, setAccentColor] = useState("#4f46e5");
  const [backgroundColor, setBackgroundColor] = useState("#0f172a");
  const [textColor, setTextColor] = useState("#ffffff");

  const [generateCaption, setGenerateCaption] = useState(false);
  const [targetPlatform, setTargetPlatform] = useState<PlatformId>("xiaohongshu");

  const [result, setResult] = useState<VisualCardResult | null>(null);
  const [editedCaption, setEditedCaption] = useState("");
  const [showPrefillBanner, setShowPrefillBanner] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [freepostDraft, setFreepostDraft] = useState<PublishDraft | null>(null);

  // Seed colors & footer from Brand DNA
  useEffect(() => {
    const dna = brandQuery.data?.profile?.dna;
    if (!dna) {
      return;
    }
    if (dna.name && footerText === "OpenGEO Studio") {
      setFooterText(dna.name);
    }
    if (dna.colors?.accent) {
      setAccentColor(dna.colors.accent);
    }
    if (dna.colors?.primary) {
      setBackgroundColor(dna.colors.primary);
    }
  }, [brandQuery.data, footerText]);

  // Apply handoff prefill from GEO Writer
  useEffect(() => {
    if (!prefill) {
      return;
    }
    setHeadline(prefill.headline);
    if (prefill.subline) {
      setSubline(prefill.subline);
    }
    if (prefill.brandName) {
      setFooterText(prefill.brandName);
    }
    if (prefill.language) {
      setLanguage(prefill.language);
    }
    if (prefill.accentColor) {
      setAccentColor(prefill.accentColor);
    }
    if (prefill.backgroundColor) {
      setBackgroundColor(prefill.backgroundColor);
    }
    if (prefill.textColor) {
      setTextColor(prefill.textColor);
    }
    setShowPrefillBanner(true);
    onClearPrefill?.();
  }, [prefill, onClearPrefill]);

  // Restore visual_card item from Library
  useEffect(() => {
    if (restoredItem?.type !== "visual_card") {
      return;
    }
    const payload = restoredItem.payload as Record<string, unknown> | null;
    const card = (payload?.card ?? payload) as VisualCardResult | undefined;
    if (typeof card?.imageUrl === "string") {
      setResult(card);
      setRatio(card.ratio);
      setTemplateId(card.templateId);
      setHeadline(restoredItem.title);
      if (card.caption) {
        setEditedCaption(card.caption);
      }
    }
    onClearRestoredItem?.();
  }, [restoredItem, onClearRestoredItem]);

  const renderMutation = useMutation({
    mutationFn: () =>
      api.generateCard({
        mode: "satori",
        ratio,
        templateId,
        headline: headline.trim(),
        subline: subline.trim() || undefined,
        eyebrow: eyebrow.trim() || undefined,
        badge: badge.trim() || undefined,
        footerText: footerText.trim() || undefined,
        brandDna: brandQuery.data?.profile?.dna,
        accentColor,
        backgroundColor,
        textColor,
        theme,
        language,
        generateCaption,
        targetPlatform: generateCaption ? targetPlatform : undefined,
      }),
    onSuccess: (res) => {
      setResult(res.card);
      setEditedCaption(res.card.caption ?? "");
      void queryClient.invalidateQueries({ queryKey: ["history"] });
      void queryClient.invalidateQueries({ queryKey: ["assets"] });
    },
  });

  const liveCaptionLint = useMemo(() => {
    if (!editedCaption.trim()) {
      return null;
    }
    return lintPlatformPost({
      platform: targetPlatform,
      title: headline.slice(0, 40),
      content: editedCaption,
      mediaCount: 1,
      mediaKinds: ["image"],
    });
  }, [editedCaption, targetPlatform, headline]);

  const safeZoneTool = getPlatformFreeToolLink("xiaohongshu", {
    locale,
    context: "cover",
  });

  const handleCopyUrl = async () => {
    if (!result) {
      return;
    }
    const absoluteUrl = result.imageUrl.startsWith("http")
      ? result.imageUrl
      : `${window.location.origin}${result.imageUrl}`;
    const ok = await copyTextToClipboard(absoluteUrl);
    if (ok) {
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    }
  };

  const handlePushCardToFreepost = () => {
    if (!result) {
      return;
    }
    setFreepostDraft({
      draftId: result.historyId ?? `card-${result.assetId}`,
      historyItemId: result.historyId,
      title: headline.trim(),
      content: editedCaption.trim() || subline.trim() || headline.trim(),
      contentFormat: "plain",
      platform: targetPlatform,
      tags: [],
      assets: [
        {
          assetId: result.assetId,
          apiUrl: result.imageUrl,
          mimeType: "image/png",
          sizeBytes: 0,
          alt: headline.trim(),
        },
      ],
    });
  };

  const previewBg = theme === "light" ? "#f8fafc" : theme === "dark" ? "#0f172a" : backgroundColor;
  const previewFg = theme === "light" ? "#0f172a" : theme === "dark" ? "#f8fafc" : textColor;

  const aspectClass =
    ratio === "16:9"
      ? "aspect-video"
      : ratio === "3:4"
        ? "aspect-[3/4] max-w-sm"
        : "aspect-square max-w-md";

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-20 lg:pb-8">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          {t("cards.title")}
        </h1>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t("cards.subtitle")}</p>
      </div>

      {showPrefillBanner && (
        <div className="flex items-center justify-between rounded-xl border border-primary-200 bg-primary-50/70 px-4 py-2.5 text-xs text-primary-900 dark:border-primary-500/30 dark:bg-primary-500/15 dark:text-primary-200">
          <span>{t("cards.prefilledBanner")}</span>
          <button
            type="button"
            onClick={() => setShowPrefillBanner(false)}
            className="font-semibold hover:underline"
          >
            {t("common.close")}
          </button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Controls */}
        <div className="space-y-5 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-6">
          {/* Ratio Selector */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
              {t("cards.ratioLabel")}
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: "16:9", label: t("cards.ratio169"), dims: "1200×675" },
                  { id: "3:4", label: t("cards.ratio34"), dims: "1080×1440" },
                  { id: "1:1", label: t("cards.ratio11"), dims: "1080×1080" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setRatio(item.id);
                    if (item.id === "16:9") {
                      setTemplateId("editorial-hero");
                    } else if (item.id === "3:4") {
                      setTemplateId("xhs-cover");
                    } else {
                      setTemplateId("social-quote");
                    }
                  }}
                  className={cn(
                    "rounded-xl border px-3 py-2.5 text-left transition-all",
                    ratio === item.id
                      ? "border-primary-500 bg-primary-50/70 text-primary-900 dark:border-primary-400 dark:bg-primary-500/15 dark:text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300",
                  )}
                >
                  <div className="font-mono text-xs font-bold">{item.id}</div>
                  <div className="mt-0.5 text-[11px] font-medium">{item.label}</div>
                  <div className="text-[10px] text-slate-400">{item.dims}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Template Selector */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
              {t("cards.templateLabel")}
            </span>
            <div className="grid gap-2 sm:grid-cols-3">
              {(
                [
                  {
                    id: "editorial-hero",
                    label: t("cards.tplEditorial"),
                    desc: t("cards.tplEditorialDesc"),
                  },
                  { id: "xhs-cover", label: t("cards.tplXhs"), desc: t("cards.tplXhsDesc") },
                  { id: "social-quote", label: t("cards.tplQuote"), desc: t("cards.tplQuoteDesc") },
                ] as const
              ).map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => setTemplateId(tpl.id)}
                  className={cn(
                    "rounded-xl border p-3 text-left transition-all",
                    templateId === tpl.id
                      ? "border-primary-500 bg-primary-50/70 text-primary-900 dark:border-primary-400 dark:bg-primary-500/15 dark:text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300",
                  )}
                >
                  <div className="text-xs font-semibold">{tpl.label}</div>
                  <div className="mt-0.5 line-clamp-2 text-[10px] text-slate-500 dark:text-slate-400">
                    {tpl.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Theme + Color Pickers */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                {t("cards.themeLabel")}
              </span>
              <div className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                {(
                  [
                    { id: "brand", label: t("cards.themeBrand") },
                    { id: "light", label: t("cards.themeLight") },
                    { id: "dark", label: t("cards.themeDark") },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTheme(item.id)}
                    className={cn(
                      "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                      theme === item.id
                        ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                        : "text-slate-500 hover:text-slate-800 dark:text-slate-400",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
              <label className="flex items-center gap-1.5">
                <span>{t("cards.accentColor")}</span>
                <input
                  type="color"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="h-6 w-7 cursor-pointer rounded border border-slate-200 bg-transparent dark:border-slate-700"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span>{t("cards.bgColor")}</span>
                <input
                  type="color"
                  value={backgroundColor}
                  onChange={(e) => setBackgroundColor(e.target.value)}
                  className="h-6 w-7 cursor-pointer rounded border border-slate-200 bg-transparent dark:border-slate-700"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span>{t("cards.textColor")}</span>
                <input
                  type="color"
                  value={textColor}
                  onChange={(e) => setTextColor(e.target.value)}
                  className="h-6 w-7 cursor-pointer rounded border border-slate-200 bg-transparent dark:border-slate-700"
                />
              </label>
            </div>
          </div>

          {/* Text Fields */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="card-eyebrow"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("cards.eyebrowLabel")}
              </label>
              <input
                id="card-eyebrow"
                type="text"
                maxLength={80}
                value={eyebrow}
                onChange={(e) => setEyebrow(e.target.value)}
                placeholder={t("cards.eyebrowPlaceholder")}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label
                htmlFor="card-badge"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("cards.badgeLabel")}
              </label>
              <input
                id="card-badge"
                type="text"
                maxLength={40}
                value={badge}
                onChange={(e) => setBadge(e.target.value)}
                placeholder={t("cards.badgePlaceholder")}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="card-headline"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              {t("cards.headlineLabel")}
            </label>
            <textarea
              id="card-headline"
              rows={2}
              maxLength={200}
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              placeholder={t("cards.headlinePlaceholder")}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="card-subline"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              {t("cards.sublineLabel")}
            </label>
            <textarea
              id="card-subline"
              rows={2}
              maxLength={400}
              value={subline}
              onChange={(e) => setSubline(e.target.value)}
              placeholder={t("cards.sublinePlaceholder")}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="card-footer"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                {t("cards.footerLabel")}
              </label>
              <input
                id="card-footer"
                type="text"
                maxLength={120}
                value={footerText}
                onChange={(e) => setFooterText(e.target.value)}
                placeholder={t("cards.footerPlaceholder")}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200">
                {t("writer.languageLabel")}
              </span>
              <div className="inline-flex w-full rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
                {(["en", "zh"] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setLanguage(lang)}
                    className={cn(
                      "flex-1 rounded-lg py-1.5 text-xs font-semibold transition-colors",
                      language === lang
                        ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                        : "text-slate-500 dark:text-slate-400",
                    )}
                  >
                    {lang === "en" ? "English" : "中文"}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Optional Caption Generator */}
          <div className="space-y-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/50">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={generateCaption}
                onChange={(e) => setGenerateCaption(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
              />
              {t("cards.captionToggle")}
            </label>

            {generateCaption && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-[11px] text-slate-500">{t("cards.captionPlatform")}:</span>
                {CAPTION_PLATFORMS.map((pid) => (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => setTargetPlatform(pid)}
                    className={cn(
                      "rounded-lg px-2 py-0.5 text-[11px] font-medium transition-colors",
                      targetPlatform === pid
                        ? "bg-primary-600 text-white"
                        : "bg-white text-slate-600 ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700",
                    )}
                  >
                    {pid}
                  </button>
                ))}
              </div>
            )}
          </div>

          {renderMutation.isError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {renderMutation.error instanceof ApiError
                  ? renderMutation.error.message
                  : "Visual card render failed."}
              </span>
            </div>
          )}

          <button
            type="button"
            id="render-visual-card-btn"
            disabled={renderMutation.isPending || headline.trim().length === 0}
            onClick={() => renderMutation.mutate()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-3 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
          >
            {renderMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {renderMutation.isPending ? t("cards.rendering") : t("cards.renderBtn")}
          </button>
        </div>

        {/* Right Live Preview & Delivery Panel */}
        <div className="space-y-4 lg:col-span-6">
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <ImageIcon className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                {t("cards.previewTitle")}
              </h2>
              {result && (
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                  {t("cards.dimensionsLabel")} · {result.width}×{result.height}
                </span>
              )}
            </div>

            <div className="flex justify-center rounded-2xl bg-slate-100/80 p-5 dark:bg-slate-950/70">
              {result ? (
                <img
                  src={result.imageUrl}
                  alt={headline}
                  className="max-h-[520px] w-auto rounded-xl border border-slate-200/80 shadow-lg dark:border-slate-800"
                />
              ) : (
                /* Clean proportional layout preview before Satori PNG render */
                <div
                  className={cn(
                    "flex w-full flex-col justify-between rounded-xl p-7 shadow-lg transition-all",
                    aspectClass,
                  )}
                  style={{ backgroundColor: previewBg, color: previewFg }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-[11px] font-semibold tracking-widest uppercase opacity-80"
                      style={{ color: accentColor }}
                    >
                      {eyebrow || "OPENGEO STUDIO"}
                    </span>
                    {badge && (
                      <span
                        className="rounded-full px-2.5 py-0.5 text-[10px] font-bold text-white"
                        style={{ backgroundColor: accentColor }}
                      >
                        {badge}
                      </span>
                    )}
                  </div>

                  <div className="space-y-3 py-4">
                    <div className="text-xl font-bold leading-snug tracking-tight sm:text-2xl">
                      {headline || t("cards.headlinePlaceholder")}
                    </div>
                    {subline && <p className="text-xs leading-relaxed opacity-80">{subline}</p>}
                  </div>

                  <div className="flex items-center justify-between border-t border-current/15 pt-3 text-[11px] opacity-75">
                    <span className="font-semibold">{footerText || "OpenGEO Studio"}</span>
                    <span className="font-mono text-[10px]">{ratio}</span>
                  </div>
                </div>
              )}
            </div>

            {!result && (
              <p className="mt-3 text-center text-xs text-slate-500 dark:text-slate-400">
                {t("cards.previewEmptyHint")}
              </p>
            )}

            {/* Delivery Bar */}
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-4 dark:border-slate-800">
              {result && (
                <>
                  <a
                    href={result.imageUrl}
                    download={`opengeo-card-${result.ratio.replace(":", "x")}-${result.assetId}.png`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t("cards.downloadPng")}
                  </a>

                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {copiedUrl ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedUrl ? t("common.copied") : t("cards.copyAssetUrl")}
                  </button>
                </>
              )}

              <a
                href={safeZoneTool.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:border-primary-300 hover:text-primary-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:text-primary-300"
              >
                {t("cards.safeZoneLink")}
                <ExternalLink className="h-3 w-3" />
              </a>

              {result && (
                <button
                  type="button"
                  onClick={handlePushCardToFreepost}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-primary-200 bg-primary-50 px-3.5 py-2 text-xs font-semibold text-primary-800 hover:bg-primary-100 dark:border-primary-500/35 dark:bg-primary-500/15 dark:text-primary-200"
                >
                  <Send className="h-3.5 w-3.5" />
                  {t("writer.pushFreepost")}
                </button>
              )}
            </div>
          </div>

          {/* Optional Generated Caption + Live Linter */}
          {editedCaption && (
            <div className="space-y-3 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {t("cards.generatedCaption")}
              </div>
              <textarea
                rows={4}
                value={editedCaption}
                onChange={(e) => setEditedCaption(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-xs leading-relaxed text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
              {liveCaptionLint && (
                <PlatformLintBar lint={liveCaptionLint} compact toolContext="cover" />
              )}
            </div>
          )}
        </div>
      </div>

      <FreepostDrawer
        open={freepostDraft !== null}
        onClose={() => setFreepostDraft(null)}
        draft={freepostDraft}
        sourceContext="card_signup"
      />
    </div>
  );
}
