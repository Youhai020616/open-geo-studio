import type { Command } from "commander";
import { compareCompetitors } from "../../core/audit/competitor-diff.js";
import { auditVerifiableFacts } from "../../core/audit/fact-auditor.js";
import { generateGeoActionPlan } from "../../core/engine/action-plan.js";
import { SsrfBlockedError } from "../../core/scraper/ssrf.js";
import {
  type ActionPlanTask,
  type CompetitorDiffReport,
  type ContentLanguage,
  ContentLanguageSchema,
  type GeoActionPlan,
  type VerifiableFactAudit,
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

type PlanFormat = "pretty" | "json" | "md";

const VALID_PLAN_FORMATS: ReadonlySet<string> = new Set(["pretty", "json", "md"]);

function formatPriorityTag(
  priority: ActionPlanTask["priority"],
  ansi: ReturnType<typeof createAnsi>,
): string {
  if (priority === "P0") return ansi.red("[P0]");
  if (priority === "P1") return ansi.yellow("[P1]");
  return ansi.cyan("[P2]");
}

export function formatPlanPretty(plan: GeoActionPlan, colorEnabled: boolean): string {
  const ansi = createAnsi(colorEnabled);
  const lines: string[] = [];
  const border = "─".repeat(74);

  lines.push(`┌${border}┐`);
  lines.push(
    `│ ${ansi.bold(`OpenGEO Studio · Evidence-Driven GEO Action Plan (${plan.myBrandName})`)}`,
  );
  lines.push(`│ ${ansi.dim(plan.myUrl)}`);
  lines.push(`└${border}┘`);
  lines.push("");

  lines.push(ansi.bold("Executive Summary"));
  lines.push(`  ${plan.executiveSummary}`);
  lines.push("");
  lines.push(`${ansi.bold("Next Best Action")}: ${ansi.green(plan.nextBestAction)}`);
  lines.push("");

  lines.push(ansi.bold(`1. Modify Site (${plan.modifySiteTasks.length} task(s))`));
  if (plan.modifySiteTasks.length === 0) {
    lines.push(`  ${ansi.dim("No on-site modifications queued.")}`);
  } else {
    for (const task of plan.modifySiteTasks) {
      lines.push(
        `  ${formatPriorityTag(task.priority, ansi)} ${ansi.bold(task.title)} ${ansi.dim(`(${task.targetPathOrPlatform})`)}`,
      );
      lines.push(`      Rationale : ${task.rationale}`);
      lines.push(`      Impact    : ${task.expectedImpact}`);
    }
  }

  lines.push("");
  lines.push(ansi.bold(`2. Create Content (${plan.createContentTasks.length} task(s))`));
  if (plan.createContentTasks.length === 0) {
    lines.push(`  ${ansi.dim("No new content tasks queued.")}`);
  } else {
    for (const task of plan.createContentTasks) {
      lines.push(
        `  ${formatPriorityTag(task.priority, ansi)} ${ansi.bold(task.title)} ${ansi.dim(`-> ${task.targetPathOrPlatform}`)}`,
      );
      lines.push(`      Rationale : ${task.rationale}`);
      if (task.draftPrefill?.topic) {
        lines.push(`      Topic     : ${ansi.cyan(task.draftPrefill.topic)}`);
      }
      if (task.draftPrefill?.targetPlatforms && task.draftPrefill.targetPlatforms.length > 0) {
        lines.push(`      Platforms : ${task.draftPrefill.targetPlatforms.join(", ")}`);
      }
      lines.push(`      Impact    : ${task.expectedImpact}`);
    }
  }

  lines.push("");
  lines.push(ansi.bold(`3. Off-Site Channels (${plan.offsiteChannels.length} channel(s))`));
  for (const ch of plan.offsiteChannels) {
    const share =
      ch.citationSharePercent !== undefined
        ? ` (${ch.citationSharePercent.toFixed(1)}% cited share)`
        : "";
    lines.push(`  - ${ansi.bold(ch.platform)}${share}: ${ch.contentAngle}`);
    lines.push(`      Reason : ${ansi.dim(ch.reason)}`);
    lines.push(`      Format : ${ansi.dim(ch.formatHint)}`);
  }

  const nonSocialVenues = plan.nonSocialVenues ?? [];
  if (nonSocialVenues.length > 0) {
    lines.push("");
    lines.push(
      ansi.bold(`High-Authority Non-Social Citation Venues (${nonSocialVenues.length} venue(s))`),
    );
    for (const venue of nonSocialVenues) {
      const share =
        venue.citationSharePercent !== undefined
          ? ` (${venue.citationSharePercent.toFixed(1)}% cited share)`
          : "";
      lines.push(`  - ${ansi.bold(venue.label)} ${ansi.dim(`(${venue.domain})`)}${share}`);
      lines.push(`      Reason   : ${ansi.dim(venue.reason)}`);
      lines.push(`      Action   : ${venue.recommendedAction}`);
      if (venue.exampleUrls.length > 0) {
        lines.push(`      Examples : ${ansi.cyan(venue.exampleUrls.join(", "))}`);
      }
    }
  }

  return `${lines.join("\n")}\n`;
}

export function formatPlanMarkdown(plan: GeoActionPlan): string {
  const lines: string[] = [
    `# GEO Action Plan: ${plan.myBrandName}`,
    "",
    `- **URL**: ${plan.myUrl}`,
    `- **Generated At**: ${plan.generatedAt}`,
    "",
    "## Executive Summary",
    "",
    plan.executiveSummary,
    "",
    `> **Next Best Action**: ${plan.nextBestAction}`,
    "",
    "## 1. Modify Site",
    "",
  ];

  if (plan.modifySiteTasks.length === 0) {
    lines.push("_No on-site modifications required._", "");
  } else {
    for (const task of plan.modifySiteTasks) {
      lines.push(`### [${task.priority}] ${task.title}`);
      lines.push("", `- **Target**: \`${task.targetPathOrPlatform}\``);
      lines.push(`- **Rationale**: ${task.rationale}`);
      lines.push(`- **Expected Impact**: ${task.expectedImpact}`);
      if (task.evidenceBasis.length > 0) {
        lines.push(`- **Evidence**: ${task.evidenceBasis.join(" | ")}`);
      }
      if (task.draftPrefill?.snippet) {
        lines.push("", "```text", task.draftPrefill.snippet, "```");
      }
      lines.push("");
    }
  }

  lines.push("## 2. Create Content", "");
  if (plan.createContentTasks.length === 0) {
    lines.push("_No new content tasks generated._", "");
  } else {
    for (const task of plan.createContentTasks) {
      lines.push(`### [${task.priority}] ${task.title}`);
      lines.push("", `- **Target**: ${task.targetPathOrPlatform}`);
      lines.push(`- **Rationale**: ${task.rationale}`);
      if (task.draftPrefill?.topic) {
        lines.push(`- **GEO Writer Topic**: ${task.draftPrefill.topic}`);
      }
      if (task.draftPrefill?.targetPlatforms && task.draftPrefill.targetPlatforms.length > 0) {
        lines.push(`- **Target Platforms**: ${task.draftPrefill.targetPlatforms.join(", ")}`);
      }
      lines.push(`- **Expected Impact**: ${task.expectedImpact}`, "");
    }
  }

  lines.push("## 3. Off-Site Channels", "");
  lines.push("| Platform | Cited Share | Content Angle | Format Hint |");
  lines.push("| :--- | :---: | :--- | :--- |");
  for (const ch of plan.offsiteChannels) {
    const share =
      ch.citationSharePercent !== undefined ? `${ch.citationSharePercent.toFixed(1)}%` : "Baseline";
    lines.push(`| \`${ch.platform}\` | ${share} | ${ch.contentAngle} | ${ch.formatHint} |`);
  }

  const nonSocialVenues = plan.nonSocialVenues ?? [];
  if (nonSocialVenues.length > 0) {
    lines.push("", "### High-Authority Non-Social Citation Venues", "");
    for (const venue of nonSocialVenues) {
      const share =
        venue.citationSharePercent !== undefined
          ? ` — ${venue.citationSharePercent.toFixed(1)}% cited share`
          : "";
      lines.push(`- **${venue.label}** (\`${venue.domain}\`)${share}`);
      lines.push(`  - **Reason**: ${venue.reason}`);
      lines.push(`  - **Recommended Action**: ${venue.recommendedAction}`);
      if (venue.exampleUrls.length > 0) {
        lines.push(`  - **Example URLs**: ${venue.exampleUrls.join(", ")}`);
      }
    }
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

interface PlanCommandOptions {
  brand: string;
  competitors?: string;
  lang: string;
  subpages: boolean;
  format: string;
}

export function registerPlanCommand(program: Command, runtime: CliRuntime): void {
  program
    .command("plan")
    .description(
      "Build a prioritized P0/P1/P2 GEO action plan (Modify Site, Create Content, Off-Site Channels) with zero API keys",
    )
    .argument("<myUrl>", "Your website URL (http:// or https://)")
    .requiredOption("-b, --brand <name>", "Your brand or product name")
    .option(
      "-c, --competitors <urls>",
      "Optional comma-separated list of 1-3 competitor URLs for gap-driven prioritization",
    )
    .option("-l, --lang <lang>", "Output language: en | zh", "en")
    .option("--no-subpages", "Only scan root URLs without crawling same-origin subpages")
    .option("-f, --format <format>", "Output format: pretty | json | md", "pretty")
    .action(async (rawMyUrl: string, options: PlanCommandOptions) => {
      const parsedMyUrl = validateHttpUrl(rawMyUrl);
      if (!parsedMyUrl) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid <myUrl> '${rawMyUrl}'. Provide a full http:// or https:// URL.`,
        );
        return;
      }

      const brandName = options.brand.trim();
      if (!brandName) {
        runtime.fail(EXIT_INVALID_ARGS, "--brand cannot be empty.");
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
      if (!VALID_PLAN_FORMATS.has(format)) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --format '${options.format}'. Allowed values: pretty, json, md.`,
        );
        return;
      }

      const competitorUrls: string[] = [];
      if (options.competitors !== undefined) {
        const rawCompetitors = parseCsvList(options.competitors);
        if (rawCompetitors.length === 0 || rawCompetitors.length > 3) {
          runtime.fail(
            EXIT_INVALID_ARGS,
            `--competitors must provide between 1 and 3 URLs when specified (received ${rawCompetitors.length}).`,
          );
          return;
        }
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
      }

      const runFacts = runtime.deps.auditVerifiableFacts ?? auditVerifiableFacts;
      const runCompare = runtime.deps.compareCompetitors ?? compareCompetitors;
      const runPlan = runtime.deps.generateGeoActionPlan ?? generateGeoActionPlan;

      try {
        runtime.writeStderrLine(`[plan] Auditing verifiable facts on ${parsedMyUrl.toString()}...`);
        const factAuditPromise: Promise<VerifiableFactAudit> = runFacts({
          url: parsedMyUrl.toString(),
          brandName,
          crawlSubpages: options.subpages,
        });

        const competitorDiffPromise: Promise<CompetitorDiffReport | undefined> =
          competitorUrls.length > 0
            ? (async () => {
                runtime.writeStderrLine(
                  `[plan] Comparing against ${competitorUrls.length} competitor URL(s)...`,
                );
                return runCompare({
                  myUrl: parsedMyUrl.toString(),
                  competitorUrls,
                  myBrandName: brandName,
                  crawlSubpages: options.subpages,
                });
              })()
            : Promise.resolve(undefined);

        const [factAudit, competitorDiff] = await Promise.all([
          factAuditPromise,
          competitorDiffPromise,
        ]);

        const plan = await runPlan({
          myUrl: parsedMyUrl.toString(),
          myBrandName: brandName,
          language,
          factAudit,
          ...(competitorDiff ? { competitorDiff } : {}),
        });

        const typedFormat = format as PlanFormat;
        if (typedFormat === "json") {
          runtime.writeJson(plan);
        } else if (typedFormat === "md") {
          runtime.writeStdout(formatPlanMarkdown(plan));
        } else {
          runtime.writeStdout(formatPlanPretty(plan, runtime.supportsColor()));
        }

        runtime.setExit(EXIT_OK);
      } catch (error) {
        const code = error instanceof SsrfBlockedError ? EXIT_INVALID_ARGS : EXIT_THRESHOLD_FAIL;
        runtime.fail(code, `Action plan generation failed: ${formatRedactedError(error)}`);
      }
    });
}
