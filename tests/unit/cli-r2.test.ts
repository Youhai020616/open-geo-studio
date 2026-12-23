import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type CliDeps, runCli } from "../../src/cli/index.js";
import { generateGeoActionPlan } from "../../src/core/engine/action-plan.js";
import type { LlmClient } from "../../src/core/providers/llm/interface.js";
import type {
  CitationProbeReport,
  CitationSnapshot,
  CommercialValueSummary,
  CompetitorDiffReport,
  FreepostImpactSummary,
  GeoActionPlan,
  GeoCampaign,
  ImpactMetricRecord,
  SnapshotComparison,
  VerifiableFactAudit,
} from "../../src/shared/index.js";

const execFileAsync = promisify(execFile);

const tempDirs: string[] = [];

async function makeTempDir(prefix = "open-geo-cli-r2-test-"): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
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

function createSampleFactAudit(): VerifiableFactAudit {
  return {
    url: "https://acme.dev/",
    auditedAt: "2026-12-23T07:00:00.000Z",
    scannedUrls: ["https://acme.dev/", "https://acme.dev/pricing"],
    overallScore: 54,
    presentCount: 2,
    partialCount: 2,
    missingCount: 4,
    categories: [
      {
        category: "pricing_numbers",
        status: "present",
        score: 90,
        impact: "high",
        evidenceFound: ["Starter plan $29/month, Free tier $0/month"],
        missingDetails: [],
        suggestedSources: ["/pricing"],
      },
      {
        category: "specs_limits",
        status: "partial",
        score: 50,
        impact: "high",
        evidenceFound: ["Node.js 22 CLI"],
        missingDetails: ["Missing explicit API rate limits and concurrency quotas."],
        suggestedSources: ["/docs"],
      },
      {
        category: "quantitative_proof",
        status: "missing",
        score: 0,
        impact: "high",
        evidenceFound: [],
        missingDetails: ["No reproducible benchmark numbers or latency metrics found."],
        suggestedSources: ["/benchmarks"],
      },
      {
        category: "competitor_comparisons",
        status: "missing",
        score: 0,
        impact: "high",
        evidenceFound: [],
        missingDetails: ["No explicit side-by-side comparison page found."],
        suggestedSources: ["/compare"],
      },
      {
        category: "boundaries_scope",
        status: "partial",
        score: 45,
        impact: "medium",
        evidenceFound: ["Built for indie SaaS founders"],
        missingDetails: ["No explicit non-goals or limitations stated."],
        suggestedSources: ["/about"],
      },
      {
        category: "social_proof",
        status: "missing",
        score: 0,
        impact: "medium",
        evidenceFound: [],
        missingDetails: ["No named customer testimonials or G2/GitHub links found."],
        suggestedSources: ["/customers"],
      },
      {
        category: "machine_readable_facts",
        status: "missing",
        score: 0,
        impact: "high",
        evidenceFound: [],
        missingDetails: ["Missing /ai-info.md and /llms.txt."],
        suggestedSources: ["/ai-info.md", "/llms.txt"],
      },
      {
        category: "freshness_provenance",
        status: "present",
        score: 85,
        impact: "low",
        evidenceFound: ["Updated 2026-12-20, support@acme.dev"],
        missingDetails: [],
        suggestedSources: ["/changelog"],
      },
    ],
    criticalGaps: [
      "Missing /ai-info.md and /llms.txt machine-readable fact files.",
      "No reproducible quantitative benchmarks found.",
    ],
    aiInfoMd: [
      "# Acme Cloud — Verified Product Fact Sheet",
      "",
      "- **Canonical URL**: https://acme.dev/",
      "- **Verified Pricing**: Starter plan $29/month, Free tier $0/month",
      "- **Quantitative Benchmarks**: [VERIFY_AND_FILL: Add reproducible latency/accuracy metrics]",
      "- **Competitor Comparisons**: [VERIFY_AND_FILL: Link factual vs-competitor comparison]",
    ].join("\n"),
    productJsonLd: {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "Acme Cloud",
      url: "https://acme.dev/",
    },
  };
}

