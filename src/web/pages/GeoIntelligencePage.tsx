import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ClipboardCheck, ListChecks, Radar } from "lucide-react";
import { useEffect, useState } from "react";
import type {
  CitationProbeReport,
  CompetitorDiffReport,
  GeoActionPlan,
  VerifiableFactAudit,
} from "../../shared/index.js";
import {
  type ActionPlanDraftHandoff,
  ActionPlanSection,
} from "../components/intelligence/ActionPlanSection.js";
import { CompetitorIntelligenceSection } from "../components/intelligence/CompetitorIntelligenceSection.js";
import { FactAuditSection } from "../components/intelligence/FactAuditSection.js";
import { useI18n } from "../i18n/I18nProvider.js";
import { api } from "../lib/api.js";
import { cn } from "../lib/cn.js";

export type IntelligenceStep = "facts" | "competitors" | "action-plan";

export interface DiagnosticsSessionState {
  factAudit: VerifiableFactAudit | null;
  competitorDiff: CompetitorDiffReport | null;
  citationProbe: CitationProbeReport | null;
  actionPlan: GeoActionPlan | null;
}

export interface GeoIntelligencePageProps {
  llmConfigured: boolean;
  session: DiagnosticsSessionState;
  onUpdateSession: (patch: Partial<DiagnosticsSessionState>) => void;
  focusStep?: IntelligenceStep | null;
  focusCompSubTab?: "diff" | "probe" | null;
  onClearFocus?: () => void;
  onDraftInWriter: (prefill: ActionPlanDraftHandoff) => void;
  onOpenSettings: () => void;
}

export function GeoIntelligencePage({
  llmConfigured,
  session,
  onUpdateSession,
  focusStep,
  focusCompSubTab,
  onClearFocus,
  onDraftInWriter,
  onOpenSettings,
}: GeoIntelligencePageProps) {
  const { t } = useI18n();

  const [activeStep, setActiveStep] = useState<IntelligenceStep>("facts");
  const [compSubTab, setCompSubTab] = useState<"diff" | "probe">("diff");

  const [myUrl, setMyUrl] = useState("");
  const [myBrandName, setMyBrandName] = useState("");
  const [brandHydrated, setBrandHydrated] = useState(false);

  const brandQuery = useQuery({
    queryKey: ["brand", "current"],
    queryFn: api.getCurrentBrand,
  });

  useEffect(() => {
    if (brandHydrated || !brandQuery.data?.profile) {
      return;
    }
    const profile = brandQuery.data.profile;
    if (!myBrandName && profile.dna.name) {
      setMyBrandName(profile.dna.name);
    }
    if (!myUrl && (profile.url || profile.dna.url)) {
      setMyUrl(profile.url || profile.dna.url || "");
    }
    setBrandHydrated(true);
  }, [brandHydrated, brandQuery.data, myBrandName, myUrl]);

  useEffect(() => {
    if (focusStep) {
      setActiveStep(focusStep);
    }
    if (focusCompSubTab) {
      setCompSubTab(focusCompSubTab);
    }
    if (focusStep || focusCompSubTab) {
      onClearFocus?.();
    }
  }, [focusStep, focusCompSubTab, onClearFocus]);

  const steps: Array<{
    id: IntelligenceStep;
    label: string;
    icon: typeof ClipboardCheck;
    done: boolean;
    badge: string;
  }> = [
    {
      id: "facts",
      label: t("intelligence.stepFacts"),
      icon: ClipboardCheck,
      done: session.factAudit !== null,
      badge: session.factAudit
        ? `${Math.round(session.factAudit.overallScore)}/100`
        : t("intelligence.zeroKeyPill"),
    },
    {
      id: "competitors",
      label: t("intelligence.stepCompetitors"),
      icon: Radar,
      done: session.competitorDiff !== null || session.citationProbe !== null,
      badge: session.citationProbe
        ? `${session.citationProbe.myMentionRate.toFixed(0)}% SOV`
        : session.competitorDiff
          ? `${session.competitorDiff.advantages.length} gaps`
          : t("intelligence.byokPill"),
    },
    {
      id: "action-plan",
      label: t("intelligence.stepActionPlan"),
      icon: ListChecks,
      done: session.actionPlan !== null,
      badge: session.actionPlan
        ? `${session.actionPlan.modifySiteTasks.length + session.actionPlan.createContentTasks.length} tasks`
        : t("intelligence.zeroKeyPill"),
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-20 lg:pb-8">
      {/* Header */}
      <div className="no-print flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t("intelligence.title")}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {t("intelligence.subtitle")}
          </p>
        </div>

        {(session.factAudit || session.competitorDiff || session.citationProbe) &&
          activeStep !== "action-plan" && (
            <button
              type="button"
              onClick={() => setActiveStep("action-plan")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 dark:bg-primary-600 dark:hover:bg-primary-700"
            >
              <ListChecks className="h-3.5 w-3.5" />
              {t("intelligence.buildPlanShortcut")}
            </button>
          )}
      </div>

      {/* 3-Step Diagnostic Navigation Bar */}
      <div className="no-print grid grid-cols-1 gap-2 rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-xs dark:border-slate-800 dark:bg-slate-900 md:grid-cols-3">
        {steps.map((item) => {
          const Icon = item.icon;
          const active = activeStep === item.id;
          return (
            <button
              key={item.id}
              type="button"
              id={`intel-step-${item.id}`}
              onClick={() => setActiveStep(item.id)}
              className={cn(
                "flex items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-left text-xs font-semibold transition-all",
                active
                  ? "bg-primary-600 text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white",
              )}
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                {item.done && !active ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                ) : (
                  <Icon className="h-4 w-4 shrink-0" />
                )}
                <span className="truncate">{item.label}</span>
              </span>
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold",
                  active
                    ? "bg-white/20 text-white"
                    : item.done
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                      : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400",
                )}
              >
                {item.badge}
              </span>
            </button>
          );
        })}
      </div>

      {/* Active Section */}
      {activeStep === "facts" && (
        <FactAuditSection
          url={myUrl}
          onUrlChange={setMyUrl}
          brandName={myBrandName}
          onBrandNameChange={setMyBrandName}
          audit={session.factAudit}
          onAuditComplete={(audit) => onUpdateSession({ factAudit: audit })}
          onNextCompetitors={() => setActiveStep("competitors")}
        />
      )}

      {activeStep === "competitors" && (
        <CompetitorIntelligenceSection
          myUrl={myUrl}
          onMyUrlChange={setMyUrl}
          myBrandName={myBrandName}
          onMyBrandNameChange={setMyBrandName}
          llmConfigured={llmConfigured}
          onOpenSettings={onOpenSettings}
          competitorDiff={session.competitorDiff}
          onCompetitorDiffComplete={(report) => onUpdateSession({ competitorDiff: report })}
          citationProbe={session.citationProbe}
          onCitationProbeComplete={(report) => onUpdateSession({ citationProbe: report })}
          initialSubTab={compSubTab}
        />
      )}

      {activeStep === "action-plan" && (
        <ActionPlanSection
          myUrl={myUrl}
          onMyUrlChange={setMyUrl}
          myBrandName={myBrandName}
          onMyBrandNameChange={setMyBrandName}
          factAudit={session.factAudit}
          competitorDiff={session.competitorDiff}
          citationProbe={session.citationProbe}
          actionPlan={session.actionPlan}
          onActionPlanComplete={(plan) => onUpdateSession({ actionPlan: plan })}
          onDraftInWriter={onDraftInWriter}
        />
      )}
    </div>
  );
}
