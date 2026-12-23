import { promises as fs } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { collectActiveSecrets, loadConfig, loadRuntimePlatformRules } from "../../core/config.js";
import { extractArticleTitle, stripImagePlaceholders } from "../../core/engine/article-gen.js";
import { FreepostAdapter } from "../../core/publishers/freepost.js";
import {
  type AssetReadFn,
  detectImageMimeFromMagicBytes,
  InMemoryPublisherMediaCache,
} from "../../core/publishers/interface.js";
import {
  buildLocalZipBundle,
  formatFreepostJsonPayload,
} from "../../core/publishers/local-bundle.js";
import {
  getPlatformContentFormat,
  type PlatformId,
  PlatformIdSchema,
  type PublishAssetRef,
  type PublishDraft,
} from "../../shared/index.js";
import {
  type CliRuntime,
  EXIT_INVALID_ARGS,
  EXIT_OK,
  EXIT_THRESHOLD_FAIL,
  formatMissingFreepostKeyHint,
  formatRedactedError,
  formatValidPlatformList,
  normalizeSubreddit,
  parseCsvList,
  parseMarkdownFrontmatter,
  readStreamUtf8,
} from "../utils.js";

type ExportFormat = "zip" | "markdown" | "freepost-json";
const VALID_EXPORT_FORMATS: ReadonlySet<string> = new Set(["zip", "markdown", "freepost-json"]);

interface ExportCommandOptions {
  platform?: string;
  format?: string;
  target?: string;
  account?: string;
  subreddit?: string;
  title?: string;
  media?: string;
  out?: string;
}

interface LoadedExportSource {
  draft: PublishDraft;
  baseDir: string;
  assetPathById: Map<string, string>;
}

const LOCAL_IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

function sanitizeDraftId(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned || "open-geo-bundle";
}

function isWithinDir(baseDir: string, candidatePath: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidatePath);
  return (
    resolvedCandidate === resolvedBase || resolvedCandidate.startsWith(`${resolvedBase}${path.sep}`)
  );
}

async function discoverLocalAssets(
  markdown: string,
  baseDir: string,
): Promise<{
  rewrittenMarkdown: string;
  assets: PublishAssetRef[];
  assetPathById: Map<string, string>;
}> {
  const assets: PublishAssetRef[] = [];
  const assetPathById = new Map<string, string>();
  const pathToApiUrl = new Map<string, string>();
  let index = 0;

  for (const match of markdown.matchAll(LOCAL_IMAGE_RE)) {
    const alt = match[1] ?? "";
    const rawTarget = (match[2] ?? "").trim();
    if (
      !rawTarget ||
      /^https?:\/\//i.test(rawTarget) ||
      /^data:/i.test(rawTarget) ||
      /^freepost-media:\/\//i.test(rawTarget) ||
      rawTarget.startsWith("/api/assets/")
    ) {
      continue;
    }

    const candidatePath = path.resolve(baseDir, rawTarget);
    if (!isWithinDir(baseDir, candidatePath)) {
      continue;
    }

    if (pathToApiUrl.has(rawTarget)) {
      continue;
    }

    try {
      const buffer = await fs.readFile(candidatePath);
      const mimeType = detectImageMimeFromMagicBytes(buffer);
      if (!mimeType) {
        continue;
      }
      index += 1;
      const stem = path
        .basename(candidatePath, path.extname(candidatePath))
        .replace(/[^a-zA-Z0-9_-]/g, "-")
        .slice(0, 40);
      const assetId = `local_${index}_${stem || "img"}`;
      const apiUrl = `/api/assets/${assetId}`;

      assetPathById.set(assetId, candidatePath);
      pathToApiUrl.set(rawTarget, apiUrl);
      assets.push({
        assetId,
        diskPath: candidatePath,
        apiUrl,
        mimeType,
        sizeBytes: buffer.byteLength,
        alt: alt || undefined,
      });
    } catch {
      // Skip missing or unreadable local image paths gracefully
    }
  }

  let rewrittenMarkdown = markdown;
  for (const [rawTarget, apiUrl] of pathToApiUrl.entries()) {
    rewrittenMarkdown = rewrittenMarkdown.split(`(${rawTarget})`).join(`(${apiUrl})`);
  }

  return { rewrittenMarkdown, assets, assetPathById };
}

