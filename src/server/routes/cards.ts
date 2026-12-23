import { Hono } from "hono";
import { generateVisualCard } from "../../core/index.js";
import { VisualCardInputSchema } from "../../shared/index.js";
import type { ServerRuntimeContext } from "../app.js";
import { parseJsonBody } from "../middleware/error-handler.js";

export function createCardsRoutes(ctx: ServerRuntimeContext): Hono {
  const router = new Hono();

  router.post("/generate", async (c) => {
    const input = await parseJsonBody(c, VisualCardInputSchema);
    const config = ctx.getConfig();
    const llm = input.generateCaption ? (ctx.tryCreateLlmClient() ?? undefined) : undefined;

    const output = await generateVisualCard(input, {
      renderer: ctx.imageProvider,
      rendererOptions: {
        fontCacheDir: config.fontsCacheDir,
        cjkFontPath: config.cjkFontPath,
      },
      llm,
      signal: c.req.raw.signal,
      saveAsset: async (asset) => {
        const record = await ctx.assetStore.saveAsset({
          buffer: asset.buffer,
          name: asset.name,
          declaredMimeType: asset.mimeType,
          tags: asset.tags,
          source: "card_satori",
        });
        return {
          assetId: record.id,
          imageUrl: record.url,
        };
      },
    });

    const summary = `${output.result.templateId} · ${output.result.ratio} (${output.result.width}x${output.result.height})`;
    const saved = ctx.storage.createHistoryItem({
      type: "visual_card",
      title: input.headline.trim().slice(0, 200),
      summary,
      score: null,
      platform: input.targetPlatform ?? null,
      payload: output.result,
    });

    return c.json({
      card: {
        ...output.result,
        historyId: saved.id,
      },
      historyId: saved.id,
    });
  });

  return router;
}
