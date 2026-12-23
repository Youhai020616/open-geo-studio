import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PLATFORM_RULES_DATASET_URL,
  type PlatformRule,
  type PlatformRulesDataset,
  parsePlatformRulesDataset,
} from "../src/shared/rules/linter.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_PATH = path.resolve(__dirname, "../src/shared/rules/platform-rules-2026.json");

interface RuleDiff {
  platformId: string;
  changes: string[];
}

function diffDatasets(
  previous: PlatformRulesDataset | null,
  next: PlatformRulesDataset,
): { added: string[]; removed: string[]; modified: RuleDiff[]; metadataChanges: string[] } {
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
  const modified: RuleDiff[] = [];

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

  return { added, removed, modified, metadataChanges };
}

async function readExistingSnapshot(filePath: string): Promise<PlatformRulesDataset | null> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return parsePlatformRulesDataset(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const sourceUrl = process.env.OPEN_GEO_RULES_URL ?? PLATFORM_RULES_DATASET_URL;
  const parsedUrl = new URL(sourceUrl);
  if (parsedUrl.protocol !== "https:") {
    throw new Error(`Refusing non-HTTPS rules source URL: ${sourceUrl}`);
  }

  console.error(`Fetching 22-platform rules dataset from ${sourceUrl}...`);
  const response = await fetch(sourceUrl, {
    headers: {
      accept: "application/json",
      "user-agent": "open-geo-studio-sync-rules/0.1.0",
    },
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(
      `Failed to fetch rules dataset: HTTP ${response.status} ${response.statusText}`,
    );
  }

  const rawJson: unknown = await response.json();
  const nextDataset = parsePlatformRulesDataset(rawJson);
  const previousDataset = await readExistingSnapshot(SNAPSHOT_PATH);
  const diff = diffDatasets(previousDataset, nextDataset);

  const serialized = `${JSON.stringify(nextDataset, null, 2)}\n`;
  await fs.writeFile(SNAPSHOT_PATH, serialized, "utf8");

  console.log(
    `Synced ${nextDataset.platforms.length} platform rules (publishedAt=${nextDataset.publishedAt}, license=${nextDataset.license}) -> ${path.relative(process.cwd(), SNAPSHOT_PATH)}`,
  );

  if (
    diff.metadataChanges.length === 0 &&
    diff.added.length === 0 &&
    diff.removed.length === 0 &&
    diff.modified.length === 0
  ) {
    console.log("Diff summary: no changes (snapshot already up to date).");
    return;
  }

  console.log("Diff summary:");
  for (const change of diff.metadataChanges) {
    console.log(`  [meta] ${change}`);
  }
  for (const id of diff.added) {
    console.log(`  [+] Added platform: ${id}`);
  }
  for (const id of diff.removed) {
    console.log(`  [-] Removed platform: ${id}`);
  }
  for (const item of diff.modified) {
    console.log(`  [~] ${item.platformId}: ${item.changes.join("; ")}`);
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`sync-rules failed: ${message}`);
  process.exit(1);
});
