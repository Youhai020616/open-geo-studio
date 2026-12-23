import { promises as fs } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { auditVerifiableFacts } from "../../core/audit/fact-auditor.js";
import { SsrfBlockedError } from "../../core/scraper/ssrf.js";
import type { VerifiableFactAudit, VerifiableFactCategory } from "../../shared/index.js";
import {
  type CliRuntime,
  createAnsi,
  EXIT_INVALID_ARGS,
  EXIT_OK,
  EXIT_THRESHOLD_FAIL,
  formatRedactedError,
  validateHttpUrl,
} from "../utils.js";

type FactsFormat = "pretty" | "json" | "md";

const VALID_FACTS_FORMATS: ReadonlySet<string> = new Set(["pretty", "json", "md"]);

const FACT_CATEGORY_LABELS: Readonly<Record<VerifiableFactCategory, string>> = {
  pricing_numbers: "Pricing & Quotas",
  specs_limits: "Specs & Limits",
  quantitative_proof: "Quantitative Proof",
  competitor_comparisons: "Competitor Comparisons",
  boundaries_scope: "Scope & Boundaries",
  social_proof: "Social Proof",
  machine_readable_facts: "Machine-Readable Facts",
  freshness_provenance: "Freshness & Provenance",
};

function renderScoreBar(score: number, width = 10): string {
  const ratio = Math.max(0, Math.min(1, score / 100));
  const filled = Math.round(ratio * width);
  return `${"█".repeat(filled)}${"░".repeat(width - filled)}`;
}

export function formatFactsPretty(audit: VerifiableFactAudit, colorEnabled: boolean): string {
  const ansi = createAnsi(colorEnabled);
  const scoreColor =
    audit.overallScore >= 80 ? ansi.green : audit.overallScore >= 55 ? ansi.yellow : ansi.red;

  const lines: string[] = [];
  const border = "─".repeat(70);
  lines.push(`┌${border}┐`);
  lines.push(
    `│ ${ansi.bold(`OpenGEO Studio · Verifiable Fact Audit  ${scoreColor(`${audit.overallScore}/100`)}`)}`,
  );
  lines.push(
    `│ ${ansi.dim(audit.url)} · Scanned ${audit.scannedUrls.length} URL(s) (${audit.presentCount} present, ${audit.partialCount} partial, ${audit.missingCount} missing)`,
  );
  lines.push(`└${border}┘`);
  lines.push("");

  lines.push(ansi.bold("8-Category Verifiable Fact Matrix"));
  for (const item of audit.categories) {
    const icon =
      item.status === "present"
        ? ansi.green("✓")
        : item.status === "partial"
          ? ansi.yellow("◐")
          : ansi.red("✗");
    const statusText =
      item.status === "present"
        ? ansi.green(item.status.padEnd(7, " "))
        : item.status === "partial"
          ? ansi.yellow(item.status.padEnd(7, " "))
          : ansi.red(item.status.padEnd(7, " "));
    const impactTag =
      item.impact === "high"
        ? ansi.red("[HIGH]")
        : item.impact === "medium"
          ? ansi.yellow("[MED] ")
          : ansi.cyan("[LOW] ");
    const label = (FACT_CATEGORY_LABELS[item.category] ?? item.category).padEnd(23, " ");
    const bar = renderScoreBar(item.score);
    lines.push(
      `  ${icon} ${label} ${statusText} ${bar} ${String(item.score).padStart(3, " ")}/100 ${impactTag}`,
    );

    const firstEvidence = item.evidenceFound[0];
    if (firstEvidence) {
      lines.push(`      ${ansi.dim(`Evidence: ${firstEvidence}`)}`);
    }
    const firstMissing = item.missingDetails[0];
    if (item.status !== "present" && firstMissing) {
      lines.push(`      ${ansi.dim(`Missing : ${firstMissing}`)}`);
    }
  }

  if (audit.criticalGaps.length > 0) {
    lines.push("");
    lines.push(ansi.bold(`Critical Gaps (${audit.criticalGaps.length})`));
    for (const gap of audit.criticalGaps) {
      lines.push(`  ${ansi.red("!")} ${gap}`);
    }
  }

  lines.push("");
  lines.push(ansi.bold("Scanned URLs"));
  for (const scanned of audit.scannedUrls) {
    lines.push(`  - ${ansi.dim(scanned)}`);
  }

  lines.push("");
  lines.push(
    ansi.dim(
      "Anti-hallucination fact sheet ready: run with `--format md` or `--out-ai-info ./ai-info.md` and complete all [VERIFY_AND_FILL] items before deploying.",
    ),
  );

  return `${lines.join("\n")}\n`;
}

interface FactsCommandOptions {
  brand?: string;
  subpages: boolean;
  format: string;
  outAiInfo?: string;
}

export function registerFactsCommand(program: Command, runtime: CliRuntime): void {
  program
    .command("facts")
    .description(
      "Audit 8 categories of verifiable product facts and generate an anti-hallucination /ai-info.md sheet (zero API keys)",
    )
    .argument("<url>", "Target website URL (http:// or https://)")
    .option("-b, --brand <name>", "Override detected brand or product name")
    .option("--no-subpages", "Only scan the target URL without crawling same-origin subpages")
    .option(
      "-f, --format <format>",
      "Output format: pretty | json | md (md outputs anti-hallucination ai-info.md directly)",
      "pretty",
    )
    .option("--out-ai-info <path>", "Write the generated anti-hallucination ai-info.md to a file")
    .action(async (rawUrl: string, options: FactsCommandOptions) => {
      const parsedUrl = validateHttpUrl(rawUrl);
      if (!parsedUrl) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid URL '${rawUrl}'. Provide a full http:// or https:// URL.`,
        );
        return;
      }

      const format = options.format.trim().toLowerCase();
      if (!VALID_FACTS_FORMATS.has(format)) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --format '${options.format}'. Allowed values: pretty, json, md.`,
        );
        return;
      }

      const brandName = options.brand?.trim() || undefined;
      const runFacts = runtime.deps.auditVerifiableFacts ?? auditVerifiableFacts;

      let audit: VerifiableFactAudit;
      try {
        audit = await runFacts({
          url: parsedUrl.toString(),
          brandName,
          crawlSubpages: options.subpages,
        });
      } catch (error) {
        const code = error instanceof SsrfBlockedError ? EXIT_INVALID_ARGS : EXIT_THRESHOLD_FAIL;
        runtime.fail(code, `Verifiable fact audit failed: ${formatRedactedError(error)}`);
        return;
      }

      if (options.outAiInfo?.trim()) {
        try {
          const outPath = path.resolve(runtime.cwd(), options.outAiInfo.trim());
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, `${audit.aiInfoMd.trimEnd()}\n`, "utf8");
          runtime.writeStderrLine(`Wrote anti-hallucination ai-info.md -> ${outPath}`);
        } catch (error) {
          runtime.fail(
            EXIT_THRESHOLD_FAIL,
            `Failed to write ai-info.md: ${formatRedactedError(error)}`,
          );
          return;
        }
      }

      const typedFormat = format as FactsFormat;
      if (typedFormat === "json") {
        runtime.writeJson(audit);
      } else if (typedFormat === "md") {
        runtime.writeStdout(`${audit.aiInfoMd.trimEnd()}\n`);
      } else {
        runtime.writeStdout(formatFactsPretty(audit, runtime.supportsColor()));
      }

      runtime.setExit(EXIT_OK);
    });
}
