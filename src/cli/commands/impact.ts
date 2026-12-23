import { promises as fs } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import {
  collectActiveSecrets,
  getDatabasePath,
  loadConfig,
  toLlmRuntimeConfig,
} from "../../core/config.js";
import {
  type FreepostImpactPeriod,
  fetchFreepostImpact,
} from "../../core/impact/freepost-impact.js";
import {
  buildExecutiveBrief,
  buildGeoAttributionKit,
  calculateCommercialValue,
  compareCitationSnapshots,
} from "../../core/impact/tracker.js";
import type { SqliteStorage } from "../../core/storage/sqlite.js";
import {
  type CommercialValueSummary,
  CompetitorDiffReportSchema,
  type ContentLanguage,
  ContentLanguageSchema,
  type FreepostImpactSummary,
  GeoActionPlanSchema,
  type GeoCampaign,
  type ImpactMetricRecord,
  type SnapshotComparison,
  VerifiableFactAuditSchema,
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
  isValidIsoDate,
  parseBrandTargetList,
  parseCsvList,
  parseNonNegativeInt,
  parseNonNegativeNumber,
  parseUnitInterval,
  validateHttpUrl,
} from "../utils.js";

const VALID_FREEPOST_PERIODS: ReadonlySet<string> = new Set(["7d", "30d", "90d"]);

async function withImpactStorage<T>(
  runtime: CliRuntime,
  fn: (storage: SqliteStorage) => Promise<T> | T,
): Promise<T> {
  // Lazy-load node:sqlite ONLY when an `impact` subcommand actually executes.
  const { openSqliteStorage } = await import("../../core/storage/sqlite.js");
  const dbPath = getDatabasePath({ homeDir: runtime.homeDir, env: runtime.env });
  const storage = await openSqliteStorage({ dbPath });
  try {
    return await fn(storage);
  } finally {
    storage.close();
  }
}

function formatUsd(amount: number): string {
  return `$${amount.toLocaleString("en-US", {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSigned(value: number, suffix = ""): string {
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${value}${suffix}`;
}

function formatCampaignCreatedPretty(campaign: GeoCampaign, colorEnabled: boolean): string {
  const ansi = createAnsi(colorEnabled);
  const kit = buildGeoAttributionKit(campaign);
  const lines: string[] = [
    ansi.bold("Created GEO Campaign"),
    `  ID          : ${ansi.cyan(campaign.id)}`,
    `  Name        : ${campaign.name}`,
    `  Brand       : ${campaign.myBrandName} (${campaign.myUrl})`,
    `  Language    : ${campaign.language}`,
    `  Competitors : ${campaign.competitors.length > 0 ? campaign.competitors.map((c) => c.name).join(", ") : "(none)"}`,
    `  Queries     : ${campaign.trackedQueries.length} tracked`,
    `  Default ACV : ${campaign.defaultAcvUsd != null ? formatUsd(campaign.defaultAcvUsd) : "(not set)"}`,
    "",
    ansi.bold("Attribution UTM Links (utm_medium=geo_citation)"),
    ...kit.utmLinks.map((link) => `  ${link.platform.padEnd(13, " ")} ${ansi.dim(link.url)}`),
  ];
  return `${lines.join("\n")}\n`;
}

