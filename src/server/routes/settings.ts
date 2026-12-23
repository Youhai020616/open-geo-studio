import { Hono } from "hono";
import { toSettingsResponse } from "../../core/index.js";
import { SettingsUpdateInputSchema } from "../../shared/index.js";
import type { ServerRuntimeContext } from "../app.js";
import { AppHttpError, parseJsonBody } from "../middleware/error-handler.js";

export function createSettingsRoutes(ctx: ServerRuntimeContext): Hono {
  const router = new Hono();

  router.get("/", (c) => {
    return c.json(toSettingsResponse(ctx.getConfig()));
  });

  router.put("/", async (c) => {
    if (ctx.mode === "hosted") {
      throw new AppHttpError(
        403,
        "HOSTED_MODE_READ_ONLY",
        "Updating settings via API is disabled in hosted mode.",
      );
    }
    const patch = await parseJsonBody(c, SettingsUpdateInputSchema);
    const updated = await ctx.updateSettings(patch);
    return c.json(updated);
  });

  return router;
}
