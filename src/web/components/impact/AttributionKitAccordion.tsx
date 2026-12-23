import { Check, ChevronDown, ChevronUp, Code2, Copy, Link2 } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n/I18nProvider.js";
import { copyTextToClipboard, type GeoAttributionKit } from "../../lib/api.js";
import { cn } from "../../lib/cn.js";

export interface AttributionKitAccordionProps {
  kit: GeoAttributionKit;
}

export function AttributionKitAccordion({ kit }: AttributionKitAccordionProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [snippetTab, setSnippetTab] = useState<"ga4" | "plausible" | "umami">("ga4");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (id: string, value: string) => {
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    }
  };

  const activeSnippet = kit.snippets[snippetTab];

  return (
    <div className="no-print overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
      <button
        type="button"
        id="attribution-kit-toggle"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-600 dark:bg-primary-500/15 dark:text-primary-400">
            <Link2 className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              {t("impact.attributionTitle")}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {t("impact.attributionSubtitle")}
            </div>
          </div>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
        )}
      </button>

      {open && (
        <div className="space-y-5 border-t border-slate-100 p-5 dark:border-slate-800">
          {/* Per-Platform GEO UTM Links */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {t("impact.utmLinksTitle")}
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              {kit.utmLinks.map((link) => {
                const key = `utm-${link.platform}`;
                return (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        {link.label}
                      </div>
                      <div className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {link.url}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(key, link.url)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      {copiedId === key ? (
                        <Check className="h-3 w-3 text-emerald-500" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedId === key ? t("common.copied") : t("common.copy")}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Raw AI Referral Regex */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {t("impact.aiRegexTitle")}
              </span>
              <button
                type="button"
                onClick={() => handleCopy("ai-regex", kit.aiReferralRegex)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {copiedId === "ai-regex" ? (
                  <Check className="h-3 w-3 text-emerald-500" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copiedId === "ai-regex" ? t("common.copied") : t("common.copy")}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-emerald-300">
              {kit.aiReferralRegex}
            </pre>
          </div>

          {/* GA4 / Plausible / Umami Snippets */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Code2 className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" />
                {t("impact.analyticsSnippetsTitle")}
              </span>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-xl bg-slate-100 p-0.5 dark:bg-slate-800">
                  {(
                    [
                      { id: "ga4", label: "GA4 Regex" },
                      { id: "plausible", label: "Plausible" },
                      { id: "umami", label: "Umami" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSnippetTab(tab.id)}
                      className={cn(
                        "rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors",
                        snippetTab === tab.id
                          ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white"
                          : "text-slate-500 hover:text-slate-800 dark:text-slate-400",
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(`snippet-${snippetTab}`, activeSnippet.snippet)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {copiedId === `snippet-${snippetTab}` ? (
                    <Check className="h-3 w-3 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copiedId === `snippet-${snippetTab}` ? t("common.copied") : t("common.copy")}
                </button>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300">
              {activeSnippet.instructions}
            </p>
            <pre className="max-h-64 overflow-auto rounded-xl bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-slate-100">
              {activeSnippet.snippet}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
