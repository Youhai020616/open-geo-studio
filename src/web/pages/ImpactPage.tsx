import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Edit3, Loader2, Plus, Trash2, TrendingUp } from "lucide-react";
import { useEffect, useState } from "react";
import type {
  CommercialValueSummary,
  FreepostImpactSummary,
  GeoCampaignCreateInput,
} from "../../shared/index.js";
import { AttributionKitAccordion } from "../components/impact/AttributionKitAccordion.js";
import { CampaignFormCard } from "../components/impact/CampaignFormCard.js";
import { CitationDeltaSection } from "../components/impact/CitationDeltaSection.js";
import { CommercialValueSection } from "../components/impact/CommercialValueSection.js";
import { ExecutiveBriefSection } from "../components/impact/ExecutiveBriefSection.js";
import { FreepostImpactCard } from "../components/impact/FreepostImpactCard.js";
import { useI18n } from "../i18n/I18nProvider.js";
import { ApiError, api } from "../lib/api.js";
import type { DiagnosticsSessionState } from "./GeoIntelligencePage.js";

export interface ImpactPageProps {
  llmConfigured: boolean;
  diagnosticsSession: DiagnosticsSessionState;
  onOpenSettings: () => void;
}

export function ImpactPage({ llmConfigured, diagnosticsSession, onOpenSettings }: ImpactPageProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);
  const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
  const [confirmDeleteCampaign, setConfirmDeleteCampaign] = useState(false);
  const [syncedFreepost, setSyncedFreepost] = useState<{
    campaignId: string;
    summary: FreepostImpactSummary;
  } | null>(null);
  const [syncedCommercialValue, setSyncedCommercialValue] = useState<{
    campaignId: string;
    value: CommercialValueSummary;
    syncedAt: number;
  } | null>(null);

  const brandQuery = useQuery({
    queryKey: ["brand", "current"],
    queryFn: api.getCurrentBrand,
  });

  const campaignsQuery = useQuery({
    queryKey: ["impact", "campaigns"],
    queryFn: api.listCampaigns,
  });

  const campaigns = campaignsQuery.data?.campaigns ?? [];

  // Auto-select first campaign when available or recover if selected campaign was deleted
  useEffect(() => {
    if (campaigns.length === 0) {
      if (selectedCampaignId !== null) {
        setSelectedCampaignId(null);
      }
      return;
    }
    const stillExists = campaigns.some((c) => c.id === selectedCampaignId);
    if (!stillExists && campaigns[0]) {
      setSelectedCampaignId(campaigns[0].id);
    }
  }, [campaigns, selectedCampaignId]);

  // Clear synced Freepost impact and commercial value override whenever active campaign changes
  useEffect(() => {
    setSyncedFreepost((prev) => (prev && prev.campaignId !== selectedCampaignId ? null : prev));
    setSyncedCommercialValue((prev) =>
      prev && prev.campaignId !== selectedCampaignId ? null : prev,
    );
  }, [selectedCampaignId]);

  // Summary query explicitly keeps includeFreepost: false so Freepost NEVER auto-fires on mount!
  const summaryQuery = useQuery({
    queryKey: ["impact", "summary", selectedCampaignId],
    queryFn: () =>
      api.getCampaignSummary(selectedCampaignId ?? "", {
        period: "30d",
        includeFreepost: false,
      }),
    enabled: selectedCampaignId !== null,
  });

  const createMutation = useMutation({
    mutationFn: (input: GeoCampaignCreateInput) => api.createCampaign(input),
    onSuccess: (res) => {
      setFormMode(null);
      setSelectedCampaignId(res.campaign.id);
      void queryClient.invalidateQueries({ queryKey: ["impact", "campaigns"] });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: GeoCampaignCreateInput }) =>
      api.updateCampaign(id, input),
    onSuccess: (_res, vars) => {
      setFormMode(null);
      void queryClient.invalidateQueries({ queryKey: ["impact", "campaigns"] });
      void queryClient.invalidateQueries({ queryKey: ["impact", "summary", vars.id] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteCampaign(id),
    onSuccess: () => {
      setConfirmDeleteCampaign(false);
      setFormMode(null);
      setSelectedCampaignId(null);
      void queryClient.invalidateQueries({ queryKey: ["impact", "campaigns"] });
    },
  });

  const activeCampaign =
    summaryQuery.data?.campaign ?? campaigns.find((c) => c.id === selectedCampaignId) ?? null;

  const effectiveFreepost =
    summaryQuery.data && syncedFreepost?.campaignId === summaryQuery.data.campaign.id
      ? syncedFreepost.summary
      : (summaryQuery.data?.freepostImpact ?? null);

  const effectiveCommercialValue =
    summaryQuery.data &&
    syncedCommercialValue &&
    syncedCommercialValue.campaignId === summaryQuery.data.campaign.id &&
    syncedCommercialValue.syncedAt >= summaryQuery.dataUpdatedAt
      ? syncedCommercialValue.value
      : summaryQuery.data?.commercialValue;

  const formError =
    formMode === "create" && createMutation.isError
      ? createMutation.error instanceof ApiError
        ? createMutation.error.message
        : "Failed to create campaign."
      : formMode === "edit" && updateMutation.isError
        ? updateMutation.error instanceof ApiError
          ? updateMutation.error.message
          : "Failed to update campaign."
        : null;

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-20 lg:pb-8">
      {/* Page Header & Campaign Selector Bar */}
      <div className="no-print flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t("impact.title")}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t("impact.subtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {campaigns.length > 0 && (
            <select
              aria-label={t("impact.selectCampaign")}
              value={selectedCampaignId ?? ""}
              onChange={(e) => {
                setSelectedCampaignId(e.target.value || null);
                setConfirmDeleteCampaign(false);
                setFormMode(null);
              }}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 shadow-2xs focus:border-primary-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              {campaigns.map((camp) => (
                <option key={camp.id} value={camp.id}>
                  {camp.name} · {camp.myBrandName}
                </option>
              ))}
            </select>
          )}

          {activeCampaign && (
            <>
              <button
                type="button"
                onClick={() => setFormMode(formMode === "edit" ? null : "edit")}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Edit3 className="h-3.5 w-3.5" />
                {t("impact.editCampaignBtn")}
              </button>

              {confirmDeleteCampaign ? (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    disabled={deleteMutation.isPending}
                    onClick={() => deleteMutation.mutate(activeCampaign.id)}
                    className="rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                  >
                    {t("common.confirmDelete")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteCampaign(false)}
                    className="rounded-xl border border-slate-200 px-2.5 py-2 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                  >
                    {t("common.cancel")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  aria-label={t("common.delete")}
                  onClick={() => setConfirmDeleteCampaign(true)}
                  className="rounded-xl border border-slate-200 bg-white p-2 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-rose-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </>
          )}

          <button
            type="button"
            id="new-campaign-btn"
            onClick={() => setFormMode(formMode === "create" ? null : "create")}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("impact.newCampaignBtn")}
          </button>
        </div>
      </div>

      {/* Create / Edit Campaign Form */}
      {formMode === "create" && (
        <CampaignFormCard
          mode="create"
          defaultBrandName={brandQuery.data?.profile?.dna.name ?? ""}
          defaultUrl={brandQuery.data?.profile?.url ?? brandQuery.data?.profile?.dna.url ?? ""}
          isPending={createMutation.isPending}
          errorMessage={formError}
          onSubmit={(input) => createMutation.mutate(input)}
          onCancel={() => setFormMode(null)}
        />
      )}

      {formMode === "edit" && activeCampaign && (
        <CampaignFormCard
          key={`edit-${activeCampaign.id}`}
          mode="edit"
          initial={activeCampaign}
          isPending={updateMutation.isPending}
          errorMessage={formError}
          onSubmit={(input) => updateMutation.mutate({ id: activeCampaign.id, input })}
          onCancel={() => setFormMode(null)}
        />
      )}

      {/* Loading / Empty / Dashboard Body */}
      {campaignsQuery.isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("common.loading")}
        </div>
      ) : campaigns.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/80 px-6 py-16 text-center dark:border-slate-700 dark:bg-slate-900/60">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-50 text-primary-600 dark:bg-primary-500/15 dark:text-primary-400">
            <TrendingUp className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-slate-900 dark:text-white">
            {t("impact.campaignEmptyTitle")}
          </h2>
          <p className="mx-auto mt-1.5 max-w-lg text-xs text-slate-500 dark:text-slate-400">
            {t("impact.campaignEmptyDesc")}
          </p>
          <button
            type="button"
            onClick={() => setFormMode("create")}
            className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-primary-600 px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-primary-700"
          >
            <Plus className="h-4 w-4" />
            {t("impact.campaignCreateFirstBtn")}
          </button>
        </div>
      ) : summaryQuery.isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("common.loading")}
        </div>
      ) : summaryQuery.isError ? (
        <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {summaryQuery.error instanceof ApiError
              ? summaryQuery.error.message
              : "Failed to load campaign summary."}
          </span>
        </div>
      ) : summaryQuery.data && effectiveCommercialValue ? (
        <div className="space-y-6">
          {/* 1. Before vs After Citation Tracking */}
          <CitationDeltaSection
            key={`delta-${summaryQuery.data.campaign.id}`}
            campaign={summaryQuery.data.campaign}
            snapshots={summaryQuery.data.snapshots}
            comparison={summaryQuery.data.comparison}
            llmConfigured={llmConfigured}
            sessionCitationProbe={diagnosticsSession.citationProbe}
            onOpenSettings={onOpenSettings}
          />

          {/* 2. Commercial Value: Measured Actuals (solid) vs Estimated Pipeline (dashed) + Metrics Logger */}
          <CommercialValueSection
            key={`value-${summaryQuery.data.campaign.id}`}
            campaign={summaryQuery.data.campaign}
            commercialValue={effectiveCommercialValue}
            metrics={summaryQuery.data.metrics}
            syncedFreepostImpact={effectiveFreepost}
          />

          {/* 3. Optional On-Demand Freepost Distribution & Buying Leads */}
          <FreepostImpactCard
            key={`freepost-${summaryQuery.data.campaign.id}`}
            campaignId={summaryQuery.data.campaign.id}
            freepostImpact={effectiveFreepost}
            onSynced={(result, updatedCommercialValue) => {
              setSyncedFreepost({
                campaignId: summaryQuery.data.campaign.id,
                summary: result,
              });
              if (updatedCommercialValue) {
                setSyncedCommercialValue({
                  campaignId: summaryQuery.data.campaign.id,
                  value: updatedCommercialValue,
                  syncedAt: Date.now(),
                });
              }
            }}
          />

          {/* 4. Attribution Toolkit Accordion (UTM + GA4/Plausible/Umami) */}
          <AttributionKitAccordion
            key={`kit-${summaryQuery.data.campaign.id}`}
            kit={summaryQuery.data.attributionKit}
          />

          {/* 5. 1-Page Executive 4-Question Founder Brief */}
          <ExecutiveBriefSection
            key={`brief-${summaryQuery.data.campaign.id}`}
            campaign={summaryQuery.data.campaign}
            diagnosticsSession={diagnosticsSession}
            freepostImpact={effectiveFreepost}
          />
        </div>
      ) : null}
    </div>
  );
}