function createLocalAssetReader(
  assetPathById: ReadonlyMap<string, string>,
  baseDir: string,
): AssetReadFn {
  return async (assetRef: PublishAssetRef) => {
    const filePath = assetPathById.get(assetRef.assetId) ?? assetRef.diskPath;
    if (!filePath || !isWithinDir(baseDir, filePath)) {
      throw new Error(`Local asset '${assetRef.assetId}' not found within export directory.`);
    }
    const buffer = await fs.readFile(filePath);
    const mimeType = detectImageMimeFromMagicBytes(buffer);
    if (!mimeType) {
      throw new Error(`Unsupported or unsafe image asset '${path.basename(filePath)}'.`);
    }
    return {
      buffer,
      mimeType,
      filename: path.basename(filePath),
    };
  };
}

async function readOptionalFile(filePath: string): Promise<string | undefined> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch {
    return undefined;
  }
}

async function loadExportSource(
  fileArg: string,
  runtime: CliRuntime,
  opts: { platform?: PlatformId; title?: string; subreddit?: string },
): Promise<LoadedExportSource> {
  const trimmed = fileArg.trim();
  const baseCwd = runtime.cwd();

  let rawContent: string;
  let baseDir = baseCwd;
  let defaultDraftId = "open-geo-bundle";
  let jsonLd: Record<string, unknown> | undefined;
  let llmsTxt: string | undefined;
  let geoScore: number | undefined;
  let derivedTitle: string | undefined;
  let derivedPlatform: PlatformId | undefined;
  let derivedTags: string[] = [];
  let derivedTargetSettings: Record<string, unknown> | undefined;

  if (trimmed === "-") {
    rawContent = await readStreamUtf8(runtime.deps.stdin);
  } else {
    const resolved = path.resolve(baseCwd, trimmed);
    const stats = await fs.stat(resolved);

    if (stats.isDirectory()) {
      baseDir = resolved;
      defaultDraftId = sanitizeDraftId(path.basename(resolved));
      const articleText = await readOptionalFile(path.join(resolved, "article.md"));
      if (articleText === undefined) {
        throw new Error(`Export directory '${trimmed}' does not contain 'article.md'.`);
      }
      rawContent = articleText;

      const schemaRaw = await readOptionalFile(path.join(resolved, "schema.jsonld"));
      if (schemaRaw) {
        try {
          const parsed: unknown = JSON.parse(schemaRaw);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            jsonLd = parsed as Record<string, unknown>;
          }
        } catch {
          // Ignore malformed optional schema.jsonld
        }
      }

      const llmsRaw = await readOptionalFile(path.join(resolved, "llms.txt"));
      if (llmsRaw?.trim()) {
        llmsTxt = llmsRaw;
      }

      const reportRaw = await readOptionalFile(path.join(resolved, "report.json"));
      if (reportRaw) {
        try {
          const reportObj = JSON.parse(reportRaw) as Record<string, unknown>;
          if (typeof reportObj.title === "string" && reportObj.title.trim()) {
            derivedTitle = reportObj.title.trim();
          }
          const evaluation = reportObj.evaluation as Record<string, unknown> | undefined;
          if (evaluation && typeof evaluation.overallScore === "number") {
            geoScore = evaluation.overallScore;
          }
        } catch {
          // Ignore malformed optional report.json
        }
      }
    } else {
      baseDir = path.dirname(resolved);
      defaultDraftId = sanitizeDraftId(path.basename(resolved, path.extname(resolved)));
      rawContent = await fs.readFile(resolved, "utf8");
    }
  }

  let content = rawContent;
  const trimmedRaw = rawContent.trim();
  if (trimmedRaw.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmedRaw) as Record<string, unknown>;
      if (typeof parsed.markdown === "string") {
        content = parsed.markdown;
      } else if (typeof parsed.content === "string") {
        content = parsed.content;
      }
      if (typeof parsed.title === "string" && parsed.title.trim()) {
        derivedTitle = parsed.title.trim();
      }
      if (typeof parsed.platform === "string") {
        const parsedPlatform = PlatformIdSchema.safeParse(parsed.platform);
        if (parsedPlatform.success) {
          derivedPlatform = parsedPlatform.data;
        }
      }
      if (Array.isArray(parsed.tags)) {
        derivedTags = parsed.tags.filter((t): t is string => typeof t === "string");
      }
      if (parsed.jsonLd && typeof parsed.jsonLd === "object" && !Array.isArray(parsed.jsonLd)) {
        jsonLd = parsed.jsonLd as Record<string, unknown>;
      }
      if (typeof parsed.llmsTxt === "string" && parsed.llmsTxt.trim()) {
        llmsTxt = parsed.llmsTxt;
      }
      if (
        parsed.targetSettings &&
        typeof parsed.targetSettings === "object" &&
        !Array.isArray(parsed.targetSettings)
      ) {
        derivedTargetSettings = parsed.targetSettings as Record<string, unknown>;
      }
    } catch {
      // Not valid JSON; treat as Markdown text
    }
  }

  if (content === rawContent) {
    const fm = parseMarkdownFrontmatter(rawContent);
    content = fm.body;
    if (fm.title && !derivedTitle) {
      derivedTitle = fm.title;
    }
    if (fm.frontmatter.platform && !derivedPlatform) {
      const parsedPlatform = PlatformIdSchema.safeParse(fm.frontmatter.platform.toLowerCase());
      if (parsedPlatform.success) {
        derivedPlatform = parsedPlatform.data;
      }
    }
    if (fm.frontmatter.tags) {
      derivedTags = parseCsvList(fm.frontmatter.tags.replace(/^\[|\]$/g, ""));
    }
  }

  content = stripImagePlaceholders(content);
  const effectivePlatform = opts.platform ?? derivedPlatform;
  const effectiveTitle =
    opts.title?.trim() || derivedTitle || extractArticleTitle(content, "") || undefined;

  const discovered = await discoverLocalAssets(content, baseDir);
  const contentFormat = effectivePlatform
    ? getPlatformContentFormat(effectivePlatform)
    : "markdown";

  const targetSettings: Record<string, unknown> = {
    ...(derivedTargetSettings ?? {}),
  };
  if (opts.subreddit) {
    targetSettings.community = normalizeSubreddit(opts.subreddit);
  }

  const metadata =
    jsonLd || llmsTxt || geoScore !== undefined || Object.keys(targetSettings).length > 0
      ? {
          ...(jsonLd ? { jsonLd } : {}),
          ...(llmsTxt ? { llmsTxt } : {}),
          ...(geoScore !== undefined ? { geoScore } : {}),
          ...(Object.keys(targetSettings).length > 0 ? { targetSettings } : {}),
        }
      : undefined;

  const draft: PublishDraft = {
    draftId: defaultDraftId,
    title: effectiveTitle,
    content: discovered.rewrittenMarkdown,
    contentFormat,
    platform: effectivePlatform,
    tags: derivedTags,
    assets: discovered.assets,
    metadata,
  };

  return {
    draft,
    baseDir,
    assetPathById: discovered.assetPathById,
  };
}

