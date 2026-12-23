import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { HistoryDetail } from "../shared/index.js";
import { type ActivePage, Sidebar } from "./components/layout/Sidebar.js";
import { SettingsDrawer } from "./components/settings/SettingsDrawer.js";
import { api } from "./lib/api.js";
import { type CardPrefillPayload, GeoWriterPage } from "./pages/GeoWriterPage.js";
import { LibraryPage } from "./pages/LibraryPage.js";
import { VisualCardsPage } from "./pages/VisualCardsPage.js";

export function App() {
  const [activePage, setActivePage] = useState<ActivePage>("writer");
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [cardPrefill, setCardPrefill] = useState<CardPrefillPayload | null>(null);
  const [writerRestore, setWriterRestore] = useState<HistoryDetail | null>(null);
  const [cardRestore, setCardRestore] = useState<HistoryDetail | null>(null);

  // Bootstraps CSRF token in local mode & checks runtime capabilities (zero polling).
  const healthQuery = useQuery({
    queryKey: ["health"],
    queryFn: api.getHealth,
    staleTime: 60_000,
    retry: 1,
  });

  const handleCreateCoverCard = useCallback((prefill: CardPrefillPayload) => {
    setCardPrefill(prefill);
    setActivePage("cards");
  }, []);

  const handleRestoreHistory = useCallback((item: HistoryDetail) => {
    if (item.type === "visual_card") {
      setCardRestore(item);
      setActivePage("cards");
    } else {
      setWriterRestore(item);
      setActivePage("writer");
    }
  }, []);

  const clearWriterRestore = useCallback(() => setWriterRestore(null), []);
  const clearCardPrefill = useCallback(() => setCardPrefill(null), []);
  const clearCardRestore = useCallback(() => setCardRestore(null), []);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 lg:flex">
      <Sidebar
        activePage={activePage}
        onNavigate={setActivePage}
        onOpenSettings={() => setSettingsOpen(true)}
        health={healthQuery.data}
      />

      <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:h-screen lg:px-8 lg:py-6">
        {activePage === "writer" && (
          <GeoWriterPage
            llmConfigured={healthQuery.data?.capabilities.llmConfigured ?? false}
            restoredItem={writerRestore}
            onClearRestoredItem={clearWriterRestore}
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

        {activePage === "library" && <LibraryPage onRestoreHistory={handleRestoreHistory} />}
      </main>

      <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
