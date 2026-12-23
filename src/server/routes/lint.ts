import { Hono } from "hono";
import { LintInputSchema, lintPlatformPost } from "../../shared/index.js";
import { parseJsonBody } from "../middleware/error-handler.js";

export function createLintRoutes(): Hono {
  const router = new Hono();

  router.post("/platforms", async (c) => {
    const input = await parseJsonBody(c, LintInputSchema);
    const result = lintPlatformPost(input);
    return c.json(result);
  });

  return router;
}
