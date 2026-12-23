import { Hono } from "hono";
import { GeoAuditReportSchema, GeoAuditRequestSchema } from "../../shared/index.js";
import type { ServerRuntimeContext } from "../app.js";
import { parseJsonBody } from "../middleware/error-handler.js";

function deriveAuditTitle(url: string, metaTitle: string | null): string {
  const cleaned = metaTitle?.trim();
  if (cleaned && cleaned.length > 0) {
    return cleaned.slice(0, 180);
  }
  try {
    const parsed = new URL(url);
    return `${parsed.hostname}${parsed.pathname === "/" ? "" : parsed.pathname}`.slice(0, 180);
  } catch {
    return url.slice(0, 180);
  }
}

export function createAuditRoutes(ctx: ServerRuntimeContext): Hono {
  const router = new Hono();

  router.post("/", async (c) => {
    const input = await parseJsonBody(c, GeoAuditRequestSchema);
    const rawReport = await ctx.auditor(input.url, { signal: c.req.raw.signal });
    const report = GeoAuditReportSchema.parse(rawReport);

    const allowedBots = report.crawlerAccess.filter((entry) => entry.status === "allowed").length;
    const summary = [
      `Score ${report.score}/100 (Grade ${report.grade})`,
      `${allowedBots}/${report.crawlerAccess.length} AI bots allowed`,
      `llms.txt ${report.llmsTxt.present ? "present" : "missing"}`,
      `JSON-LD ${report.jsonLd.validBlocks} valid`,
    ].join(" · ");

    const history = ctx.storage.createHistoryItem({
      type: "geo_audit",
      title: deriveAuditTitle(report.finalUrl, report.meta.title),
      summary,
      score: report.score,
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

  return router;
}