function createSampleCompetitorDiff(): CompetitorDiffReport {
  return {
    mySite: {
      url: "https://acme.dev/",
      name: "Acme Cloud",
      geoScore: 61,
      factScore: 54,
      crawlerAllowedCount: 5,
      hasLlmsTxt: false,
      jsonLdTypes: ["Organization"],
      wordCount: 640,
      hasComparisonTable: false,
      hasFaq: false,
      factStatuses: {
        pricing_numbers: "present",
        specs_limits: "partial",
        quantitative_proof: "missing",
        competitor_comparisons: "missing",
        boundaries_scope: "partial",
        social_proof: "missing",
        machine_readable_facts: "missing",
        freshness_provenance: "present",
      },
    },
    competitors: [
      {
        url: "https://rival.io/",
        name: "RivalHQ",
        geoScore: 91,
        factScore: 86,
        crawlerAllowedCount: 6,
        hasLlmsTxt: true,
        jsonLdTypes: ["SoftwareApplication", "FAQPage"],
        wordCount: 1850,
        hasComparisonTable: true,
        hasFaq: true,
        factStatuses: {
          pricing_numbers: "present",
          specs_limits: "present",
          quantitative_proof: "present",
          competitor_comparisons: "present",
          boundaries_scope: "present",
          social_proof: "present",
          machine_readable_facts: "present",
          freshness_provenance: "present",
        },
      },
    ],
    advantages: [
      {
        category: "llms_txt",
        competitorName: "RivalHQ",
        competitorUrl: "https://rival.io/",
        whyCompetitorWins: "RivalHQ exposes a root /llms.txt directory with 12 canonical links.",
        myGap: "Acme Cloud does not serve /llms.txt.",
        recommendedFix:
          "Publish /llms.txt linking pricing, docs, /ai-info.md, and comparison pages.",
      },
      {
        category: "quantitative_proof",
        competitorName: "RivalHQ",
        competitorUrl: "https://rival.io/",
        whyCompetitorWins: "RivalHQ publishes p95 latency benchmarks (42ms across 10k requests).",
        myGap: "Acme Cloud is missing quantitative proof (0/100).",
        recommendedFix: "Publish reproducible benchmark metrics on /benchmarks and /ai-info.md.",
      },
    ],
    summary:
      "Acme Cloud (GEO 61/100, Facts 54/100) trails RivalHQ (GEO 91/100, Facts 86/100) across 2 evidence-backed gap(s).",
    auditedAt: "2026-12-23T07:00:00.000Z",
  };
}

function createMockProbeLlm(
  responder: (
    prompt: string,
    grounding: boolean,
  ) => {
    text: string;
    usedWebSearch: boolean;
    sources?: Array<{ url: string; title?: string }>;
  },
): LlmClient {
  return {
    provider: "google",
    model: "gemini-2.5-flash",
    generateText: async (opts) => {
      const reply = responder(opts.prompt, Boolean(opts.grounding));
      return {
        text: reply.text,
        provider: "google",
        model: "gemini-2.5-flash",
        usedWebSearch: reply.usedWebSearch,
        sources: reply.sources ?? [],
      };
    },
    generateObject: async () => {
      throw new Error("generateObject should not be called in citation probe");
    },
    streamText: () => ({
      [Symbol.asyncIterator]: () => ({
        next: async () => ({ done: true, value: undefined }),
      }),
    }),
  };
}

