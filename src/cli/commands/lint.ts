import type { Command } from "commander";
import { loadRuntimePlatformRules } from "../../core/config.js";
import {
  getPlatformFreeToolLink,
  type LintResult,
  lintPlatformPost,
  PlatformIdSchema,
} from "../../shared/index.js";
import {
  type CliRuntime,
  createAnsi,
  EXIT_INVALID_ARGS,
  EXIT_OK,
  EXIT_THRESHOLD_FAIL,
  formatRedactedError,
  formatValidPlatformList,
  normalizeSubreddit,
  parseNonNegativeInt,
  readTextInput,
} from "../utils.js";

type LintFormat = "pretty" | "json";

const VALID_LINT_FORMATS: ReadonlySet<string> = new Set(["pretty", "json"]);

export function formatLintPretty(result: LintResult, colorEnabled: boolean): string {
  const ansi = createAnsi(colorEnabled);
  const badge =
    result.status === "ready"
      ? ansi.green("READY")
      : result.status === "warning"
        ? ansi.yellow("WARNINGS")
        : ansi.red("ERRORS");

  const lines: string[] = [];
  lines.push(
    `${ansi.bold("Platform Lint")} · ${result.rule.name} (${result.rule.zhName}) · ${badge}`,
  );

  const metricParts: string[] = [];
  if (result.rule.titleRule !== "none") {
    const titleCap =
      result.metrics.titleLimitMax !== null ? `/${result.metrics.titleLimitMax}` : "";
    metricParts.push(`Title ${result.metrics.titleLength}${titleCap}`);
  }
  metricParts.push(
    `Body ${result.metrics.bodyLength}/${result.metrics.bodyLimit} (${result.metrics.counting})`,
  );
  if (result.metrics.topicLimit !== null) {
    metricParts.push(`Topics ${result.metrics.topicCount}/${result.metrics.topicLimit}`);
  }
  if (result.metrics.mediaLimit > 0 || result.metrics.mediaCount > 0) {
    metricParts.push(`Media ${result.metrics.mediaCount}/${result.metrics.mediaLimit}`);
  }
  lines.push(`  Metrics: ${metricParts.join(" · ")}`);

  if (result.issues.length === 0) {
    lines.push(`  ${ansi.green("✓")} All offline platform rules passed.`);
  } else {
    lines.push("");
    for (const issue of result.issues) {
      const tag =
        issue.severity === "error"
          ? ansi.red("[ERROR]")
          : issue.severity === "warning"
            ? ansi.yellow("[WARN] ")
            : ansi.cyan("[INFO] ");
      lines.push(`  ${tag} (${issue.field}/${issue.code}) ${issue.message}`);
    }
  }

  const toolLink = getPlatformFreeToolLink(result.platform, {
    source: "open_geo_studio_cli",
    medium: "linter_tool_link",
  });
  lines.push("");
  lines.push(
    ansi.dim(
      `Rules: Freepost 2026 Open Dataset (CC-BY-4.0) · ${toolLink.labelEn}: ${toolLink.url}`,
    ),
  );

  return `${lines.join("\n")}\n`;
}

interface LintCommandOptions {
  platform: string;
  title?: string;
  media?: string;
  subreddit?: string;
  format: string;
}

export function registerLintCommand(program: Command, runtime: CliRuntime): void {
  program
    .command("lint")
    .description("Offline 22-platform content linter (zero API keys, zero network calls)")
    .argument("[file]", "Input file path or '-' for stdin")
    .requiredOption("-p, --platform <id>", "Target platform ID (e.g. xiaohongshu, douyin, twitter)")
    .option("-t, --title <title>", "Explicit post title")
    .option("-m, --media <count>", "Number of attached media items (non-negative integer)")
    .option("--subreddit <name>", "Target Reddit community/subreddit (e.g. SideProject)")
    .option("-f, --format <format>", "Output format: pretty | json", "pretty")
    .action(async (fileArg: string | undefined, options: LintCommandOptions) => {
      const parsedPlatform = PlatformIdSchema.safeParse(options.platform.trim().toLowerCase());
      if (!parsedPlatform.success) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Unknown platform '${options.platform}'. Supported platforms: ${formatValidPlatformList()}.`,
        );
        return;
      }

      const format = options.format.trim().toLowerCase();
      if (!VALID_LINT_FORMATS.has(format)) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --format '${options.format}'. Allowed values: pretty, json.`,
        );
        return;
      }

      let mediaCount: number | undefined;
      if (options.media !== undefined) {
        const parsedMedia = parseNonNegativeInt(options.media, "--media");
        if (parsedMedia === null) {
          runtime.fail(
            EXIT_INVALID_ARGS,
            `Invalid --media '${options.media}'. Expected a non-negative integer.`,
          );
          return;
        }
        mediaCount = parsedMedia;
      }

      let content: string;
      try {
        const loadedInput = await readTextInput(fileArg, runtime);
        content = loadedInput.content;
      } catch (error) {
        runtime.fail(EXIT_INVALID_ARGS, formatRedactedError(error));
        return;
      }

      const loadRules = runtime.deps.loadRuntimePlatformRules ?? loadRuntimePlatformRules;
      await loadRules({ homeDir: runtime.homeDir, env: runtime.env });

      const targetSettings = options.subreddit
        ? { community: normalizeSubreddit(options.subreddit) }
        : undefined;

      const result = lintPlatformPost({
        platform: parsedPlatform.data,
        title: options.title,
        content,
        mediaCount,
        targetSettings,
      });

      const typedFormat = format as LintFormat;
      if (typedFormat === "json") {
        runtime.writeJson(result);
      } else {
        runtime.writeStdout(formatLintPretty(result, runtime.supportsColor()));
      }

      const hasErrors = result.issues.some((issue) => issue.severity === "error");
      runtime.setExit(hasErrors ? EXIT_THRESHOLD_FAIL : EXIT_OK);
    });
}
