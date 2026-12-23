import { Hono } from "hono";
import { HistoryListQuerySchema } from "../../shared/index.js";
import type { ServerRuntimeContext } from "../app.js";
import { AppHttpError } from "../middleware/error-handler.js";

export function createHistoryRoutes(ctx: ServerRuntimeContext): Hono {
  const router = new Hono();

  router.get("/", (c) => {
    const rawQuery = c.req.query();
    const query = HistoryListQuerySchema.parse({
      type: rawQuery.type || undefined,
      limit: rawQuery.limit || undefined,
      cursor: rawQuery.cursor || undefined,
      search: rawQuery.search || undefined,
    });
    const list = ctx.storage.listHistorySummaries(query);
    return c.json(list);
  });

  router.get("/:id", (c) => {
    const id = c.req.param("id");
    const item = ctx.storage.getHistoryDetail(id);
    if (!item) {
      throw new AppHttpError(404, "HISTORY_NOT_FOUND", "History item not found.");
    }
    return c.json({ item });
  });

  router.delete("/:id", (c) => {
    const id = c.req.param("id");
    const deleted = ctx.storage.deleteHistoryItem(id);
    if (!deleted) {
      throw new AppHttpError(404, "HISTORY_NOT_FOUND", "History item not found.");
    }
    return c.json({ ok: true });
  });

  return router;
}
