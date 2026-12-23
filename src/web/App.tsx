import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type {
  CitationProbeReport,
  CompetitorDiffReport,
  GeoActionPlan,
  HistoryDetail,
  VerifiableFactAudit,
} from "../shared/index.js";
import type { ActionPlanDraftHandoff } from "./components/intelligence/ActionPlanSection.js";
import { type ActivePage, Sidebar } from "./components/layout/Sidebar.js";
import { SettingsDrawer } from "./components/settings/SettingsDrawer.js";
import { api } from "./lib/api.js";
import {
  type DiagnosticsSessionState,
  GeoIntelligencePage,
  type IntelligenceStep,
} from "./pages/GeoIntelligencePage.js";
import { type CardPrefillPayload, GeoWriterPage } from "./pages/GeoWriterPage.js";
import { ImpactPage } from "./pages/ImpactPage.js";
import { LibraryPage } from "./pages/LibraryPage.js";
import { VisualCardsPage } from "./pages/VisualCardsPage.js";

const EMPTY_DIAGNOSTICS_SESSION: DiagnosticsSessionState = {
  factAudit: null,
  competitorDiff: null,
  citationProbe: null,
  actionPlan: null,
};

export function App() {
  const [activePage, setActivePage] = useState<ActivePage>("writer");
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [cardPrefill, setCardPrefill] = useState<CardPrefillPayload | null>(null);
  const [actionPlanPrefill, setActionPlanPrefill] = useState<ActionPlanDraftHandoff | null>(null);
  const [writerRestore, setWriterRestore] = useState<HistoryDetail | null>(null);
  const [cardRestore, setCardRestore] = useState<HistoryDetail | null>(null);

  // Persist current session's Q1/Q2/Q3 results across tabs & into Q4 Executive Brief
  const [diagnosticsSession, setDiagnosticsSession] =
    useState<DiagnosticsSessionState>(EMPTY_DIAGNOSTICS_SESSION);
  const [intelFocusStep, setIntelFocusStep] = useState<IntelligenceStep | null>(null);
  const [intelFocusSubTab, setIntelFocusSubTab] = useState<"diff" | "probe" | null>(null);

  // Bootstraps CSRF token in local mode & checks runtime capabilities (zero polling).
  const healthQuery = useQuery({
    queryKey: ["health"],
    queryFn: api.getHealth,
    staleTime: 60_000,
    retry: 1,
  });

  const handleUpdateDiagnostics = useCallback((patch: Partial<DiagnosticsSessionState>) => {
    setDiagnosticsSession((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleCreateCoverCard = useCallback((prefill: CardPrefillPayload) => {
    setCardPrefill(prefill);
    setActivePage("cards");
  }, []);

  const handleDraftInWriter = useCallback((prefill: ActionPlanDraftHandoff) => {
    setActionPlanPrefill(prefill);
    setActivePage("writer");
  }, []);

  const handleRestoreHistory = useCallback((item: HistoryDetail) => {
    const payload = item.payload as Record<string, unknown> | null;

    if (item.type === "visual_card") {
      setCardRestore(item);
      setActivePage("cards");
      return;
    }

    if (item.type === "fact_audit" && payload) {
      const candidate = (payload.audit ?? payload) as Partial<VerifiableFactAudit>;
      if (candidate && Array.isArray(candidate.categories)) {
        setDiagnosticsSession((prev) => ({
          ...prev,
          factAudit: candidate as VerifiableFactAudit,
        }));
      }
      setIntelFocusStep("facts");
      setActivePage("intelligence");
      return;
    }

    if (item.type === "competitor_gap" && payload) {
      const reportCandidate = (payload.report ?? payload) as Record<string, unknown>;
      if (Array.isArray(reportCandidate.queryResults)) {
        setDiagnosticsSession((prev) => ({
          ...prev,
          citationProbe: reportCandidate as unknown as CitationProbeReport,
        }));
        setIntelFocusSubTab("probe");
      } else if (reportCandidate.mySite) {
        setDiagnosticsSession((prev) => ({
          ...prev,
          competitorDiff: reportCandidate as unknown as CompetitorDiffReport,
        }));
        setIntelFocusSubTab("diff");
      }
      setIntelFocusStep("competitors");
      setActivePage("intelligence");
      return;
    }

    if (item.type === "action_plan" && payload) {
      const candidate = (payload.plan ?? payload) as Partial<GeoActionPlan>;
      if (candidate && Array.isArray(candidate.modifySiteTasks)) {
        setDiagnosticsSession((prev) => ({
          ...prev,
          actionPlan: candidate as GeoActionPlan,
        }));
      }
      setIntelFocusStep("action-plan");
      setActivePage("intelligence");
      return;
    }

    if (item.type === "impact_snapshot") {
      setActivePage("impact");
      return;
    }

    setWriterRestore(item);
    setActivePage("writer");
  }, []);

  const clearWriterRestore = useCallback(() => setWriterRestore(null), []);
  const clearActionPlanPrefill = useCallback(() => setActionPlanPrefill(null), []);
  const clearCardPrefill = useCallback(() => setCardPrefill(null), []);
  const clearCardRestore = useCallback(() => setCardRestore(null), []);
  const clearIntelFocus = useCallback(() => {
    setIntelFocusStep(null);
    setIntelFocusSubTab(null);
  }, []);

  const llmConfigured = healthQuery.data?.capabilities.llmConfigured ?? false;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 lg:flex">
      <Sidebar
        activePage={activePage}
        onNavigate={setActivePage}
        onOpenSettings={() => setSettingsOpen(true)}
        health={healthQuery.data}
      />

      <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:h-screen lg:px-8 lg:py-6">
        {activePage === "intelligence" && (
          <GeoIntelligencePage
            llmConfigured={llmConfigured}
            session={diagnosticsSession}
            onUpdateSession={handleUpdateDiagnostics}
            focusStep={intelFocusStep}
            focusCompSubTab={intelFocusSubTab}
            onClearFocus={clearIntelFocus}
            onDraftInWriter={handleDraftInWriter}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}

        {activePage === "writer" && (
          <GeoWriterPage
            llmConfigured={llmConfigured}
            restoredItem={writerRestore}
            onClearRestoredItem={clearWriterRestore}
            actionPlanPrefill={actionPlanPrefill}
            onClearActionPlanPrefill={clearActionPlanPrefill}
            onCreateCoverCard={handleCreateCoverCard}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}

        {activePage === "cards" && (
          <VisualCardsPage
            prefill={cardPrefill}
            onClearPrefill={clearCardPrefill}
            restoredItem={cardRestore}
            onClearRestoredItem={clearCardRestore}
          />
        )}

        {activePage === "impact" && (
          <ImpactPage
            llmConfigured={llmConfigured}
            diagnosticsSession={diagnosticsSession}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}

        {activePage === "library" && <LibraryPage onRestoreHistory={handleRestoreHistory} />}
      </main>

      <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
