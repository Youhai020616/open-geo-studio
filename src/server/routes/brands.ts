import { Hono } from "hono";
import { BrandProfileUpsertInputSchema } from "../../shared/index.js";
import type { ServerRuntimeContext } from "../app.js";
import { parseJsonBody } from "../middleware/error-handler.js";

export function createBrandsRoutes(ctx: ServerRuntimeContext): Hono {
  const router = new Hono();

  router.get("/current", (c) => {
    const profile = ctx.storage.getCurrentBrandProfile();
    return c.json({ profile });
  });

  router.put("/current", async (c) => {
    const input = await parseJsonBody(c, BrandProfileUpsertInputSchema);
    const profile = ctx.storage.upsertCurrentBrandProfile(input);
    return c.json({ profile });
  });

  return router;
}
