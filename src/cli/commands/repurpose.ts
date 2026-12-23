import { promises as fs } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import {
  collectActiveSecrets,
  loadConfig,
  loadRuntimePlatformRules,
  toLlmRuntimeConfig,
} from "../../core/config.js";
import { formatFreepostJsonPayload } from "../../core/publishers/local-bundle.js";
import {
  type ContentLanguage,
  ContentLanguageSchema,
  type PublishDraft,
  type RepurposeDraft,
} from "../../shared/index.js";
import {
  type CliRuntime,
  createStubLlmClient,
  EXIT_INVALID_ARGS,
  EXIT_OK,
  EXIT_THRESHOLD_FAIL,
  formatMissingLlmKeyHint,
  formatRedactedError,
  formatValidPlatformList,
  normalizeSubreddit,
  parseCsvList,
  parsePlatformList,
  readTextInput,
} from "../utils.js";

type RepurposeFormat = "md" | "json" | "freepost-json";
const VALID_REPURPOSE_FORMATS: ReadonlySet<string> = new Set(["md", "json", "freepost-json"]);

interface RepurposeCommandOptions {
  platform: string;
  format: string;
  outDir?: string;
  account?: string;
  media?: string;
  subreddit?: string;
  lang: string;
}

function toPublishDraft(draft: RepurposeDraft): PublishDraft {
  return {
    draftId: `repurpose-${draft.platform}`,
    title: draft.title,
    content: draft.content,
    contentFormat: draft.contentFormat,
    platform: draft.platform,
    tags: draft.tags,
    assets: [],
    metadata: draft.targetSettings ? { targetSettings: draft.targetSettings } : undefined,
  };
}

