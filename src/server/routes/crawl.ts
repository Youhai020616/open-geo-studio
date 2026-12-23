import { Hono } from "hono";
import { extractBrandDna, extractBrandDnaHeuristic } from "../../core/index.js";
import { type BrandDna, CrawlRequestSchema, CrawlResponseSchema } from "../../shared/index.js";
import type { ServerRuntimeContext } from "../app.js";
import { parseJsonBody } from "../middleware/error-handler.js";

export function createCrawlRoutes(ctx: ServerRuntimeContext): Hono {
  const router = new Hono();

  router.post("/", async (c) => {
    const input = await parseJsonBody(c, CrawlRequestSchema);
    const scraped = await ctx.scraper.scrape(input.url, {
      signal: c.req.raw.signal,
    });

    let brandDna: BrandDna | undefined;
    if (input.extractBrand) {
      const llm = ctx.tryCreateLlmClient();
      if (llm) {
        brandDna = await extractBrandDna(llm, scraped.markdown, scraped.finalUrl, {
          fallbackTitle: scraped.title,
          signal: c.req.raw.signal,
        });
      } else {
        brandDna = extractBrandDnaHeuristic(scraped.markdown, scraped.finalUrl, scraped.title);
      }
    }

    const response = CrawlResponseSchema.parse({
      url: scraped.url,
      finalUrl: scraped.finalUrl,
      title: scraped.title,
      description: scraped.description,
      markdown: scraped.markdown,
      extractedBy: scraped.extractedBy,
      ...(brandDna ? { brandDna } : {}),
    });

    return c.json(response);
  });

  return router;
}
