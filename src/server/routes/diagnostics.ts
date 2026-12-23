import { Hono } from "hono";
import { z } from "zod";
import {
  ActionPlanRequestSchema,
  CitationProbeReportSchema,
  CitationProbeRequestSchema,
  CompetitorDiffReportSchema,
  CompetitorDiffRequestSchema,
  GeoActionPlanSchema,
  VerifiableFactAuditRequestSchema,
  VerifiableFactAuditSchema,
} from "../../shared/index.js";
import type { ServerRuntimeContext } from "../app.js";
import { parseJsonBody } from "../middleware/error-handler.js";

const CitationProbeRouteRequestSchema = CitationProbeRequestSchema.extend({
  snapshotLabel: z.string().trim().min(1).optional(),
});

function clampHistoryScore(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

function deriveFactAuditTitle(url: string, brandName?: string): string {
  const cleanedBrand = brandName?.trim();
  if (cleanedBrand && cleanedBrand.length > 0) {
    return `Fact Audit: ${cleanedBrand}`.slice(0, 180);
  }
  try {
    const parsed = new URL(url);
    return `Fact Audit: ${parsed.hostname}`.slice(0, 180);
  } catch {
    return `Fact Audit: ${url}`.slice(0, 180);
  }
}

export function createDiagnosticsRoutes(ctx: ServerRuntimeContext): Hono {
  const router = new Hono();

  // Q2 (Zero-Key): 8-Category Verifiable Fact Audit + Anti-Hallucination /ai-info.md
  router.post("/facts", async (c) => {
    const input = await parseJsonBody(c, VerifiableFactAuditRequestSchema);
    const rawAudit = await ctx.factAuditor(input, {
      signal: c.req.raw.signal,
    });
    const audit = VerifiableFactAuditSchema.parse(rawAudit);

    const summary = [
      `Score ${audit.overallScore}/100`,
      `${audit.presentCount} present, ${audit.partialCount} partial, ${audit.missingCount} missing`,
      `${audit.scannedUrls.length} page(s) scanned`,
    ].join(" · ");

    const history = ctx.storage.createHistoryItem({
      type: "fact_audit",
      title: deriveFactAuditTitle(audit.url, input.brandName),
      summary,
      score: clampHistoryScore(audit.overallScore),
      platform: null,
      payload: audit,
    });

    return c.json({
      audit: {
        ...audit,
        historyId: history.id,
      },
      historyId: history.id,
    });
  });

  // Q1 (Zero-Key): Side-by-Side Structural + Verifiable-Fact Competitor Diff
  router.post("/competitors", async (c) => {
    const input = await parseJsonBody(c, CompetitorDiffRequestSchema);
    const rawReport = await ctx.competitorComparator(input, {
      signal: c.req.raw.signal,
    });
    const report = CompetitorDiffReportSchema.parse(rawReport);

    const competitorList = report.competitors.map((item) => item.name).join(", ");
    const title = `${report.mySite.name} vs ${competitorList}`.slice(0, 180);

    const history = ctx.storage.createHistoryItem({
      type: "competitor_gap",
      title,
      summary: report.summary.slice(0, 500),
      score: clampHistoryScore(report.mySite.geoScore),
      platform: null,
      payload: report,
    });

    return c.json({
      report: {
        ...report,
        historyId: history.id,
      },
      historyId: history.id,
    });
  });

  // Q1 (BYOK): Live AI Citation Probe (optional Campaign Snapshot persistence)
  router.post("/citation-probe", async (c) => {
    const input = await parseJsonBody(c, CitationProbeRouteRequestSchema);
    const llm = ctx.requireLlmClient();

    const { snapshotLabel, ...probeInput } = input;
    const rawReport = await ctx.citationProber(llm, probeInput, {
      signal: c.req.raw.signal,
    });
    const report = CitationProbeReportSchema.parse(rawReport);

    const modeLabel = report.probeMode === "web_search" ? "Web Search" : "Knowledge Only";
    const summaryParts = [
      `Mention rate ${report.myMentionRate}% (${report.myMentionCount}/${report.totalQueries})`,
      `Mode: ${report.probeMode}`,
    ];
    if (report.myAvgRank !== null) {
      summaryParts.push(`Avg rank #${report.myAvgRank}`);
    }

    const history = ctx.storage.createHistoryItem({
      type: "competitor_gap",
      title: `Citation Probe: ${report.myBrand.name} (${modeLabel})`.slice(0, 180),
      summary: summaryParts.join(" · "),
      score: clampHistoryScore(report.myMentionRate),
      platform: null,
      payload: report,
    });

    let snapshotId: string | undefined;
    if (probeInput.campaignId) {
      const campaign = ctx.storage.getCampaign(probeInput.campaignId);
      if (campaign) {
        const snapshot = ctx.storage.saveCitationSnapshot({
          campaignId: campaign.id,
          label: snapshotLabel || "Snapshot",
          report,
        });
        snapshotId = snapshot.id;
      }
    }

    return c.json({
      report: {
        ...report,
        historyId: history.id,
      },
      historyId: history.id,
      ...(snapshotId ? { snapshotId } : {}),
    });
  });

  // Q3 (Zero-Key or LLM-Enriched): Evidence-Driven GEO Action Plan
  router.post("/action-plan", async (c) => {
    const input = await parseJsonBody(c, ActionPlanRequestSchema);
    const llm = ctx.tryCreateLlmClient() ?? undefined;

    const rawPlan = await ctx.actionPlanGenerator(input, {
      ...(llm ? { llm } : {}),
      signal: c.req.raw.signal,
    });
    const plan = GeoActionPlanSchema.parse(rawPlan);

    const history = ctx.storage.createHistoryItem({
      type: "action_plan",
      title: `Action Plan: ${plan.myBrandName}`.slice(0, 180),
      summary: plan.executiveSummary.slice(0, 500),
      score: null,
      platform: null,
      payload: plan,
    });

    return c.json({
      plan: {
        ...plan,
        historyId: history.id,
      },
      historyId: history.id,
    });
  });

  return router;
}
