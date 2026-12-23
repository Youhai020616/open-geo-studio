import { Hono } from "hono";
import { toLlmRuntimeConfig } from "../../core/index.js";
import { HealthResponseSchema } from "../../shared/index.js";
import type { ServerRuntimeContext } from "../app.js";

export function createHealthRoutes(ctx: ServerRuntimeContext): Hono {
  const router = new Hono();

  router.get("/", (c) => {
    const config = ctx.getConfig();
    const llmRuntime = toLlmRuntimeConfig(config);
    const publishers = ctx.getPublishers();

    const freepostConfigured = Boolean(publishers.get("freepost")?.isConfigured());
    const webhookConfigured = Boolean(publishers.get("webhook")?.isConfigured());

    const base = HealthResponseSchema.parse({
      ok: true,
      version: ctx.version,
      mode: ctx.mode,
      capabilities: {
        llmConfigured: llmRuntime !== null || ctx.hasCustomLlmFactory,
        provider: llmRuntime?.provider ?? (ctx.hasCustomLlmFactory ? config.llm.provider : null),
        model: llmRuntime?.model ?? (ctx.hasCustomLlmFactory ? config.llm.model : null),
        imageProvider: ctx.imageProvider.id,
        freepostConfigured,
        webhookConfigured,
        storage: "sqlite",
      },
    });

    if (ctx.mode === "local") {
      return c.json({
        ...base,
        csrfToken: ctx.csrfToken,
      });
    }

    return c.json(base);
  });

  return router;
}
