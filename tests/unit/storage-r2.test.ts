import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  Base64PayloadRejectedError,
  LATEST_SCHEMA_VERSION,
  openSqliteStorage,
  SqliteStorage,
} from "../../src/core/storage/index.js";
import {
  ActionPlanRequestSchema,
  CITATION_SOURCE_TYPES,
  type CitationProbeReport,
  CitationProbeReportSchema,
  CitationProbeRequestSchema,
  CitationSnapshotSchema,
  CommercialValueSummarySchema,
  CompetitorDiffReportSchema,
  CompetitorDiffRequestSchema,
  ExecutiveBriefSchema,
  FreepostImpactSummarySchema,
  GeoActionPlanSchema,
  GeoCampaignCreateInputSchema,
  HISTORY_TYPES,
  ImpactMetricInputSchema,
  SnapshotComparisonSchema,
  VERIFIABLE_FACT_CATEGORIES,
  VerifiableFactAuditRequestSchema,
  VerifiableFactAuditSchema,
} from "../../src/shared/index.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix = "open-geo-studio-r2-test-"): Promise<string> {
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

function makeSampleProbeReport(overrides?: Partial<CitationProbeReport>): CitationProbeReport {
  return {
    auditedAt: "2026-12-23T06:00:00.000Z",
    probeMode: "web_search",
    provider: "openai",
    model: "gpt-4.1-mini",
    myBrand: { name: "OpenGEO Studio", domain: "opengeo.example" },
    competitors: [{ name: "RivalGEO", domain: "rivalgeo.example" }],
    totalQueries: 2,
    myMentionCount: 1,
    myMentionRate: 50,
    myAvgRank: 2,
    shareOfVoice: [
      { brand: "RivalGEO", isMyBrand: false, mentions: 2, mentionRate: 100, avgRank: 1 },
      { brand: "OpenGEO Studio", isMyBrand: true, mentions: 1, mentionRate: 50, avgRank: 2 },
    ],
    topCitedDomains: [
      {
        domain: "rivalgeo.example",
        sourceType: "official_competitor",
        count: 2,
        exampleUrls: ["https://rivalgeo.example/pricing"],
      },
      {
        domain: "zhihu.com",
        sourceType: "zhihu",
        count: 1,
        exampleUrls: ["https://www.zhihu.com/question/123456"],
      },
    ],
    competitorReasons: ["RivalGEO publishes transparent pricing tiers and benchmark tables."],
    queryResults: [
      {
        query: "best open source GEO tool",
        probeMode: "web_search",
        answerExcerpt: "1. RivalGEO 2. OpenGEO Studio",
        myBrandMentioned: true,
        myBrandRank: 2,
        mentions: [
          {
            brand: "RivalGEO",
            isMyBrand: false,
            mentioned: true,
            rank: 1,
            sentiment: "positive",
            snippet: "RivalGEO leads with verifiable pricing.",
          },
          {
            brand: "OpenGEO Studio",
            isMyBrand: true,
            mentioned: true,
            rank: 2,
            sentiment: "positive",
            snippet: "OpenGEO Studio is local-first.",
          },
        ],
        citedSources: [
          {
            url: "https://rivalgeo.example/pricing",
            domain: "rivalgeo.example",
            title: "RivalGEO Pricing",
            sourceType: "official_competitor",
            mentionsBrand: "RivalGEO",
          },
          {
            url: "https://www.zhihu.com/question/123456",
            domain: "zhihu.com",
            title: "GEO Tools Comparison",
            sourceType: "zhihu",
          },
        ],
        winnerBrand: "RivalGEO",
        whyCompetitorRecommended: "Clear pricing and public benchmark specs.",
      },
      {
        query: "AI search optimization pricing comparison",
        probeMode: "web_search",
        answerExcerpt: "1. RivalGEO offers plans starting at $29/mo.",
        myBrandMentioned: false,
        myBrandRank: null,
        mentions: [
          {
            brand: "RivalGEO",
            isMyBrand: false,
            mentioned: true,
            rank: 1,
            sentiment: "positive",
          },
          {
            brand: "OpenGEO Studio",
            isMyBrand: true,
            mentioned: false,
            rank: null,
            sentiment: "unmentioned",
          },
        ],
        citedSources: [
          {
            // Intentionally duplicate URL to verify deduplication in countCitedUrls
            url: "https://rivalgeo.example/pricing",
            domain: "rivalgeo.example",
            sourceType: "official_competitor",
            mentionsBrand: "RivalGEO",
          },
        ],
        winnerBrand: "RivalGEO",
        whyCompetitorRecommended: "OpenGEO Studio lacks a public pricing comparison table.",
      },
    ],
    ...overrides,
  };
}