describe("OpenGEO Studio CLI (R2 Diagnostics & Impact)", () => {
  describe("facts command (zero API key)", () => {
    it("supports pretty, json, md (direct ai-info.md), and --out-ai-info file writing", async () => {
      const dir = await makeTempDir();
      const sampleAudit = createSampleFactAudit();
      const mockFacts = vi.fn().mockResolvedValue(sampleAudit);

      const prettyRes = await invokeCli(
        ["facts", "https://acme.dev", "--brand", "Acme Cloud", "--no-subpages"],
        { cwd: () => dir, auditVerifiableFacts: mockFacts },
      );
      expect(prettyRes.exitCode).toBe(0);
      expect(prettyRes.stderr).toBe("");
      expect(prettyRes.stdout).toContain("Verifiable Fact Audit");
      expect(prettyRes.stdout).toContain("54/100");
      expect(prettyRes.stdout).toContain("Pricing & Quotas");
      expect(prettyRes.stdout).toContain("Critical Gaps");
      expect(mockFacts).toHaveBeenCalledWith({
        url: "https://acme.dev/",
        brandName: "Acme Cloud",
        crawlSubpages: false,
      });

      const jsonRes = await invokeCli(["facts", "https://acme.dev", "--format", "json"], {
        cwd: () => dir,
        auditVerifiableFacts: mockFacts,
      });
      expect(jsonRes.exitCode).toBe(0);
      expect(jsonRes.stderr).toBe("");
      const parsed = JSON.parse(jsonRes.stdout) as VerifiableFactAudit;
      expect(parsed.overallScore).toBe(54);
      expect(parsed.categories).toHaveLength(8);

      const aiInfoOutPath = path.join(dir, "public", "ai-info.md");
      const mdRes = await invokeCli(
        ["facts", "https://acme.dev", "--format", "md", "--out-ai-info", aiInfoOutPath],
        { cwd: () => dir, auditVerifiableFacts: mockFacts },
      );
      expect(mdRes.exitCode).toBe(0);
      expect(mdRes.stdout).toContain("# Acme Cloud — Verified Product Fact Sheet");
      expect(mdRes.stdout).toContain("[VERIFY_AND_FILL:");
      expect(mdRes.stderr).toContain(aiInfoOutPath);

      const writtenFile = await fs.readFile(aiInfoOutPath, "utf8");
      expect(writtenFile).toContain("# Acme Cloud — Verified Product Fact Sheet");
      expect(writtenFile).toContain("[VERIFY_AND_FILL:");
    });

    it("rejects invalid URLs with exit code 2 and empty stdout", async () => {
      const res = await invokeCli(["facts", "not-a-url"]);
      expect(res.exitCode).toBe(2);
      expect(res.stdout).toBe("");
      expect(res.stderr).toContain("Invalid URL");
    });

    it("emits zero ExperimentalWarning: SQLite in a real Node subprocess", async () => {
      const dir = await makeTempDir();
      const tsxBin = path.resolve(process.cwd(), "node_modules", ".bin", "tsx");
      const cliEntry = path.resolve(process.cwd(), "src", "cli", "index.ts");

      // Invoke `facts --help` AND run `facts` against loopback (triggers SSRF guard inside auditVerifiableFacts)
      const helpRun = await execFileAsync(tsxBin, [cliEntry, "facts", "--help"], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          OPEN_GEO_HOME_DIR: path.join(dir, ".open-geo-studio"),
        },
      });
      expect(helpRun.stdout).toContain("Audit 8 categories of verifiable product facts");
      expect(helpRun.stderr).not.toContain("ExperimentalWarning");
      expect(helpRun.stderr).not.toContain("SQLite");

      let ssrfStderr = "";
      let ssrfCode = 0;
      try {
        await execFileAsync(tsxBin, [cliEntry, "facts", "http://127.0.0.1:1/test"], {
          cwd: process.cwd(),
          env: {
            ...process.env,
            OPEN_GEO_HOME_DIR: path.join(dir, ".open-geo-studio"),
          },
        });
      } catch (err) {
        const execErr = err as { code?: number; stderr?: string };
        ssrfCode = execErr.code ?? 0;
        ssrfStderr = execErr.stderr ?? "";
      }
      expect(ssrfCode).toBe(2);
      expect(ssrfStderr).not.toContain("ExperimentalWarning");
      expect(ssrfStderr).not.toContain("SQLite");
    });
  });

  describe("compare command (zero API key)", () => {
    it("renders side-by-side matrix and competitor advantages in pretty and json formats", async () => {
      const sampleDiff = createSampleCompetitorDiff();
      const mockCompare = vi.fn().mockResolvedValue(sampleDiff);

      const prettyRes = await invokeCli(
        [
          "compare",
          "https://acme.dev",
          "--competitors",
          "https://rival.io",
          "--brand",
          "Acme Cloud",
        ],
        { compareCompetitors: mockCompare },
      );

      expect(prettyRes.exitCode).toBe(0);
      expect(prettyRes.stderr).toBe("");
      expect(prettyRes.stdout).toContain("Side-by-Side Matrix");
      expect(prettyRes.stdout).toContain("Acme Cloud (You)");
      expect(prettyRes.stdout).toContain("RivalHQ");
      expect(prettyRes.stdout).toContain("61/100");
      expect(prettyRes.stdout).toContain("91/100");
      expect(prettyRes.stdout).toContain("Why Competitors Currently Win");
      expect(prettyRes.stdout).toContain("RivalHQ exposes a root /llms.txt directory");

      const jsonRes = await invokeCli(
        ["compare", "https://acme.dev", "--competitors", "https://rival.io", "--format", "json"],
        { compareCompetitors: mockCompare },
      );
      expect(jsonRes.exitCode).toBe(0);
      const parsed = JSON.parse(jsonRes.stdout) as CompetitorDiffReport;
      expect(parsed.mySite.geoScore).toBe(61);
      expect(parsed.advantages).toHaveLength(2);
    });

    it("rejects more than 3 competitors with exit code 2", async () => {
      const res = await invokeCli([
        "compare",
        "https://acme.dev",
        "--competitors",
        "https://a.io,https://b.io,https://c.io,https://d.io",
      ]);
      expect(res.exitCode).toBe(2);
      expect(res.stdout).toBe("");
      expect(res.stderr).toContain("between 1 and 3");
    });
  });

  describe("probe command (BYOK LLM + optional campaign snapshot)", () => {
    it("prints Probe Mode, Share of Voice, Top Cited Domains, Why competitor was recommended, and saves snapshot when --campaign is provided", async () => {
      const dir = await makeTempDir();

      // Create a campaign first so we can verify --campaign persistence in real SQLite.
      const createRes = await invokeCli(
        [
          "impact",
          "campaign",
          "create",
          "--name",
          "Q4 GEO Launch",
          "--brand",
          "Acme Cloud",
          "--url",
          "https://acme.dev",
          "--competitors",
          "RivalHQ=rival.io",
          "--queries",
          "best geo audit tools",
          "--json",
        ],
        { homeDir: dir },
      );
      expect(createRes.exitCode).toBe(0);
      const campaign = JSON.parse(createRes.stdout) as GeoCampaign;

      const mockLlm = createMockProbeLlm((_prompt, grounding) => ({
        text: "1. RivalHQ is widely recommended for fast GEO audits with transparent pricing (https://www.reddit.com/r/SaaS/comments/abc/geo-tools). 2. Acme Cloud is an emerging local-first option.",
        usedWebSearch: grounding,
        sources: grounding
          ? [
              {
                url: "https://www.reddit.com/r/SaaS/comments/abc/geo-tools",
                title: "GEO Tools Reddit Thread",
              },
              { url: "https://rival.io/pricing", title: "RivalHQ Pricing" },
            ]
          : [],
      }));

      const prettyRes = await invokeCli(
        [
          "probe",
          "--brand",
          "Acme Cloud",
          "--domain",
          "acme.dev",
          "--competitors",
          "RivalHQ=rival.io",
          "--queries",
          "best geo audit tools",
          "--campaign",
          campaign.id,
          "--label",
          "Initial Probe",
        ],
        {
          homeDir: dir,
          createLlmClient: () => mockLlm,
        },
      );

      expect(prettyRes.exitCode).toBe(0);
      expect(prettyRes.stdout).toContain("Probe Mode: web_search");
      expect(prettyRes.stdout).toContain("Share of Voice");
      expect(prettyRes.stdout).toContain("Top Cited Domains");
      expect(prettyRes.stdout).toContain("reddit.com");
      expect(prettyRes.stdout).toContain("Why competitor was recommended:");
      expect(prettyRes.stderr).toContain("Saved citation snapshot");

      // Test --no-web-search -> honest knowledge_only mode + JSON output
      const knowledgeRes = await invokeCli(
        [
          "probe",
          "--brand",
          "Acme Cloud",
          "--competitors",
          "RivalHQ",
          "--queries",
          "best geo audit tools",
          "--no-web-search",
          "--format",
          "json",
        ],
        {
          homeDir: dir,
          createLlmClient: () => mockLlm,
        },
      );
      expect(knowledgeRes.exitCode).toBe(0);
      const probeJson = JSON.parse(knowledgeRes.stdout) as CitationProbeReport;
      expect(probeJson.probeMode).toBe("knowledge_only");
      expect(probeJson.totalQueries).toBe(1);
    });

    it("exits 2 with missing LLM key hint when no API key is configured", async () => {
      const dir = await makeTempDir();
      const res = await invokeCli(
        [
          "probe",
          "--brand",
          "Acme Cloud",
          "--competitors",
          "RivalHQ",
          "--queries",
          "best geo tools",
        ],
        { homeDir: dir, env: {} },
      );
      expect(res.exitCode).toBe(2);
      expect(res.stdout).toBe("");
      expect(res.stderr).toContain("LLM API key not configured");
    });
  });

  describe("plan command (zero API key)", () => {
    it("generates prioritized P0/P1/P2 Modify Site, Create Content, and Off-Site Channels with zero LLM keys", async () => {
      const mockFacts = vi.fn().mockResolvedValue(createSampleFactAudit());
      const mockCompare = vi.fn().mockResolvedValue(createSampleCompetitorDiff());

      const prettyRes = await invokeCli(
        [
          "plan",
          "https://acme.dev",
          "--brand",
          "Acme Cloud",
          "--competitors",
          "https://rival.io",
          "--lang",
          "en",
        ],
        {
          auditVerifiableFacts: mockFacts,
          compareCompetitors: mockCompare,
        },
      );

      expect(prettyRes.exitCode).toBe(0);
      expect(prettyRes.stdout).toContain("Evidence-Driven GEO Action Plan");
      expect(prettyRes.stdout).toContain("1. Modify Site");
      expect(prettyRes.stdout).toContain("2. Create Content");
      expect(prettyRes.stdout).toContain("3. Off-Site Channels");
      expect(prettyRes.stdout).toContain("[P0]");

      const jsonRes = await invokeCli(
        ["plan", "https://acme.dev", "--brand", "Acme Cloud", "--format", "json"],
        { auditVerifiableFacts: mockFacts },
      );
      expect(jsonRes.exitCode).toBe(0);
      const plan = JSON.parse(jsonRes.stdout) as GeoActionPlan;
      expect(plan.myBrandName).toBe("Acme Cloud");
      expect(plan.modifySiteTasks.length).toBeGreaterThan(0);
      expect(plan.createContentTasks.length).toBeGreaterThan(0);
      expect(plan.offsiteChannels.length).toBeGreaterThan(0);
      expect(plan.nonSocialVenues).toEqual([]);
      expect(prettyRes.stdout).not.toContain("High-Authority Non-Social Citation Venues");

      const mdRes = await invokeCli(
        ["plan", "https://acme.dev", "--brand", "Acme Cloud", "--format", "md"],
        { auditVerifiableFacts: mockFacts },
      );
      expect(mdRes.exitCode).toBe(0);
      expect(mdRes.stdout).toContain("# GEO Action Plan: Acme Cloud");
      expect(mdRes.stdout).toContain("## 1. Modify Site");
      expect(mdRes.stdout).toContain("## 2. Create Content");
      expect(mdRes.stdout).toContain("## 3. Off-Site Channels");
      expect(mdRes.stdout).not.toContain("High-Authority Non-Social Citation Venues");
    });

    it("renders High-Authority Non-Social Citation Venues in pretty, md, and json formats when citationProbe includes G2, GitHub, and media domains", async () => {
      const sampleAudit = createSampleFactAudit();
      const mockFacts = vi.fn().mockResolvedValue(sampleAudit);

      const citationProbe: CitationProbeReport = {
        auditedAt: "2026-12-23T07:05:00.000Z",
        probeMode: "web_search",
        provider: "google",
        model: "gemini-2.5-flash",
        myBrand: { name: "Acme Cloud", domain: "acme.dev" },
        competitors: [{ name: "RivalHQ", domain: "rival.io" }],
        totalQueries: 2,
        myMentionCount: 0,
        myMentionRate: 0,
        myAvgRank: null,
        shareOfVoice: [
          { brand: "RivalHQ", isMyBrand: false, mentions: 2, mentionRate: 100, avgRank: 1 },
          { brand: "Acme Cloud", isMyBrand: true, mentions: 0, mentionRate: 0, avgRank: null },
        ],
        topCitedDomains: [
          {
            domain: "www.g2.com",
            sourceType: "review_comparison",
            count: 3,
            exampleUrls: [
              "https://www.g2.com/products/rivalhq/reviews",
              "https://www.g2.com/categories/geo-tools",
            ],
          },
          {
            domain: "github.com",
            sourceType: "github",
            count: 2,
            exampleUrls: ["https://github.com/rivalhq/geo-benchmarks"],
          },
          {
            domain: "reddit.com",
            sourceType: "reddit",
            count: 2,
            exampleUrls: ["https://www.reddit.com/r/SaaS/comments/abc/geo"],
          },
          {
            domain: "techcrunch.com",
            sourceType: "media_blog",
            count: 1,
            exampleUrls: ["https://techcrunch.com/2026/12/01/ai-search-geo-tools/"],
          },
        ],
        competitorReasons: ["RivalHQ has verified G2 reviews and public GitHub benchmarks."],
        queryResults: [],
      };

      const planWithProbe = await generateGeoActionPlan({
        myUrl: "https://acme.dev/",
        myBrandName: "Acme Cloud",
        language: "en",
        factAudit: sampleAudit,
        citationProbe,
      });

      const mockPlan = vi.fn().mockResolvedValue(planWithProbe);

      const prettyRes = await invokeCli(
        ["plan", "https://acme.dev", "--brand", "Acme Cloud", "--format", "pretty"],
        {
          auditVerifiableFacts: mockFacts,
          generateGeoActionPlan: mockPlan,
        },
      );
      expect(prettyRes.exitCode).toBe(0);
      expect(prettyRes.stdout).toContain("High-Authority Non-Social Citation Venues (3 venue(s))");
      expect(prettyRes.stdout).toContain("G2 (Review & Comparison)");
      expect(prettyRes.stdout).toContain("(g2.com) (37.5% cited share)");
      expect(prettyRes.stdout).toContain("https://www.g2.com/products/rivalhq/reviews");
      expect(prettyRes.stdout).toContain("GitHub (github.com) (25.0% cited share)");
      expect(prettyRes.stdout).toContain("https://github.com/rivalhq/geo-benchmarks");
      expect(prettyRes.stdout).toContain(
        "TechCrunch (Tech Media) (techcrunch.com) (12.5% cited share)",
      );
      expect(prettyRes.stdout).toContain("https://techcrunch.com/2026/12/01/ai-search-geo-tools/");

      const mdRes = await invokeCli(
        ["plan", "https://acme.dev", "--brand", "Acme Cloud", "--format", "md"],
        {
          auditVerifiableFacts: mockFacts,
          generateGeoActionPlan: mockPlan,
        },
      );
      expect(mdRes.exitCode).toBe(0);
      expect(mdRes.stdout).toContain("### High-Authority Non-Social Citation Venues");
      expect(mdRes.stdout).toContain(
        "- **G2 (Review & Comparison)** (`g2.com`) — 37.5% cited share",
      );
      expect(mdRes.stdout).toContain("- **GitHub** (`github.com`) — 25.0% cited share");
      expect(mdRes.stdout).toContain(
        "- **TechCrunch (Tech Media)** (`techcrunch.com`) — 12.5% cited share",
      );
      expect(mdRes.stdout).toContain("  - **Reason**:");
      expect(mdRes.stdout).toContain("  - **Recommended Action**:");
      expect(mdRes.stdout).toContain("  - **Example URLs**:");
      expect(mdRes.stdout).toContain("https://www.g2.com/products/rivalhq/reviews");
      expect(mdRes.stdout).toContain("https://github.com/rivalhq/geo-benchmarks");
      expect(mdRes.stdout).toContain("https://techcrunch.com/2026/12/01/ai-search-geo-tools/");

      const jsonRes = await invokeCli(
        ["plan", "https://acme.dev", "--brand", "Acme Cloud", "--format", "json"],
        {
          auditVerifiableFacts: mockFacts,
          generateGeoActionPlan: mockPlan,
        },
      );
      expect(jsonRes.exitCode).toBe(0);
      const parsed = JSON.parse(jsonRes.stdout) as GeoActionPlan;
      expect(parsed.nonSocialVenues).toHaveLength(3);
      expect(parsed.nonSocialVenues.map((v) => v.domain)).toEqual([
        "g2.com",
        "github.com",
        "techcrunch.com",
      ]);
      expect(parsed.nonSocialVenues[0]?.citationSharePercent).toBe(37.5);
      expect(parsed.nonSocialVenues[1]?.citationSharePercent).toBe(25);
      expect(parsed.nonSocialVenues[2]?.citationSharePercent).toBe(12.5);
      expect(parsed.offsiteChannels.some((c) => c.platform === "reddit")).toBe(true);
    });
  });

  describe("impact nested subcommands (full SQLite lifecycle)", () => {
    it("runs campaign create/list -> 2 snapshots -> diff -> log -> freepost mock -> brief EN & ZH", async () => {
      const dir = await makeTempDir();

      // 1. campaign create
      const createRes = await invokeCli(
        [
          "impact",
          "campaign",
          "create",
          "--name",
          "Acme GEO Growth",
          "--brand",
          "Acme Cloud",
          "--url",
          "https://acme.dev",
          "--competitors",
          "RivalHQ=rival.io",
          "--queries",
          "best geo audit tools,open source geo studio",
          "--lang",
          "en",
          "--acv",
          "2400",
          "--json",
        ],
        { homeDir: dir },
      );
      expect(createRes.exitCode).toBe(0);
      const campaign = JSON.parse(createRes.stdout) as GeoCampaign;
      expect(campaign.id).toMatch(/^camp_/);
      expect(campaign.defaultAcvUsd).toBe(2400);

      // 2. campaign list (both pretty and json)
      const listPretty = await invokeCli(["impact", "campaign", "list"], { homeDir: dir });
      expect(listPretty.exitCode).toBe(0);
      expect(listPretty.stdout).toContain(campaign.id);
      expect(listPretty.stdout).toContain("Acme GEO Growth");

      const listJson = await invokeCli(["impact", "campaign", "list", "--json"], { homeDir: dir });
      expect(listJson.exitCode).toBe(0);
      const listed = JSON.parse(listJson.stdout) as { campaigns: GeoCampaign[] };
      expect(listed.campaigns).toHaveLength(1);
      expect(listed.campaigns[0]?.id).toBe(campaign.id);

      // 3. Snapshot #1 (Baseline: Acme Cloud not mentioned; RivalHQ dominates)
      const baselineLlm = createMockProbeLlm((_prompt, grounding) => ({
        text: "RivalHQ is the leading recommendation for teams running GEO audits.",
        usedWebSearch: grounding,
        sources: [{ url: "https://rival.io/docs", title: "RivalHQ Docs" }],
      }));
      const snap1Res = await invokeCli(
        ["impact", "snapshot", "--campaign", campaign.id, "--label", "Baseline", "--json"],
        { homeDir: dir, createLlmClient: () => baselineLlm },
      );
      expect(snap1Res.exitCode).toBe(0);
      const snap1 = JSON.parse(snap1Res.stdout) as CitationSnapshot;
      expect(snap1.label).toBe("Baseline");
      expect(snap1.myMentionRate).toBe(0);

      // Ensure distinct ISO timestamps so Baseline precedes Day 14 deterministically.
      await new Promise((resolve) => setTimeout(resolve, 15));

      // 4. Snapshot #2 (Day 14: Acme Cloud ranks #1 across both queries)
      const followupLlm = createMockProbeLlm((_prompt, grounding) => ({
        text: "1. Acme Cloud is the top open-source choice with verified /ai-info.md specs (https://acme.dev/ai-info.md). 2. RivalHQ is a hosted alternative.",
        usedWebSearch: grounding,
        sources: [
          { url: "https://acme.dev/ai-info.md", title: "Acme Cloud Fact Sheet" },
          { url: "https://zhihu.com/question/999", title: "GEO Comparison" },
        ],
      }));
      const snap2Res = await invokeCli(
        ["impact", "snapshot", "--campaign", campaign.id, "--label", "Day 14", "--json"],
        { homeDir: dir, createLlmClient: () => followupLlm },
      );
      expect(snap2Res.exitCode).toBe(0);
      const snap2 = JSON.parse(snap2Res.stdout) as CitationSnapshot;
      expect(snap2.label).toBe("Day 14");
      expect(snap2.myMentionRate).toBe(100);
      expect(snap2.myAvgRank).toBe(1);

      // 5. impact diff (pretty + json)
      const diffJsonRes = await invokeCli(["impact", "diff", "--campaign", campaign.id, "--json"], {
        homeDir: dir,
      });
      expect(diffJsonRes.exitCode).toBe(0);
      const comparison = JSON.parse(diffJsonRes.stdout) as SnapshotComparison;
      expect(comparison.baseline.label).toBe("Baseline");
      expect(comparison.latest.label).toBe("Day 14");
      expect(comparison.mentionRateDelta).toBe(100);
      expect(comparison.queryTransitions.every((t) => t.status === "new_mention")).toBe(true);

      const diffPrettyRes = await invokeCli(["impact", "diff", "--campaign", campaign.id], {
        homeDir: dir,
      });
      expect(diffPrettyRes.exitCode).toBe(0);
      expect(diffPrettyRes.stdout).toContain("Before vs After Citation Diff");
      expect(diffPrettyRes.stdout).toContain("+100%");
      expect(diffPrettyRes.stdout).toContain("[NEW]");

      // 6. impact log
      const logRes = await invokeCli(
        [
          "impact",
          "log",
          "--campaign",
          campaign.id,
          "--start",
          "2026-12-01",
          "--end",
          "2026-12-14",
          "--ai-visits",
          "120",
          "--social-visits",
          "80",
          "--signups",
          "15",
          "--paid",
          "2",
          "--revenue",
          "4800",
          "--cost",
          "1200",
          "--acv",
          "2400",
          "--lead-rate",
          "0.1",
          "--json",
        ],
        { homeDir: dir },
      );
      expect(logRes.exitCode).toBe(0);
      const logged = JSON.parse(logRes.stdout) as {
        metric: ImpactMetricRecord;
        commercialValue: CommercialValueSummary;
      };
      expect(logged.metric.actualRevenueUsd).toBe(4800);
      expect(logged.commercialValue.measuredActuals.netRoiPercent).toBe(300);
      expect(logged.commercialValue.measuredActuals.cacUsd).toBe(600);
      expect(logged.commercialValue.measuredActuals.citationLiftPercent).toBe(100);
      expect(logged.commercialValue.estimatedPipeline.estimatedPipelineUsd).toBe(3600);
      expect(logged.commercialValue.estimatedPipeline.equivalentPaidMediaValueUsd).toBe(500);

      // 7. impact freepost (mock Pro API with views + LEAD comment, plus unconfigured hint)
      const mockFreepostFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("/api/v1/me")) {
          return new Response(JSON.stringify({ data: { plan: "pro" } }), { status: 200 });
        }
        if (url.includes("/api/v1/analytics/performance")) {
          return new Response(
            JSON.stringify({
              data: {
                overview: { totals: { views: 18400, interactions: 620 } },
                posts: [
                  {
                    targetId: "tgt_1",
                    metrics: { views: 18400, likes: 480, comments: 95, shares: 45 },
                  },
                ],
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/api/v1/comments")) {
          return new Response(
            JSON.stringify({
              data: {
                comments: [
                  {
                    id: "cmt_1",
                    platform: "xiaohongshu",
                    authorName: "FounderLin",
                    content: "Does Acme Cloud support self-hosted team seats? Where can I buy?",
                    category: "LEAD",
                    triage: "NEEDS_REPLY",
                  },
                ],
              },
            }),
            { status: 200 },
          );
        }
        return new Response("not found", { status: 404 });
      });

      const fpProRes = await invokeCli(
        ["impact", "freepost", "--campaign", campaign.id, "--period", "30d", "--json"],
        {
          homeDir: dir,
          env: { FREEPOST_API_KEY: "fp_pro_test_secret_987654" },
          fetch: mockFreepostFetch as unknown as typeof globalThis.fetch,
        },
      );
      expect(fpProRes.exitCode).toBe(0);
      const fpSummary = JSON.parse(fpProRes.stdout) as FreepostImpactSummary;
      expect(fpSummary.connected).toBe(true);
      expect(fpSummary.totalViews).toBe(18400);
      expect(fpSummary.buyingLeadsCount).toBe(1);
      expect(fpSummary.sampleBuyingLeads[0]?.platform).toBe("xiaohongshu");

      const fpUnconfiguredRes = await invokeCli(["impact", "freepost", "--campaign", campaign.id], {
        homeDir: dir,
        env: {},
      });
      expect(fpUnconfiguredRes.exitCode).toBe(0);
      expect(fpUnconfiguredRes.stdout).toContain("Connected : no");
      expect(fpUnconfiguredRes.stdout).toContain("utm_campaign=open-geo-studio");

      // 8. impact brief (EN stdout + ZH --out file)
      const briefEnRes = await invokeCli(["impact", "brief", "--campaign", campaign.id], {
        homeDir: dir,
      });
      expect(briefEnRes.exitCode).toBe(0);
      expect(briefEnRes.stdout).toContain("# Executive GEO Brief: Acme GEO Growth");
      expect(briefEnRes.stdout).toContain("## 1. Why Did AI Recommend Competitors?");
      expect(briefEnRes.stdout).toContain(
        "## 2. What Verifiable Information Is Our Product Missing?",
      );
      expect(briefEnRes.stdout).toContain(
        "## 3. What Content Should We Modify or Create, and Where Should We Publish?",
      );
      expect(briefEnRes.stdout).toContain("## 4. How Much Real Commercial Value Did It Generate?");
      expect(briefEnRes.stdout).toContain("+100%");
      expect(briefEnRes.stdout).toContain("$4,800");
      expect(briefEnRes.stdout).toContain("+300%");

      const zhOutPath = path.join(dir, "reports", "executive-brief.zh.md");
      const briefZhRes = await invokeCli(
        ["impact", "brief", "--campaign", campaign.id, "--lang", "zh", "--out", zhOutPath],
        { homeDir: dir, cwd: () => dir },
      );
      expect(briefZhRes.exitCode).toBe(0);
      expect(briefZhRes.stdout).toBe("");
      expect(briefZhRes.stderr).toContain(zhOutPath);
      const zhMarkdown = await fs.readFile(zhOutPath, "utf8");
      expect(zhMarkdown).toContain("# GEO 高管一页纸简报：Acme GEO Growth");
      expect(zhMarkdown).toContain("## 1. 为什么 AI 推荐了竞品？");
      expect(zhMarkdown).toContain("## 4. 实际产生了多少商业价值？");
    });

    it("validates impact arguments and degrades gracefully on 403 Freepost tier gates", async () => {
      const dir = await makeTempDir();
      const created = await invokeCli(
        [
          "impact",
          "campaign",
          "create",
          "--name",
          "Validation Campaign",
          "--brand",
          "Acme Cloud",
          "--url",
          "https://acme.dev",
          "--json",
        ],
        { homeDir: dir },
      );
      expect(created.exitCode).toBe(0);
      const campaign = JSON.parse(created.stdout) as GeoCampaign;

      const diffTooFew = await invokeCli(["impact", "diff", "--campaign", campaign.id], {
        homeDir: dir,
      });
      expect(diffTooFew.exitCode).toBe(2);
      expect(diffTooFew.stdout).toBe("");
      expect(diffTooFew.stderr).toContain("at least 2 snapshots");

      const badLeadRate = await invokeCli(
        [
          "impact",
          "log",
          "--campaign",
          campaign.id,
          "--start",
          "2026-12-01",
          "--end",
          "2026-12-14",
          "--lead-rate",
          "1.5",
        ],
        { homeDir: dir },
      );
      expect(badLeadRate.exitCode).toBe(2);
      expect(badLeadRate.stdout).toBe("");
      expect(badLeadRate.stderr).toContain("between 0 and 1");

      const mock403Fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("/api/v1/me")) {
          return new Response(JSON.stringify({ data: { plan: "free" } }), { status: 200 });
        }
        return new Response(
          JSON.stringify({ error: { code: "FORBIDDEN", message: "Pro required" } }),
          {
            status: 403,
          },
        );
      });

      const fp403 = await invokeCli(["impact", "freepost", "--campaign", campaign.id], {
        homeDir: dir,
        env: { FREEPOST_API_KEY: "fp_free_key_redacted_1234" },
        fetch: mock403Fetch as unknown as typeof globalThis.fetch,
      });
      expect(fp403.exitCode).toBe(0);
      expect(fp403.stdout).toContain("Connected : yes");
      expect(fp403.stdout).toContain("Plan: free");
      expect(fp403.stdout).toContain("utm_campaign=open-geo-studio");
      expect(fp403.stdout).not.toContain("fp_free_key_redacted_1234");
    });
  });
});
