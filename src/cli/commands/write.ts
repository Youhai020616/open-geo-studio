import { promises as fs } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { collectActiveSecrets, loadConfig, toLlmRuntimeConfig } from "../../core/config.js";
import { type BrandDna, type ContentLanguage, ContentLanguageSchema } from "../../shared/index.js";
import {
  type CliRuntime,
  createStubLlmClient,
  EXIT_INVALID_ARGS,
  EXIT_OK,
  EXIT_THRESHOLD_FAIL,
  formatMissingLlmKeyHint,
  formatRedactedError,
  parseCsvList,
  validateHttpUrl,
} from "../utils.js";

type WriteFormat = "md" | "json";
const VALID_WRITE_FORMATS: ReadonlySet<string> = new Set(["md", "json"]);

interface WriteCommandOptions {
  url?: string;
  lang: string;
  voice?: string;
  out?: string;
  format: string;
  keywords?: string;
}

export function registerWriteCommand(program: Command, runtime: CliRuntime): void {
  program
    .command("write")
    .description(
      "Generate a full GEO pillar article with JSON-LD, llms.txt, and bilingual quality report (BYOK)",
    )
    .argument("<topic>", "Target article topic or primary query")
    .option("-u, --url <brandUrl>", "Brand website URL to crawl and extract Brand DNA")
    .option("-l, --lang <lang>", "Output language: en | zh", "en")
    .option("--voice <voice>", "Editorial voice or tone override")
    .option(
      "-o, --out <dir>",
      "Write full bundle (article.md, schema.jsonld, llms.txt, report.json) to directory",
    )
    .option("-f, --format <format>", "Stdout format: md | json", "md")
    .option("-k, --keywords <list>", "Comma-separated target keywords")
    .action(async (rawTopic: string, options: WriteCommandOptions) => {
      const topic = rawTopic.trim();
      if (!topic) {
        runtime.fail(EXIT_INVALID_ARGS, "<topic> cannot be empty.");
        return;
      }

      const parsedLang = ContentLanguageSchema.safeParse(options.lang.trim().toLowerCase());
      if (!parsedLang.success) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --lang '${options.lang}'. Allowed values: en, zh.`,
        );
        return;
      }
      const language: ContentLanguage = parsedLang.data;

      const format = options.format.trim().toLowerCase();
      if (!VALID_WRITE_FORMATS.has(format)) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --format '${options.format}'. Allowed values: md, json.`,
        );
        return;
      }

      let brandUrl: string | undefined;
      if (options.url !== undefined) {
        const parsedUrl = validateHttpUrl(options.url);
        if (!parsedUrl) {
          runtime.fail(
            EXIT_INVALID_ARGS,
            `Invalid --url '${options.url}'. Provide a full http:// or https:// URL.`,
          );
          return;
        }
        brandUrl = parsedUrl.toString();
      }

      const loadCfg = runtime.deps.loadConfig ?? loadConfig;
      const config = await loadCfg({
        homeDir: runtime.homeDir,
        env: runtime.env,
      });
      const activeSecrets = collectActiveSecrets(config);

      const llmConfig = toLlmRuntimeConfig(config);
      if (!llmConfig && !runtime.deps.createLlmClient && !runtime.deps.generateGeoArticle) {
        runtime.writeStderrLine(formatMissingLlmKeyHint(config.llm.provider));
        runtime.setExit(EXIT_INVALID_ARGS);
        return;
      }

      const effectiveLlmConfig = llmConfig ?? {
        provider: config.llm.provider,
        model: config.llm.model,
        apiKey: config.llm.apiKey.value,
        baseURL: config.llm.baseURL,
        temperature: config.llm.temperature,
      };

      const voice = options.voice?.trim() || undefined;
      const keywords = parseCsvList(options.keywords);

      try {
        const llm =
          runtime.deps.createLlmClient !== undefined
            ? runtime.deps.createLlmClient(effectiveLlmConfig)
            : llmConfig !== null
              ? (await import("../../core/providers/llm/factory.js")).createLlmClient(llmConfig)
              : createStubLlmClient(effectiveLlmConfig);

        let brandDna: BrandDna | undefined;
        if (brandUrl) {
          runtime.writeStderrLine(`[crawling] Extracting Brand DNA from ${brandUrl}...`);
          const scrapeFn =
            runtime.deps.scrapeUrl ??
            (async (target: string) => {
              const { createBuiltinScraper } = await import("../../core/scraper/html-scraper.js");
              return createBuiltinScraper().scrape(target);
            });
          const scraped = await scrapeFn(brandUrl);

          const extractFn =
            runtime.deps.extractBrandDna ??
            (await import("../../core/engine/brand-dna.js")).extractBrandDna;
          brandDna = await extractFn(llm, scraped.markdown, scraped.finalUrl, {
            language,
            fallbackTitle: scraped.title,
          });
          if (voice) {
            brandDna = { ...brandDna, voice };
          }
          runtime.writeStderrLine(`[crawling] Brand DNA ready: ${brandDna.name}`);
        }

        const generateFn =
          runtime.deps.generateGeoArticle ??
          (await import("../../core/engine/article-gen.js")).generateGeoArticle;

        const bundle = await generateFn(
          llm,
          {
            topic,
            keywords,
            language,
            tone: voice,
            brandUrl,
            brandDna,
            includeFaq: true,
            includeComparisonTable: true,
            includeImages: false,
            stream: false,
          },
          {
            imageProvider: "noop",
            onStage: (stage, message) => {
              runtime.writeStderrLine(`[${stage}] ${message ?? stage}`);
            },
          },
        );

        const typedFormat = format as WriteFormat;

        if (options.out) {
          const outDir = path.resolve(runtime.cwd(), options.out);
          await fs.mkdir(outDir, { recursive: true });

          const articlePath = path.join(outDir, "article.md");
          const schemaPath = path.join(outDir, "schema.jsonld");
          const llmsPath = path.join(outDir, "llms.txt");
          const reportPath = path.join(outDir, "report.json");

          const reportPayload = {
            title: bundle.title,
            slug: bundle.slug,
            summary: bundle.summary,
            language: bundle.language,
            createdAt: bundle.createdAt,
            evaluation: bundle.evaluation,
            ...(brandDna ? { brandDna } : {}),
          };

          await Promise.all([
            fs.writeFile(articlePath, `${bundle.markdown.trimEnd()}\n`, "utf8"),
            fs.writeFile(schemaPath, `${JSON.stringify(bundle.jsonLd, null, 2)}\n`, "utf8"),
            fs.writeFile(llmsPath, `${bundle.llmsTxt.trimEnd()}\n`, "utf8"),
            fs.writeFile(reportPath, `${JSON.stringify(reportPayload, null, 2)}\n`, "utf8"),
          ]);

          runtime.writeStderrLine(
            `Wrote GEO article bundle to ${outDir} (score: ${bundle.evaluation.overallScore}/100, words: ${bundle.evaluation.wordCount}):`,
          );
          runtime.writeStderrLine(`  - ${articlePath}`);
          runtime.writeStderrLine(`  - ${schemaPath}`);
          runtime.writeStderrLine(`  - ${llmsPath}`);
          runtime.writeStderrLine(`  - ${reportPath}`);

          if (typedFormat === "json") {
            runtime.writeJson({
              outDir,
              files: {
                article: articlePath,
                schemaJsonLd: schemaPath,
                llmsTxt: llmsPath,
                report: reportPath,
              },
              bundle,
            });
          }
        } else if (typedFormat === "json") {
          runtime.writeJson(bundle);
        } else {
          runtime.writeStdout(`${bundle.markdown.trimEnd()}\n`);
          runtime.writeStderrLine(
            `Generated GEO article '${bundle.title}' (score: ${bundle.evaluation.overallScore}/100, words: ${bundle.evaluation.wordCount}).`,
          );
        }

        runtime.setExit(EXIT_OK);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `Failed to generate article: ${formatRedactedError(error, activeSecrets)}`,
        );
      }
    });
}
