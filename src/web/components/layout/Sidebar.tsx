import {
  FileText,
  FolderKanban,
  Languages,
  LayoutGrid,
  Monitor,
  Moon,
  Radar,
  Settings,
  Sun,
  TrendingUp,
} from "lucide-react";
import type { HealthResponse } from "../../../shared/index.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { cn } from "../../lib/cn.js";
import { type ThemeMode, useTheme } from "../../theme/ThemeProvider.js";
import { BrandMark } from "../common/BrandMark.js";

export type ActivePage = "intelligence" | "writer" | "cards" | "impact" | "library";

export interface SidebarProps {
  activePage: ActivePage;
  onNavigate: (page: ActivePage) => void;
  onOpenSettings: () => void;
  health?: HealthResponse;
}

export function Sidebar({ activePage, onNavigate, onOpenSettings, health }: SidebarProps) {
  const { locale, setLocale, t } = useI18n();
  const { theme, setTheme } = useTheme();

  const navItems: Array<{
    id: ActivePage;
    label: string;
    desc: string;
    icon: typeof FileText;
  }> = [
    {
      id: "intelligence",
      label: t("nav.intelligence"),
      desc: t("nav.intelligenceDesc"),
      icon: Radar,
    },
    {
      id: "writer",
      label: t("nav.writer"),
      desc: t("nav.writerDesc"),
      icon: FileText,
    },
    {
      id: "cards",
      label: t("nav.cards"),
      desc: t("nav.cardsDesc"),
      icon: LayoutGrid,
    },
    {
      id: "impact",
      label: t("nav.impact"),
      desc: t("nav.impactDesc"),
      icon: TrendingUp,
    },
    {
      id: "library",
      label: t("nav.library"),
      desc: t("nav.libraryDesc"),
      icon: FolderKanban,
    },
  ];

  const themeOptions: Array<{ id: ThemeMode; label: string; icon: typeof Sun }> = [
    { id: "light", label: t("nav.themeLight"), icon: Sun },
    { id: "dark", label: t("nav.themeDark"), icon: Moon },
    { id: "system", label: t("nav.themeSystem"), icon: Monitor },
  ];

  const llmConfigured = health?.capabilities.llmConfigured ?? false;
  const modeLabel = health?.mode === "hosted" ? t("app.hostedMode") : t("app.localMode");

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="no-print hidden h-screen w-64 shrink-0 flex-col border-r border-slate-200/90 bg-white dark:border-slate-800/90 dark:bg-slate-900 lg:flex">
        <div className="border-b border-slate-200/80 px-5 py-4 dark:border-slate-800/80">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-8 w-8 shrink-0" />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold tracking-tight text-slate-900 dark:text-white">
                {t("app.name")}
              </div>
              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {modeLabel}
                {health?.version ? ` · v${health.version}` : ""}
              </div>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] ring-1 ring-slate-200/70 dark:bg-slate-800/60 dark:ring-slate-700/70">
            <span
              className={cn(
                "h-2 w-2 shrink-0 rounded-full",
                llmConfigured ? "bg-emerald-500" : "bg-amber-400",
              )}
            />
            <span className="truncate font-medium text-slate-700 dark:text-slate-200">
              {llmConfigured
                ? `${t("app.llmReady")} · ${health?.capabilities.model ?? health?.capabilities.provider ?? ""}`
                : t("app.llmNotSet")}
            </span>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Main navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                id={`nav-${item.id}`}
                onClick={() => onNavigate(item.id)}
                className={cn(
                  "flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-all",
                  active
                    ? "bg-primary-50 text-primary-900 ring-1 ring-primary-200/80 dark:bg-primary-500/15 dark:text-white dark:ring-primary-500/30"
                    : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100",
                )}
              >
                <Icon
                  className={cn(
                    "mt-0.5 h-4 w-4 shrink-0",
                    active
                      ? "text-primary-600 dark:text-primary-400"
                      : "text-slate-400 dark:text-slate-500",
                  )}
                />
                <div className="min-w-0">
                  <div className="text-sm font-medium leading-tight">{item.label}</div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {item.desc}
                  </div>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="space-y-3 border-t border-slate-200/80 p-3.5 dark:border-slate-800/80">
          {/* Language Switcher */}
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              <Languages className="h-3.5 w-3.5" />
              {t("nav.language")}
            </span>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              <button
                type="button"
                id="lang-en"
                onClick={() => setLocale("en")}
                className={cn(
                  "rounded-md px-2 py-0.5 text-xs font-medium transition-colors",
                  locale === "en"
                    ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200",
                )}
              >
                EN
              </button>
              <button
                type="button"
                id="lang-zh"
                onClick={() => setLocale("zh")}
                className={cn(
                  "rounded-md px-2 py-0.5 text-xs font-medium transition-colors",
                  locale === "zh"
                    ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200",
                )}
              >
                中文
              </button>
            </div>
          </div>

          {/* Theme Switcher */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t("nav.theme")}
            </span>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              {themeOptions.map((opt) => {
                const Icon = opt.icon;
                const selected = theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    id={`theme-${opt.id}`}
                    title={opt.label}
                    aria-label={opt.label}
                    onClick={() => setTheme(opt.id)}
                    className={cn(
                      "rounded-md p-1.5 transition-colors",
                      selected
                        ? "bg-white text-primary-600 shadow-xs dark:bg-slate-700 dark:text-primary-400"
                        : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Settings Button */}
          <button
            type="button"
            id="open-settings-btn"
            onClick={onOpenSettings}
            className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700/80 dark:bg-slate-800/50 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <span className="inline-flex items-center gap-2">
              <Settings className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
              {t("nav.settings")}
            </span>
            <span
              className={cn(
                "rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                llmConfigured
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                  : "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
              )}
            >
              {llmConfigured ? "BYOK" : "0-Key"}
            </span>
          </button>

          <p className="text-center text-[10px] text-slate-400 dark:text-slate-500">
            {t("app.offlineNotice")}
          </p>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="no-print sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95 lg:hidden">
        <div className="flex items-center gap-2">
          <BrandMark className="h-7 w-7" />
          <span className="text-sm font-semibold text-slate-900 dark:text-white">
            {t("app.name")}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setLocale(locale === "en" ? "zh" : "en")}
            className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
          >
            {locale === "en" ? "中文" : "EN"}
          </button>
          <button
            type="button"
            aria-label={t("nav.theme")}
            onClick={() =>
              setTheme(theme === "light" ? "dark" : theme === "dark" ? "system" : "light")
            }
            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 dark:border-slate-700 dark:text-slate-300"
          >
            {theme === "dark" ? (
              <Moon className="h-4 w-4" />
            ) : theme === "light" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Monitor className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            aria-label={t("nav.settings")}
            onClick={onOpenSettings}
            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 dark:border-slate-700 dark:text-slate-300"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Mobile Bottom Tab Bar */}
      <nav
        className="no-print fixed inset-x-0 bottom-0 z-30 flex border-t border-slate-200 bg-white/95 px-2 py-1.5 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95 lg:hidden"
        aria-label="Mobile navigation"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={cn(
                "flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-lg px-1 py-1 text-[10px] font-medium transition-colors",
                active
                  ? "text-primary-600 dark:text-primary-400"
                  : "text-slate-500 dark:text-slate-400",
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="max-w-full truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