function formatCampaignListPretty(
  campaigns: readonly GeoCampaign[],
  colorEnabled: boolean,
): string {
  const ansi = createAnsi(colorEnabled);
  if (campaigns.length === 0) {
    return `${ansi.dim("No GEO campaigns found. Create one with `open-geo-studio impact campaign create`.")}\n`;
  }
  const lines: string[] = [
    ansi.bold(`GEO Campaigns (${campaigns.length})`),
    `  ${"ID".padEnd(22, " ")}  ${"Name".padEnd(24, " ")}  ${"Brand".padEnd(16, " ")}  ${"Lang".padEnd(4, " ")}  Queries`,
    `  ${"─".repeat(78)}`,
  ];
  for (const c of campaigns) {
    const name = c.name.length > 24 ? `${c.name.slice(0, 23)}…` : c.name.padEnd(24, " ");
    const brand =
      c.myBrandName.length > 16 ? `${c.myBrandName.slice(0, 15)}…` : c.myBrandName.padEnd(16, " ");
    lines.push(
      `  ${ansi.cyan(c.id.padEnd(22, " "))}  ${name}  ${brand}  ${c.language.padEnd(4, " ")}  ${c.trackedQueries.length}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

function formatDiffPretty(comparison: SnapshotComparison, colorEnabled: boolean): string {
  const ansi = createAnsi(colorEnabled);
  const lines: string[] = [];
  const border = "─".repeat(72);

  const mentionDeltaStr = formatSigned(comparison.mentionRateDelta, "%");
  const mentionColored =
    comparison.mentionRateDelta > 0
      ? ansi.green(mentionDeltaStr)
      : comparison.mentionRateDelta < 0
        ? ansi.red(mentionDeltaStr)
        : mentionDeltaStr;

  let rankDeltaStr = "N/A";
  if (comparison.avgRankDelta !== null) {
    if (comparison.avgRankDelta < 0) {
      rankDeltaStr = ansi.green(
        `${comparison.avgRankDelta} (improved #${comparison.baseline.myAvgRank} -> #${comparison.latest.myAvgRank})`,
      );
    } else if (comparison.avgRankDelta > 0) {
      rankDeltaStr = ansi.red(
        `+${comparison.avgRankDelta} (declined #${comparison.baseline.myAvgRank} -> #${comparison.latest.myAvgRank})`,
      );
    } else {
      rankDeltaStr = "0 (unchanged)";
    }
  }

  lines.push(`┌${border}┐`);
  lines.push(`│ ${ansi.bold("OpenGEO Studio · Before vs After Citation Diff")}`);
  lines.push(
    `│ Baseline: ${comparison.baseline.label} (${comparison.baseline.myMentionRate}%)  ->  Latest: ${comparison.latest.label} (${comparison.latest.myMentionRate}%)`,
  );
  lines.push(`└${border}┘`);
  lines.push("");
  lines.push(`  Mention Rate Delta : ${mentionColored}`);
  lines.push(`  Avg Rank Delta     : ${rankDeltaStr}`);
  lines.push(`  Cited URLs Delta   : ${formatSigned(comparison.citedUrlDelta)}`);
  lines.push("");
  lines.push(ansi.bold("Per-Query Transitions"));
  for (const t of comparison.queryTransitions) {
    const badge =
      t.status === "new_mention"
        ? ansi.green("[NEW]     ")
        : t.status === "improved"
          ? ansi.green("[IMPROVED]")
          : t.status === "dropped"
            ? ansi.red("[DROPPED] ")
            : ansi.dim("[SAME]    ");
    const before = t.beforeRank !== null ? `#${t.beforeRank}` : "—";
    const after = t.afterRank !== null ? `#${t.afterRank}` : "—";
    lines.push(`  ${badge} ${t.query} (${before} -> ${after})`);
  }

  return `${lines.join("\n")}\n`;
}

function formatImpactLogPretty(
  metric: ImpactMetricRecord,
  commercialValue: CommercialValueSummary,
  colorEnabled: boolean,
): string {
  const ansi = createAnsi(colorEnabled);
  const actuals = commercialValue.measuredActuals;
  const est = commercialValue.estimatedPipeline;

  const lines: string[] = [
    ansi.bold(`Logged Commercial Impact Period (${metric.periodStart} to ${metric.periodEnd})`),
    `  Record ID : ${ansi.cyan(metric.id)}`,
    "",
    ansi.bold("Measured Actuals (Cumulative Campaign Totals)"),
    `  AI Referral Visits     : ${actuals.totalAiReferralVisits}`,
    `  Social Referral Visits : ${actuals.totalSocialReferralVisits}`,
    `  Signups                : ${actuals.totalSignups}`,
    `  Paid Conversions       : ${actuals.totalPaidConversions}`,
    `  Actual Revenue         : ${formatUsd(actuals.actualRevenueUsd)}`,
    `  Campaign Cost          : ${formatUsd(actuals.totalCostUsd)}`,
    `  Net ROI                : ${actuals.netRoiPercent !== null ? formatSigned(actuals.netRoiPercent, "%") : "N/A (log campaign cost)"}`,
    `  CAC                    : ${actuals.cacUsd !== null ? formatUsd(actuals.cacUsd) : "N/A (0 paid conversions)"}`,
    "",
    ansi.bold("Estimated Pipeline (Model Estimate — Strictly Separate from Actuals)"),
    `  Estimated Pipeline     : ${est.estimatedPipelineUsd !== null ? formatUsd(est.estimatedPipelineUsd) : "N/A"}`,
    `  Equiv. Paid Media Val. : ${est.equivalentPaidMediaValueUsd !== null ? formatUsd(est.equivalentPaidMediaValueUsd) : "N/A"}`,
  ];

  for (const assumption of est.assumptions) {
    lines.push(`  Assumption             : ${ansi.dim(assumption)}`);
  }
  lines.push(`  Confidence Note        : ${ansi.dim(est.confidenceNote)}`);

  return `${lines.join("\n")}\n`;
}

