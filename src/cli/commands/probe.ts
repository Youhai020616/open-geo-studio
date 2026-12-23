import type { Command } from "commander";
import {
  collectActiveSecrets,
  getDatabasePath,
  loadConfig,
  toLlmRuntimeConfig,
} from "../../core/config.js";
import type { SqliteStorage } from "../../core/storage/sqlite.js";
import {
  type CitationProbeReport,
  type ContentLanguage,
  ContentLanguageSchema,
} from "../../shared/index.js";
import {
  type CliRuntime,
  createAnsi,
  createStubLlmClient,
  EXIT_INVALID_ARGS,
  EXIT_OK,
  EXIT_THRESHOLD_FAIL,
  formatMissingLlmKeyHint,
  formatRedactedError,
  parseBrandTargetList,
  parseCsvList,
} from "../utils.js";

type ProbeFormat = "pretty" | "json";

const VALID_PROBE_FORMATS: ReadonlySet<string> = new Set(["pretty", "json"]);

export function formatProbePretty(
  report: CitationProbeReport,
  colorEnabled: boolean,
  savedSnapshot?: { id: string; campaignId: string; label: string },
): string {
  const ansi = createAnsi(colorEnabled);
  const lines: string[] = [];
  const border = "─".repeat(74);

  const modeBadge =
    report.probeMode === "web_search"
      ? ansi.green("web_search")
      : ansi.yellow("knowledge_only (no live web search)");
  const myRank = report.myAvgRank !== null ? `#${report.myAvgRank}` : "N/A";

  lines.push(`┌${border}┐`);
  lines.push(`│ ${ansi.bold("OpenGEO Studio · Live AI Citation Probe")}`);
  lines.push(`│ Probe Mode: ${modeBadge} · ${ansi.dim(`${report.provider}/${report.model}`)}`);
  lines.push(
    `│ Brand: ${ansi.bold(report.myBrand.name)} — ${report.myMentionCount}/${report.totalQueries} queries (${report.myMentionRate}%, avg rank ${myRank})`,
  );
  lines.push(`└${border}┘`);
  lines.push("");

  lines.push(ansi.bold("Share of Voice"));
  lines.push(
    `  ${"Brand".padEnd(24, " ")}  ${"Mentions".padStart(8, " ")}  ${"Rate".padStart(7, " ")}  ${"Avg Rank".padStart(8, " ")}`,
  );
  lines.push(`  ${"─".repeat(53)}`);
  for (const row of report.shareOfVoice) {
    const nameLabel = row.isMyBrand ? `${row.brand} (You)` : row.brand;
    const clipped =
      nameLabel.length > 24 ? `${nameLabel.slice(0, 23)}…` : nameLabel.padEnd(24, " ");
    const mentions = `${row.mentions}/${report.totalQueries}`.padStart(8, " ");
    const rate = `${row.mentionRate.toFixed(1)}%`.padStart(7, " ");
    const rank = (row.avgRank !== null ? `#${row.avgRank}` : "—").padStart(8, " ");
    const line = `  ${clipped}  ${mentions}  ${rate}  ${rank}`;
    lines.push(row.isMyBrand ? ansi.bold(line) : line);
  }

  lines.push("");
  lines.push(ansi.bold("Top Cited Domains"));
  if (report.topCitedDomains.length === 0) {
    lines.push(
      `  ${ansi.dim("No external citation URLs returned (model answered in knowledge_only mode or without links).")}`,
    );
  } else {
    for (const dom of report.topCitedDomains.slice(0, 8)) {
      const sample = dom.exampleUrls[0] ? `  ${ansi.dim(dom.exampleUrls[0])}` : "";
      lines.push(
        `  - ${dom.domain.padEnd(26, " ")} [${dom.sourceType.padEnd(18, " ")}] ${String(dom.count).padStart(2, " ")}x${sample}`,
      );
    }
  }

  lines.push("");
  lines.push(ansi.bold("Per-Query Breakdown"));
  for (const qr of report.queryResults) {
    const rankText = qr.myBrandMentioned
      ? ansi.green(`mentioned (#${qr.myBrandRank ?? "?"})`)
      : ansi.red("not mentioned");
    const winnerText = qr.winnerBrand ? `winner: ${qr.winnerBrand}` : "winner: none";
    lines.push(`  ${ansi.bold(`Q: ${qr.query}`)}`);
    lines.push(
      `     Mode: ${qr.probeMode} · My Brand: ${rankText} · ${winnerText} · Cited URLs: ${qr.citedSources.length}`,
    );
    lines.push(`     Why competitor was recommended: ${qr.whyCompetitorRecommended}`);
  }

  if (savedSnapshot) {
    lines.push("");
    lines.push(
      ansi.cyan(
        `Saved citation snapshot '${savedSnapshot.id}' (${savedSnapshot.label}) to campaign '${savedSnapshot.campaignId}'.`,
      ),
    );
  }

  return `${lines.join("\n")}\n`;
}

interface ProbeCommandOptions {
  brand: string;
  domain?: string;
  competitors: string;
  queries: string;
  lang: string;
  webSearch: boolean;
  campaign?: string;
  label?: string;
  format: string;
}

