import { Hono } from "hono";
import { z } from "zod";
import {
  buildExecutiveBrief,
  buildGeoAttributionKit,
  calculateCommercialValue,
  compareCitationSnapshots,
} from "../../core/index.js";
import {
  CitationProbeReportSchema,
  CompetitorDiffReportSchema,
  ContentLanguageSchema,
  type FreepostImpactSummary,
  FreepostImpactSummarySchema,
  GeoActionPlanSchema,
  GeoCampaignCreateInputSchema,
  GeoCampaignUpdateInputSchema,
  ImpactMetricInputSchema,
  VerifiableFactAuditSchema,
} from "../../shared/index.js";
import type { ServerRuntimeContext } from "../app.js";
import {
  AppHttpError,
  mapErrorToHttpPayload,
  parseJsonBody,
  parseOptionalJsonBody,
} from "../middleware/error-handler.js";

const FreepostPeriodSchema = z.enum(["7d", "30d", "90d"]);

const ImpactSummaryQuerySchema = z.object({
  period: FreepostPeriodSchema.optional().default("30d"),
  includeFreepost: z
    .enum(["true", "false"])
    .optional()
    .default("false")
    .transform((value) => value === "true"),
  assumedCpcUsd: z.preprocess(
    (val) => (val === undefined || val === "" ? undefined : Number(val)),
    z.number().positive().optional(),
  ),
});

const CreateSnapshotRequestSchema = z.object({
  label: z.string().trim().min(1),
  report: CitationProbeReportSchema.optional(),
  preferWebSearch: z.boolean().optional().default(true),
});

const CreateImpactMetricBodySchema = ImpactMetricInputSchema.extend({
  campaignId: z.string().min(1).optional(),
});

const FreepostSyncRequestSchema = z.object({
  period: FreepostPeriodSchema.optional().default("30d"),
  platform: z.string().trim().min(1).optional(),
  accountId: z.string().trim().min(1).optional(),
  apiKey: z.string().trim().min(1).optional(),
  baseUrl: z.string().trim().url().optional(),
  assumedCpcUsd: z.number().positive().optional(),
});

const ExecutiveBriefRequestSchema = z.object({
  language: ContentLanguageSchema.optional(),
  competitorDiff: CompetitorDiffReportSchema.nullable().optional(),
  citationProbe: CitationProbeReportSchema.nullable().optional(),
  factAudit: VerifiableFactAuditSchema.nullable().optional(),
  actionPlan: GeoActionPlanSchema.nullable().optional(),
  freepostImpact: FreepostImpactSummarySchema.nullable().optional(),
  assumedCpcUsd: z.number().positive().optional(),
});

function clampHistoryScore(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

function extractDomainFromUrl(rawUrl: string): string | undefined {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
    return host.length > 0 ? host : undefined;
  } catch {
    return undefined;
  }
}

