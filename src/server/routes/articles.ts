import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  extractBrandDna,
  generateGeoArticle,
  generatePromptFanout,
  slugifyTitle,
} from "../../core/index.js";
import {
  type ArticleAssetRef,
  type ArticleBundle,
  ArticleGenerateInputSchema,
  type ArticleSseEvent,
  type BrandDna,
  PromptFanoutInputSchema,
} from "../../shared/index.js";
import type { ServerRuntimeContext } from "../app.js";
import { mapErrorToHttpPayload, parseJsonBody } from "../middleware/error-handler.js";

function buildHeroCardHook(ctx: ServerRuntimeContext) {
  return async (heroCtx: {
    title: string;
    summary: string;
    language: "en" | "zh";
    brandDna?: BrandDna;
  }): Promise<ArticleAssetRef | null> => {
    if (ctx.imageProvider.id === "noop" || !ctx.imageProvider.isAvailable()) {
      return null;
    }

    const config = ctx.getConfig();
    const rendered = await ctx.imageProvider.renderCard(
      {
        mode: "satori",
        ratio: "16:9",
        templateId: "editorial-hero",
        headline: heroCtx.title.slice(0, 200),
        subline: heroCtx.summary ? heroCtx.summary.slice(0, 400) : undefined,
        brandDna: heroCtx.brandDna,
        theme: "brand",
        language: heroCtx.language,
        generateCaption: false,
      },
      {
        fontCacheDir: config.fontsCacheDir,
        cjkFontPath: config.cjkFontPath,
      },
    );

    const filename = `${slugifyTitle(heroCtx.title).slice(0, 48) || "article"}-hero.png`;
    const saved = await ctx.assetStore.saveAsset({
      buffer: rendered.buffer,
      name: filename,
      declaredMimeType: rendered.mimeType,
      tags: ["article-hero", "editorial-hero", "16:9"],
      source: "card_satori",
    });

    return {
      placeholder: "hero",
      assetId: saved.id,
      url: saved.url,
      alt: heroCtx.title,
    };
  };
}

function saveArticleToHistory(
  ctx: ServerRuntimeContext,
  bundle: ArticleBundle,
  brandProfileId: string | null,
): ArticleBundle {
  const saved = ctx.storage.createHistoryItem({
    type: "article",
    title: bundle.title,
    summary: bundle.summary,
    score: bundle.evaluation.overallScore,
    platform: null,
    brandProfileId,
    payload: bundle,
  });

  return {
    ...bundle,
    historyId: saved.id,
  };
}

export function createArticlesRoutes(ctx: ServerRuntimeContext): Hono {
  const router = new Hono();

  router.post("/fanout", async (c) => {
    const input = await parseJsonBody(c, PromptFanoutInputSchema);
    const llm = ctx.requireLlmClient();
    const result = await generatePromptFanout(llm, input, {
      signal: c.req.raw.signal,
    });
    return c.json(result);
  });

  router.post("/generate", async (c) => {
    const input = await parseJsonBody(c, ArticleGenerateInputSchema);
    const llm = ctx.requireLlmClient();

    let resolvedBrandDna: BrandDna | undefined = input.brandDna;
    let resolvedBrandProfileId: string | null = null;

    if (input.brandProfileId) {
      try {
        const existingProfile = ctx.storage.getBrandProfile(input.brandProfileId);
        if (existingProfile) {
          resolvedBrandProfileId = existingProfile.id;
          if (!resolvedBrandDna) {
            resolvedBrandDna = existingProfile.dna;
          }
        }
      } catch {
        // Ignore non-existent or non-matching brandProfileId
      }
    }

    const onGenerateHeroCard =
      input.includeImages && ctx.imageProvider.id !== "noop" && ctx.imageProvider.isAvailable()
        ? buildHeroCardHook(ctx)
        : undefined;

    if (input.stream === false) {
      if (!resolvedBrandDna && input.brandUrl) {
        const scraped = await ctx.scraper.scrape(input.brandUrl, {
          signal: c.req.raw.signal,
        });
        resolvedBrandDna = await extractBrandDna(llm, scraped.markdown, scraped.finalUrl, {
          language: input.language,
          fallbackTitle: scraped.title,
          signal: c.req.raw.signal,
        });
      }

      const bundle = await generateGeoArticle(
        llm,
        {
          ...input,
          brandDna: resolvedBrandDna,
          stream: false,
        },
        {
          imageProvider: ctx.imageProvider.id,
          onGenerateHeroCard,
          signal: c.req.raw.signal,
        },
      );

      const savedBundle = saveArticleToHistory(ctx, bundle, resolvedBrandProfileId);
      return c.json({ bundle: savedBundle });
    }

    c.header("X-Accel-Buffering", "no");

    return streamSSE(c, async (stream) => {
      const emit = async (evt: ArticleSseEvent): Promise<void> => {
        await stream.writeSSE({
          event: evt.event,
          data: JSON.stringify(evt),
        });
      };

      try {
        if (!resolvedBrandDna && input.brandUrl) {
          await emit({
            event: "stage",
            data: {
              stage: "crawling",
              message: "Extracting Brand DNA from target URL",
            },
          });
          const scraped = await ctx.scraper.scrape(input.brandUrl, {
            signal: c.req.raw.signal,
          });
          resolvedBrandDna = await extractBrandDna(llm, scraped.markdown, scraped.finalUrl, {
            language: input.language,
            fallbackTitle: scraped.title,
            signal: c.req.raw.signal,
          });
        }

        const bundle = await generateGeoArticle(
          llm,
          {
            ...input,
            brandDna: resolvedBrandDna,
            stream: true,
          },
          {
            imageProvider: ctx.imageProvider.id,
            onGenerateHeroCard,
            signal: c.req.raw.signal,
            onStage: async (stage, message) => {
              await emit({
                event: "stage",
                data: {
                  stage,
                  ...(message ? { message } : {}),
                },
              });
            },
            onDelta: async (text) => {
              if (text.length > 0) {
                await emit({
                  event: "delta",
                  data: { text },
                });
              }
            },
            onImage: async (asset) => {
              await emit({
                event: "image",
                data: {
                  placeholder: asset.placeholder ?? "hero",
                  assetId: asset.assetId,
                  url: asset.url,
                  ...(asset.alt ? { alt: asset.alt } : {}),
                },
              });
            },
          },
        );

        await emit({
          event: "stage",
          data: {
            stage: "saving",
            message: "Saving article bundle to local history",
          },
        });

        const savedBundle = saveArticleToHistory(ctx, bundle, resolvedBrandProfileId);

        await emit({
          event: "bundle",
          data: savedBundle,
        });

        await emit({
          event: "done",
          data: {
            historyId: savedBundle.historyId,
          },
        });
      } catch (err) {
        const mapped = mapErrorToHttpPayload(err, ctx.getActiveSecrets());
        await emit({
          event: "error",
          data: {
            code: mapped.body.error.code,
            message: mapped.body.error.message,
          },
        });
      }
    });
  });

  return router;
}
