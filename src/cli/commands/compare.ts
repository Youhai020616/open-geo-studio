import type { Command } from "commander";
import { compareCompetitors } from "../../core/audit/competitor-diff.js";
import { SsrfBlockedError } from "../../core/scraper/ssrf.js";
import {
  type CompetitorDiffReport,
  type CompetitorSiteSummary,
  type FactStatus,
  VERIFIABLE_FACT_CATEGORIES,
  type VerifiableFactCategory,
} from "../../shared/index.js";
import {
  type CliRuntime,
  createAnsi,
  EXIT_INVALID_ARGS,
  EXIT_OK,
  EXIT_THRESHOLD_FAIL,
  formatRedactedError,
  parseCsvList,
  validateHttpUrl,
} from "../utils.js";

type CompareFormat = "pretty" | "json";

const VALID_COMPARE_FORMATS: ReadonlySet<string> = new Set(["pretty", "json"]);

const FACT_SHORT_LABELS: Readonly<Record<VerifiableFactCategory, string>> = {
  pricing_numbers: "Pricing & Quotas",
  specs_limits: "Specs & Limits",
  quantitative_proof: "Quantitative Proof",
  competitor_comparisons: "Comparisons",
  boundaries_scope: "Scope & Limits",
  social_proof: "Social Proof",
  machine_readable_facts: "Machine-Readable",
  freshness_provenance: "Freshness",
};

function truncateCell(text: string, maxWidth: number): string {
  if (text.length <= maxWidth) {
    return text.padEnd(maxWidth, " ");
  }
  return `${text.slice(0, Math.max(1, maxWidth - 1))}…`;
}

function formatSiteRow(site: CompetitorSiteSummary, isMine: boolean): string {
  const label = isMine ? `${site.name} (You)` : site.name;
  const jsonLd = site.jsonLdTypes.length > 0 ? site.jsonLdTypes.slice(0, 2).join(",") : "none";
  return [
    truncateCell(label, 22),
    `${site.geoScore}/100`.padStart(7, " "),
    `${site.factScore}/100`.padStart(7, " "),
    `${site.crawlerAllowedCount}/6`.padStart(6, " "),
    (site.hasLlmsTxt ? "yes" : "no").padEnd(8, " "),
    truncateCell(jsonLd, 18),
    (site.hasComparisonTable ? "yes" : "no").padEnd(10, " "),
    (site.hasFaq ? "yes" : "no").padEnd(4, " "),
  ].join("  ");
}

function formatStatusCell(status: FactStatus): string {
  return status.padEnd(8, " ");
}

