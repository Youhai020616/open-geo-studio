import type { Command } from "commander";
import { auditUrl } from "../../core/audit/url-auditor.js";
import { SsrfBlockedError } from "../../core/scraper/ssrf.js";
import type { GeoAuditReport } from "../../shared/index.js";
import {
  type CliRuntime,
  createAnsi,
  EXIT_INVALID_ARGS,
  EXIT_OK,
  EXIT_THRESHOLD_FAIL,
  formatRedactedError,
  parseScoreThreshold,
  validateHttpUrl,
} from "../utils.js";

type AuditFormat = "pretty" | "json" | "md";

const VALID_AUDIT_FORMATS: ReadonlySet<string> = new Set(["pretty", "json", "md"]);

function renderProgressBar(value: number, max: number, width = 12): string {
  const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const filled = Math.round(ratio * width);
  return `${"█".repeat(filled)}${"░".repeat(width - filled)}`;
}

export function formatAuditPretty(report: GeoAuditReport, colorEnabled: boolean): string {
  const ansi = createAnsi(colorEnabled);
  const scoreColor = report.score >= 80 ? ansi.green : report.score >= 60 ? ansi.yellow : ansi.red;

  const lines: string[] = [];
  const header = `OpenGEO Studio · GEO Audit  ${scoreColor(`${report.score}/100 (Grade ${report.grade})`)}`;
  const border = "─".repeat(66);

  lines.push(`┌${border}┐`);
  lines.push(`│ ${ansi.bold(header)}`);
  lines.push(`│ ${ansi.dim(report.finalUrl)} (HTTP ${report.httpStatus})`);
  lines.push(`└${border}┘`);
  lines.push("");

  lines.push(ansi.bold("Score Breakdown"));
  const breakdownRows: Array<[string, number, number]> = [
    ["AI Crawler Access", report.breakdown.crawlerAccess, 25],
    ["llms.txt Readiness", report.breakdown.llmsTxt, 15],
    ["JSON-LD Schema", report.breakdown.jsonLd, 20],
    ["Content Structure", report.breakdown.structure, 25],
    ["Metadata & Discovery", report.breakdown.meta, 15],
  ];
  for (const [label, value, max] of breakdownRows) {
    const paddedLabel = label.padEnd(22, " ");
    const bar = renderProgressBar(value, max);
    lines.push(`  ${paddedLabel} ${bar} ${String(value).padStart(2, " ")}/${max}`);
  }
  lines.push("");

  lines.push(
    ansi.bold(`AI Crawlers (${report.robotsTxtFound ? "robots.txt found" : "no robots.txt"})`),
  );
  for (const bot of report.crawlerAccess) {
    const icon =
      bot.status === "allowed"
        ? ansi.green("✓")
        : bot.status === "disallowed"
          ? ansi.red("✗")
          : ansi.yellow("○");
    const ruleInfo = bot.matchedRule ? ansi.dim(` (${bot.matchedRule})`) : "";
    lines.push(`  ${icon} ${bot.bot.padEnd(16, " ")} ${bot.status}${ruleInfo}`);
  }
  lines.push("");

  lines.push(ansi.bold("Signals"));
  lines.push(
    `  llms.txt   : ${report.llmsTxt.present ? `present (${report.llmsTxt.linkCount} links, ${report.llmsTxt.sizeBytes} B)` : "missing"}`,
  );
  lines.push(
    `  JSON-LD    : ${report.jsonLd.present ? `${report.jsonLd.validBlocks} valid block(s) [${report.jsonLd.types.join(", ") || "untyped"}]` : "none"}`,
  );
  lines.push(
    `  Structure  : ${report.structure.wordCount} words · H1=${report.structure.h1Count}, H2=${report.structure.h2Count}, H3=${report.structure.h3Count} · tables=${report.structure.hasTables ? "yes" : "no"} · FAQ=${report.structure.hasFaqPattern ? "yes" : "no"}`,
  );
  lines.push(
    `  Meta       : title=${report.meta.titleLength} chars · desc=${report.meta.descriptionLength} chars · canonical=${report.meta.canonical ? "yes" : "no"} · OG=${report.meta.openGraphComplete ? "yes" : "no"}`,
  );

  if (report.fixes.length > 0) {
    lines.push("");
    lines.push(ansi.bold(`Prioritized Fixes (${report.fixes.length})`));
    for (const fix of report.fixes.slice(0, 6)) {
      const tag =
        fix.severity === "critical"
          ? ansi.red("[CRITICAL]")
          : fix.severity === "warning"
            ? ansi.yellow("[WARN]")
            : ansi.cyan("[INFO]");
      lines.push(`  ${tag} ${fix.title} (+${fix.impactPoints} pts)`);
      lines.push(`    ${ansi.dim(fix.description)}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

export function formatAuditMarkdown(report: GeoAuditReport): string {
  const lines: string[] = [
    `# GEO Audit Report: ${report.finalUrl}`,
    "",
    `- **Score**: **${report.score}/100** (Grade **${report.grade}**)`,
    `- **HTTP Status**: ${report.httpStatus}`,
    `- **Audited At**: ${report.fetchedAt}`,
    "",
    "## Score Breakdown",
    "",
    "| Category | Score | Max |",
    "| :--- | :---: | :---: |",
    `| AI Crawler Access (6 Bots) | ${report.breakdown.crawlerAccess} | 25 |`,
    `| \`llms.txt\` Readiness | ${report.breakdown.llmsTxt} | 15 |`,
    `| \`JSON-LD\` Schema | ${report.breakdown.jsonLd} | 20 |`,
    `| Content Structure | ${report.breakdown.structure} | 25 |`,
    `| Metadata & Discovery | ${report.breakdown.meta} | 15 |`,
    "",
    "## AI Crawler Access",
    "",
    "| Bot | Status | Matched Rule |",
    "| :--- | :--- | :--- |",
    ...report.crawlerAccess.map(
      (bot) => `| ${bot.bot} | ${bot.status} | ${bot.matchedRule ?? "—"} |`,
    ),
    "",
    "## Structural & Technical Signals",
    "",
    `- **llms.txt**: ${report.llmsTxt.present ? `Found (${report.llmsTxt.linkCount} links, ${report.llmsTxt.sizeBytes} bytes)` : "Not found"}`,
    `- **JSON-LD**: ${report.jsonLd.present ? `${report.jsonLd.validBlocks} valid block(s): ${report.jsonLd.types.join(", ") || "untyped"}` : "Not found"}`,
    `- **Headings & Words**: ${report.structure.wordCount} words · H1=${report.structure.h1Count}, H2=${report.structure.h2Count}, H3=${report.structure.h3Count}`,
    `- **Rich Signals**: Lists=${report.structure.hasLists ? "yes" : "no"}, Tables=${report.structure.hasTables ? "yes" : "no"}, FAQ=${report.structure.hasFaqPattern ? "yes" : "no"}`,
    `- **Meta**: Title (${report.meta.titleLength} chars), Description (${report.meta.descriptionLength} chars), Canonical=${report.meta.canonical ? "yes" : "no"}, OpenGraph=${report.meta.openGraphComplete ? "yes" : "no"}`,
  ];

  if (report.fixes.length > 0) {
    lines.push("", "## Recommended Fixes", "");
    for (const fix of report.fixes) {
      lines.push(`### [${fix.severity.toUpperCase()}] ${fix.title} (+${fix.impactPoints} pts)`);
      lines.push("", fix.description);
      if (fix.snippet) {
        lines.push("", "```text", fix.snippet, "```");
      }
      lines.push("");
    }
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

interface AuditCommandOptions {
  format: string;
  minScore?: string;
}

export function registerAuditCommand(program: Command, runtime: CliRuntime): void {
  program
    .command("audit")
    .description("Run a zero-API-key 6-bot GEO & AI-search readiness audit on any URL")
    .argument("<url>", "Target URL (http:// or https://)")
    .option("-f, --format <format>", "Output format: pretty | json | md", "pretty")
    .option("--min-score <n>", "Fail with exit code 1 if score is below threshold (0-100)")
    .action(async (rawUrl: string, options: AuditCommandOptions) => {
      const parsedUrl = validateHttpUrl(rawUrl);
      if (!parsedUrl) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid URL '${rawUrl}'. Provide a full http:// or https:// URL.`,
        );
        return;
      }

      const format = options.format.trim().toLowerCase();
      if (!VALID_AUDIT_FORMATS.has(format)) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --format '${options.format}'. Allowed values: pretty, json, md.`,
        );
        return;
      }

      let minScore: number | undefined;
      if (options.minScore !== undefined) {
        const parsedScore = parseScoreThreshold(options.minScore);
        if (parsedScore === null) {
          runtime.fail(
            EXIT_INVALID_ARGS,
            `Invalid --min-score '${options.minScore}'. Expected a number between 0 and 100.`,
          );
          return;
        }
        minScore = parsedScore;
      }

      const runAudit = runtime.deps.auditUrl ?? auditUrl;
      let report: GeoAuditReport;
      try {
        report = await runAudit(parsedUrl.toString());
      } catch (error) {
        const code = error instanceof SsrfBlockedError ? EXIT_INVALID_ARGS : EXIT_THRESHOLD_FAIL;
        runtime.fail(code, `GEO audit failed: ${formatRedactedError(error)}`);
        return;
      }

      const typedFormat = format as AuditFormat;
      if (typedFormat === "json") {
        runtime.writeJson(report);
      } else if (typedFormat === "md") {
        runtime.writeStdout(formatAuditMarkdown(report));
      } else {
        runtime.writeStdout(formatAuditPretty(report, runtime.supportsColor()));
      }

      if (minScore !== undefined && report.score < minScore) {
        runtime.writeStderrLine(
          `Audit score ${report.score}/100 is below --min-score threshold (${minScore}).`,
        );
        runtime.setExit(EXIT_THRESHOLD_FAIL);
        return;
      }

      runtime.setExit(EXIT_OK);
    });
}
