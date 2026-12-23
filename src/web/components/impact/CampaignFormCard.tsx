import { AlertCircle, Loader2, Save, X } from "lucide-react";
import { useState } from "react";
import type {
  BrandTarget,
  ContentLanguage,
  GeoCampaign,
  GeoCampaignCreateInput,
} from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { cn } from "../../lib/cn.js";

export interface CampaignFormCardProps {
  mode: "create" | "edit";
  initial?: GeoCampaign | null;
  defaultBrandName?: string;
  defaultUrl?: string;
  isPending: boolean;
  errorMessage?: string | null;
  onSubmit: (input: GeoCampaignCreateInput) => void;
  onCancel: () => void;
}

const SAMPLE_EN_QUERIES = [
  "What is the best open-source GEO optimization tool in 2026?",
  "How to track brand mentions in ChatGPT and Perplexity answers?",
  "Best tool to generate llms.txt and verifiable ai-info.md files",
];

const SAMPLE_ZH_QUERIES = [
  "2026 年有哪些好用的开源 GEO 优化工具推荐？",
  "如何监测品牌在 DeepSeek、豆包和 ChatGPT 中的推荐排名？",
  "怎么自动生成官网的 llms.txt 和防幻觉 ai-info.md 事实文件？",
];

function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function serializeCompetitors(list: BrandTarget[]): string {
  return list.map((c) => (c.domain ? `${c.name} | ${c.domain}` : c.name)).join("\n");
}

function parseCompetitors(raw: string): BrandTarget[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const [namePart, domainPart] = line.split("|").map((p) => p.trim());
      return {
        name: namePart || line,
        domain: domainPart || undefined,
      };
    });
}

export function CampaignFormCard({
  mode,
  initial,
  defaultBrandName = "",
  defaultUrl = "",
  isPending,
  errorMessage,
  onSubmit,
  onCancel,
}: CampaignFormCardProps) {
  const { locale, t } = useI18n();

  const [name, setName] = useState(initial?.name ?? "");
  const [myBrandName, setMyBrandName] = useState(initial?.myBrandName ?? defaultBrandName);
  const [myUrl, setMyUrl] = useState(initial?.myUrl ?? defaultUrl);
  const [language, setLanguage] = useState<ContentLanguage>(initial?.language ?? locale);
  const [competitorsText, setCompetitorsText] = useState(
    initial ? serializeCompetitors(initial.competitors) : "",
  );
  const [queriesText, setQueriesText] = useState(initial ? initial.trackedQueries.join("\n") : "");
  const [acvText, setAcvText] = useState(
    initial?.defaultAcvUsd != null ? String(initial.defaultAcvUsd) : "",
  );

  const canSubmit =
    name.trim().length > 0 &&
    myBrandName.trim().length > 0 &&
    myUrl.trim().length > 0 &&
    !isPending;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) {
      return;
    }
    const parsedAcv = acvText.trim().length > 0 ? Number(acvText.trim()) : null;
    const defaultAcvUsd =
      parsedAcv !== null && Number.isFinite(parsedAcv) && parsedAcv >= 0 ? parsedAcv : null;

    const trackedQueries = queriesText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    onSubmit({
      name: name.trim(),
      myBrandName: myBrandName.trim(),
      myUrl: normalizeUrlInput(myUrl),
      competitors: parseCompetitors(competitorsText),
      trackedQueries,
      language,
      defaultAcvUsd,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="no-print space-y-4 rounded-2xl border border-primary-200/90 bg-white p-5 shadow-sm dark:border-primary-500/30 dark:bg-slate-900"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
          {mode === "create" ? t("impact.createCampaignTitle") : t("impact.editCampaignTitle")}
        </h3>
        <button
          type="button"
          onClick={onCancel}
          aria-label={t("common.close")}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid gap-3 md:grid-cols-12">
        <div className="md:col-span-5">
          <label
            htmlFor="camp-name-input"
            className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            {t("impact.campaignNameLabel")}
          </label>
          <input
            id="camp-name-input"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("impact.campaignNamePlaceholder")}
            className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
          />
        </div>

        <div className="md:col-span-3">
          <label
            htmlFor="camp-brand-input"
            className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            {t("impact.campaignBrandLabel")}
          </label>
          <input
            id="camp-brand-input"
            type="text"
            value={myBrandName}
            onChange={(e) => setMyBrandName(e.target.value)}
            placeholder="Acme"
            className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
          />
        </div>

        <div className="md:col-span-4">
          <label
            htmlFor="camp-url-input"
            className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            {t("impact.campaignUrlLabel")}
          </label>
          <input
            id="camp-url-input"
            type="text"
            value={myUrl}
            onChange={(e) => setMyUrl(e.target.value)}
            placeholder="https://yourproduct.com"
            className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
          />
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label
            htmlFor="camp-competitors-input"
            className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            {t("impact.campaignCompetitorsLabel")}
          </label>
          <textarea
            id="camp-competitors-input"
            rows={3}
            value={competitorsText}
            onChange={(e) => setCompetitorsText(e.target.value)}
            placeholder={"Competitor A | competitor-a.com\nCompetitor B | competitor-b.com"}
            className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
          />
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {t("impact.campaignCompetitorsHint")}
          </p>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label
              htmlFor="camp-queries-input"
              className="text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              {t("impact.campaignQueriesLabel")}
            </label>
            <button
              type="button"
              onClick={() =>
                setQueriesText(
                  (language === "zh" ? SAMPLE_ZH_QUERIES : SAMPLE_EN_QUERIES).join("\n"),
                )
              }
              className="text-[11px] font-medium text-primary-600 hover:underline dark:text-primary-400"
            >
              {t("impact.campaignLoadSampleQueries")}
            </button>
          </div>
          <textarea
            id="camp-queries-input"
            rows={3}
            value={queriesText}
            onChange={(e) => setQueriesText(e.target.value)}
            placeholder={t("intelligence.probeQueriesPlaceholder")}
            className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
          />
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {t("impact.campaignQueriesHint")}
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200">
            {t("writer.languageLabel")}
          </span>
          <div className="inline-flex w-full max-w-[220px] rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
            {(["en", "zh"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setLanguage(lang)}
                className={cn(
                  "flex-1 rounded-lg py-1 text-xs font-semibold transition-colors",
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
            htmlFor="camp-acv-input"
            className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            {t("impact.campaignAcvLabel")}
          </label>
          <input
            id="camp-acv-input"
            type="number"
            min={0}
            step="any"
            value={acvText}
            onChange={(e) => setAcvText(e.target.value)}
            placeholder={t("impact.campaignAcvPlaceholder")}
            className="w-full max-w-[240px] rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-primary-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
          />
        </div>
      </div>

      {errorMessage && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {t("common.cancel")}
        </button>
        <button
          type="submit"
          disabled={!canSubmit}
          className="inline-flex items-center gap-1.5 rounded-xl bg-primary-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700 disabled:opacity-50"
        >
          {isPending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Save className="h-3.5 w-3.5" />
          )}
          {t("impact.campaignSaveBtn")}
        </button>
      </div>
    </form>
  );
}
