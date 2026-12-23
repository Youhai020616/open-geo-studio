import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { getRuntimeRulesPath } from "../../core/config.js";
import {
  DEFAULT_PLATFORM_RULES_DATASET,
  PLATFORM_RULES_DATASET_URL,
  type PlatformRule,
  type PlatformRulesDataset,
  parsePlatformRulesDataset,
  setPlatformRulesOverride,
} from "../../shared/index.js";
import {
  type CliRuntime,
  EXIT_INVALID_ARGS,
  EXIT_OK,
  EXIT_THRESHOLD_FAIL,
  formatRedactedError,
} from "../utils.js";

interface RuleDiffItem {
  platformId: string;
  changes: string[];
}

export interface RulesDiffSummary {
  metadataChanges: string[];
  added: string[];
  removed: string[];
  modified: RuleDiffItem[];
}

export function diffRuleDatasets(
  previous: PlatformRulesDataset | null,
  next: PlatformRulesDataset,
): RulesDiffSummary {
  const metadataChanges: string[] = [];
  if (previous) {
    if (previous.publishedAt !== next.publishedAt) {
      metadataChanges.push(`publishedAt: ${previous.publishedAt} -> ${next.publishedAt}`);
    }
    if (previous.title !== next.title) {
      metadataChanges.push(`title: "${previous.title}" -> "${next.title}"`);
    }
  }

  const prevMap = new Map<string, PlatformRule>(
    (previous?.platforms ?? []).map((rule) => [rule.id, rule]),
  );
  const nextMap = new Map<string, PlatformRule>(next.platforms.map((rule) => [rule.id, rule]));

  const added: string[] = [];
  const removed: string[] = [];
  const modified: RuleDiffItem[] = [];

  for (const [id, nextRule] of nextMap) {
    const prevRule = prevMap.get(id);
    if (!prevRule) {
      added.push(id);
      continue;
    }
    const changes: string[] = [];
    const keys = Object.keys(nextRule) as Array<keyof PlatformRule>;
    for (const key of keys) {
      const before = JSON.stringify(prevRule[key]);
      const after = JSON.stringify(nextRule[key]);
      if (before !== after) {
        changes.push(`${key}: ${before} -> ${after}`);
      }
    }
    if (changes.length > 0) {
      modified.push({ platformId: id, changes });
    }
  }

  for (const id of prevMap.keys()) {
    if (!nextMap.has(id)) {
      removed.push(id);
    }
  }

  return { metadataChanges, added, removed, modified };
}

async function readExistingRuntimeRules(filePath: string): Promise<PlatformRulesDataset | null> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return parsePlatformRulesDataset(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function writeFileAtomically(targetPath: string, content: string): Promise<void> {
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });
  const tempPath = path.join(dir, `.platform-rules.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await fs.writeFile(tempPath, content, "utf8");
    await fs.rename(tempPath, targetPath);
  } catch (error) {
    await fs.unlink(tempPath).catch(() => {});
    throw error;
  }
}

interface SyncRulesCommandOptions {
  json?: boolean;
}

export function registerSyncRulesCommand(program: Command, runtime: CliRuntime): void {
  program
    .command("sync-rules")
    .description(
      "Fetch the latest CC-BY-4.0 22-platform rules dataset into ~/.open-geo-studio/rules/",
    )
    .option("--json", "Emit sync metadata and diff summary as JSON to stdout")
    .action(async (options: SyncRulesCommandOptions) => {
      const sourceUrl = runtime.env.OPEN_GEO_RULES_URL?.trim() || PLATFORM_RULES_DATASET_URL;
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(sourceUrl);
      } catch {
        runtime.fail(EXIT_INVALID_ARGS, `Invalid rules source URL: ${sourceUrl}`);
        return;
      }

      if (parsedUrl.protocol !== "https:") {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Refusing non-HTTPS rules source URL: ${sourceUrl}. Use https://.`,
        );
        return;
      }

      const targetPath = getRuntimeRulesPath({
        homeDir: runtime.homeDir,
        env: runtime.env,
      });

      runtime.writeStderrLine(`Fetching 22-platform rules dataset from ${sourceUrl}...`);

      let nextDataset: PlatformRulesDataset;
      try {
        const response = await runtime.deps.fetch(sourceUrl, {
          headers: {
            accept: "application/json",
            "user-agent": "open-geo-studio/0.1.0",
          },
          signal: AbortSignal.timeout(30_000),
        });

        if (!response.ok) {
          runtime.fail(
            EXIT_THRESHOLD_FAIL,
            `Failed to fetch platform rules: HTTP ${response.status} ${response.statusText}`,
          );
          return;
        }

        const rawJson: unknown = await response.json();
        nextDataset = parsePlatformRulesDataset(rawJson);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `Failed to fetch or validate platform rules: ${formatRedactedError(error)}`,
        );
        return;
      }

      const existingOverride = await readExistingRuntimeRules(targetPath);
      const baseline = existingOverride ?? DEFAULT_PLATFORM_RULES_DATASET;
      const diff = diffRuleDatasets(baseline, nextDataset);

      try {
        const serialized = `${JSON.stringify(nextDataset, null, 2)}\n`;
        await writeFileAtomically(targetPath, serialized);
        setPlatformRulesOverride(nextDataset);
      } catch (error) {
        runtime.fail(
          EXIT_THRESHOLD_FAIL,
          `Failed to write runtime rules file '${targetPath}': ${formatRedactedError(error)}`,
        );
        return;
      }

      runtime.writeStderrLine(
        `Synced ${nextDataset.platforms.length} platform rules (publishedAt=${nextDataset.publishedAt}, license=${nextDataset.license}) -> ${targetPath}`,
      );

      const hasChanges =
        diff.metadataChanges.length > 0 ||
        diff.added.length > 0 ||
        diff.removed.length > 0 ||
        diff.modified.length > 0;

      if (!hasChanges) {
        runtime.writeStderrLine("Diff summary: no changes (rules already up to date).");
      } else {
        runtime.writeStderrLine("Diff summary:");
        for (const change of diff.metadataChanges) {
          runtime.writeStderrLine(`  [meta] ${change}`);
        }
        for (const id of diff.added) {
          runtime.writeStderrLine(`  [+] Added platform: ${id}`);
        }
        for (const id of diff.removed) {
          runtime.writeStderrLine(`  [-] Removed platform: ${id}`);
        }
        for (const item of diff.modified) {
          runtime.writeStderrLine(`  [~] ${item.platformId}: ${item.changes.join("; ")}`);
        }
      }

      if (options.json) {
        runtime.writeJson({
          path: targetPath,
          platformCount: nextDataset.platforms.length,
          publishedAt: nextDataset.publishedAt,
          license: nextDataset.license,
          diff,
        });
      }

      runtime.setExit(EXIT_OK);
    });
}
