import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type CliDeps, createCliProgram, runCli } from "../../src/cli/index.js";
import {
  DEFAULT_PLATFORM_RULES_DATASET,
  type GeoAuditReport,
  lintPlatformPost,
  resetPlatformRulesOverride,
} from "../../src/shared/index.js";

const execFileAsync = promisify(execFile);

const tempDirs: string[] = [];

async function makeTempDir(prefix = "open-geo-cli-test-"): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  resetPlatformRulesOverride();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

interface CliRunCapture {
  exitCode: number;
  stdout: string;
  stderr: string;
}

async function invokeCli(
  args: string[],
  overrides?: Partial<CliDeps> & { stdinText?: string },
): Promise<CliRunCapture> {
  let stdout = "";
  let stderr = "";
  let recordedExit = 0;

  const stdin =
    overrides?.stdin ??
    Readable.from(overrides?.stdinText !== undefined ? [overrides.stdinText] : []);

  const deps: Partial<CliDeps> = {
    ...overrides,
    stdin,
    env: overrides?.env ?? {},
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
    exit: (code) => {
      recordedExit = code;
    },
  };

  const exitCode = await runCli(["node", "open-geo-studio", ...args], deps);
  return {
    exitCode: exitCode ?? recordedExit,
    stdout,
    stderr,
  };
}

function createSampleAuditReport(score: number): GeoAuditReport {
  return {
    url: "https://example.com",
    finalUrl: "https://example.com/",
    fetchedAt: "2026-12-23T06:00:00.000Z",
    httpStatus: 200,
    score,
    grade: score >= 90 ? "A" : score >= 80 ? "B" : score >= 70 ? "C" : score >= 60 ? "D" : "F",
    breakdown: {
      crawlerAccess: 25,
      llmsTxt: 15,
      jsonLd: 20,
      structure: Math.min(25, Math.max(0, score - 60)),
      meta: 15,
    },
    robotsTxtUrl: "https://example.com/robots.txt",
    robotsTxtFound: true,
    crawlerAccess: [
      { bot: "GPTBot", status: "allowed", matchedRule: "Allow: /", userAgentSection: "*" },
      { bot: "OAI-SearchBot", status: "allowed", matchedRule: "Allow: /", userAgentSection: "*" },
      { bot: "PerplexityBot", status: "allowed", matchedRule: "Allow: /", userAgentSection: "*" },
      { bot: "ClaudeBot", status: "allowed", matchedRule: "Allow: /", userAgentSection: "*" },
      { bot: "Bytespider", status: "allowed", matchedRule: "Allow: /", userAgentSection: "*" },
      { bot: "Baiduspider", status: "allowed", matchedRule: "Allow: /", userAgentSection: "*" },
    ],
    llmsTxt: {
      present: true,
      url: "https://example.com/llms.txt",
      status: 200,
      sizeBytes: 320,
      hasTitle: true,
      linkCount: 4,
    },
    jsonLd: {
      present: true,
      count: 1,
      types: ["Article", "FAQPage"],
      validBlocks: 1,
      invalidBlocks: 0,
      hasOrganizationOrPerson: false,
      hasArticleOrFaq: true,
    },
    structure: {
      h1Count: 1,
      h2Count: 4,
      h3Count: 2,
      hasSingleH1: true,
      headingOrderValid: true,
      wordCount: 950,
      hasTables: true,
      hasLists: true,
      hasFaqPattern: true,
      imageCount: 2,
      imagesWithAlt: 2,
      semanticLandmarks: ["main", "article"],
    },
    meta: {
      title: "Example GEO Guide",
      titleLength: 17,
      description: "Comprehensive GEO guide for AI search visibility.",
      descriptionLength: 49,
      canonical: "https://example.com/",
      lang: "en",
      robotsMeta: "index, follow",
      openGraphComplete: true,
      twitterCardPresent: true,
    },
    fixes: [
      {
        id: "add-org-jsonld",
        category: "json_ld",
        severity: "info",
        title: "Add Organization JSON-LD",
        description: "Include an Organization entity for clearer brand attribution.",
        impactPoints: 4,
      },
    ],
  };
}

// Minimal valid 1x1 PNG binary
const TINY_PNG_BYTES = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6360f8cf0000020501004a6d6e2d0000000049454e44ae426082",
  "hex",
);