function rewriteMarkdownForLocalOutput(
  draft: PublishDraft,
  assetPathById: ReadonlyMap<string, string>,
  outputDir: string | undefined,
): string {
  let text = draft.content;
  for (const [assetId, absPath] of assetPathById.entries()) {
    const apiUrl = `/api/assets/${assetId}`;
    const replacement = outputDir
      ? path.relative(outputDir, absPath).split(path.sep).join("/")
      : absPath;
    const normalized =
      outputDir && !replacement.startsWith(".") && !path.isAbsolute(replacement)
        ? `./${replacement}`
        : replacement;
    text = text.split(apiUrl).join(normalized);
  }
  return `${text.trimEnd()}\n`;
}

export function registerExportCommand(program: Command, runtime: CliRuntime): void {
  program
    .command("export")
    .description(
      "Export a Markdown file or GEO bundle locally (zip / markdown / freepost-json) or push a Draft-Only post to Freepost",
    )
    .argument("<file>", "Input Markdown file, JSON draft, bundle directory, or '-' for stdin")
    .option("-p, --platform <id>", "Target platform ID (e.g. zhihu, xiaohongshu, twitter)")
    .option("-f, --format <format>", "Local export format: zip | markdown | freepost-json")
    .option("--target <target>", "External Draft-Only publisher target: freepost")
    .option("--account <id>", "Target Freepost account ID")
    .option("--subreddit <name>", "Target Reddit community/subreddit")
    .option("-t, --title <title>", "Override draft title")
    .option("--media <ids>", "Comma-separated Freepost media IDs (for --format freepost-json)")
    .option("-o, --out <path>", "Output file path for local export")
    .action(async (fileArg: string, options: ExportCommandOptions) => {
      let platform: PlatformId | undefined;
      if (options.platform !== undefined) {
        const parsedPlatform = PlatformIdSchema.safeParse(options.platform.trim().toLowerCase());
        if (!parsedPlatform.success) {
          runtime.fail(
            EXIT_INVALID_ARGS,
            `Unknown platform '${options.platform}'. Supported platforms: ${formatValidPlatformList()}.`,
          );
          return;
        }
        platform = parsedPlatform.data;
      }

      const target = options.target?.trim().toLowerCase();
      if (target !== undefined && target !== "freepost") {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Unknown --target '${options.target}'. Supported external target: freepost (Draft-Only).`,
        );
        return;
      }

      const formatRaw = options.format?.trim().toLowerCase();
      if (formatRaw !== undefined && !VALID_EXPORT_FORMATS.has(formatRaw)) {
        runtime.fail(
          EXIT_INVALID_ARGS,
          `Invalid --format '${options.format}'. Allowed values: zip, markdown, freepost-json.`,
        );
        return;
      }

      const loadRules = runtime.deps.loadRuntimePlatformRules ?? loadRuntimePlatformRules;
      await loadRules({ homeDir: runtime.homeDir, env: runtime.env });

      // Handle explicit `--target freepost` Draft-Only handoff.
      if (target === "freepost") {
        const loadCfg = runtime.deps.loadConfig ?? loadConfig;
        const config = await loadCfg({
          homeDir: runtime.homeDir,
          env: runtime.env,
        });
        const apiKey = config.publishers.freepost.apiKey.value;
        if (!apiKey) {
          // Emit ONLY the restrained #11 stderr hint (nothing to stdout) and exit 2.
          runtime.writeStderrLine(formatMissingFreepostKeyHint());
          runtime.setExit(EXIT_INVALID_ARGS);
          return;
        }

        const activeSecrets = collectActiveSecrets(config);
        let loaded: LoadedExportSource;
        try {
          loaded = await loadExportSource(fileArg, runtime, {
            platform,
            title: options.title,
            subreddit: options.subreddit,
          });
        } catch (error) {
          runtime.fail(EXIT_INVALID_ARGS, formatRedactedError(error, activeSecrets));
          return;
        }

        const assetReader = createLocalAssetReader(loaded.assetPathById, loaded.baseDir);
        const freepostAdapter = runtime.deps.createFreepostAdapter
          ? runtime.deps.createFreepostAdapter({
              apiKey,
              baseUrl: config.publishers.freepost.baseUrl,
              configSource: config.publishers.freepost.apiKey.source,
              assetReader,
              mediaCache: new InMemoryPublisherMediaCache(),
              safeFetch: runtime.deps.fetch,
            })
          : new FreepostAdapter({
              apiKey,
              baseUrl: config.publishers.freepost.baseUrl,
              configSource: config.publishers.freepost.apiKey.source,
              assetReader,
              mediaCache: new InMemoryPublisherMediaCache(),
              safeFetch: runtime.deps.fetch,
            });

        const result = await freepostAdapter.publish(loaded.draft, {
          accountId: options.account?.trim() || undefined,
        });

        if (!result.ok) {
          runtime.writeStderrLine(
            `Freepost draft push failed (${result.errorCode ?? "ERROR"}): ${result.errorMessage ?? "Unknown error"}`,
          );
          if (result.problems && result.problems.length > 0) {
            for (const problem of result.problems) {
              runtime.writeStderrLine(`  - [${problem.field}] ${problem.message}`);
            }
          }
          if (result.missingScopes && result.missingScopes.length > 0) {
            runtime.writeStderrLine(`  Missing scopes: ${result.missingScopes.join(", ")}`);
          }
          const exitCode =
            result.errorCode === "UNAUTHORIZED" || result.errorCode === "FORBIDDEN_SCOPE"
              ? EXIT_INVALID_ARGS
              : EXIT_THRESHOLD_FAIL;
          runtime.setExit(exitCode);
          return;
        }

        runtime.writeStderrLine(
          `Saved Draft-Only post to Freepost${result.replayed ? " (replayed)" : ""}: ${result.externalUrl ?? config.publishers.freepost.baseUrl}`,
        );
        runtime.writeJson(result);
        runtime.setExit(EXIT_OK);
        return;
      }

      // Local offline exports (`zip` | `markdown` | `freepost-json`).
      const format: ExportFormat = (formatRaw as ExportFormat | undefined) ?? "zip";

      let loaded: LoadedExportSource;
      try {
        loaded = await loadExportSource(fileArg, runtime, {
          platform,
          title: options.title,
          subreddit: options.subreddit,
        });
      } catch (error) {
        runtime.fail(EXIT_INVALID_ARGS, formatRedactedError(error));
        return;
      }

      if (format === "zip") {
        try {
          const assetReader = createLocalAssetReader(loaded.assetPathById, loaded.baseDir);
          const zipBuffer = await buildLocalZipBundle(loaded.draft, assetReader);
          const outPath = path.resolve(
            runtime.cwd(),
            options.out?.trim() || `./${loaded.draft.draftId}.zip`,
          );
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, zipBuffer);
          runtime.writeStderrLine(
            `Exported local ZIP bundle -> ${outPath} (${zipBuffer.byteLength} bytes)`,
          );
          runtime.setExit(EXIT_OK);
        } catch (error) {
          runtime.fail(
            EXIT_THRESHOLD_FAIL,
            `Failed to export ZIP bundle: ${formatRedactedError(error)}`,
          );
        }
        return;
      }

      if (format === "markdown") {
        try {
          if (options.out?.trim()) {
            const outPath = path.resolve(runtime.cwd(), options.out.trim());
            await fs.mkdir(path.dirname(outPath), { recursive: true });
            const rewritten = rewriteMarkdownForLocalOutput(
              loaded.draft,
              loaded.assetPathById,
              path.dirname(outPath),
            );
            await fs.writeFile(outPath, rewritten, "utf8");
            runtime.writeStderrLine(`Exported Markdown -> ${outPath}`);
          } else {
            const rewritten = rewriteMarkdownForLocalOutput(
              loaded.draft,
              loaded.assetPathById,
              undefined,
            );
            runtime.writeStdout(rewritten);
          }
          runtime.setExit(EXIT_OK);
        } catch (error) {
          runtime.fail(
            EXIT_THRESHOLD_FAIL,
            `Failed to export Markdown: ${formatRedactedError(error)}`,
          );
        }
        return;
      }

      // format === "freepost-json"
      const mediaIds = parseCsvList(options.media);
      const payload = formatFreepostJsonPayload(loaded.draft, {
        accountId: options.account?.trim() || undefined,
        mediaIds,
        subreddit: options.subreddit?.trim() || undefined,
      });

      if (options.out?.trim()) {
        try {
          const outPath = path.resolve(runtime.cwd(), options.out.trim());
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
          const displayPath = path.relative(runtime.cwd(), outPath) || outPath;
          runtime.writeStderrLine(`Exported Freepost JSON -> ${outPath}`);
          runtime.writeStderrLine(`  cat ${displayPath} | npx freepost draft -`);
          runtime.setExit(EXIT_OK);
        } catch (error) {
          runtime.fail(
            EXIT_THRESHOLD_FAIL,
            `Failed to export Freepost JSON: ${formatRedactedError(error)}`,
          );
        }
        return;
      }

      runtime.writeJson(payload);
      runtime.setExit(EXIT_OK);
    });
}