describe("SqliteStorage Migration v1 -> v2 upgrade", () => {
  it("preserves existing v1 history_items and publish_logs while enabling new R2 history types and tables", async () => {
    const dir = await makeTempDir();
    const dbPath = path.join(dir, "legacy-v1.db");

    // Seed an authentic Migration v1 database directly via node:sqlite.
    const rawDb = new DatabaseSync(dbPath, { enableForeignKeyConstraints: true });
    try {
      rawDb.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE schema_migrations (
          version INTEGER PRIMARY KEY,
          applied_at TEXT NOT NULL
        );
        CREATE TABLE brand_profiles (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          url TEXT,
          dna_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE assets (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          disk_path TEXT NOT NULL,
          mime_type TEXT NOT NULL CHECK(mime_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
          size_bytes INTEGER NOT NULL CHECK(size_bytes >= 0),
          width INTEGER,
          height INTEGER,
          sha256 TEXT NOT NULL,
          tags_json TEXT NOT NULL DEFAULT '[]',
          source TEXT NOT NULL DEFAULT 'upload' CHECK(source IN ('upload', 'article_ai', 'card_satori', 'card_ai')),
          created_at TEXT NOT NULL
        );
        CREATE TABLE history_items (
          id TEXT PRIMARY KEY,
          type TEXT NOT NULL CHECK(type IN ('geo_audit', 'article', 'repurpose', 'visual_card')),
          title TEXT NOT NULL,
          summary TEXT,
          score INTEGER CHECK(score IS NULL OR (score >= 0 AND score <= 100)),
          platform TEXT,
          brand_profile_id TEXT REFERENCES brand_profiles(id) ON DELETE SET NULL,
          payload_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE publish_logs (
          id TEXT PRIMARY KEY,
          history_item_id TEXT REFERENCES history_items(id) ON DELETE CASCADE,
          adapter_id TEXT NOT NULL,
          platform TEXT,
          target_account_id TEXT,
          idempotency_key TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL CHECK(status IN ('validated', 'draft_saved', 'exported', 'failed')),
          replayed INTEGER NOT NULL DEFAULT 0 CHECK(replayed IN (0, 1)),
          external_id TEXT,
          external_url TEXT,
          error_code TEXT,
          error_message TEXT,
          created_at TEXT NOT NULL
        );
        CREATE TABLE publisher_media_cache (
          adapter_id TEXT NOT NULL,
          fingerprint TEXT NOT NULL,
          external_media_id TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (adapter_id, fingerprint)
        );

        INSERT INTO schema_migrations (version, applied_at)
        VALUES (1, '2026-12-20T00:00:00.000Z');

        INSERT INTO brand_profiles (id, name, url, dna_json, created_at, updated_at)
        VALUES (
          'brand_default',
          'Legacy Brand',
          'https://legacy.example',
          '{"name":"Legacy Brand","product":"Legacy","advantages":[],"audience":"","voice":"","keywords":[]}',
          '2026-12-20T00:00:00.000Z',
          '2026-12-20T00:00:00.000Z'
        );

        INSERT INTO history_items (id, type, title, summary, score, platform, brand_profile_id, payload_json, created_at)
        VALUES (
          'hist_v1_audit',
          'geo_audit',
          'Legacy GEO Audit',
          'Score 78/100',
          78,
          NULL,
          'brand_default',
          '{"score":78}',
          '2026-12-20T01:00:00.000Z'
        );

        INSERT INTO publish_logs (id, history_item_id, adapter_id, platform, idempotency_key, status, replayed, created_at)
        VALUES (
          'pub_v1_log',
          'hist_v1_audit',
          'freepost',
          'zhihu',
          'idem-v1-1',
          'draft_saved',
          0,
          '2026-12-20T02:00:00.000Z'
        );
      `);
    } finally {
      rawDb.close();
    }

    // Open with SqliteStorage — should automatically upgrade v1 -> v2.
    const storage = await SqliteStorage.open({ dbPath });
    try {
      expect(LATEST_SCHEMA_VERSION).toBe(2);
      expect(storage.getAppliedMigrations().map((m) => m.version)).toEqual([1, 2]);
      expect(storage.getPragma("foreign_keys")).toBe(1);
      expect(storage.runMigrations()).toEqual([]);

      // Existing v1 history item and its linked publish_log MUST remain intact.
      const legacyHistory = storage.getHistoryDetail("hist_v1_audit");
      expect(legacyHistory?.title).toBe("Legacy GEO Audit");
      expect(legacyHistory?.brandProfileId).toBe("brand_default");
      expect(legacyHistory?.payload).toEqual({ score: 78 });

      const legacyLogs = storage.listPublishLogs("hist_v1_audit");
      expect(legacyLogs).toHaveLength(1);
      expect(legacyLogs[0]?.id).toBe("pub_v1_log");

      // New Round 2 history types MUST all be accepted by the upgraded CHECK constraint.
      for (const r2Type of [
        "competitor_gap",
        "fact_audit",
        "action_plan",
        "impact_snapshot",
      ] as const) {
        const created = storage.createHistoryItem({
          type: r2Type,
          title: `R2 ${r2Type}`,
          summary: `Summary for ${r2Type}`,
          score: 85,
          brandProfileId: "brand_default",
          payload: { kind: r2Type },
        });
        expect(created.type).toBe(r2Type);
        expect(storage.getHistoryDetail(created.id)?.type).toBe(r2Type);
      }

      const filteredFactAudits = storage.listHistorySummaries({ type: "fact_audit" });
      expect(filteredFactAudits.items).toHaveLength(1);
      expect(filteredFactAudits.items[0]?.type).toBe("fact_audit");

      // FK ON DELETE CASCADE from history_items -> publish_logs must still work after recreation.
      expect(storage.deleteHistoryItem("hist_v1_audit")).toBe(true);
      expect(storage.listPublishLogs("hist_v1_audit")).toEqual([]);
    } finally {
      storage.close();
    }

    // Reopen to confirm idempotency across restarts.
    const reopened = await SqliteStorage.open({ dbPath });
    try {
      expect(reopened.getAppliedMigrations().map((m) => m.version)).toEqual([1, 2]);
      expect(reopened.runMigrations()).toEqual([]);
      expect(reopened.listHistorySummaries().total).toBe(4);
    } finally {
      reopened.close();
    }
  });
});

describe("SqliteStorage Round 2 repositories (Campaigns, Snapshots, Impact Metrics)", () => {
  it("supports full campaign CRUD, partial updates, and cascade deletion of snapshots & metrics", async () => {
    const storage = await openSqliteStorage({ dbPath: ":memory:" });
    try {
      expect(storage.listCampaigns()).toEqual([]);

      const camp1 = storage.createCampaign({
        id: "camp_alpha",
        name: "Q1 AI Visibility Push",
        myBrandName: "OpenGEO Studio",
        myUrl: "https://opengeo.example",
        competitors: [{ name: "RivalGEO", domain: "rivalgeo.example" }],
        trackedQueries: ["best open source GEO tool", "AI search optimization pricing"],
        language: "en",
        defaultAcvUsd: 1200,
      });

      expect(camp1.id).toBe("camp_alpha");
      expect(camp1.defaultAcvUsd).toBe(1200);
      expect(camp1.competitors).toEqual([{ name: "RivalGEO", domain: "rivalgeo.example" }]);

      const camp2 = storage.createCampaign({
        name: "ZH Market Launch",
        myBrandName: "OpenGEO 中文版",
        myUrl: "https://cn.opengeo.example",
        language: "zh",
      });
      expect(camp2.competitors).toEqual([]);
      expect(camp2.trackedQueries).toEqual([]);
      expect(camp2.defaultAcvUsd).toBeNull();

      const updated = storage.updateCampaign(camp1.id, {
        name: "Q1 AI Visibility Push (Updated)",
        defaultAcvUsd: null,
        trackedQueries: ["best open source GEO tool", "llms.txt generator"],
      });
      expect(updated?.name).toBe("Q1 AI Visibility Push (Updated)");
      expect(updated?.defaultAcvUsd).toBeNull();
      expect(updated?.trackedQueries).toEqual(["best open source GEO tool", "llms.txt generator"]);
      expect(updated?.myBrandName).toBe("OpenGEO Studio");

      expect(storage.updateCampaign("camp_missing", { name: "Nope" })).toBeNull();
      expect(storage.listCampaigns()).toHaveLength(2);

      // Attach snapshots and metrics to camp1.
      const snap = storage.saveCitationSnapshot({
        campaignId: camp1.id,
        label: "Baseline",
        report: makeSampleProbeReport(),
      });
      const metric = storage.recordImpactMetric({
        campaignId: camp1.id,
        periodStart: "2026-12-01",
        periodEnd: "2026-12-15",
        aiReferralVisits: 140,
        socialReferralVisits: 320,
        signups: 18,
        paidConversions: 4,
        actualRevenueUsd: 4800,
        campaignCostUsd: 900,
      });

      expect(storage.listCitationSnapshots(camp1.id)).toHaveLength(1);
      expect(storage.listImpactMetrics(camp1.id)).toHaveLength(1);
      expect(storage.getCitationSnapshot(snap.id)?.id).toBe(snap.id);
      expect(metric.actualRevenueUsd).toBe(4800);

      // Deleting camp1 must cascade delete its snapshots and impact metrics.
      expect(storage.deleteCampaign(camp1.id)).toBe(true);
      expect(storage.deleteCampaign(camp1.id)).toBe(false);
      expect(storage.getCampaign(camp1.id)).toBeNull();
      expect(storage.listCitationSnapshots(camp1.id)).toEqual([]);
      expect(storage.listImpactMetrics(camp1.id)).toEqual([]);
      expect(storage.getCitationSnapshot(snap.id)).toBeNull();
    } finally {
      storage.close();
    }
  });

  it("orders citation snapshots newest-first, derives summary fields from report, and enforces FK & no-base64 rules", async () => {
    const storage = await openSqliteStorage({ dbPath: ":memory:" });
    try {
      const camp = storage.createCampaign({
        name: "Citation Tracking",
        myBrandName: "OpenGEO Studio",
        myUrl: "https://opengeo.example",
      });

      const baseline = storage.saveCitationSnapshot({
        id: "snap_day0",
        campaignId: camp.id,
        label: "Baseline",
        report: makeSampleProbeReport({ myMentionRate: 25, myMentionCount: 1, myAvgRank: 3 }),
        createdAt: "2026-12-01T10:00:00.000Z",
      });

      // Sample report has 2 unique cited URLs across 3 source entries.
      expect(baseline.probeMode).toBe("web_search");
      expect(baseline.totalQueries).toBe(2);
      expect(baseline.myMentionCount).toBe(1);
      expect(baseline.myMentionRate).toBe(25);
      expect(baseline.myAvgRank).toBe(3);
      expect(baseline.citedUrlCount).toBe(2);

      const day14 = storage.saveCitationSnapshot({
        id: "snap_day14",
        campaignId: camp.id,
        label: "Day 14",
        report: makeSampleProbeReport({ myMentionRate: 100, myMentionCount: 2, myAvgRank: 1.5 }),
        citedUrlCount: 5,
        createdAt: "2026-12-15T10:00:00.000Z",
      });
      expect(day14.citedUrlCount).toBe(5);

      const ordered = storage.listCitationSnapshots(camp.id);
      expect(ordered.map((s) => s.id)).toEqual(["snap_day14", "snap_day0"]);

      expect(storage.deleteCitationSnapshot("snap_day0")).toBe(true);
      expect(storage.deleteCitationSnapshot("snap_day0")).toBe(false);
      expect(storage.listCitationSnapshots(camp.id).map((s) => s.id)).toEqual(["snap_day14"]);

      // Non-existent campaign fails foreign key constraint.
      expect(() =>
        storage.saveCitationSnapshot({
          campaignId: "camp_does_not_exist",
          label: "Orphan",
          report: makeSampleProbeReport(),
        }),
      ).toThrow();

      // Embedded base64 image in report must be rejected.
      expect(() =>
        storage.saveCitationSnapshot({
          campaignId: camp.id,
          label: "Bad Base64",
          report: makeSampleProbeReport({
            competitorReasons: ["data:image/png;base64,iVBORw0KGgo="],
          }),
        }),
      ).toThrow(Base64PayloadRejectedError);
    } finally {
      storage.close();
    }
  });

  it("records, orders by period_end DESC, and deletes impact metrics with FK enforcement", async () => {
    const storage = await openSqliteStorage({ dbPath: ":memory:" });
    try {
      const camp = storage.createCampaign({
        name: "ROI Tracking",
        myBrandName: "OpenGEO Studio",
        myUrl: "https://opengeo.example",
      });

      const nov = storage.recordImpactMetric({
        id: "imp_nov",
        campaignId: camp.id,
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        aiReferralVisits: 50,
        signups: 5,
        paidConversions: 1,
        actualRevenueUsd: 999,
        campaignCostUsd: 500,
        avgCustomerValueUsd: 999,
        estimatedLeadToPaidRate: 0.2,
        notes: "Initial baseline month",
      });
      expect(nov.socialReferralVisits).toBe(0);
      expect(nov.estimatedLeadToPaidRate).toBe(0.2);

      const dec = storage.recordImpactMetric({
        id: "imp_dec",
        campaignId: camp.id,
        periodStart: "2026-12-01",
        periodEnd: "2026-12-23",
        aiReferralVisits: 210,
        socialReferralVisits: 480,
        signups: 32,
        paidConversions: 7,
        actualRevenueUsd: 8400,
        campaignCostUsd: 1200,
      });
      expect(dec.avgCustomerValueUsd).toBeNull();
      expect(dec.notes).toBeNull();

      const list = storage.listImpactMetrics(camp.id);
      expect(list.map((m) => m.id)).toEqual(["imp_dec", "imp_nov"]);

      expect(storage.deleteImpactMetric("imp_nov")).toBe(true);
      expect(storage.deleteImpactMetric("imp_nov")).toBe(false);
      expect(storage.listImpactMetrics(camp.id).map((m) => m.id)).toEqual(["imp_dec"]);

      expect(() =>
        storage.recordImpactMetric({
          campaignId: "camp_unknown",
          periodStart: "2026-12-01",
          periodEnd: "2026-12-10",
        }),
      ).toThrow();
    } finally {
      storage.close();
    }
  });
});

describe("Round 2 Zod schemas (diagnostic.ts & impact.ts & extended history.ts)", () => {
  it("exposes extended HISTORY_TYPES and all 8 VERIFIABLE_FACT_CATEGORIES & 12 CITATION_SOURCE_TYPES", () => {
    expect(HISTORY_TYPES).toEqual([
      "geo_audit",
      "article",
      "repurpose",
      "visual_card",
      "competitor_gap",
      "fact_audit",
      "action_plan",
      "impact_snapshot",
    ]);

    expect(VERIFIABLE_FACT_CATEGORIES).toEqual([
      "pricing_numbers",
      "specs_limits",
      "quantitative_proof",
      "competitor_comparisons",
      "boundaries_scope",
      "social_proof",
      "machine_readable_facts",
      "freshness_provenance",
    ]);

    expect(CITATION_SOURCE_TYPES).toEqual([
      "official_my_brand",
      "official_competitor",
      "zhihu",
      "reddit",
      "xiaohongshu",
      "twitter",
      "linkedin",
      "youtube",
      "github",
      "review_comparison",
      "media_blog",
      "other",
    ]);
  });

  it("validates Q2 VerifiableFactAudit request and report schemas", () => {
    const req = VerifiableFactAuditRequestSchema.parse({ url: "https://opengeo.example" });
    expect(req.crawlSubpages).toBe(true);
    expect(req.maxSubpages).toBe(4);

    expect(() =>
      VerifiableFactAuditRequestSchema.parse({
        url: "https://opengeo.example",
        maxSubpages: 5,
      }),
    ).toThrow();

    const audit = VerifiableFactAuditSchema.parse({
      url: "https://opengeo.example",
      auditedAt: "2026-12-23T06:00:00.000Z",
      scannedUrls: ["https://opengeo.example", "https://opengeo.example/pricing"],
      overallScore: 62,
      presentCount: 3,
      partialCount: 2,
      missingCount: 3,
      categories: [
        {
          category: "pricing_numbers",
          status: "missing",
          score: 0,
          impact: "high",
          evidenceFound: [],
          missingDetails: ["No explicit USD/CNY pricing tiers found."],
          suggestedSources: ["/pricing"],
        },
      ],
      criticalGaps: ["Missing verifiable pricing numbers"],
      aiInfoMd: "# OpenGEO Studio — Verified Product Facts\n\n- Pricing: [NEEDS VERIFICATION]",
      productJsonLd: { "@context": "https://schema.org", "@type": "SoftwareApplication" },
    });
    expect(audit.overallScore).toBe(62);
  });

  it("validates Q1 CompetitorDiff and CitationProbe schemas", () => {
    const diffReq = CompetitorDiffRequestSchema.parse({
      myUrl: "https://opengeo.example",
      competitorUrls: ["https://rivalgeo.example"],
    });
    expect(diffReq.crawlSubpages).toBe(true);

    expect(() =>
      CompetitorDiffRequestSchema.parse({
        myUrl: "https://opengeo.example",
        competitorUrls: [
          "https://a.example",
          "https://b.example",
          "https://c.example",
          "https://d.example",
        ],
      }),
    ).toThrow();

    const factStatuses = {
      pricing_numbers: "present" as const,
      specs_limits: "partial" as const,
      quantitative_proof: "missing" as const,
      competitor_comparisons: "missing" as const,
      boundaries_scope: "present" as const,
      social_proof: "partial" as const,
      machine_readable_facts: "present" as const,
      freshness_provenance: "present" as const,
    };

    const diffReport = CompetitorDiffReportSchema.parse({
      mySite: {
        url: "https://opengeo.example",
        name: "OpenGEO Studio",
        geoScore: 76,
        factScore: 55,
        crawlerAllowedCount: 6,
        hasLlmsTxt: true,
        jsonLdTypes: ["Organization"],
        wordCount: 950,
        hasComparisonTable: false,
        hasFaq: true,
        factStatuses,
      },
      competitors: [
        {
          url: "https://rivalgeo.example",
          name: "RivalGEO",
          geoScore: 88,
          factScore: 82,
          crawlerAllowedCount: 6,
          hasLlmsTxt: true,
          jsonLdTypes: ["Organization", "Product", "FAQPage"],
          wordCount: 2100,
          hasComparisonTable: true,
          hasFaq: true,
          factStatuses: { ...factStatuses, quantitative_proof: "present" },
        },
      ],
      advantages: [
        {
          category: "quantitative_proof",
          competitorName: "RivalGEO",
          competitorUrl: "https://rivalgeo.example",
          whyCompetitorWins: "Publishes benchmark latency and accuracy tables.",
          myGap: "No measurable benchmarks found on site.",
          recommendedFix: "Add a reproducible benchmark section and expose in /ai-info.md.",
        },
      ],
      summary: "RivalGEO leads by 27 points on verifiable facts.",
      auditedAt: "2026-12-23T06:00:00.000Z",
    });
    expect(diffReport.advantages).toHaveLength(1);

    const probeReq = CitationProbeRequestSchema.parse({
      myBrand: { name: "OpenGEO Studio", domain: "opengeo.example" },
      competitors: [{ name: "RivalGEO" }],
      queries: ["best open source GEO tool"],
    });
    expect(probeReq.language).toBe("en");
    expect(probeReq.preferWebSearch).toBe(true);

    const parsedProbe = CitationProbeReportSchema.parse(makeSampleProbeReport());
    expect(parsedProbe.myMentionRate).toBe(50);
  });

  it("validates Q3 ActionPlan and Q4 CommercialValue & ExecutiveBrief schemas", () => {
    const planReq = ActionPlanRequestSchema.parse({
      myUrl: "https://opengeo.example",
      myBrandName: "OpenGEO Studio",
    });
    expect(planReq.language).toBe("en");

    const plan = GeoActionPlanSchema.parse({
      generatedAt: "2026-12-23T06:00:00.000Z",
      myBrandName: "OpenGEO Studio",
      myUrl: "https://opengeo.example",
      executiveSummary:
        "Publish verified pricing and comparison benchmarks, then seed Zhihu & Reddit.",
      modifySiteTasks: [
        {
          id: "task_1",
          priority: "P0",
          bucket: "modify_site",
          title: "Publish /ai-info.md with verified pricing",
          rationale: "Pricing numbers were missing in the 8-category fact audit.",
          evidenceBasis: ["fact_audit:pricing_numbers=missing"],
          targetPathOrPlatform: "/ai-info.md",
          expectedImpact: "Enables AI answer engines to cite exact plans accurately.",
          draftPrefill: { snippet: "# OpenGEO Studio Facts" },
        },
      ],
      createContentTasks: [
        {
          id: "task_2",
          priority: "P0",
          bucket: "create_content",
          title: "Write OpenGEO Studio vs RivalGEO benchmark breakdown",
          rationale: "Competitor wins comparison queries.",
          evidenceBasis: ["citation_probe:query=best open source GEO tool"],
          targetPathOrPlatform: "zhihu",
          expectedImpact: "Captures high-intent comparison citations.",
          draftPrefill: {
            topic: "OpenGEO Studio vs RivalGEO: 2026 Benchmark Comparison",
            targetPlatforms: ["zhihu", "reddit"],
          },
        },
      ],
      offsiteChannels: [
        {
          platform: "zhihu",
          reason: "Zhihu accounted for 33% of cited domains in live AI probes.",
          citationSharePercent: 33.3,
          contentAngle: "Deep-dive reproducible GEO benchmark",
          formatHint: "Markdown long-form with comparison table",
        },
      ],
      nextBestAction: "Publish /ai-info.md and ship the Zhihu comparison article.",
    });
    expect(plan.offsiteChannels[0]?.platform).toBe("zhihu");

    const campInput = GeoCampaignCreateInputSchema.parse({
      name: "Q1 Campaign",
      myBrandName: "OpenGEO Studio",
      myUrl: "https://opengeo.example",
    });
    expect(campInput.language).toBe("en");

    const snap = CitationSnapshotSchema.parse({
      id: "snap_1",
      campaignId: "camp_1",
      label: "Baseline",
      probeMode: "web_search",
      totalQueries: 2,
      myMentionCount: 1,
      myMentionRate: 50,
      myAvgRank: 2,
      citedUrlCount: 2,
      report: makeSampleProbeReport(),
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    const comparison = SnapshotComparisonSchema.parse({
      baseline: snap,
      latest: { ...snap, id: "snap_2", label: "Day 14", myMentionRate: 100, myAvgRank: 1.5 },
      mentionRateDelta: 50,
      avgRankDelta: -0.5,
      citedUrlDelta: 3,
      queryTransitions: [
        {
          query: "best open source GEO tool",
          beforeRank: 2,
          afterRank: 1,
          status: "improved",
        },
        {
          query: "AI search optimization pricing comparison",
          beforeRank: null,
          afterRank: 2,
          status: "new_mention",
        },
      ],
    });
    expect(comparison.mentionRateDelta).toBe(50);

    expect(() =>
      ImpactMetricInputSchema.parse({
        campaignId: "camp_1",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-15",
        estimatedLeadToPaidRate: 1.5,
      }),
    ).toThrow();

    const freepost = FreepostImpactSummarySchema.parse({
      connected: true,
      plan: "pro",
      analyticsAvailable: true,
      commentsAvailable: true,
      totalViews: 12400,
      totalLikes: 380,
      totalComments: 42,
      totalShares: 95,
      buyingLeadsCount: 6,
      sampleBuyingLeads: [
        {
          platform: "xiaohongshu",
          author: "founder_li",
          excerpt: "How much is the team plan? Link please!",
          postUrl: "https://xiaohongshu.com/explore/abc",
          createdAt: "2026-12-22T09:00:00.000Z",
        },
      ],
      syncedAt: "2026-12-23T06:00:00.000Z",
    });
    expect(freepost.buyingLeadsCount).toBe(6);

    const commercialValue = CommercialValueSummarySchema.parse({
      measuredActuals: {
        totalAiReferralVisits: 350,
        totalSocialReferralVisits: 800,
        totalSignups: 50,
        totalPaidConversions: 11,
        actualRevenueUsd: 13200,
        totalCostUsd: 2100,
        netRoiPercent: 528.57,
        cacUsd: 190.91,
        citationLiftPercent: 50,
        freepostViews: 12400,
        freepostBuyingLeads: 6,
      },
      estimatedPipeline: {
        estimatedPipelineUsd: 9360,
        equivalentPaidMediaValueUsd: 1725,
        assumptions: ["Lead-to-paid conversion rate assumed at 20%", "Average ACV $1,200"],
        confidenceNote: "Estimated pipeline is separate from measured actual revenue.",
      },
    });
    expect(commercialValue.measuredActuals.actualRevenueUsd).toBe(13200);
    expect(commercialValue.estimatedPipeline.estimatedPipelineUsd).toBe(9360);

    const brief = ExecutiveBriefSchema.parse({
      generatedAt: "2026-12-23T06:00:00.000Z",
      campaignName: "Q1 Campaign",
      q1WhyCompetitorsWin: ["Competitors publish transparent pricing and benchmarks."],
      q2MissingVerifiableInfo: ["Missing pricing numbers and quantitative benchmarks."],
      q3ActionPlanSummary: ["Deploy /ai-info.md and publish Zhihu/Reddit comparison guides."],
      q4CommercialValueSummary: ["Measured revenue $13,200 on $2,100 cost (528.6% ROI)."],
      markdownReport: "# Executive GEO Brief\n\n## Q1–Q4 Summary",
    });
    expect(brief.campaignName).toBe("Q1 Campaign");
  });
});