export function createImpactRoutes(ctx: ServerRuntimeContext): Hono {
  const router = new Hono();

  // Campaigns CRUD
  router.get("/campaigns", (c) => {
    const campaigns = ctx.storage.listCampaigns();
    return c.json({ campaigns });
  });

  router.post("/campaigns", async (c) => {
    const input = await parseJsonBody(c, GeoCampaignCreateInputSchema);
    const campaign = ctx.storage.createCampaign(input);
    return c.json({ campaign }, 201);
  });

  router.patch("/campaigns/:id", async (c) => {
    const id = c.req.param("id");
    const input = await parseJsonBody(c, GeoCampaignUpdateInputSchema);
    const campaign = ctx.storage.updateCampaign(id, input);
    if (!campaign) {
      throw new AppHttpError(404, "CAMPAIGN_NOT_FOUND", "GEO campaign not found.");
    }
    return c.json({ campaign });
  });

  router.delete("/campaigns/:id", (c) => {
    const id = c.req.param("id");
    const deleted = ctx.storage.deleteCampaign(id);
    if (!deleted) {
      throw new AppHttpError(404, "CAMPAIGN_NOT_FOUND", "GEO campaign not found.");
    }
    return c.json({ ok: true });
  });

  // Campaign Summary (default: zero outbound network calls; Freepost opt-in via includeFreepost=true)
  router.get("/campaigns/:id/summary", async (c) => {
    const id = c.req.param("id");
    const rawQuery = c.req.query();
    const query = ImpactSummaryQuerySchema.parse({
      period: rawQuery.period || undefined,
      includeFreepost: rawQuery.includeFreepost || undefined,
      assumedCpcUsd: rawQuery.assumedCpcUsd || undefined,
    });

    const campaign = ctx.storage.getCampaign(id);
    if (!campaign) {
      throw new AppHttpError(404, "CAMPAIGN_NOT_FOUND", "GEO campaign not found.");
    }

    const snapshots = ctx.storage.listCitationSnapshots(campaign.id);
    const latestSnapshot = snapshots[0];
    const baselineSnapshot = snapshots[snapshots.length - 1];
    const comparison =
      snapshots.length >= 2 && baselineSnapshot && latestSnapshot
        ? compareCitationSnapshots(baselineSnapshot, latestSnapshot)
        : null;

    const metrics = ctx.storage.listImpactMetrics(campaign.id);

    let freepostImpact: FreepostImpactSummary | null = null;
    if (query.includeFreepost) {
      const cfg = ctx.getConfig();
      freepostImpact = await ctx.fetchFreepostImpact({
        apiKey: cfg.publishers.freepost.apiKey.value,
        baseUrl: cfg.publishers.freepost.baseUrl,
        period: query.period,
      });
    }

    const commercialValue = calculateCommercialValue({
      metrics,
      comparison,
      freepostImpact,
      defaultAcvUsd: campaign.defaultAcvUsd ?? null,
      assumedCpcUsd: query.assumedCpcUsd ?? null,
    });

    const attributionKit = buildGeoAttributionKit(campaign);

    return c.json({
      campaign,
      snapshots,
      comparison,
      metrics,
      freepostImpact,
      commercialValue,
      attributionKit,
    });
  });

  // Citation Snapshots
  router.post("/campaigns/:id/snapshots", async (c) => {
    const id = c.req.param("id");
    const campaign = ctx.storage.getCampaign(id);
    if (!campaign) {
      throw new AppHttpError(404, "CAMPAIGN_NOT_FOUND", "GEO campaign not found.");
    }

    const input = await parseJsonBody(c, CreateSnapshotRequestSchema);

    if (input.report) {
      const validatedReport = CitationProbeReportSchema.parse(input.report);
      const snapshot = ctx.storage.saveCitationSnapshot({
        campaignId: campaign.id,
        label: input.label,
        report: validatedReport,
      });
      return c.json({ snapshot }, 201);
    }

    if (campaign.competitors.length === 0) {
      throw new AppHttpError(
        400,
        "CAMPAIGN_MISSING_COMPETITORS",
        "Campaign must define at least 1 competitor before running a live citation snapshot.",
      );
    }
    if (campaign.trackedQueries.length === 0) {
      throw new AppHttpError(
        400,
        "CAMPAIGN_MISSING_QUERIES",
        "Campaign must define at least 1 tracked query before running a live citation snapshot.",
      );
    }

    const llm = ctx.requireLlmClient();
    const myDomain = extractDomainFromUrl(campaign.myUrl);

    const rawReport = await ctx.citationProber(
      llm,
      {
        myBrand: {
          name: campaign.myBrandName,
          ...(myDomain ? { domain: myDomain } : {}),
        },
        competitors: campaign.competitors.slice(0, 5),
        queries: campaign.trackedQueries.slice(0, 12),
        language: campaign.language,
        preferWebSearch: input.preferWebSearch,
        campaignId: campaign.id,
      },
      { signal: c.req.raw.signal },
    );
    const report = CitationProbeReportSchema.parse(rawReport);

    const snapshot = ctx.storage.saveCitationSnapshot({
      campaignId: campaign.id,
      label: input.label,
      report,
    });

    const history = ctx.storage.createHistoryItem({
      type: "impact_snapshot",
      title: `${campaign.name} · ${snapshot.label}`.slice(0, 180),
      summary: [
        `Mention rate ${snapshot.myMentionRate}% (${snapshot.myMentionCount}/${snapshot.totalQueries})`,
        `${snapshot.citedUrlCount} cited URL(s)`,
        `Mode: ${snapshot.probeMode}`,
      ].join(" · "),
      score: clampHistoryScore(snapshot.myMentionRate),
      platform: null,
      payload: snapshot,
    });

    return c.json(
      {
        snapshot,
        historyId: history.id,
      },
      201,
    );
  });

  router.delete("/campaigns/:id/snapshots/:snapshotId", (c) => {
    const id = c.req.param("id");
    const snapshotId = c.req.param("snapshotId");

    const snapshot = ctx.storage.getCitationSnapshot(snapshotId);
    if (!snapshot || snapshot.campaignId !== id) {
      throw new AppHttpError(404, "SNAPSHOT_NOT_FOUND", "Citation snapshot not found.");
    }

    const deleted = ctx.storage.deleteCitationSnapshot(snapshotId);
    if (!deleted) {
      throw new AppHttpError(404, "SNAPSHOT_NOT_FOUND", "Citation snapshot not found.");
    }

    return c.json({ ok: true });
  });

  // Impact Metrics
  router.post("/campaigns/:id/metrics", async (c) => {
    const id = c.req.param("id");
    const campaign = ctx.storage.getCampaign(id);
    if (!campaign) {
      throw new AppHttpError(404, "CAMPAIGN_NOT_FOUND", "GEO campaign not found.");
    }

    const input = await parseJsonBody(c, CreateImpactMetricBodySchema);
    if (input.campaignId && input.campaignId !== campaign.id) {
      throw new AppHttpError(
        400,
        "CAMPAIGN_ID_MISMATCH",
        "Request body campaignId does not match the URL campaign ID.",
      );
    }

    const metric = ctx.storage.recordImpactMetric({
      ...input,
      campaignId: campaign.id,
    });

    return c.json({ metric }, 201);
  });

  router.delete("/campaigns/:id/metrics/:metricId", (c) => {
    const id = c.req.param("id");
    const metricId = c.req.param("metricId");

    const campaign = ctx.storage.getCampaign(id);
    if (!campaign) {
      throw new AppHttpError(404, "CAMPAIGN_NOT_FOUND", "GEO campaign not found.");
    }

    const existing = ctx.storage
      .listImpactMetrics(campaign.id)
      .find((item) => item.id === metricId);
    if (!existing) {
      throw new AppHttpError(404, "METRIC_NOT_FOUND", "Impact metric record not found.");
    }

    const deleted = ctx.storage.deleteImpactMetric(metricId);
    if (!deleted) {
      throw new AppHttpError(404, "METRIC_NOT_FOUND", "Impact metric record not found.");
    }

    return c.json({ ok: true });
  });

  // Explicit Freepost Analytics & Buying Leads Sync (never triggered automatically)
  router.post("/campaigns/:id/freepost-sync", async (c) => {
    const id = c.req.param("id");
    const campaign = ctx.storage.getCampaign(id);
    if (!campaign) {
      throw new AppHttpError(404, "CAMPAIGN_NOT_FOUND", "GEO campaign not found.");
    }

    const input = await parseOptionalJsonBody(c, FreepostSyncRequestSchema);
    const cfg = ctx.getConfig();
    const apiKey = input.apiKey ?? cfg.publishers.freepost.apiKey.value;
    const baseUrl = input.baseUrl ?? cfg.publishers.freepost.baseUrl;

    try {
      const freepostImpact = await ctx.fetchFreepostImpact({
        apiKey,
        baseUrl,
        period: input.period,
        platform: input.platform,
        accountId: input.accountId,
      });

      const snapshots = ctx.storage.listCitationSnapshots(campaign.id);
      const latestSnapshot = snapshots[0];
      const baselineSnapshot = snapshots[snapshots.length - 1];
      const comparison =
        snapshots.length >= 2 && baselineSnapshot && latestSnapshot
          ? compareCitationSnapshots(baselineSnapshot, latestSnapshot)
          : null;
      const metrics = ctx.storage.listImpactMetrics(campaign.id);

      const commercialValue = calculateCommercialValue({
        metrics,
        comparison,
        freepostImpact,
        defaultAcvUsd: campaign.defaultAcvUsd ?? null,
        assumedCpcUsd: input.assumedCpcUsd ?? null,
      });

      return c.json({ freepostImpact, commercialValue });
    } catch (err) {
      // Also redact any candidate override API key supplied in the request body.
      const extraSecrets = input.apiKey
        ? [...ctx.getActiveSecrets(), input.apiKey]
        : ctx.getActiveSecrets();
      const mapped = mapErrorToHttpPayload(err, extraSecrets);
      return c.json(mapped.body, mapped.status);
    }
  });

  // 1-Page 4-Question Executive Brief
  router.post("/campaigns/:id/executive-brief", async (c) => {
    const id = c.req.param("id");
    const campaign = ctx.storage.getCampaign(id);
    if (!campaign) {
      throw new AppHttpError(404, "CAMPAIGN_NOT_FOUND", "GEO campaign not found.");
    }

    const input = await parseOptionalJsonBody(c, ExecutiveBriefRequestSchema);

    const snapshots = ctx.storage.listCitationSnapshots(campaign.id);
    const latestSnapshot = snapshots[0];
    const baselineSnapshot = snapshots[snapshots.length - 1];
    const snapshotComparison =
      snapshots.length >= 2 && baselineSnapshot && latestSnapshot
        ? compareCitationSnapshots(baselineSnapshot, latestSnapshot)
        : null;

    const metrics = ctx.storage.listImpactMetrics(campaign.id);
    const freepostImpact = input.freepostImpact ?? null;

    const commercialValue = calculateCommercialValue({
      metrics,
      comparison: snapshotComparison,
      freepostImpact,
      defaultAcvUsd: campaign.defaultAcvUsd ?? null,
      assumedCpcUsd: input.assumedCpcUsd ?? null,
    });

    const brief = buildExecutiveBrief({
      campaign,
      competitorDiff: input.competitorDiff ?? null,
      citationProbe: input.citationProbe ?? latestSnapshot?.report ?? null,
      factAudit: input.factAudit ?? null,
      actionPlan: input.actionPlan ?? null,
      snapshotComparison,
      freepostImpact,
      commercialValue,
      language: input.language ?? campaign.language,
    });

    return c.json({ brief });
  });

  return router;
}
