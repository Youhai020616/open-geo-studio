import { AlertCircle, AlertTriangle, CheckCircle2, ExternalLink, Info } from "lucide-react";
import { getPlatformFreeToolLink, type LintResult } from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { cn } from "../../lib/cn.js";

export interface PlatformLintBarProps {
  lint: LintResult;
  compact?: boolean;
  showAttribution?: boolean;
  toolContext?: "linter" | "cover" | "similarity";
  className?: string;
}

export function PlatformLintBar({
  lint,
  compact = false,
  showAttribution = true,
  toolContext = "linter",
  className,
}: PlatformLintBarProps) {
  const { locale, t } = useI18n();
  const toolLink = getPlatformFreeToolLink(lint.platform, {
    locale,
    context: toolContext,
  });

  const countingLabel =
    lint.metrics.counting === "x-weighted"
      ? t("lint.countingWeighted")
      : lint.metrics.counting === "utf16"
        ? t("lint.countingUtf16")
        : t("lint.countingChars");

  const titleOver =
    (lint.metrics.titleLimitMax !== null &&
      lint.metrics.titleLength > lint.metrics.titleLimitMax) ||
    (lint.metrics.titleLimitMin !== null &&
      lint.metrics.titleLength > 0 &&
      lint.metrics.titleLength < lint.metrics.titleLimitMin);

  const bodyOver = lint.metrics.bodyLength > lint.metrics.bodyLimit;
  const topicsOver =
    lint.metrics.topicLimit !== null && lint.metrics.topicCount > lint.metrics.topicLimit;
  const mediaOver =
    (lint.metrics.mediaLimit > 0 && lint.metrics.mediaCount > lint.metrics.mediaLimit) ||
    (lint.rule.mediaRule === "required" && lint.metrics.mediaCount === 0) ||
    (lint.metrics.mediaLimit === 0 && lint.metrics.mediaCount > 0);

  return (
    <div
      className={cn(
        "rounded-xl border border-slate-200/90 bg-slate-50/75 dark:border-slate-800 dark:bg-slate-900/60",
        compact ? "p-3" : "p-4",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {lint.status === "ready" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {t("lint.ready")}
            </span>
          ) : lint.status === "warning" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30">
              <AlertTriangle className="h-3.5 w-3.5" />
              {t("lint.warnings", { count: lint.warningCount })}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 ring-1 ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30">
              <AlertCircle className="h-3.5 w-3.5" />
              {t("lint.errors", { count: lint.errorCount })}
            </span>
          )}

          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
            {locale === "zh" ? lint.rule.zhName : lint.rule.name}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
          {lint.rule.titleRule !== "none" && (
            <span
              className={cn(
                "rounded-md px-2 py-0.5 tabular-nums ring-1",
                titleOver
                  ? "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30"
                  : "bg-white text-slate-600 ring-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:ring-slate-700",
              )}
            >
              {t("lint.titleMetric")}: {lint.metrics.titleLength}
              {lint.metrics.titleLimitMax !== null ? `/${lint.metrics.titleLimitMax}` : ""}
            </span>
          )}

          <span
            className={cn(
              "rounded-md px-2 py-0.5 tabular-nums ring-1",
              bodyOver
                ? "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30"
                : "bg-white text-slate-600 ring-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:ring-slate-700",
            )}
          >
            {t("lint.bodyMetric")}: {lint.metrics.bodyLength}/{lint.metrics.bodyLimit}{" "}
            <span className="text-slate-400 dark:text-slate-500">({countingLabel})</span>
          </span>

          {(lint.metrics.topicLimit !== null || lint.metrics.topicCount > 0) && (
            <span
              className={cn(
                "rounded-md px-2 py-0.5 tabular-nums ring-1",
                topicsOver
                  ? "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30"
                  : "bg-white text-slate-600 ring-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:ring-slate-700",
              )}
            >
              {t("lint.topicsMetric")}: {lint.metrics.topicCount}
              {lint.metrics.topicLimit !== null ? `/${lint.metrics.topicLimit}` : ""}
            </span>
          )}

          {(lint.metrics.mediaLimit > 0 ||
            lint.rule.mediaRule === "required" ||
            lint.metrics.mediaCount > 0) && (
            <span
              className={cn(
                "rounded-md px-2 py-0.5 tabular-nums ring-1",
                mediaOver
                  ? "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30"
                  : "bg-white text-slate-600 ring-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:ring-slate-700",
              )}
            >
              {t("lint.mediaMetric")}: {lint.metrics.mediaCount}/{lint.metrics.mediaLimit}
            </span>
          )}
        </div>
      </div>

      {lint.issues.length > 0 ? (
        <ul className="mt-2.5 space-y-1.5">
          {lint.issues.map((issue) => (
            <li
              key={`${issue.code}:${issue.field}:${issue.message}`}
              className={cn(
                "flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-xs",
                issue.severity === "error" &&
                  "bg-rose-50/90 text-rose-800 dark:bg-rose-500/10 dark:text-rose-200",
                issue.severity === "warning" &&
                  "bg-amber-50/90 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200",
                issue.severity === "info" &&
                  "bg-sky-50/90 text-sky-900 dark:bg-sky-500/10 dark:text-sky-200",
              )}
            >
              {issue.severity === "error" ? (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
              ) : issue.severity === "warning" ? (
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              ) : (
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
              )}
              <span className="leading-relaxed">{issue.message}</span>
            </li>
          ))}
        </ul>
      ) : (
        !compact && (
          <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">
            {t("lint.noIssues")}
          </p>
        )
      )}

      {showAttribution && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <span>{t("lint.attribution")}</span>
          <a
            href={toolLink.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-primary-600 transition-colors hover:text-primary-700 dark:text-primary-400 dark:hover:text-primary-300"
          >
            {locale === "zh" ? toolLink.labelZh : toolLink.labelEn}
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}
    </div>
  );
}