export function formatComparePretty(report: CompetitorDiffReport, colorEnabled: boolean): string {
  const ansi = createAnsi(colorEnabled);
  const lines: string[] = [];
  const border = "─".repeat(76);

  lines.push(`┌${border}┐`);
  lines.push(`│ ${ansi.bold("OpenGEO Studio · Competitor GEO & Verifiable Fact Diff")}`);
  lines.push(`│ ${ansi.dim(report.summary)}`);
  lines.push(`└${border}┘`);
  lines.push("");

  lines.push(ansi.bold("Side-by-Side Matrix"));
  const header = [
    "Site".padEnd(22, " "),
    "GEO".padStart(7, " "),
    "Facts".padStart(7, " "),
    "6-Bots".padStart(6, " "),
    "llms.txt".padEnd(8, " "),
    "JSON-LD".padEnd(18, " "),
    "Comp Table".padEnd(10, " "),
    "FAQ".padEnd(4, " "),
  ].join("  ");
  lines.push(`  ${ansi.bold(header)}`);
  lines.push(`  ${"─".repeat(header.length)}`);
  lines.push(`  ${formatSiteRow(report.mySite, true)}`);
  for (const comp of report.competitors) {
    lines.push(`  ${formatSiteRow(comp, false)}`);
  }

  lines.push("");
  lines.push(ansi.bold("8-Category Verifiable Fact Coverage"));
  const allSites = [
    { label: `${report.mySite.name} (You)`, site: report.mySite },
    ...report.competitors.map((site) => ({ label: site.name, site })),
  ];
  const factHeader = [
    "Category".padEnd(20, " "),
    ...allSites.map((entry) => truncateCell(entry.label, 14)),
  ].join("  ");
  lines.push(`  ${ansi.bold(factHeader)}`);
  lines.push(`  ${"─".repeat(factHeader.length)}`);
  for (const cat of VERIFIABLE_FACT_CATEGORIES) {
    const row = [
      (FACT_SHORT_LABELS[cat] ?? cat).padEnd(20, " "),
      ...allSites.map((entry) => {
        const status = entry.site.factStatuses[cat];
        const cell = formatStatusCell(status).padEnd(14, " ");
        if (status === "present") return ansi.green(cell);
        if (status === "partial") return ansi.yellow(cell);
        return ansi.red(cell);
      }),
    ].join("  ");
    lines.push(`  ${row}`);
  }

  lines.push("");
  if (report.advantages.length === 0) {
    lines.push(
      ansi.green(
        "✓ No structural or verifiable-fact gaps detected where audited competitors currently outscore your site.",
      ),
    );
  } else {
    lines.push(
      ansi.bold(
        `Why Competitors Currently Win (${report.advantages.length} evidence-backed gap(s))`,
      ),
    );
    for (const adv of report.advantages) {
      lines.push(
        `  ${ansi.yellow("▸")} ${ansi.bold(`[${adv.category}]`)} ${adv.competitorName} (${ansi.dim(adv.competitorUrl)})`,
      );
      lines.push(`      Why they win : ${adv.whyCompetitorWins}`);
      lines.push(`      Your gap     : ${adv.myGap}`);
      lines.push(`      Fix          : ${ansi.cyan(adv.recommendedFix)}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

interface CompareCommandOptions {
  competitors: string;
  brand?: string;
  subpages: boolean;
  format: string;
}

export function registerCompareCommand(program: Command, runtime: CliRuntime): void {
  program
    .command("compare")
    .description(
      "Compare your site side-by-side against 1-3 competitors across GEO readiness and 8 verifiable fact categories (zero API keys)",
    )
    .argument("<myUrl>", "Your website URL (http:// or https://)")
    .requiredOption(
      "-c, --competitors <urls>",
      "Comma-separated list of 1-3 competitor URLs (http:// or https://)",
    )
    .option("-b, --brand <name>", "Override your brand name in the comparison table")
    .option("--no-subpages", "Only scan root URLs without crawling same-origin subpages")
    .option("-f, --format <format>", "Output format: pretty | json", "pretty")
    .action(async (rawMyUrl: string, options: CompareCommandOptions) => {
      const parsedMyUrl = validateHttpUrl(rawMyUrl);
      if (!parsedMyUrl) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid <myUrl> '${rawMyUrl}'. Provide a full http:// or https:// URL.`,
        );
        return;
      }

      const rawCompetitors = parseCsvList(options.competitors);
      if (rawCompetitors.length === 0 || rawCompetitors.length > 3) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `--competitors must provide between 1 and 3 URLs (received ${rawCompetitors.length}).`,
        );
        return;
      }

      const competitorUrls: string[] = [];
      for (const candidate of rawCompetitors) {
        const parsed = validateHttpUrl(candidate);
        if (!parsed) {
          runtime.fail(
            EXIT_INVALID_ARGS,
            `Invalid competitor URL '${candidate}'. Provide full http:// or https:// URLs.`,
          );
          return;
        }
        competitorUrls.push(parsed.toString());
      }

      const format = options.format.trim().toLowerCase();
      if (!VALID_COMPARE_FORMATS.has(format)) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --format '${options.format}'. Allowed values: pretty, json.`,
        );
        return;
      }

      const runCompare = runtime.deps.compareCompetitors ?? compareCompetitors;
      let report: CompetitorDiffReport;
      try {
        report = await runCompare({
          myUrl: parsedMyUrl.toString(),
          competitorUrls,
          myBrandName: options.brand?.trim() || undefined,
          crawlSubpages: options.subpages,
        });
      } catch (error) {
        const code = error instanceof SsrfBlockedError ? EXIT_INVALID_ARGS : EXIT_THRESHOLD_FAIL;
        runtime.fail(code, `Competitor comparison failed: ${formatRedactedError(error)}`);
        return;
      }

      const typedFormat = format as CompareFormat;
      if (typedFormat === "json") {
        runtime.writeJson(report);
      } else {
        runtime.writeStdout(formatComparePretty(report, runtime.supportsColor()));
      }

      runtime.setExit(EXIT_OK);
    });
}