describe("OpenGEO Studio CLI", () => {
  describe("program construction", () => {
    it("exports createCliProgram with all 13 subcommands registered", () => {
      const program = createCliProgram({
        stdout: () => {},
        stderr: () => {},
        exit: () => {},
      });
      const names = program.commands.map((cmd) => cmd.name()).sort();
      expect(names).toEqual([
        "audit",
        "card",
        "compare",
        "export",
        "facts",
        "impact",
        "lint",
        "plan",
        "probe",
        "repurpose",
        "studio",
        "sync-rules",
        "write",
      ]);
    });
  });

  describe("audit command", () => {
    it("emits valid JSON to stdout and exits 0 when meeting --min-score", async () => {
      const report = createSampleAuditReport(84);
      const mockAudit = vi.fn().mockResolvedValue(report);

      const res = await invokeCli(
        ["audit", "https://example.com", "--format", "json", "--min-score", "80"],
        { auditUrl: mockAudit },
      );

      expect(res.exitCode).toBe(0);
      expect(res.stderr).toBe("");
      expect(mockAudit).toHaveBeenCalledWith("https://example.com/");
      const parsed = JSON.parse(res.stdout) as GeoAuditReport;
      expect(parsed.score).toBe(84);
      expect(parsed.crawlerAccess).toHaveLength(6);
    });

    it("exits 1 when score is below --min-score while still outputting JSON report to stdout", async () => {
      const report = createSampleAuditReport(62);
      const res = await invokeCli(
        ["audit", "https://example.com", "--format", "json", "--min-score", "75"],
        { auditUrl: vi.fn().mockResolvedValue(report) },
      );

      expect(res.exitCode).toBe(1);
      expect(res.stderr).toContain("62/100");
      expect(res.stderr).toContain("75");
      const parsed = JSON.parse(res.stdout) as GeoAuditReport;
      expect(parsed.score).toBe(62);
    });

    it("supports pretty and md formats and rejects invalid URLs with exit code 2", async () => {
      const report = createSampleAuditReport(88);
      const mdRes = await invokeCli(["audit", "https://example.com", "--format", "md"], {
        auditUrl: vi.fn().mockResolvedValue(report),
      });
      expect(mdRes.exitCode).toBe(0);
      expect(mdRes.stdout).toContain("# GEO Audit Report: https://example.com/");
      expect(mdRes.stdout).toContain("| GPTBot | allowed |");

      const invalidRes = await invokeCli(["audit", "ftp://example.com"]);
      expect(invalidRes.exitCode).toBe(2);
      expect(invalidRes.stdout).toBe("");
      expect(invalidRes.stderr).toContain("Invalid URL");
    });
  });

  describe("lint command", () => {
    it("passes valid Xiaohongshu note with exit code 0", async () => {
      const dir = await makeTempDir();
      const postPath = path.join(dir, "xhs.txt");
      await fs.writeFile(
        postPath,
        "这是一篇干净的本地小红书测试笔记，分享 2026 GEO 实用清单。",
        "utf8",
      );

      const res = await invokeCli(
        [
          "lint",
          postPath,
          "--platform",
          "xiaohongshu",
          "--title",
          "2026 GEO 实测清单",
          "--media",
          "1",
          "--format",
          "json",
        ],
        { cwd: () => dir, homeDir: dir },
      );

      expect(res.exitCode).toBe(0);
      expect(res.stderr).toBe("");
      const parsed = JSON.parse(res.stdout) as { valid: boolean; errorCount: number };
      expect(parsed.valid).toBe(true);
      expect(parsed.errorCount).toBe(0);
    });

    it("fails Xiaohongshu note missing required title and media with exit code 1", async () => {
      const dir = await makeTempDir();
      const res = await invokeCli(["lint", "-", "--platform", "xiaohongshu", "--format", "json"], {
        stdinText: "缺少标题和图片的笔记内容",
        homeDir: dir,
      });

      expect(res.exitCode).toBe(1);
      const parsed = JSON.parse(res.stdout) as {
        valid: boolean;
        issues: Array<{ code: string; severity: string }>;
      };
      expect(parsed.valid).toBe(false);
      expect(parsed.issues.some((i) => i.code === "TITLE_REQUIRED" && i.severity === "error")).toBe(
        true,
      );
      expect(parsed.issues.some((i) => i.code === "MEDIA_REQUIRED" && i.severity === "error")).toBe(
        true,
      );
    });

    it("fails Douyin post exceeding 5 #topics with exit code 1", async () => {
      const dir = await makeTempDir();
      const res = await invokeCli(
        [
          "lint",
          "-",
          "--platform",
          "douyin",
          "--title",
          "抖音测试标题",
          "--media",
          "1",
          "--format",
          "json",
        ],
        {
          stdinText: "测试正文 #标签1 #标签2 #标签3 #标签4 #标签5 #标签6",
          homeDir: dir,
        },
      );

      expect(res.exitCode).toBe(1);
      const parsed = JSON.parse(res.stdout) as {
        issues: Array<{ code: string; severity: string }>;
      };
      expect(parsed.issues.some((i) => i.code === "TOPICS_TOO_MANY")).toBe(true);
    });

    it("passes short X post (exit 0) and fails over-limit X post (exit 1)", async () => {
      const dir = await makeTempDir();
      const passRes = await invokeCli(["lint", "-", "--platform", "twitter", "--format", "json"], {
        stdinText: "Ship local-first GEO audits with https://example.com/geo-guide",
        homeDir: dir,
      });
      expect(passRes.exitCode).toBe(0);

      // 150 CJK chars = 300 weighted chars > 280 limit on X
      const failRes = await invokeCli(["lint", "-", "--platform", "twitter", "--format", "json"], {
        stdinText: "测".repeat(150),
        homeDir: dir,
      });
      expect(failRes.exitCode).toBe(1);
      const parsed = JSON.parse(failRes.stdout) as {
        issues: Array<{ code: string }>;
      };
      expect(parsed.issues.some((i) => i.code === "BODY_TOO_LONG")).toBe(true);
    });
  });

  describe("repurpose command & #11/#15 freepost-json pipe guardrail", () => {
    it("emits strictly valid single-object Freepost JSON to stdout for a single platform", async () => {
      const dir = await makeTempDir();
      const articlePath = path.join(dir, "article.md");
      await fs.writeFile(
        articlePath,
        "# GEO Playbook\n\nStructured content wins AI search.",
        "utf8",
      );

      const mockRepurpose = vi.fn().mockResolvedValue({
        sourceTitle: "GEO Playbook",
        language: "zh",
        drafts: [
          {
            platform: "xiaohongshu",
            title: "2026 GEO 实操要点",
            content: "做好 robots.txt、JSON-LD 与 llms.txt，快速提升 AI 引用率。",
            contentFormat: "plain",
            tags: ["GEO", "AI搜索"],
            lint: lintPlatformPost({
              platform: "xiaohongshu",
              title: "2026 GEO 实操要点",
              content: "做好 robots.txt、JSON-LD 与 llms.txt，快速提升 AI 引用率。",
              mediaCount: 1,
            }),
          },
        ],
      });

      const res = await invokeCli(
        [
          "repurpose",
          articlePath,
          "--platform",
          "xiaohongshu",
          "--format",
          "freepost-json",
          "--account",
          "acc_xhs_01",
          "--media",
          "cm_media_001,cm_media_002",
          "--lang",
          "zh",
        ],
        {
          cwd: () => dir,
          homeDir: dir,
          repurposeArticle: mockRepurpose,
        },
      );

      expect(res.exitCode).toBe(0);
      const payload = JSON.parse(res.stdout) as Record<string, unknown>;
      expect(payload).toEqual({
        platform: "xiaohongshu",
        title: "2026 GEO 实操要点",
        content: "做好 robots.txt、JSON-LD 与 llms.txt，快速提升 AI 引用率。",
        contentFormat: "plain",
        targetAccounts: ["acc_xhs_01"],
        mediaIds: ["cm_media_001", "cm_media_002"],
      });
      expect("idempotencyKey" in payload).toBe(false);
    });

    it("rejects multi-platform --format freepost-json WITHOUT --out-dir with exit code 2 and empty stdout", async () => {
      const dir = await makeTempDir();
      const articlePath = path.join(dir, "article.md");
      await fs.writeFile(articlePath, "# Sample\n\nBody text.", "utf8");

      const res = await invokeCli(
        ["repurpose", articlePath, "--platform", "xiaohongshu,zhihu", "--format", "freepost-json"],
        { cwd: () => dir, homeDir: dir },
      );

      expect(res.exitCode).toBe(2);
      expect(res.stdout).toBe("");
      expect(res.stderr).toContain("--out-dir");
      expect(res.stderr).toContain("single JSON object");
    });

    it("writes separate <platform>.json files and prints cat pipe commands when multi-platform uses --out-dir", async () => {
      const dir = await makeTempDir();
      const articlePath = path.join(dir, "article.md");
      const packsDir = path.join(dir, "packs");
      await fs.writeFile(articlePath, "# Sample\n\nBody text.", "utf8");

      const mockRepurpose = vi.fn().mockResolvedValue({
        sourceTitle: "Sample",
        language: "en",
        drafts: [
          {
            platform: "twitter",
            title: "Should Be Omitted For X",
            content: "Plain concise tweet about OpenGEO Studio.",
            contentFormat: "plain",
            tags: [],
            lint: lintPlatformPost({
              platform: "twitter",
              content: "Plain concise tweet about OpenGEO Studio.",
            }),
          },
          {
            platform: "zhihu",
            title: "OpenGEO Studio 完整指南",
            content: "## 核心架构\n\n本地优先的 GEO 工具链。",
            contentFormat: "markdown",
            tags: ["GEO"],
            lint: lintPlatformPost({
              platform: "zhihu",
              title: "OpenGEO Studio 完整指南",
              content: "## 核心架构\n\n本地优先的 GEO 工具链。",
            }),
          },
        ],
      });

      const res = await invokeCli(
        [
          "repurpose",
          articlePath,
          "--platform",
          "twitter,zhihu",
          "--format",
          "freepost-json",
          "--out-dir",
          packsDir,
        ],
        {
          cwd: () => dir,
          homeDir: dir,
          repurposeArticle: mockRepurpose,
        },
      );

      expect(res.exitCode).toBe(0);
      expect(res.stdout).toBe("");
      expect(res.stderr).toContain("npx freepost draft -");

      const twitterJson = JSON.parse(
        await fs.readFile(path.join(packsDir, "twitter.json"), "utf8"),
      ) as Record<string, unknown>;
      expect(twitterJson.platform).toBe("twitter");
      expect(twitterJson.contentFormat).toBe("plain");
      expect("title" in twitterJson).toBe(false);

      const zhihuJson = JSON.parse(
        await fs.readFile(path.join(packsDir, "zhihu.json"), "utf8"),
      ) as Record<string, unknown>;
      expect(zhihuJson.platform).toBe("zhihu");
      expect(zhihuJson.contentFormat).toBe("markdown");
      expect(zhihuJson.title).toBe("OpenGEO Studio 完整指南");
    });
  });

  describe("card command", () => {
    it("renders a real deterministic PNG via Satori with zero API keys", async () => {
      const dir = await makeTempDir();
      const outPath = path.join(dir, "hero-card.png");

      const res = await invokeCli(
        [
          "card",
          "--headline",
          "OpenGEO Studio 2026 Benchmark",
          "--subline",
          "Deterministic local visual cards with zero image API keys",
          "--badge",
          "GEO Audit",
          "--brand-name",
          "OpenGEO Studio",
          "--ratio",
          "16:9",
          "--template",
          "editorial-hero",
          "--theme",
          "dark",
          "--out",
          outPath,
          "--json",
        ],
        { cwd: () => dir, homeDir: dir },
      );

      expect(res.exitCode).toBe(0);
      expect(res.stderr).toContain("1200x675");

      const bytes = await fs.readFile(outPath);
      expect(bytes.byteLength).toBeGreaterThan(1000);
      // Verify PNG signature 89 50 4E 47 0D 0A 1A 0A
      expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");

      const meta = JSON.parse(res.stdout) as {
        outPath: string;
        width: number;
        height: number;
        ratio: string;
        templateId: string;
        mimeType: string;
      };
      expect(meta.outPath).toBe(outPath);
      expect(meta.width).toBe(1200);
      expect(meta.height).toBe(675);
      expect(meta.ratio).toBe("16:9");
      expect(meta.templateId).toBe("editorial-hero");
      expect(meta.mimeType).toBe("image/png");
    });
  });

  describe("export command", () => {
    it("exports a valid local ZIP bundle offline with rewritten image links, schema.jsonld, and llms.txt", async () => {
      const dir = await makeTempDir();
      const bundleDir = path.join(dir, "bundle");
      const outZip = path.join(dir, "exported.zip");
      await fs.mkdir(path.join(bundleDir, "images"), { recursive: true });
      await fs.writeFile(path.join(bundleDir, "images", "cover.png"), TINY_PNG_BYTES);
      await fs.writeFile(
        path.join(bundleDir, "article.md"),
        "# Local GEO Bundle\n\n![Cover](./images/cover.png)\n\nVerified offline export.",
        "utf8",
      );
      await fs.writeFile(
        path.join(bundleDir, "schema.jsonld"),
        JSON.stringify({ "@context": "https://schema.org", "@type": "Article" }),
        "utf8",
      );
      await fs.writeFile(path.join(bundleDir, "llms.txt"), "# Local GEO Bundle\n", "utf8");

      const res = await invokeCli(["export", bundleDir, "--format", "zip", "--out", outZip], {
        cwd: () => dir,
        homeDir: dir,
      });

      expect(res.exitCode).toBe(0);
      expect(res.stdout).toBe("");
      expect(res.stderr).toContain(outZip);

      const zipBuf = await fs.readFile(outZip);
      const zip = await JSZip.loadAsync(zipBuf);
      expect(zip.file("article.md")).not.toBeNull();
      expect(zip.file("schema.jsonld")).not.toBeNull();
      expect(zip.file("llms.txt")).not.toBeNull();
      expect(zip.file("metadata.json")).not.toBeNull();
      expect(zip.file("assets/cover.png")).not.toBeNull();

      const articleMd = await zip.file("article.md")?.async("string");
      expect(articleMd).toContain("![Cover](./assets/cover.png)");
    });

    it("exits 2 with ONLY restrained UTM hint on stderr and empty stdout when --target freepost lacks FREEPOST_API_KEY", async () => {
      const dir = await makeTempDir();
      const mdPath = path.join(dir, "post.md");
      await fs.writeFile(mdPath, "# Draft\n\nBody content.", "utf8");

      const res = await invokeCli(["export", mdPath, "--target", "freepost"], {
        cwd: () => dir,
        homeDir: dir,
        env: {},
      });

      expect(res.exitCode).toBe(2);
      expect(res.stdout).toBe("");
      expect(res.stderr).toContain("Freepost API key not configured.");
      expect(res.stderr).toContain(
        "https://freepost.io/sign-up?utm_source=open_geo_studio_cli&utm_medium=cli_hint&utm_campaign=open-geo-studio&utm_content=missing_api_key",
      );
      expect(res.stderr).toContain("accounts:read, media:write, posts:write");
      expect(res.stderr).toContain("open-geo-studio export --format zip");
    });

    it("pushes a Draft-Only post via FreepostAdapter when FREEPOST_API_KEY is configured", async () => {
      const dir = await makeTempDir();
      const mdPath = path.join(dir, "zhihu.md");
      await fs.writeFile(mdPath, "# 知乎实战指南\n\n完整的 GEO 技术指南。", "utf8");

      const mockFetch = vi.fn().mockImplementation(async (input: string, init?: RequestInit) => {
        expect(input).toBe("https://freepost.io/api/v1/posts");
        expect(init?.method).toBe("POST");
        const headers = init?.headers as Record<string, string>;
        expect(headers.Authorization).toBe("Bearer fp_test_key_123456");
        expect(headers["Idempotency-Key"]).toMatch(/^open-geo-studio-v1-[a-f0-9]{24}$/);

        return new Response(
          JSON.stringify({
            data: {
              id: "post_draft_01",
              status: "draft",
              platform: "zhihu",
            },
            replayed: false,
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      });

      const res = await invokeCli(
        [
          "export",
          mdPath,
          "--platform",
          "zhihu",
          "--target",
          "freepost",
          "--account",
          "acc_zhihu_01",
        ],
        {
          cwd: () => dir,
          homeDir: dir,
          env: { FREEPOST_API_KEY: "fp_test_key_123456" },
          fetch: mockFetch as unknown as typeof globalThis.fetch,
        },
      );

      expect(res.exitCode).toBe(0);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const parsed = JSON.parse(res.stdout) as { ok: boolean; mode: string; externalId?: string };
      expect(parsed.ok).toBe(true);
      expect(parsed.mode).toBe("draft");
      expect(parsed.externalId).toBe("post_draft_01");
    });
  });

  describe("write, sync-rules, studio & zero-SQLite hygiene", () => {
    it("write --out writes article.md, schema.jsonld, llms.txt, and report.json", async () => {
      const dir = await makeTempDir();
      const outDir = path.join(dir, "out-bundle");
      const mockGenerate = vi.fn().mockResolvedValue({
        title: "GEO Architecture 2026",
        slug: "geo-architecture-2026",
        summary: "Practical GEO engineering overview.",
        language: "en",
        markdown: "# GEO Architecture 2026\n\nDirect answer paragraph.",
        evaluation: {
          overallScore: 88,
          language: "en",
          wordCount: 420,
          characterCount: 2500,
          readingTimeMinutes: 2.1,
          keywordDensity: 1.8,
          dimensions: {
            keywordOptimization: { score: 26, maxScore: 30, feedback: [] },
            contentStructure: { score: 18, maxScore: 20, feedback: [] },
            eeatAuthority: { score: 26, maxScore: 30, feedback: [] },
            geoCitationReadiness: { score: 18, maxScore: 20, feedback: [] },
          },
          checks: {
            hasH1: true,
            h2Count: 3,
            hasTable: true,
            hasFaq: true,
            hasLists: true,
            hasStatsOrCitations: true,
            hasCta: true,
          },
          suggestions: [],
        },
        jsonLd: { "@context": "https://schema.org", "@type": "Article" },
        llmsTxt: "# GEO Architecture 2026\n",
        assets: [],
        createdAt: "2026-12-23T06:00:00.000Z",
      });

      const res = await invokeCli(["write", "GEO Architecture 2026", "--out", outDir], {
        cwd: () => dir,
        homeDir: dir,
        generateGeoArticle: mockGenerate,
      });

      expect(res.exitCode).toBe(0);
      expect(await fs.readFile(path.join(outDir, "article.md"), "utf8")).toContain(
        "# GEO Architecture 2026",
      );
      expect(await fs.readFile(path.join(outDir, "schema.jsonld"), "utf8")).toContain(
        "https://schema.org",
      );
      expect(await fs.readFile(path.join(outDir, "llms.txt"), "utf8")).toContain(
        "# GEO Architecture 2026",
      );
      const report = JSON.parse(await fs.readFile(path.join(outDir, "report.json"), "utf8")) as {
        evaluation: { overallScore: number };
      };
      expect(report.evaluation.overallScore).toBe(88);
    });

    it("sync-rules writes validated dataset into ~/.open-geo-studio/rules/platform-rules-2026.json", async () => {
      const dir = await makeTempDir();
      const updatedDataset = {
        ...DEFAULT_PLATFORM_RULES_DATASET,
        publishedAt: "2026-12-23",
      };
      const mockFetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify(updatedDataset), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );

      const res = await invokeCli(["sync-rules"], {
        homeDir: dir,
        fetch: mockFetch as unknown as typeof globalThis.fetch,
      });

      expect(res.exitCode).toBe(0);
      expect(res.stdout).toBe("");
      expect(res.stderr).toContain("publishedAt:");
      const writtenPath = path.join(dir, ".open-geo-studio", "rules", "platform-rules-2026.json");
      const written = JSON.parse(await fs.readFile(writtenPath, "utf8")) as {
        publishedAt: string;
        platforms: unknown[];
      };
      expect(written.publishedAt).toBe("2026-12-23");
      expect(written.platforms.length).toBeGreaterThanOrEqual(22);
    });

    it("studio invokes startStudioServer with parsed host, port, open, and dataDir options", async () => {
      const dir = await makeTempDir();
      const mockStart = vi.fn().mockResolvedValue({
        url: "http://127.0.0.1:4321",
        host: "127.0.0.1",
        port: 4321,
        csrfToken: "tok_secret_not_printed",
        close: vi.fn().mockResolvedValue(undefined),
      });

      const res = await invokeCli(
        [
          "studio",
          "--port",
          "4321",
          "--host",
          "127.0.0.1",
          "--no-open",
          "--data-dir",
          "./custom-data",
        ],
        {
          cwd: () => dir,
          startStudioServer: mockStart,
        },
      );

      expect(res.exitCode).toBe(0);
      expect(res.stdout).toBe("");
      expect(res.stderr).toContain("http://127.0.0.1:4321");
      expect(res.stderr).not.toContain("tok_secret_not_printed");
      expect(mockStart).toHaveBeenCalledWith({
        host: "127.0.0.1",
        port: 4321,
        open: false,
        dataDir: path.join(dir, "custom-data"),
      });
    });

    it("runs `lint` in a real Node subprocess with zero ExperimentalWarning: SQLite output", async () => {
      const dir = await makeTempDir();
      const tweetPath = path.join(dir, "tweet.txt");
      await fs.writeFile(tweetPath, "Zero-key offline 22-platform linter check.", "utf8");

      const tsxBin = path.resolve(process.cwd(), "node_modules", ".bin", "tsx");
      const cliEntry = path.resolve(process.cwd(), "src", "cli", "index.ts");

      const { stdout, stderr } = await execFileAsync(
        tsxBin,
        [cliEntry, "lint", tweetPath, "--platform", "twitter", "--format", "json"],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            OPEN_GEO_HOME_DIR: path.join(dir, ".open-geo-studio"),
          },
        },
      );

      expect(stderr).not.toContain("ExperimentalWarning");
      expect(stderr).not.toContain("SQLite");
      const parsed = JSON.parse(stdout) as { valid: boolean; platform: string };
      expect(parsed.valid).toBe(true);
      expect(parsed.platform).toBe("twitter");
    });

    it("lint loads runtime platform-rules override from ~/.open-geo-studio/rules/ offline", async () => {
      const dir = await makeTempDir();
      const rulesDir = path.join(dir, ".open-geo-studio", "rules");
      await fs.mkdir(rulesDir, { recursive: true });
      const overridden = {
        ...DEFAULT_PLATFORM_RULES_DATASET,
        platforms: DEFAULT_PLATFORM_RULES_DATASET.platforms.map((rule) =>
          rule.id === "twitter" ? { ...rule, bodyMax: 10 } : rule,
        ),
      };
      await fs.writeFile(
        path.join(rulesDir, "platform-rules-2026.json"),
        JSON.stringify(overridden),
        "utf8",
      );

      const res = await invokeCli(["lint", "-", "--platform", "twitter", "--format", "json"], {
        stdinText: "This tweet is longer than 10 chars",
        homeDir: dir,
      });

      expect(res.exitCode).toBe(1);
      const parsed = JSON.parse(res.stdout) as {
        metrics: { bodyLimit: number };
        issues: Array<{ code: string }>;
      };
      expect(parsed.metrics.bodyLimit).toBe(10);
      expect(parsed.issues.some((i) => i.code === "BODY_TOO_LONG")).toBe(true);
    });

    it("export supports --format markdown and --format freepost-json offline and write exits 2 without LLM key", async () => {
      const dir = await makeTempDir();
      const mdPath = path.join(dir, "post.md");
      await fs.writeFile(mdPath, "# Clean Title\n\nBody text [IMAGE_1]\n", "utf8");

      const mdRes = await invokeCli(["export", mdPath, "--format", "markdown"], {
        cwd: () => dir,
        homeDir: dir,
      });
      expect(mdRes.exitCode).toBe(0);
      expect(mdRes.stdout).toContain("# Clean Title");
      expect(mdRes.stdout).not.toContain("[IMAGE_1]");

      const fpRes = await invokeCli(
        [
          "export",
          mdPath,
          "--platform",
          "reddit",
          "--format",
          "freepost-json",
          "--subreddit",
          "r/SideProject",
        ],
        { cwd: () => dir, homeDir: dir },
      );
      expect(fpRes.exitCode).toBe(0);
      const payload = JSON.parse(fpRes.stdout) as Record<string, unknown>;
      expect(payload).toEqual({
        platform: "reddit",
        title: "Clean Title",
        content: "# Clean Title\n\nBody text",
        contentFormat: "plain",
        targetSettings: { community: "SideProject" },
      });

      const writeMissingKey = await invokeCli(["write", "Test GEO Topic"], {
        cwd: () => dir,
        homeDir: dir,
        env: {},
      });
      expect(writeMissingKey.exitCode).toBe(2);
      expect(writeMissingKey.stdout).toBe("");
      expect(writeMissingKey.stderr).toContain("LLM API key not configured");
    });
  });
});