function formatFreepostImpactPretty(summary: FreepostImpactSummary, colorEnabled: boolean): string {
  const ansi = createAnsi(colorEnabled);
  const lines: string[] = [
    ansi.bold("OpenGEO Studio · Freepost Distribution & Buying Leads"),
    `  Connected : ${summary.connected ? ansi.green("yes") : ansi.yellow("no")} · Plan: ${summary.plan ?? "unknown"}`,
  ];

  if (summary.analyticsAvailable) {
    lines.push(
      `  Reach     : ${summary.totalViews.toLocaleString("en-US")} views · ${summary.totalLikes} likes · ${summary.totalComments} comments · ${summary.totalShares} shares`,
    );
  } else {
    lines.push(`  Reach     : ${ansi.dim("unavailable on current key/plan")}`);
  }

  if (summary.commentsAvailable) {
    lines.push(
      `  Leads     : ${ansi.green(String(summary.buyingLeadsCount))} buying lead comment(s)`,
    );
    for (const lead of summary.sampleBuyingLeads) {
      const authorPart = lead.author ? ` (${lead.author})` : "";
      lines.push(`    - [${lead.platform}]${authorPart}: ${lead.excerpt}`);
    }
  } else {
    lines.push(
      `  Leads     : ${ansi.dim("comment buying-lead triage unavailable on current key/plan")}`,
    );
  }

  if (summary.upgradeHint) {
    lines.push("");
    lines.push(`  ${ansi.dim(summary.upgradeHint)}`);
  }

  return `${lines.join("\n")}\n`;
}

function normalizeComparableUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "") || "/"}`.toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function findMatchingHistoryDiagnostics(storage: SqliteStorage, campaignUrl: string) {
  const targetNorm = normalizeComparableUrl(campaignUrl);
  let factAudit = null;
  let competitorDiff = null;
  let actionPlan = null;

  const recentFacts = storage.listHistorySummaries({ type: "fact_audit", limit: 10 });
  for (const item of recentFacts.items) {
    const detail = storage.getHistoryDetail(item.id);
    const parsed = VerifiableFactAuditSchema.safeParse(detail?.payload);
    if (parsed.success && normalizeComparableUrl(parsed.data.url) === targetNorm) {
      factAudit = parsed.data;
      break;
    }
  }

  const recentDiffs = storage.listHistorySummaries({ type: "competitor_gap", limit: 10 });
  for (const item of recentDiffs.items) {
    const detail = storage.getHistoryDetail(item.id);
    const parsed = CompetitorDiffReportSchema.safeParse(detail?.payload);
    if (parsed.success && normalizeComparableUrl(parsed.data.mySite.url) === targetNorm) {
      competitorDiff = parsed.data;
      break;
    }
  }

  const recentPlans = storage.listHistorySummaries({ type: "action_plan", limit: 10 });
  for (const item of recentPlans.items) {
    const detail = storage.getHistoryDetail(item.id);
    const parsed = GeoActionPlanSchema.safeParse(detail?.payload);
    if (parsed.success && normalizeComparableUrl(parsed.data.myUrl) === targetNorm) {
      actionPlan = parsed.data;
      break;
    }
  }

  return { factAudit, competitorDiff, actionPlan };
}

interface CampaignCreateOptions {
  name: string;
  brand: string;
  url: string;
  competitors?: string;
  queries?: string;
  lang: string;
  acv?: string;
  json?: boolean;
}

interface CampaignListOptions {
  json?: boolean;
}

interface SnapshotCommandOptions {
  campaign: string;
  label: string;
  webSearch: boolean;
  json?: boolean;
}

interface DiffCommandOptions {
  campaign: string;
  json?: boolean;
}

interface LogCommandOptions {
  campaign: string;
  start: string;
  end: string;
  aiVisits?: string;
  socialVisits?: string;
  signups?: string;
  paid?: string;
  revenue?: string;
  cost?: string;
  acv?: string;
  leadRate?: string;
  notes?: string;
  json?: boolean;
}

interface FreepostImpactCommandOptions {
  campaign: string;
  period: string;
  platform?: string;
  account?: string;
  json?: boolean;
}

interface BriefCommandOptions {
  campaign: string;
  lang?: string;
  out?: string;
  json?: boolean;
}

export function registerImpactCommand(program: Command, runtime: CliRuntime): void {
  const impact = program
    .command("impact")
    .description(
      "Track Before/After AI citation lift, measured commercial ROI/CAC, optional Freepost views & buying leads, and 1-page Executive Briefs",
    );

  // ---------------------------------------------------------------------------
  // impact campaign <create|list>
  // ---------------------------------------------------------------------------
  const campaignCmd = impact
    .command("campaign")
    .description("Manage local GEO campaigns stored in SQLite");

  campaignCmd
    .command("create")
    .description("Create a local GEO campaign for longitudinal citation and ROI tracking")
    .requiredOption("--name <name>", "Campaign name")
    .requiredOption("--brand <brand>", "Your brand or product name")
    .requiredOption("--url <url>", "Your brand website URL (http:// or https://)")
    .option("--competitors <c1,c2>", "Comma-separated competitor names (supports Name=domain.com)")
    .option("--queries <q1,q2>", "Comma-separated buying-intent queries to track")
    .option("--lang <lang>", "Campaign language: en | zh", "en")
    .option("--acv <usd>", "Default average customer value in USD (optional)")
    .option("--json", "Emit created campaign as JSON to stdout")
    .action(async (options: CampaignCreateOptions) => {
      const name = options.name.trim();
      const brand = options.brand.trim();
      if (!name || !brand) {
        runtime.fail(EXIT_INVALID_ARGS, "--name and --brand cannot be empty.");
        return;
      }

      const parsedUrl = validateHttpUrl(options.url);
      if (!parsedUrl) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --url '${options.url}'. Provide a full http:// or https:// URL.`,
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

      let defaultAcvUsd: number | undefined;
      if (options.acv !== undefined) {
        const parsedAcv = parseNonNegativeNumber(options.acv);
        if (parsedAcv === null) {
          runtime.fail(
            EXIT_INVALID_ARGS,
            `Invalid --acv '${options.acv}'. Expected a non-negative USD number.`,
          );
          return;
        }
        defaultAcvUsd = parsedAcv;
      }

      const competitors = parseBrandTargetList(options.competitors);
      const trackedQueries = parseCsvList(options.queries);

      try {
        const created = await withImpactStorage(runtime, (storage) =>
          storage.createCampaign({
            name,
            myBrandName: brand,
            myUrl: parsedUrl.toString(),
            competitors,
            trackedQueries,
            language: parsedLang.data,
            ...(defaultAcvUsd !== undefined ? { defaultAcvUsd } : {}),
          }),
        );

        if (options.json) {
          runtime.writeJson(created);
        } else {
          runtime.writeStdout(formatCampaignCreatedPretty(created, runtime.supportsColor()));
        }
        runtime.setExit(EXIT_OK);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `Failed to create campaign: ${formatRedactedError(error)}`,
        );
      }
    });

  campaignCmd
    .command("list")
    .description("List all local GEO campaigns")
    .option("--json", "Emit campaigns as JSON to stdout")
    .action(async (options: CampaignListOptions) => {
      try {
        const campaigns = await withImpactStorage(runtime, (storage) => storage.listCampaigns());
        if (options.json) {
          runtime.writeJson({ campaigns });
        } else {
          runtime.writeStdout(formatCampaignListPretty(campaigns, runtime.supportsColor()));
        }
        runtime.setExit(EXIT_OK);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `Failed to list campaigns: ${formatRedactedError(error)}`,
        );
      }
    });

  // ---------------------------------------------------------------------------
  // impact snapshot
  // ---------------------------------------------------------------------------
  impact
    .command("snapshot")
    .description(
      "Run a live AI citation probe for a campaign and persist a labeled snapshot (BYOK)",
    )
    .requiredOption("--campaign <id>", "Campaign ID")
    .requiredOption("--label <label>", "Snapshot label (e.g. Baseline, Day 14)")
    .option("--no-web-search", "Disable provider web-search grounding (knowledge_only mode)")
    .option("--json", "Emit saved citation snapshot as JSON to stdout")
    .action(async (options: SnapshotCommandOptions) => {
      const campaignId = options.campaign.trim();
      const label = options.label.trim();
      if (!campaignId || !label) {
        runtime.fail(EXIT_INVALID_ARGS, "--campaign and --label cannot be empty.");
        return;
      }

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

      try {
        const snapshot = await withImpactStorage(runtime, async (storage) => {
          const campaign = storage.getCampaign(campaignId);
          if (!campaign) {
            runtime.fail(EXIT_INVALID_ARGS, `Campaign '${campaignId}' not found.`);
            return null;
          }
          if (campaign.competitors.length === 0 || campaign.trackedQueries.length === 0) {
            runtime.fail(
              EXIT_INVALID_ARGS,
              `Campaign '${campaignId}' must define at least 1 competitor and 1 tracked query to run a snapshot.`,
            );
            return null;
          }

          const llm =
            runtime.deps.createLlmClient !== undefined
              ? runtime.deps.createLlmClient(effectiveLlmConfig)
              : llmConfig !== null
                ? (await import("../../core/providers/llm/factory.js")).createLlmClient(llmConfig)
                : createStubLlmClient(effectiveLlmConfig);

          runtime.writeStderrLine(
            `[impact] Capturing citation snapshot "${label}" for campaign "${campaign.name}"...`,
          );

          const runProbe =
            runtime.deps.probeAiCitations ??
            (await import("../../core/engine/citation-probe.js")).probeAiCitations;

          let domain: string | undefined;
          try {
            domain = new URL(campaign.myUrl).hostname.replace(/^www\./, "");
          } catch {
            domain = undefined;
          }

          const report = await runProbe(llm, {
            myBrand: { name: campaign.myBrandName, ...(domain ? { domain } : {}) },
            competitors: campaign.competitors.slice(0, 5),
            queries: campaign.trackedQueries.slice(0, 12),
            language: campaign.language,
            preferWebSearch: options.webSearch,
            campaignId: campaign.id,
          });

          return storage.saveCitationSnapshot({
            campaignId: campaign.id,
            label,
            report,
          });
        });

        if (!snapshot) {
          return;
        }

        if (options.json) {
          runtime.writeJson(snapshot);
        } else {
          const ansi = createAnsi(runtime.supportsColor());
          const rank = snapshot.myAvgRank !== null ? `#${snapshot.myAvgRank}` : "N/A";
          runtime.writeStdoutLine(ansi.bold(`Saved Citation Snapshot: ${snapshot.label}`));
          runtime.writeStdoutLine(`  Snapshot ID  : ${ansi.cyan(snapshot.id)}`);
          runtime.writeStdoutLine(`  Campaign ID  : ${snapshot.campaignId}`);
          runtime.writeStdoutLine(`  Probe Mode   : ${snapshot.probeMode}`);
          runtime.writeStdoutLine(
            `  Mention Rate : ${snapshot.myMentionRate}% (${snapshot.myMentionCount}/${snapshot.totalQueries}, avg rank ${rank})`,
          );
          runtime.writeStdoutLine(`  Cited URLs   : ${snapshot.citedUrlCount}`);
        }

        runtime.setExit(EXIT_OK);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `Failed to capture citation snapshot: ${formatRedactedError(error, activeSecrets)}`,
        );
      }
    });

  // ---------------------------------------------------------------------------
  // impact diff
  // ---------------------------------------------------------------------------
  impact
    .command("diff")
    .description("Compare baseline vs latest citation snapshots for a campaign")
    .requiredOption("--campaign <id>", "Campaign ID")
    .option("--json", "Emit snapshot comparison as JSON to stdout")
    .action(async (options: DiffCommandOptions) => {
      const campaignId = options.campaign.trim();
      if (!campaignId) {
        runtime.fail(EXIT_INVALID_ARGS, "--campaign cannot be empty.");
        return;
      }

      try {
        const comparison = await withImpactStorage(runtime, (storage) => {
          const campaign = storage.getCampaign(campaignId);
          if (!campaign) {
            runtime.fail(EXIT_INVALID_ARGS, `Campaign '${campaignId}' not found.`);
            return null;
          }
          const snapshots = storage.listCitationSnapshots(campaign.id);
          if (snapshots.length < 2) {
            runtime.fail(
              EXIT_INVALID_ARGS,
              `Campaign '${campaignId}' has ${snapshots.length} snapshot(s); at least 2 snapshots are required to compute Before vs After diff.`,
            );
            return null;
          }
          // listCitationSnapshots returns newest-first: index 0 is latest, last index is baseline.
          const latest = snapshots[0];
          const baseline = snapshots[snapshots.length - 1];
          if (!baseline || !latest) {
            runtime.fail(EXIT_INVALID_ARGS, "Unable to resolve baseline and latest snapshots.");
            return null;
          }
          return compareCitationSnapshots(baseline, latest);
        });

        if (!comparison) {
          return;
        }

        if (options.json) {
          runtime.writeJson(comparison);
        } else {
          runtime.writeStdout(formatDiffPretty(comparison, runtime.supportsColor()));
        }

        runtime.setExit(EXIT_OK);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `Failed to diff campaign snapshots: ${formatRedactedError(error)}`,
        );
      }
    });

  // ---------------------------------------------------------------------------
  // impact log
  // ---------------------------------------------------------------------------
  impact
    .command("log")
    .description("Log measured period metrics (visits, signups, paid conversions, revenue, cost)")
    .requiredOption("--campaign <id>", "Campaign ID")
    .requiredOption("--start <YYYY-MM-DD>", "Period start date (YYYY-MM-DD)")
    .requiredOption("--end <YYYY-MM-DD>", "Period end date (YYYY-MM-DD)")
    .option("--ai-visits <n>", "Measured AI referral visits", "0")
    .option("--social-visits <n>", "Measured social referral visits", "0")
    .option("--signups <n>", "Measured signups", "0")
    .option("--paid <n>", "Measured paid conversions", "0")
    .option("--revenue <usd>", "Measured actual revenue in USD", "0")
    .option("--cost <usd>", "Measured campaign cost in USD", "0")
    .option("--acv <usd>", "Optional average customer value in USD for pipeline estimation")
    .option(
      "--lead-rate <0..1>",
      "Optional explicit lead-to-paid conversion rate between 0 and 1 (e.g. 0.05)",
    )
    .option("--notes <text>", "Optional notes for this reporting period")
    .option("--json", "Emit logged metric and commercial value summary as JSON to stdout")
    .action(async (options: LogCommandOptions) => {
      const campaignId = options.campaign.trim();
      if (!campaignId) {
        runtime.fail(EXIT_INVALID_ARGS, "--campaign cannot be empty.");
        return;
      }

      if (!isValidIsoDate(options.start) || !isValidIsoDate(options.end)) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          "Invalid --start or --end date. Expected YYYY-MM-DD format.",
        );
        return;
      }
      if (options.start.trim() > options.end.trim()) {
        runtime.fail(EXIT_INVALID_ARGS, "--start date cannot be after --end date.");
        return;
      }

      const aiVisits = parseNonNegativeInt(options.aiVisits ?? "0", "--ai-visits");
      const socialVisits = parseNonNegativeInt(options.socialVisits ?? "0", "--social-visits");
      const signups = parseNonNegativeInt(options.signups ?? "0", "--signups");
      const paid = parseNonNegativeInt(options.paid ?? "0", "--paid");
      const revenue = parseNonNegativeNumber(options.revenue ?? "0");
      const cost = parseNonNegativeNumber(options.cost ?? "0");

      if (
        aiVisits === null ||
        socialVisits === null ||
        signups === null ||
        paid === null ||
        revenue === null ||
        cost === null
      ) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          "Metric counts (--ai-visits, --social-visits, --signups, --paid) must be non-negative integers and --revenue/--cost must be non-negative numbers.",
        );
        return;
      }

      let acv: number | undefined;
      if (options.acv !== undefined) {
        const parsedAcv = parseNonNegativeNumber(options.acv);
        if (parsedAcv === null) {
          runtime.fail(
            EXIT_INVALID_ARGS,
            `Invalid --acv '${options.acv}'. Expected a non-negative number.`,
          );
          return;
        }
        acv = parsedAcv;
      }

      let leadRate: number | undefined;
      if (options.leadRate !== undefined) {
        const parsedRate = parseUnitInterval(options.leadRate);
        if (parsedRate === null) {
          runtime.fail(
            EXIT_INVALID_ARGS,
            `Invalid --lead-rate '${options.leadRate}'. Expected a number between 0 and 1.`,
          );
          return;
        }
        leadRate = parsedRate;
      }

      try {
        const result = await withImpactStorage(runtime, (storage) => {
          const campaign = storage.getCampaign(campaignId);
          if (!campaign) {
            runtime.fail(EXIT_INVALID_ARGS, `Campaign '${campaignId}' not found.`);
            return null;
          }

          const metric = storage.recordImpactMetric({
            campaignId: campaign.id,
            periodStart: options.start.trim(),
            periodEnd: options.end.trim(),
            aiReferralVisits: aiVisits,
            socialReferralVisits: socialVisits,
            signups,
            paidConversions: paid,
            actualRevenueUsd: revenue,
            campaignCostUsd: cost,
            ...(acv !== undefined ? { avgCustomerValueUsd: acv } : {}),
            ...(leadRate !== undefined ? { estimatedLeadToPaidRate: leadRate } : {}),
            ...(options.notes?.trim() ? { notes: options.notes.trim() } : {}),
          });

          const snapshots = storage.listCitationSnapshots(campaign.id);
          const baseline = snapshots.length >= 2 ? snapshots[snapshots.length - 1] : null;
          const latest = snapshots.length >= 2 ? snapshots[0] : null;
          const comparison = baseline && latest ? compareCitationSnapshots(baseline, latest) : null;

          const allMetrics = storage.listImpactMetrics(campaign.id);
          const commercialValue = calculateCommercialValue({
            metrics: allMetrics,
            comparison,
            defaultAcvUsd: campaign.defaultAcvUsd ?? null,
          });

          return { metric, commercialValue };
        });

        if (!result) {
          return;
        }

        if (options.json) {
          runtime.writeJson(result);
        } else {
          runtime.writeStdout(
            formatImpactLogPretty(result.metric, result.commercialValue, runtime.supportsColor()),
          );
        }
        runtime.setExit(EXIT_OK);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `Failed to log impact metrics: ${formatRedactedError(error)}`,
        );
      }
    });

  // ---------------------------------------------------------------------------
  // impact freepost
  // ---------------------------------------------------------------------------
  impact
    .command("freepost")
    .description(
      "Fetch optional cross-platform views, engagement, and AI-tagged buying lead comments from Freepost",
    )
    .requiredOption("--campaign <id>", "Campaign ID")
    .option("--period <period>", "Analytics window: 7d | 30d | 90d", "30d")
    .option("--platform <id>", "Optional platform filter")
    .option("--account <id>", "Optional Freepost account ID filter")
    .option("--json", "Emit Freepost impact summary as JSON to stdout")
    .action(async (options: FreepostImpactCommandOptions) => {
      const campaignId = options.campaign.trim();
      if (!campaignId) {
        runtime.fail(EXIT_INVALID_ARGS, "--campaign cannot be empty.");
        return;
      }

      const periodRaw = options.period.trim().toLowerCase();
      if (!VALID_FREEPOST_PERIODS.has(periodRaw)) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --period '${options.period}'. Allowed values: 7d, 30d, 90d.`,
        );
        return;
      }
      const period = periodRaw as FreepostImpactPeriod;

      const loadCfg = runtime.deps.loadConfig ?? loadConfig;
      const config = await loadCfg({
        homeDir: runtime.homeDir,
        env: runtime.env,
      });
      const activeSecrets = collectActiveSecrets(config);

      try {
        const campaignExists = await withImpactStorage(runtime, (storage) =>
          Boolean(storage.getCampaign(campaignId)),
        );
        if (!campaignExists) {
          runtime.fail(EXIT_INVALID_ARGS, `Campaign '${campaignId}' not found.`);
          return;
        }

        const runFreepostImpact = runtime.deps.fetchFreepostImpact ?? fetchFreepostImpact;
        const summary = await runFreepostImpact({
          apiKey: config.publishers.freepost.apiKey.value,
          baseUrl: config.publishers.freepost.baseUrl,
          period,
          platform: options.platform?.trim() || undefined,
          accountId: options.account?.trim() || undefined,
          fetchFn: runtime.deps.fetch,
        });

        if (options.json) {
          runtime.writeJson(summary);
        } else {
          runtime.writeStdout(formatFreepostImpactPretty(summary, runtime.supportsColor()));
        }
        runtime.setExit(EXIT_OK);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `Failed to fetch Freepost impact: ${formatRedactedError(error, activeSecrets)}`,
        );
      }
    });

  // ---------------------------------------------------------------------------
  // impact brief
  // ---------------------------------------------------------------------------
  impact
    .command("brief")
    .description("Generate a 1-page 4-Question Executive GEO Brief (Markdown to stdout or --out)")
    .requiredOption("--campaign <id>", "Campaign ID")
    .option("--lang <lang>", "Brief language override: en | zh")
    .option("-o, --out <file.md>", "Write the Markdown brief to a file instead of stdout")
    .option("--json", "Emit the structured ExecutiveBrief JSON instead of Markdown")
    .action(async (options: BriefCommandOptions) => {
      const campaignId = options.campaign.trim();
      if (!campaignId) {
        runtime.fail(EXIT_INVALID_ARGS, "--campaign cannot be empty.");
        return;
      }

      let langOverride: ContentLanguage | undefined;
      if (options.lang !== undefined) {
        const parsedLang = ContentLanguageSchema.safeParse(options.lang.trim().toLowerCase());
        if (!parsedLang.success) {
          runtime.fail(
            EXIT_INVALID_ARGS,
            `Invalid --lang '${options.lang}'. Allowed values: en, zh.`,
          );
          return;
        }
        langOverride = parsedLang.data;
      }

      try {
        const brief = await withImpactStorage(runtime, (storage) => {
          const campaign = storage.getCampaign(campaignId);
          if (!campaign) {
            runtime.fail(EXIT_INVALID_ARGS, `Campaign '${campaignId}' not found.`);
            return null;
          }

          const snapshots = storage.listCitationSnapshots(campaign.id);
          const baseline = snapshots.length >= 2 ? snapshots[snapshots.length - 1] : null;
          const latest = snapshots.length >= 2 ? snapshots[0] : null;
          const snapshotComparison =
            baseline && latest ? compareCitationSnapshots(baseline, latest) : null;
          const latestCitationProbe = snapshots[0]?.report ?? null;

          const metrics = storage.listImpactMetrics(campaign.id);
          const commercialValue = calculateCommercialValue({
            metrics,
            comparison: snapshotComparison,
            defaultAcvUsd: campaign.defaultAcvUsd ?? null,
          });

          const { factAudit, competitorDiff, actionPlan } = findMatchingHistoryDiagnostics(
            storage,
            campaign.myUrl,
          );

          return buildExecutiveBrief({
            campaign,
            citationProbe: latestCitationProbe,
            competitorDiff,
            factAudit,
            actionPlan,
            snapshotComparison,
            commercialValue,
            language: langOverride ?? campaign.language,
          });
        });

        if (!brief) {
          return;
        }

        if (options.out?.trim()) {
          const outPath = path.resolve(runtime.cwd(), options.out.trim());
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          const payload = options.json
            ? `${JSON.stringify(brief, null, 2)}\n`
            : `${brief.markdownReport.trimEnd()}\n`;
          await fs.writeFile(outPath, payload, "utf8");
          runtime.writeStderrLine(`Wrote 1-page Executive GEO Brief -> ${outPath}`);
        } else if (options.json) {
          runtime.writeJson(brief);
        } else {
          runtime.writeStdout(`${brief.markdownReport.trimEnd()}\n`);
        }

        runtime.setExit(EXIT_OK);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `Failed to generate Executive GEO Brief: ${formatRedactedError(error)}`,
        );
      }
    });
}
