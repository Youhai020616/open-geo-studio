import { promises as fs } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { loadConfig } from "../../core/config.js";
import {
  BrandDnaSchema,
  type ContentLanguage,
  ContentLanguageSchema,
  VISUAL_CARD_RATIOS,
  VISUAL_CARD_TEMPLATES,
  type VisualCardInput,
  VisualCardInputSchema,
  type VisualCardRatio,
  VisualCardRatioSchema,
  type VisualCardTemplateId,
  VisualCardTemplateIdSchema,
} from "../../shared/index.js";
import {
  type CliRuntime,
  EXIT_INVALID_ARGS,
  EXIT_OK,
  EXIT_THRESHOLD_FAIL,
  formatRedactedError,
} from "../utils.js";

const VALID_THEMES: ReadonlySet<string> = new Set(["brand", "light", "dark"]);

interface CardCommandOptions {
  headline: string;
  subline?: string;
  badge?: string;
  brandName?: string;
  eyebrow?: string;
  footer?: string;
  ratio?: string;
  template?: string;
  theme: string;
  lang: string;
  out: string;
  json?: boolean;
}

function resolveDefaultRatio(templateId?: VisualCardTemplateId): VisualCardRatio {
  if (templateId === "editorial-hero") {
    return "16:9";
  }
  if (templateId === "social-quote") {
    return "1:1";
  }
  return "3:4";
}

function resolveDefaultTemplate(ratio?: VisualCardRatio): VisualCardTemplateId {
  if (ratio === "16:9") {
    return "editorial-hero";
  }
  if (ratio === "1:1") {
    return "social-quote";
  }
  return "xhs-cover";
}

export function registerCardCommand(program: Command, runtime: CliRuntime): void {
  program
    .command("card")
    .description("Render a deterministic brand visual card PNG via Satori (zero API keys)")
    .requiredOption("--headline <text>", "Primary card headline")
    .option("--subline <text>", "Optional supporting subline")
    .option("--badge <text>", "Optional corner pill badge text")
    .option("--brand-name <name>", "Brand name shown on the card")
    .option("--eyebrow <text>", "Optional eyebrow label above the headline")
    .option("--footer <text>", "Optional footer attribution text")
    .option("--ratio <ratio>", `Aspect ratio: ${VISUAL_CARD_RATIOS.join(" | ")}`)
    .option("--template <template>", `Template: ${VISUAL_CARD_TEMPLATES.join(" | ")}`)
    .option("--theme <theme>", "Color theme: brand | light | dark", "brand")
    .option("--lang <lang>", "Card language: en | zh", "en")
    .option("-o, --out <file.png>", "Output PNG path", "./open-geo-card.png")
    .option("--json", "Emit rendered card metadata as JSON to stdout")
    .action(async (options: CardCommandOptions) => {
      const headline = options.headline.trim();
      if (!headline) {
        runtime.fail(EXIT_INVALID_ARGS, "--headline cannot be empty.");
        return;
      }

      let ratio: VisualCardRatio | undefined;
      if (options.ratio !== undefined) {
        const parsedRatio = VisualCardRatioSchema.safeParse(options.ratio.trim());
        if (!parsedRatio.success) {
          runtime.fail(
            EXIT_INVALID_ARGS,
            `Invalid --ratio '${options.ratio}'. Allowed values: ${VISUAL_CARD_RATIOS.join(", ")}.`,
          );
          return;
        }
        ratio = parsedRatio.data;
      }

      let templateId: VisualCardTemplateId | undefined;
      if (options.template !== undefined) {
        const parsedTemplate = VisualCardTemplateIdSchema.safeParse(options.template.trim());
        if (!parsedTemplate.success) {
          runtime.fail(
            EXIT_INVALID_ARGS,
            `Invalid --template '${options.template}'. Allowed values: ${VISUAL_CARD_TEMPLATES.join(", ")}.`,
          );
          return;
        }
        templateId = parsedTemplate.data;
      }

      const resolvedTemplate = templateId ?? resolveDefaultTemplate(ratio);
      const resolvedRatio = ratio ?? resolveDefaultRatio(resolvedTemplate);

      const theme = options.theme.trim().toLowerCase();
      if (!VALID_THEMES.has(theme)) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --theme '${options.theme}'. Allowed values: brand, light, dark.`,
        );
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

      const brandName = options.brandName?.trim();
      const brandDna = brandName
        ? BrandDnaSchema.parse({
            name: brandName,
            language: parsedLang.data,
          })
        : undefined;

      const parsedInput = VisualCardInputSchema.safeParse({
        mode: "satori",
        ratio: resolvedRatio,
        templateId: resolvedTemplate,
        headline,
        subline: options.subline?.trim() || undefined,
        badge: options.badge?.trim() || undefined,
        eyebrow: options.eyebrow?.trim() || undefined,
        footerText: options.footer?.trim() || undefined,
        brandDna,
        theme: theme as "brand" | "light" | "dark",
        language: parsedLang.data as ContentLanguage,
        generateCaption: false,
      });

      if (!parsedInput.success) {
        const msg = parsedInput.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; ");
        runtime.fail(EXIT_INVALID_ARGS, `Invalid card options: ${msg}`);
        return;
      }

      const cardInput: VisualCardInput = parsedInput.data;
      const loadCfg = runtime.deps.loadConfig ?? loadConfig;
      const config = await loadCfg({
        homeDir: runtime.homeDir,
        env: runtime.env,
      });

      const outPath = path.resolve(runtime.cwd(), options.out);

      try {
        const providerFactory =
          runtime.deps.createSatoriImageProvider ??
          (await import("../../core/providers/image/satori-renderer.js")).createSatoriImageProvider;
        const renderer = providerFactory();
        const rendered = await renderer.renderCard(cardInput, {
          fontCacheDir: config.fontsCacheDir,
          cjkFontPath: config.cjkFontPath,
        });

        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, rendered.buffer);

        runtime.writeStderrLine(
          `Rendered visual card -> ${outPath} (${rendered.width}x${rendered.height}, ${rendered.buffer.byteLength} bytes, template=${rendered.templateId}, ratio=${rendered.ratio})`,
        );

        if (options.json) {
          runtime.writeJson({
            outPath,
            width: rendered.width,
            height: rendered.height,
            ratio: rendered.ratio,
            templateId: rendered.templateId,
            theme: cardInput.theme,
            mimeType: rendered.mimeType,
            sizeBytes: rendered.buffer.byteLength,
            fontsUsed: rendered.fontsUsed,
          });
        }

        runtime.setExit(EXIT_OK);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `Failed to render visual card: ${formatRedactedError(error)}`,
        );
      }
    });
}