function formatDraftMarkdown(draft: RepurposeDraft): string {
  const lines: string[] = [
    `## ${draft.platform} (${draft.lint.rule.name} / ${draft.lint.rule.zhName})`,
    "",
  ];
  if (draft.title) {
    lines.push(`**Title**: ${draft.title}`, "");
  }
  lines.push(draft.content.trim(), "");
  if (draft.tags.length > 0) {
    lines.push(`**Tags**: ${draft.tags.map((tag) => `#${tag}`).join(" ")}`, "");
  }
  lines.push(
    `> Lint: ${draft.lint.status.toUpperCase()} (${draft.lint.errorCount} errors, ${draft.lint.warningCount} warnings)`,
  );
  return `${lines.join("\n").trimEnd()}\n`;
}

export function registerRepurposeCommand(program: Command, runtime: CliRuntime): void {
  program
    .command("repurpose")
    .description(
      "Repurpose an article into 1-to-N platform-native citation drafts with offline 22-platform lint checks",
    )
    .argument("<file>", "Input Markdown file, bundle directory, or '-' for stdin")
    .requiredOption(
      "-p, --platform <platforms>",
      "Comma-separated target platform IDs (e.g. xiaohongshu or xiaohongshu,zhihu,twitter)",
    )
    .option("-f, --format <format>", "Output format: md | json | freepost-json", "md")
    .option("--out-dir <dir>", "Write one file per platform into target directory")
    .option("--account <id>", "Freepost target account ID (used in --format freepost-json)")
    .option("--media <ids>", "Comma-separated Freepost media IDs (used in --format freepost-json)")
    .option("--subreddit <name>", "Target Reddit community/subreddit (e.g. SideProject)")
    .option("-l, --lang <lang>", "Output language: en | zh", "en")
    .action(async (fileArg: string, options: RepurposeCommandOptions) => {
      const format = options.format.trim().toLowerCase();
      if (!VALID_REPURPOSE_FORMATS.has(format)) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --format '${options.format}'. Allowed values: md, json, freepost-json.`,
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
      const language: ContentLanguage = parsedLang.data;

      const { platforms, invalid } = parsePlatformList(options.platform);
      if (invalid.length > 0 || platforms.length === 0) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid platform(s): ${invalid.join(", ") || "(empty)"}. Supported platforms: ${formatValidPlatformList()}.`,
        );
        return;
      }

      const typedFormat = format as RepurposeFormat;

      // Critical #11/#15 pipe guardrail: `npx freepost validate -` / `draft -` accept ONLY a single JSON object.
      if (typedFormat === "freepost-json" && platforms.length > 1 && !options.outDir?.trim()) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          [
            `--format freepost-json with multiple platforms (${platforms.join(", ")}) requires --out-dir <dir>.`,
            "`npx freepost validate -` and `npx freepost draft -` accept a single JSON object (not a JSON array).",
            "Re-run with `--out-dir ./packs` to write one <platform>.json file per platform, or pass a single --platform for stdin piping.",
          ].join("\n"),
        );
        return;
      }

      const loadRules = runtime.deps.loadRuntimePlatformRules ?? loadRuntimePlatformRules;
      await loadRules({ homeDir: runtime.homeDir, env: runtime.env });

      let sourceMarkdown: string;
      try {
        const input = await readTextInput(fileArg, runtime);
        sourceMarkdown = input.content.trim();
      } catch (error) {
        runtime.fail(EXIT_INVALID_ARGS, formatRedactedError(error));
        return;
      }

      if (!sourceMarkdown) {
        runtime.fail(EXIT_INVALID_ARGS, "Input content is empty.");
        return;
      }

      const loadCfg = runtime.deps.loadConfig ?? loadConfig;
      const config = await loadCfg({
        homeDir: runtime.homeDir,
        env: runtime.env,
      });
      const activeSecrets = collectActiveSecrets(config);

      const llmConfig = toLlmRuntimeConfig(config);
      if (!llmConfig && !runtime.deps.createLlmClient && !runtime.deps.repurposeArticle) {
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

      const mediaIds = parseCsvList(options.media);
      const subreddit = options.subreddit ? normalizeSubreddit(options.subreddit) : undefined;
      const targetSettings = subreddit ? { community: subreddit } : undefined;

      try {
        const llm =
          runtime.deps.createLlmClient !== undefined
            ? runtime.deps.createLlmClient(effectiveLlmConfig)
            : llmConfig !== null
              ? (await import("../../core/providers/llm/factory.js")).createLlmClient(llmConfig)
              : createStubLlmClient(effectiveLlmConfig);

        const runRepurpose =
          runtime.deps.repurposeArticle ??
          (await import("../../core/engine/repurpose.js")).repurposeArticle;

        const result = await runRepurpose(llm, {
          markdown: sourceMarkdown,
          platforms,
          language,
          mediaCount: mediaIds.length > 0 ? mediaIds.length : undefined,
          targetSettings,
        });

        const outDir = options.outDir?.trim()
          ? path.resolve(runtime.cwd(), options.outDir.trim())
          : undefined;

        if (typedFormat === "freepost-json") {
          if (outDir) {
            await fs.mkdir(outDir, { recursive: true });
            const writtenFiles: string[] = [];
            for (const draft of result.drafts) {
              const payload = formatFreepostJsonPayload(toPublishDraft(draft), {
                accountId: options.account,
                mediaIds,
                subreddit,
              });
              const filePath = path.join(outDir, `${draft.platform}.json`);
              await fs.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
              writtenFiles.push(filePath);
            }

            runtime.writeStderrLine(
              `Wrote ${writtenFiles.length} Freepost JSON payload(s) to ${outDir}:`,
            );
            for (const filePath of writtenFiles) {
              const displayPath = path.relative(runtime.cwd(), filePath) || filePath;
              runtime.writeStderrLine(`  cat ${displayPath} | npx freepost draft -`);
            }
          } else {
            const firstDraft = result.drafts[0];
            if (!firstDraft) {
              runtime.fail(EXIT_THRESHOLD_FAIL, "Repurpose produced no drafts.");
              return;
            }
            const payload = formatFreepostJsonPayload(toPublishDraft(firstDraft), {
              accountId: options.account,
              mediaIds,
              subreddit,
            });
            runtime.writeJson(payload);
            if (firstDraft.lint.errorCount > 0 || firstDraft.lint.warningCount > 0) {
              runtime.writeStderrLine(
                `Lint (${firstDraft.platform}): ${firstDraft.lint.errorCount} error(s), ${firstDraft.lint.warningCount} warning(s).`,
              );
            }
          }
        } else if (typedFormat === "json") {
          if (outDir) {
            await fs.mkdir(outDir, { recursive: true });
            for (const draft of result.drafts) {
              const filePath = path.join(outDir, `${draft.platform}.json`);
              await fs.writeFile(filePath, `${JSON.stringify(draft, null, 2)}\n`, "utf8");
              runtime.writeStderrLine(`Wrote ${filePath}`);
            }
          } else {
            runtime.writeJson(result);
          }
        } else {
          if (outDir) {
            await fs.mkdir(outDir, { recursive: true });
            for (const draft of result.drafts) {
              const filePath = path.join(outDir, `${draft.platform}.md`);
              await fs.writeFile(filePath, formatDraftMarkdown(draft), "utf8");
              runtime.writeStderrLine(`Wrote ${filePath}`);
            }
          } else {
            const sections = result.drafts.map((draft) => formatDraftMarkdown(draft));
            runtime.writeStdout(sections.join("\n---\n\n"));
          }
        }

        runtime.setExit(EXIT_OK);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `Repurpose failed: ${formatRedactedError(error, activeSecrets)}`,
        );
      }
    });
}
