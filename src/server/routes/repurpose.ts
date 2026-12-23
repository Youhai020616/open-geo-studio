import { Hono } from "hono";
import { repurposeArticle } from "../../core/index.js";
import { RepurposeInputSchema } from "../../shared/index.js";
import type { ServerRuntimeContext } from "../app.js";
import { parseJsonBody } from "../middleware/error-handler.js";

function extractMarkdownFromPayload(
  payload: unknown,
  fallbackTitle: string,
): { markdown: string; title?: string } | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.markdown === "string" && record.markdown.trim().length > 0) {
    const title =
      typeof record.title === "string" && record.title.trim().length > 0
        ? record.title.trim()
        : fallbackTitle;
    return { markdown: record.markdown, title };
  }
  return null;
}

export function createRepurposeRoutes(ctx: ServerRuntimeContext): Hono {
  const router = new Hono();

  router.post("/", async (c) => {
    const input = await parseJsonBody(c, RepurposeInputSchema);
    const llm = ctx.requireLlmClient();

    const result = await repurposeArticle(llm, input, {
      signal: c.req.raw.signal,
      resolveHistoryMarkdown: async (historyId) => {
        const detail = ctx.storage.getHistoryDetail(historyId);
        if (!detail) {
          return null;
        }
        return extractMarkdownFromPayload(detail.payload, detail.title);
      },
    });

    const platformNames = result.drafts.map((draft) => draft.platform);
    const readyCount = result.drafts.filter((draft) => draft.lint.valid).length;
    const baseTitle = result.sourceTitle?.trim() || "Repurposed Citation Pack";
    const title = `${baseTitle} (${platformNames.join(", ")})`.slice(0, 200);
    const summary = `${result.drafts.length} platform draft${result.drafts.length === 1 ? "" : "s"} (${readyCount}/${result.drafts.length} ready)`;

    const saved = ctx.storage.createHistoryItem({
      type: "repurpose",
      title,
      summary,
      score: null,
      platform: platformNames.join(","),
      payload: result,
    });

    return c.json({
      result: {
        ...result,
        historyId: saved.id,
      },
      historyId: saved.id,
    });
  });

  return router;
}