export function registerProbeCommand(program: Command, runtime: CliRuntime): void {
  program
    .command("probe")
    .description(
      "Probe live AI answers for brand share of voice, cited domains, and why competitors were recommended (BYOK LLM)",
    )
    .requiredOption("-b, --brand <name>", "Your brand or product name")
    .option("-d, --domain <domain>", "Your brand domain (e.g. acme.dev)")
    .requiredOption(
      "-c, --competitors <list>",
      "Comma-separated list of 1-5 competitors (supports Name or Name=domain.com)",
    )
    .requiredOption("-q, --queries <list>", "Comma-separated list of 1-12 buying-intent queries")
    .option("-l, --lang <lang>", "Query/output language: en | zh", "en")
    .option(
      "--no-web-search",
      "Disable provider web-search grounding and run in knowledge_only mode",
    )
    .option(
      "--campaign <id>",
      "Persist the probe result as a citation snapshot on a local campaign",
    )
    .option("--label <label>", "Label for the saved campaign citation snapshot")
    .option("-f, --format <format>", "Output format: pretty | json", "pretty")
    .action(async (options: ProbeCommandOptions) => {
      const brandName = options.brand.trim();
      if (!brandName) {
        runtime.fail(EXIT_INVALID_ARGS, "--brand cannot be empty.");
        return;
      }

      const competitors = parseBrandTargetList(options.competitors);
      if (competitors.length === 0 || competitors.length > 5) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `--competitors must provide between 1 and 5 competitor names (received ${competitors.length}).`,
        );
        return;
      }

      const queries = parseCsvList(options.queries);
      if (queries.length === 0 || queries.length > 12) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `--queries must provide between 1 and 12 queries (received ${queries.length}).`,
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

      const format = options.format.trim().toLowerCase();
      if (!VALID_PROBE_FORMATS.has(format)) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --format '${options.format}'. Allowed values: pretty, json.`,
        );
        return;
      }

      const campaignId = options.campaign?.trim() || undefined;
      const domain = options.domain?.trim() || undefined;

      const loadCfg = runtime.deps.loadConfig ?? loadConfig;
      const config = await loadCfg({
        homeDir: runtime.homeDir,
        env: runtime.env,
      });
      const activeSecrets = collectActiveSecrets(config);

      const llmConfig = toLlmRuntimeConfig(config);
      if (!llmConfig && !runtime.deps.createLlmClient && !runtime.deps.probeAiCitations) {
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

      let storage: SqliteStorage | null = null;
      try {
        // Lazy-load SQLite ONLY when --campaign is explicitly supplied.
        if (campaignId) {
          const { openSqliteStorage } = await import("../../core/storage/sqlite.js");
          const dbPath = getDatabasePath({ homeDir: runtime.homeDir, env: runtime.env });
          storage = await openSqliteStorage({ dbPath });
          const existingCampaign = storage.getCampaign(campaignId);
          if (!existingCampaign) {
            runtime.fail(
              EXIT_INVALID_ARGS,
              `Campaign '${campaignId}' not found. Run 'open-geo-studio impact campaign list' to inspect available campaigns.`,
            );
            return;
          }
        }

        const llm =
          runtime.deps.createLlmClient !== undefined
            ? runtime.deps.createLlmClient(effectiveLlmConfig)
            : llmConfig !== null
              ? (await import("../../core/providers/llm/factory.js")).createLlmClient(llmConfig)
              : createStubLlmClient(effectiveLlmConfig);

        runtime.writeStderrLine(
          `[probe] Probing AI citations for "${brandName}" across ${queries.length} query(s)...`,
        );

        const runProbe =
          runtime.deps.probeAiCitations ??
          (await import("../../core/engine/citation-probe.js")).probeAiCitations;

        const report = await runProbe(llm, {
          myBrand: { name: brandName, ...(domain ? { domain } : {}) },
          competitors,
          queries,
          language,
          preferWebSearch: options.webSearch,
          ...(campaignId ? { campaignId } : {}),
        });

        let savedSnapshot: { id: string; campaignId: string; label: string } | undefined;
        if (campaignId && storage) {
          const snapshotLabel =
            options.label?.trim() || `Probe ${new Date().toISOString().slice(0, 10)}`;
          const snapshot = storage.saveCitationSnapshot({
            campaignId,
            label: snapshotLabel,
            report,
          });
          savedSnapshot = {
            id: snapshot.id,
            campaignId,
            label: snapshot.label,
          };
          runtime.writeStderrLine(
            `Saved citation snapshot '${snapshot.id}' (${snapshot.label}) to campaign '${campaignId}'.`,
          );
        }

        const typedFormat = format as ProbeFormat;
        if (typedFormat === "json") {
          runtime.writeJson(
            savedSnapshot
              ? {
                  ...report,
                  snapshotId: savedSnapshot.id,
                  campaignId: savedSnapshot.campaignId,
                }
              : report,
          );
        } else {
          runtime.writeStdout(formatProbePretty(report, runtime.supportsColor(), savedSnapshot));
        }

        runtime.setExit(EXIT_OK);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `AI citation probe failed: ${formatRedactedError(error, activeSecrets)}`,
        );
      } finally {
        storage?.close();
      }
    });
}
