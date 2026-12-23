import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import { ContentLanguageSchema } from "../../shared/schemas/article.js";
import {
  type AssetListQuery,
  AssetListQuerySchema,
  type AssetListResponse,
  type AssetMimeType,
  AssetMimeTypeSchema,
  type AssetRecord,
  type AssetSource,
  AssetSourceSchema,
} from "../../shared/schemas/asset.js";
import {
  BrandDnaSchema,
  type BrandProfile,
  type BrandProfileUpsertInput,
  BrandProfileUpsertInputSchema,
} from "../../shared/schemas/brand.js";
import {
  BrandTargetSchema,
  type CitationProbeReport,
  CitationProbeReportSchema,
  ProbeModeSchema,
} from "../../shared/schemas/diagnostic.js";
import {
  type HistoryDetail,
  type HistoryListQuery,
  HistoryListQuerySchema,
  type HistoryListResponse,
  type HistorySummary,
  type HistoryType,
  HistoryTypeSchema,
} from "../../shared/schemas/history.js";
import {
  type CitationSnapshot,
  type CitationSnapshotCreateInput,
  CitationSnapshotCreateInputSchema,
  type GeoCampaign,
  type GeoCampaignCreateInput,
  GeoCampaignCreateInputSchema,
  type GeoCampaignUpdateInput,
  GeoCampaignUpdateInputSchema,
  type ImpactMetricInput,
  ImpactMetricInputSchema,
  type ImpactMetricRecord,
} from "../../shared/schemas/impact.js";
import { getDatabasePath } from "../config.js";

export const DEFAULT_BRAND_PROFILE_ID = "brand_default";
export const SQLITE_BUSY_TIMEOUT_MS = 5000;
export const LATEST_SCHEMA_VERSION = 2;

const BASE64_IMAGE_DATA_URI_RE = /data:image\//i;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export type StorageErrorCode =
  | "STORAGE_CLOSED"
  | "VALIDATION_ERROR"
  | "BASE64_PAYLOAD_REJECTED"
  | "INVALID_CURSOR"
  | "DUPLICATE_IDEMPOTENCY_KEY";

export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "StorageError";
    this.code = code;
  }
}

export class Base64PayloadRejectedError extends StorageError {
  constructor(
    message = "History payloads must not embed data:image/ Base64 strings; store assets via LocalAssetStore and reference /api/assets/:id instead.",
  ) {
    super("BASE64_PAYLOAD_REJECTED", message);
    this.name = "Base64PayloadRejectedError";
  }
}

export class DuplicateIdempotencyKeyError extends StorageError {
  readonly idempotencyKey: string;

  constructor(idempotencyKey: string, options?: ErrorOptions) {
    super(
      "DUPLICATE_IDEMPOTENCY_KEY",
      `A publish log with idempotency_key "${idempotencyKey}" already exists.`,
      options,
    );
    this.name = "DuplicateIdempotencyKeyError";
    this.idempotencyKey = idempotencyKey;
  }
}

export interface SqliteStorageOptions {
  /**
   * File path to the SQLite database or `":memory:"` for an in-memory database.
   * Defaults to `~/.open-geo-studio/data/open-geo-studio.db` (or `$OPEN_GEO_DATA_DIR/open-geo-studio.db`).
   */
  dbPath?: string;
}

export interface AppliedMigration {
  version: number;
  appliedAt: string;
}

export interface CreateHistoryItemInput {
  id?: string;
  type: HistoryType;
  title: string;
  summary?: string | null;
  score?: number | null;
  platform?: string | null;
  brandProfileId?: string | null;
  payload: unknown;
  createdAt?: string;
}

export type PublishLogStatus = "validated" | "draft_saved" | "exported" | "failed";

export interface PublishLogRecord {
  id: string;
  historyItemId: string | null;
  adapterId: string;
  platform: string | null;
  targetAccountId: string | null;
  idempotencyKey: string;
  status: PublishLogStatus;
  replayed: boolean;
  externalId: string | null;
  externalUrl: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface RecordPublishLogInput {
  id?: string;
  historyItemId?: string | null;
  adapterId: string;
  platform?: string | null;
  targetAccountId?: string | null;
  idempotencyKey: string;
  status: PublishLogStatus;
  replayed?: boolean;
  externalId?: string | null;
  externalUrl?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt?: string;
}

export interface RecordPublishLogOptions {
  onConflict?: "upsert" | "ignore" | "throw";
}

export interface PublisherMediaCacheEntry {
  adapterId: string;
  fingerprint: string;
  externalMediaId: string;
  mimeType: string;
  createdAt: string;
}

export interface SetCachedMediaInput {
  adapterId: string;
  fingerprint: string;
  externalMediaId: string;
  mimeType: string;
  createdAt?: string;
}

export interface PublisherMediaCache {
  get(adapterId: string, fingerprint: string): PublisherMediaCacheEntry | null;
  set(entry: SetCachedMediaInput): PublisherMediaCacheEntry;
  delete(adapterId: string, fingerprint: string): boolean;
}

export interface InsertAssetRecordInput {
  id: string;
  name: string;
  diskPath: string;
  mimeType: AssetMimeType;
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  sha256: string;
  tags?: string[];
  source?: AssetSource;
  createdAt?: string;
}

export interface DeleteAssetRecordResult {
  deleted: boolean;
  diskPath: string | null;
  remainingReferences: number;
}

interface MigrationDefinition {
  version: number;
  name: string;
  disableForeignKeys?: boolean;
  sql: string;
}

const MIGRATIONS: ReadonlyArray<MigrationDefinition> = [
  {
    version: 1,
    name: "initial_schema",
    sql: `
      CREATE TABLE IF NOT EXISTS brand_profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        url TEXT,
        dna_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );

      CREATE TABLE IF NOT EXISTS assets (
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
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX IF NOT EXISTS idx_assets_created ON assets(created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_assets_sha256 ON assets(sha256);
      CREATE INDEX IF NOT EXISTS idx_assets_disk_path ON assets(disk_path);

      CREATE TABLE IF NOT EXISTS history_items (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK(type IN ('geo_audit', 'article', 'repurpose', 'visual_card')),
        title TEXT NOT NULL,
        summary TEXT,
        score INTEGER CHECK(score IS NULL OR (score >= 0 AND score <= 100)),
        platform TEXT,
        brand_profile_id TEXT REFERENCES brand_profiles(id) ON DELETE SET NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX IF NOT EXISTS idx_history_cursor ON history_items(created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_history_type_cursor ON history_items(type, created_at DESC, id DESC);

      CREATE TABLE IF NOT EXISTS publish_logs (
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
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX IF NOT EXISTS idx_publish_logs_history ON publish_logs(history_item_id, created_at DESC, id DESC);

      CREATE TABLE IF NOT EXISTS publisher_media_cache (
        adapter_id TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        external_media_id TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        PRIMARY KEY (adapter_id, fingerprint)
      );
    `,
  },
  {
    version: 2,
    name: "r2_diagnostic_impact",
    disableForeignKeys: true,
    sql: `
      DROP TABLE IF EXISTS history_items_v2;
      CREATE TABLE history_items_v2 (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK(type IN (
          'geo_audit',
          'article',
          'repurpose',
          'visual_card',
          'competitor_gap',
          'fact_audit',
          'action_plan',
          'impact_snapshot'
        )),
        title TEXT NOT NULL,
        summary TEXT,
        score INTEGER CHECK(score IS NULL OR (score >= 0 AND score <= 100)),
        platform TEXT,
        brand_profile_id TEXT REFERENCES brand_profiles(id) ON DELETE SET NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );

      INSERT INTO history_items_v2 (
        id, type, title, summary, score, platform, brand_profile_id, payload_json, created_at
      )
      SELECT
        id, type, title, summary, score, platform, brand_profile_id, payload_json, created_at
      FROM history_items;

      DROP TABLE history_items;
      ALTER TABLE history_items_v2 RENAME TO history_items;
      CREATE INDEX IF NOT EXISTS idx_history_cursor ON history_items(created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_history_type_cursor ON history_items(type, created_at DESC, id DESC);

      CREATE TABLE IF NOT EXISTS geo_campaigns (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        my_brand_name TEXT NOT NULL,
        my_url TEXT NOT NULL,
        competitors_json TEXT NOT NULL,
        tracked_queries_json TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'en',
        default_acv_usd REAL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_geo_campaigns_updated
        ON geo_campaigns(updated_at DESC, id DESC);

      CREATE TABLE IF NOT EXISTS citation_snapshots (
        id TEXT PRIMARY KEY,
        campaign_id TEXT NOT NULL REFERENCES geo_campaigns(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        probe_mode TEXT NOT NULL,
        total_queries INTEGER NOT NULL,
        my_mention_count INTEGER NOT NULL,
        my_mention_rate REAL NOT NULL,
        my_avg_rank REAL,
        cited_url_count INTEGER NOT NULL,
        report_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_citation_snapshots_campaign_created
        ON citation_snapshots(campaign_id, created_at DESC, id DESC);

      CREATE TABLE IF NOT EXISTS impact_metrics (
        id TEXT PRIMARY KEY,
        campaign_id TEXT NOT NULL REFERENCES geo_campaigns(id) ON DELETE CASCADE,
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        ai_referral_visits INTEGER NOT NULL DEFAULT 0,
        social_referral_visits INTEGER NOT NULL DEFAULT 0,
        signups INTEGER NOT NULL DEFAULT 0,
        paid_conversions INTEGER NOT NULL DEFAULT 0,
        actual_revenue_usd REAL NOT NULL DEFAULT 0,
        campaign_cost_usd REAL NOT NULL DEFAULT 0,
        avg_customer_value_usd REAL,
        estimated_lead_to_paid_rate REAL,
        notes TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_impact_metrics_campaign_period
        ON impact_metrics(campaign_id, period_end DESC, id DESC);
    `,
  },
];

type SqlRow = Record<string, SQLOutputValue>;

export function generateStorageId(prefix: string): string {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function isInMemoryPath(dbPath: string): boolean {
  return dbPath === ":memory:" || dbPath.startsWith("file::memory:");
}

function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, "\\$&");
}

function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ c: createdAt, i: id }), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): { createdAt: string; id: string } {
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "c" in parsed &&
      "i" in parsed &&
      typeof (parsed as { c: unknown }).c === "string" &&
      typeof (parsed as { i: unknown }).i === "string" &&
      (parsed as { c: string }).c.length > 0 &&
      (parsed as { i: string }).i.length > 0
    ) {
      return {
        createdAt: (parsed as { c: string }).c,
        id: (parsed as { i: string }).i,
      };
    }
  } catch {
    // Fall through to unified error below.
  }
  throw new StorageError("INVALID_CURSOR", "Pagination cursor is malformed.");
}

function assertSafeId(id: string, label: string): void {
  if (!SAFE_ID_RE.test(id)) {
    throw new StorageError(
      "VALIDATION_ERROR",
      `${label} must match ${SAFE_ID_RE.source} (received invalid characters or length).`,
    );
  }
}

export function assertNoBase64Images(payloadJson: string): void {
  if (BASE64_IMAGE_DATA_URI_RE.test(payloadJson)) {
    throw new Base64PayloadRejectedError();
  }
}

function asString(value: SQLOutputValue | undefined, field: string): string {
  if (typeof value !== "string") {
    throw new StorageError("VALIDATION_ERROR", `Expected string for column "${field}".`);
  }
  return value;
}

function asNullableString(value: SQLOutputValue | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string") {
    return value;
  }
  return String(value);
}

function asNumber(value: SQLOutputValue | undefined, field: string): number {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  throw new StorageError("VALIDATION_ERROR", `Expected number for column "${field}".`);
}

function asNullableNumber(value: SQLOutputValue | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  return null;
}

function parseTagsJson(raw: SQLOutputValue | undefined): string[] {
  if (typeof raw !== "string") {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string");
    }
  } catch {
    // Return empty list if tags_json is malformed.
  }
  return [];
}

function mapBrandProfileRow(row: SqlRow): BrandProfile {
  const dnaRaw = asString(row.dna_json, "dna_json");
  const dna = BrandDnaSchema.parse(JSON.parse(dnaRaw));
  return {
    id: asString(row.id, "id"),
    name: asString(row.name, "name"),
    url: asNullableString(row.url),
    dna,
    createdAt: asString(row.created_at, "created_at"),
    updatedAt: asString(row.updated_at, "updated_at"),
  };
}

function mapAssetRow(row: SqlRow): AssetRecord {
  const id = asString(row.id, "id");
  const mimeType = AssetMimeTypeSchema.parse(asString(row.mime_type, "mime_type"));
  const source = AssetSourceSchema.parse(asString(row.source, "source"));
  return {
    id,
    name: asString(row.name, "name"),
    url: `/api/assets/${id}`,
    diskPath: asString(row.disk_path, "disk_path"),
    mimeType,
    sizeBytes: asNumber(row.size_bytes, "size_bytes"),
    width: asNullableNumber(row.width),
    height: asNullableNumber(row.height),
    sha256: asString(row.sha256, "sha256"),
    tags: parseTagsJson(row.tags_json),
    source,
    createdAt: asString(row.created_at, "created_at"),
  };
}

function mapHistorySummaryRow(row: SqlRow): HistorySummary {
  return {
    id: asString(row.id, "id"),
    type: HistoryTypeSchema.parse(asString(row.type, "type")),
    title: asString(row.title, "title"),
    summary: asNullableString(row.summary),
    score: asNullableNumber(row.score),
    platform: asNullableString(row.platform),
    brandProfileId: asNullableString(row.brand_profile_id),
    createdAt: asString(row.created_at, "created_at"),
  };
}

function mapPublishLogRow(row: SqlRow): PublishLogRecord {
  const status = asString(row.status, "status") as PublishLogStatus;
  return {
    id: asString(row.id, "id"),
    historyItemId: asNullableString(row.history_item_id),
    adapterId: asString(row.adapter_id, "adapter_id"),
    platform: asNullableString(row.platform),
    targetAccountId: asNullableString(row.target_account_id),
    idempotencyKey: asString(row.idempotency_key, "idempotency_key"),
    status,
    replayed: asNumber(row.replayed, "replayed") === 1,
    externalId: asNullableString(row.external_id),
    externalUrl: asNullableString(row.external_url),
    errorCode: asNullableString(row.error_code),
    errorMessage: asNullableString(row.error_message),
    createdAt: asString(row.created_at, "created_at"),
  };
}

function mapMediaCacheRow(row: SqlRow): PublisherMediaCacheEntry {
  return {
    adapterId: asString(row.adapter_id, "adapter_id"),
    fingerprint: asString(row.fingerprint, "fingerprint"),
    externalMediaId: asString(row.external_media_id, "external_media_id"),
    mimeType: asString(row.mime_type, "mime_type"),
    createdAt: asString(row.created_at, "created_at"),
  };
}

function countCitedUrls(report: CitationProbeReport): number {
  const urls = new Set<string>();
  for (const queryResult of report.queryResults) {
    for (const source of queryResult.citedSources) {
      const normalized = source.url.trim();
      if (normalized.length > 0) {
        urls.add(normalized);
      }
    }
  }
  return urls.size;
}

function mapCampaignRow(row: SqlRow): GeoCampaign {
  const competitorsRaw = asString(row.competitors_json, "competitors_json");
  const competitors = BrandTargetSchema.array().parse(JSON.parse(competitorsRaw));
  const trackedQueries = parseTagsJson(row.tracked_queries_json);
  const language = ContentLanguageSchema.parse(asString(row.language, "language"));

  return {
    id: asString(row.id, "id"),
    name: asString(row.name, "name"),
    myBrandName: asString(row.my_brand_name, "my_brand_name"),
    myUrl: asString(row.my_url, "my_url"),
    competitors,
    trackedQueries,
    language,
    defaultAcvUsd: asNullableNumber(row.default_acv_usd),
    createdAt: asString(row.created_at, "created_at"),
    updatedAt: asString(row.updated_at, "updated_at"),
  };
}

function mapCitationSnapshotRow(row: SqlRow): CitationSnapshot {
  const reportRaw = asString(row.report_json, "report_json");
  const report = CitationProbeReportSchema.parse(JSON.parse(reportRaw));
  return {
    id: asString(row.id, "id"),
    campaignId: asString(row.campaign_id, "campaign_id"),
    label: asString(row.label, "label"),
    probeMode: ProbeModeSchema.parse(asString(row.probe_mode, "probe_mode")),
    totalQueries: asNumber(row.total_queries, "total_queries"),
    myMentionCount: asNumber(row.my_mention_count, "my_mention_count"),
    myMentionRate: asNumber(row.my_mention_rate, "my_mention_rate"),
    myAvgRank: asNullableNumber(row.my_avg_rank),
    citedUrlCount: asNumber(row.cited_url_count, "cited_url_count"),
    report,
    createdAt: asString(row.created_at, "created_at"),
  };
}

function mapImpactMetricRow(row: SqlRow): ImpactMetricRecord {
  return {
    id: asString(row.id, "id"),
    campaignId: asString(row.campaign_id, "campaign_id"),
    periodStart: asString(row.period_start, "period_start"),
    periodEnd: asString(row.period_end, "period_end"),
    aiReferralVisits: asNumber(row.ai_referral_visits, "ai_referral_visits"),
    socialReferralVisits: asNumber(row.social_referral_visits, "social_referral_visits"),
    signups: asNumber(row.signups, "signups"),
    paidConversions: asNumber(row.paid_conversions, "paid_conversions"),
    actualRevenueUsd: asNumber(row.actual_revenue_usd, "actual_revenue_usd"),
    campaignCostUsd: asNumber(row.campaign_cost_usd, "campaign_cost_usd"),
    avgCustomerValueUsd: asNullableNumber(row.avg_customer_value_usd),
    estimatedLeadToPaidRate: asNullableNumber(row.estimated_lead_to_paid_rate),
    notes: asNullableString(row.notes),
    createdAt: asString(row.created_at, "created_at"),
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return (
    error.message.includes("UNIQUE constraint failed") ||
    error.message.includes("SQLITE_CONSTRAINT_UNIQUE")
  );
}

/**
 * Node 22 built-in `node:sqlite` repository for OpenGEO Studio.
 *
 * IMPORTANT: `node:sqlite` is lazy-loaded inside `SqliteStorage.open(...)`
 * so zero-DB commands (`audit`, `lint`) never execute or trigger SQLite warnings.
 */
export class SqliteStorage {
  readonly dbPath: string;
  private readonly db: DatabaseSync;
  private closed = false;

  private constructor(db: DatabaseSync, dbPath: string) {
    this.db = db;
    this.dbPath = dbPath;
  }

  static async open(options?: SqliteStorageOptions): Promise<SqliteStorage> {
    const dbPath = options?.dbPath ?? getDatabasePath();
    const inMemory = isInMemoryPath(dbPath);

    if (!inMemory) {
      await fs.mkdir(path.dirname(dbPath), { recursive: true });
    }

    // Lazy-load built-in `node:sqlite` only when storage is actually initialized.
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(dbPath, {
      timeout: SQLITE_BUSY_TIMEOUT_MS,
      enableForeignKeyConstraints: true,
    });

    if (!inMemory) {
      db.exec("PRAGMA journal_mode = WAL;");
    }
    db.exec(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS};`);
    db.exec("PRAGMA foreign_keys = ON;");

    const storage = new SqliteStorage(db, dbPath);
    storage.runMigrations();
    return storage;
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private ensureOpen(): DatabaseSync {
    if (this.closed) {
      throw new StorageError("STORAGE_CLOSED", "SqliteStorage connection is already closed.");
    }
    return this.db;
  }

  close(): void {
    if (!this.closed) {
      this.db.close();
      this.closed = true;
    }
  }

  getPragma(pragma: "journal_mode" | "foreign_keys" | "busy_timeout"): SQLOutputValue | undefined {
    const db = this.ensureOpen();
    const row = db.prepare(`PRAGMA ${pragma};`).get();
    if (!row) {
      return undefined;
    }
    const firstKey = Object.keys(row)[0];
    return firstKey !== undefined ? row[firstKey] : undefined;
  }

  transaction<T>(fn: () => T): T {
    const db = this.ensureOpen();
    db.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn();
      db.exec("COMMIT;");
      return result;
    } catch (error) {
      try {
        db.exec("ROLLBACK;");
      } catch {
        // Ignore rollback failure if transaction already aborted.
      }
      throw error;
    }
  }

  /**
   * Runs any pending versioned migrations idempotently and returns
   * the list of newly applied migration version numbers.
   */
  runMigrations(): number[] {
    const db = this.ensureOpen();
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
    `);

    const appliedRows = db
      .prepare("SELECT version FROM schema_migrations ORDER BY version ASC")
      .all();
    const appliedVersions = new Set<number>(
      appliedRows.map((row) => asNumber(row.version, "version")),
    );

    const newlyApplied: number[] = [];
    for (const migration of MIGRATIONS) {
      if (appliedVersions.has(migration.version)) {
        continue;
      }
      if (migration.disableForeignKeys) {
        db.exec("PRAGMA foreign_keys = OFF;");
      }
      try {
        this.transaction(() => {
          db.exec(migration.sql);
          if (migration.disableForeignKeys) {
            const fkIssues = db.prepare("PRAGMA foreign_key_check;").all();
            if (fkIssues.length > 0) {
              throw new StorageError(
                "VALIDATION_ERROR",
                `Foreign key check failed after migration v${migration.version}: ${JSON.stringify(fkIssues)}`,
              );
            }
          }
          db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(
            migration.version,
            nowIso(),
          );
        });
      } finally {
        if (migration.disableForeignKeys) {
          db.exec("PRAGMA foreign_keys = ON;");
        }
      }
      newlyApplied.push(migration.version);
    }

    return newlyApplied;
  }

  getAppliedMigrations(): AppliedMigration[] {
    const db = this.ensureOpen();
    const rows = db
      .prepare("SELECT version, applied_at FROM schema_migrations ORDER BY version ASC")
      .all();
    return rows.map((row) => ({
      version: asNumber(row.version, "version"),
      appliedAt: asString(row.applied_at, "applied_at"),
    }));
  }

  // ---------------------------------------------------------------------------
  // Brand Profiles
  // ---------------------------------------------------------------------------

  getBrandProfile(id: string): BrandProfile | null {
    const db = this.ensureOpen();
    assertSafeId(id, "Brand profile ID");
    const row = db
      .prepare(
        "SELECT id, name, url, dna_json, created_at, updated_at FROM brand_profiles WHERE id = ?",
      )
      .get(id);
    return row ? mapBrandProfileRow(row) : null;
  }

  getCurrentBrandProfile(): BrandProfile | null {
    const db = this.ensureOpen();
    const defaultRow = db
      .prepare(
        "SELECT id, name, url, dna_json, created_at, updated_at FROM brand_profiles WHERE id = ?",
      )
      .get(DEFAULT_BRAND_PROFILE_ID);
    if (defaultRow) {
      return mapBrandProfileRow(defaultRow);
    }

    const latestRow = db
      .prepare(
        "SELECT id, name, url, dna_json, created_at, updated_at FROM brand_profiles ORDER BY updated_at DESC, id DESC LIMIT 1",
      )
      .get();
    return latestRow ? mapBrandProfileRow(latestRow) : null;
  }

  upsertCurrentBrandProfile(input: BrandProfileUpsertInput): BrandProfile {
    const db = this.ensureOpen();
    const parsed = BrandProfileUpsertInputSchema.parse(input);
    const id = parsed.id ?? DEFAULT_BRAND_PROFILE_ID;
    assertSafeId(id, "Brand profile ID");

    const timestamp = nowIso();
    const dnaJson = JSON.stringify(parsed.dna);
    assertNoBase64Images(dnaJson);

    db.prepare(
      `INSERT INTO brand_profiles (id, name, url, dna_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         url = excluded.url,
         dna_json = excluded.dna_json,
         updated_at = excluded.updated_at`,
    ).run(id, parsed.name, parsed.url ?? null, dnaJson, timestamp, timestamp);

    const saved = this.getBrandProfile(id);
    if (!saved) {
      throw new StorageError("VALIDATION_ERROR", `Failed to reload brand profile "${id}".`);
    }
    return saved;
  }

  listBrandProfiles(): BrandProfile[] {
    const db = this.ensureOpen();
    const rows = db
      .prepare(
        "SELECT id, name, url, dna_json, created_at, updated_at FROM brand_profiles ORDER BY updated_at DESC, id DESC",
      )
      .all();
    return rows.map(mapBrandProfileRow);
  }

  // ---------------------------------------------------------------------------
  // History Items (lightweight summaries never select payload_json)
  // ---------------------------------------------------------------------------

  createHistoryItem(input: CreateHistoryItemInput): HistoryDetail {
    const db = this.ensureOpen();
    const type = HistoryTypeSchema.parse(input.type);
    const title = input.title.trim();
    if (title.length === 0) {
      throw new StorageError("VALIDATION_ERROR", "History item title must not be empty.");
    }

    if (input.score !== undefined && input.score !== null) {
      if (!Number.isInteger(input.score) || input.score < 0 || input.score > 100) {
        throw new StorageError(
          "VALIDATION_ERROR",
          "History item score must be an integer between 0 and 100.",
        );
      }
    }

    const id = input.id ?? generateStorageId("hist");
    assertSafeId(id, "History item ID");

    const payloadJson = JSON.stringify(input.payload ?? {});
    assertNoBase64Images(payloadJson);

    const createdAt = input.createdAt ?? nowIso();
    const summary = input.summary ?? null;
    const score = input.score ?? null;
    const platform = input.platform ?? null;
    const brandProfileId = input.brandProfileId ?? null;

    db.prepare(
      `INSERT INTO history_items
        (id, type, title, summary, score, platform, brand_profile_id, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, type, title, summary, score, platform, brandProfileId, payloadJson, createdAt);

    return {
      id,
      type,
      title,
      summary,
      score,
      platform,
      brandProfileId,
      createdAt,
      payload: JSON.parse(payloadJson) as unknown,
    };
  }

  /**
   * Lists lightweight history summaries using keyset cursor pagination over `(created_at DESC, id DESC)`.
   * Deliberately omits `payload_json` from the SQL projection to keep responses small and fast.
   */
  listHistorySummaries(query?: Partial<HistoryListQuery>): HistoryListResponse {
    const db = this.ensureOpen();
    const parsed = HistoryListQuerySchema.parse(query ?? {});

    const filterClauses: string[] = [];
    const filterParams: SQLInputValue[] = [];

    if (parsed.type) {
      filterClauses.push("type = ?");
      filterParams.push(parsed.type);
    }

    const trimmedSearch = parsed.search?.trim();
    if (trimmedSearch && trimmedSearch.length > 0) {
      const pattern = `%${escapeLikePattern(trimmedSearch)}%`;
      filterClauses.push("(title LIKE ? ESCAPE '\\' OR COALESCE(summary, '') LIKE ? ESCAPE '\\')");
      filterParams.push(pattern, pattern);
    }

    const baseWhere = filterClauses.length > 0 ? `WHERE ${filterClauses.join(" AND ")}` : "";
    const countRow = db
      .prepare(`SELECT COUNT(*) AS total FROM history_items ${baseWhere}`)
      .get(...filterParams);
    const total = countRow ? asNumber(countRow.total, "total") : 0;

    const pageClauses = [...filterClauses];
    const pageParams = [...filterParams];

    if (parsed.cursor) {
      const cursor = decodeCursor(parsed.cursor);
      pageClauses.push("(created_at < ? OR (created_at = ? AND id < ?))");
      pageParams.push(cursor.createdAt, cursor.createdAt, cursor.id);
    }

    const pageWhere = pageClauses.length > 0 ? `WHERE ${pageClauses.join(" AND ")}` : "";
    const rows = db
      .prepare(
        `SELECT id, type, title, summary, score, platform, brand_profile_id, created_at
         FROM history_items
         ${pageWhere}
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
      .all(...pageParams, parsed.limit + 1);

    const hasMore = rows.length > parsed.limit;
    const pageRows = hasMore ? rows.slice(0, parsed.limit) : rows;
    const items = pageRows.map(mapHistorySummaryRow);
    const lastItem = items[items.length - 1];
    const nextCursor = hasMore && lastItem ? encodeCursor(lastItem.createdAt, lastItem.id) : null;

    return {
      items,
      nextCursor,
      total,
    };
  }

  getHistoryDetail(id: string): HistoryDetail | null {
    const db = this.ensureOpen();
    assertSafeId(id, "History item ID");
    const row = db
      .prepare(
        `SELECT id, type, title, summary, score, platform, brand_profile_id, payload_json, created_at
         FROM history_items
         WHERE id = ?`,
      )
      .get(id);
    if (!row) {
      return null;
    }
    const summary = mapHistorySummaryRow(row);
    const payloadRaw = asString(row.payload_json, "payload_json");
    return {
      ...summary,
      payload: JSON.parse(payloadRaw) as unknown,
    };
  }

  deleteHistoryItem(id: string): boolean {
    const db = this.ensureOpen();
    assertSafeId(id, "History item ID");
    const result = db.prepare("DELETE FROM history_items WHERE id = ?").run(id);
    return Number(result.changes) > 0;
  }

  // ---------------------------------------------------------------------------
  // Publish Logs (idempotency_key UNIQUE)
  // ---------------------------------------------------------------------------

  recordPublishLog(
    input: RecordPublishLogInput,
    options?: RecordPublishLogOptions,
  ): PublishLogRecord {
    const db = this.ensureOpen();
    const id = input.id ?? generateStorageId("pub");
    assertSafeId(id, "Publish log ID");

    const adapterId = input.adapterId.trim();
    const idempotencyKey = input.idempotencyKey.trim();
    if (adapterId.length === 0) {
      throw new StorageError("VALIDATION_ERROR", "adapterId must not be empty.");
    }
    if (idempotencyKey.length === 0) {
      throw new StorageError("VALIDATION_ERROR", "idempotencyKey must not be empty.");
    }

    const createdAt = input.createdAt ?? nowIso();
    const onConflict = options?.onConflict ?? "upsert";
    const replayedInt = input.replayed ? 1 : 0;

    if (onConflict === "throw") {
      try {
        db.prepare(
          `INSERT INTO publish_logs (
             id, history_item_id, adapter_id, platform, target_account_id,
             idempotency_key, status, replayed, external_id, external_url,
             error_code, error_message, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          input.historyItemId ?? null,
          adapterId,
          input.platform ?? null,
          input.targetAccountId ?? null,
          idempotencyKey,
          input.status,
          replayedInt,
          input.externalId ?? null,
          input.externalUrl ?? null,
          input.errorCode ?? null,
          input.errorMessage ?? null,
          createdAt,
        );
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new DuplicateIdempotencyKeyError(idempotencyKey, { cause: error });
        }
        throw error;
      }
    } else if (onConflict === "ignore") {
      db.prepare(
        `INSERT OR IGNORE INTO publish_logs (
           id, history_item_id, adapter_id, platform, target_account_id,
           idempotency_key, status, replayed, external_id, external_url,
           error_code, error_message, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.historyItemId ?? null,
        adapterId,
        input.platform ?? null,
        input.targetAccountId ?? null,
        idempotencyKey,
        input.status,
        replayedInt,
        input.externalId ?? null,
        input.externalUrl ?? null,
        input.errorCode ?? null,
        input.errorMessage ?? null,
        createdAt,
      );
    } else {
      db.prepare(
        `INSERT INTO publish_logs (
           id, history_item_id, adapter_id, platform, target_account_id,
           idempotency_key, status, replayed, external_id, external_url,
           error_code, error_message, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(idempotency_key) DO UPDATE SET
           status = excluded.status,
           replayed = CASE WHEN excluded.replayed = 1 THEN 1 ELSE publish_logs.replayed END,
           external_id = COALESCE(excluded.external_id, publish_logs.external_id),
           external_url = COALESCE(excluded.external_url, publish_logs.external_url),
           error_code = excluded.error_code,
           error_message = excluded.error_message`,
      ).run(
        id,
        input.historyItemId ?? null,
        adapterId,
        input.platform ?? null,
        input.targetAccountId ?? null,
        idempotencyKey,
        input.status,
        replayedInt,
        input.externalId ?? null,
        input.externalUrl ?? null,
        input.errorCode ?? null,
        input.errorMessage ?? null,
        createdAt,
      );
    }

    const stored = this.findPublishLogByIdempotencyKey(idempotencyKey);
    if (!stored) {
      throw new StorageError(
        "VALIDATION_ERROR",
        `Failed to reload publish log for idempotency_key "${idempotencyKey}".`,
      );
    }
    return stored;
  }

  findPublishLogByIdempotencyKey(idempotencyKey: string): PublishLogRecord | null {
    const db = this.ensureOpen();
    const row = db
      .prepare(
        `SELECT id, history_item_id, adapter_id, platform, target_account_id,
                idempotency_key, status, replayed, external_id, external_url,
                error_code, error_message, created_at
         FROM publish_logs
         WHERE idempotency_key = ?`,
      )
      .get(idempotencyKey);
    return row ? mapPublishLogRow(row) : null;
  }

  listPublishLogs(historyItemId?: string): PublishLogRecord[] {
    const db = this.ensureOpen();
    if (historyItemId !== undefined) {
      assertSafeId(historyItemId, "History item ID");
      const rows = db
        .prepare(
          `SELECT id, history_item_id, adapter_id, platform, target_account_id,
                  idempotency_key, status, replayed, external_id, external_url,
                  error_code, error_message, created_at
           FROM publish_logs
           WHERE history_item_id = ?
           ORDER BY created_at DESC, id DESC`,
        )
        .all(historyItemId);
      return rows.map(mapPublishLogRow);
    }

    const rows = db
      .prepare(
        `SELECT id, history_item_id, adapter_id, platform, target_account_id,
                idempotency_key, status, replayed, external_id, external_url,
                error_code, error_message, created_at
         FROM publish_logs
         ORDER BY created_at DESC, id DESC`,
      )
      .all();
    return rows.map(mapPublishLogRow);
  }

  // ---------------------------------------------------------------------------
  // Publisher Media Cache (SHA-256 upload dedup for FreepostAdapter, etc.)
  // ---------------------------------------------------------------------------

  getCachedMedia(adapterId: string, fingerprint: string): PublisherMediaCacheEntry | null {
    const db = this.ensureOpen();
    const row = db
      .prepare(
        `SELECT adapter_id, fingerprint, external_media_id, mime_type, created_at
         FROM publisher_media_cache
         WHERE adapter_id = ? AND fingerprint = ?`,
      )
      .get(adapterId, fingerprint);
    return row ? mapMediaCacheRow(row) : null;
  }

  setCachedMedia(input: SetCachedMediaInput): PublisherMediaCacheEntry {
    const db = this.ensureOpen();
    const createdAt = input.createdAt ?? nowIso();
    db.prepare(
      `INSERT INTO publisher_media_cache
         (adapter_id, fingerprint, external_media_id, mime_type, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(adapter_id, fingerprint) DO UPDATE SET
         external_media_id = excluded.external_media_id,
         mime_type = excluded.mime_type,
         created_at = excluded.created_at`,
    ).run(input.adapterId, input.fingerprint, input.externalMediaId, input.mimeType, createdAt);

    return {
      adapterId: input.adapterId,
      fingerprint: input.fingerprint,
      externalMediaId: input.externalMediaId,
      mimeType: input.mimeType,
      createdAt,
    };
  }

  deleteCachedMedia(adapterId: string, fingerprint: string): boolean {
    const db = this.ensureOpen();
    const result = db
      .prepare("DELETE FROM publisher_media_cache WHERE adapter_id = ? AND fingerprint = ?")
      .run(adapterId, fingerprint);
    return Number(result.changes) > 0;
  }

  clearCachedMedia(adapterId?: string): number {
    const db = this.ensureOpen();
    if (adapterId !== undefined) {
      const result = db
        .prepare("DELETE FROM publisher_media_cache WHERE adapter_id = ?")
        .run(adapterId);
      return Number(result.changes);
    }
    const result = db.prepare("DELETE FROM publisher_media_cache").run();
    return Number(result.changes);
  }

  /**
   * Returns a lightweight `PublisherMediaCache` handle that can be injected
   * directly into `FreepostAdapter` or other publishers.
   */
  asMediaCache(): PublisherMediaCache {
    return {
      get: (adapterId, fingerprint) => this.getCachedMedia(adapterId, fingerprint),
      set: (entry) => this.setCachedMedia(entry),
      delete: (adapterId, fingerprint) => this.deleteCachedMedia(adapterId, fingerprint),
    };
  }

  // ---------------------------------------------------------------------------
  // Assets DB Operations (coordinated with LocalAssetStore)
  // ---------------------------------------------------------------------------

  insertAssetRecord(input: InsertAssetRecordInput): AssetRecord {
    const db = this.ensureOpen();
    assertSafeId(input.id, "Asset ID");
    const mimeType = AssetMimeTypeSchema.parse(input.mimeType);
    const source = AssetSourceSchema.parse(input.source ?? "upload");
    const createdAt = input.createdAt ?? nowIso();
    const tags = (input.tags ?? []).map((tag) => tag.trim()).filter((tag) => tag.length > 0);
    const tagsJson = JSON.stringify(tags);

    db.prepare(
      `INSERT INTO assets
        (id, name, disk_path, mime_type, size_bytes, width, height, sha256, tags_json, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.id,
      input.name,
      input.diskPath,
      mimeType,
      input.sizeBytes,
      input.width ?? null,
      input.height ?? null,
      input.sha256,
      tagsJson,
      source,
      createdAt,
    );

    return {
      id: input.id,
      name: input.name,
      url: `/api/assets/${input.id}`,
      diskPath: input.diskPath,
      mimeType,
      sizeBytes: input.sizeBytes,
      width: input.width ?? null,
      height: input.height ?? null,
      sha256: input.sha256,
      tags,
      source,
      createdAt,
    };
  }

  getAssetById(id: string): AssetRecord | null {
    const db = this.ensureOpen();
    assertSafeId(id, "Asset ID");
    const row = db
      .prepare(
        `SELECT id, name, disk_path, mime_type, size_bytes, width, height, sha256, tags_json, source, created_at
         FROM assets
         WHERE id = ?`,
      )
      .get(id);
    return row ? mapAssetRow(row) : null;
  }

  findAssetBySha256(sha256: string): AssetRecord | null {
    const db = this.ensureOpen();
    const row = db
      .prepare(
        `SELECT id, name, disk_path, mime_type, size_bytes, width, height, sha256, tags_json, source, created_at
         FROM assets
         WHERE sha256 = ?
         ORDER BY created_at ASC, id ASC
         LIMIT 1`,
      )
      .get(sha256);
    return row ? mapAssetRow(row) : null;
  }

  findAssetsBySha256(sha256: string): AssetRecord[] {
    const db = this.ensureOpen();
    const rows = db
      .prepare(
        `SELECT id, name, disk_path, mime_type, size_bytes, width, height, sha256, tags_json, source, created_at
         FROM assets
         WHERE sha256 = ?
         ORDER BY created_at DESC, id DESC`,
      )
      .all(sha256);
    return rows.map(mapAssetRow);
  }

  countAssetReferencesByDiskPath(diskPath: string): number {
    const db = this.ensureOpen();
    const row = db
      .prepare("SELECT COUNT(*) AS count FROM assets WHERE disk_path = ?")
      .get(diskPath);
    return row ? asNumber(row.count, "count") : 0;
  }

  listAssets(query?: Partial<AssetListQuery>): AssetListResponse {
    const db = this.ensureOpen();
    const parsed = AssetListQuerySchema.parse(query ?? {});

    const filterClauses: string[] = [];
    const filterParams: SQLInputValue[] = [];

    if (parsed.source) {
      filterClauses.push("source = ?");
      filterParams.push(parsed.source);
    }

    const trimmedTag = parsed.tag?.trim();
    if (trimmedTag && trimmedTag.length > 0) {
      filterClauses.push(
        "EXISTS (SELECT 1 FROM json_each(assets.tags_json) WHERE lower(value) = lower(?))",
      );
      filterParams.push(trimmedTag);
    }

    const trimmedSearch = parsed.search?.trim();
    if (trimmedSearch && trimmedSearch.length > 0) {
      const pattern = `%${escapeLikePattern(trimmedSearch)}%`;
      filterClauses.push("(name LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\')");
      filterParams.push(pattern, pattern);
    }

    const baseWhere = filterClauses.length > 0 ? `WHERE ${filterClauses.join(" AND ")}` : "";
    const countRow = db
      .prepare(`SELECT COUNT(*) AS total FROM assets ${baseWhere}`)
      .get(...filterParams);
    const total = countRow ? asNumber(countRow.total, "total") : 0;

    const pageClauses = [...filterClauses];
    const pageParams = [...filterParams];

    if (parsed.cursor) {
      const cursor = decodeCursor(parsed.cursor);
      pageClauses.push("(created_at < ? OR (created_at = ? AND id < ?))");
      pageParams.push(cursor.createdAt, cursor.createdAt, cursor.id);
    }

    const pageWhere = pageClauses.length > 0 ? `WHERE ${pageClauses.join(" AND ")}` : "";
    const rows = db
      .prepare(
        `SELECT id, name, disk_path, mime_type, size_bytes, width, height, sha256, tags_json, source, created_at
         FROM assets
         ${pageWhere}
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
      .all(...pageParams, parsed.limit + 1);

    const hasMore = rows.length > parsed.limit;
    const pageRows = hasMore ? rows.slice(0, parsed.limit) : rows;
    const assets = pageRows.map(mapAssetRow);
    const lastAsset = assets[assets.length - 1];
    const nextCursor =
      hasMore && lastAsset ? encodeCursor(lastAsset.createdAt, lastAsset.id) : null;

    return {
      assets,
      nextCursor,
      total,
    };
  }

  /**
   * Atomically deletes an asset row and returns the remaining reference count
   * for its `disk_path`, so `LocalAssetStore` only unlinks the underlying file
   * when `remainingReferences === 0`.
   */
  deleteAssetRecord(id: string): DeleteAssetRecordResult {
    const db = this.ensureOpen();
    assertSafeId(id, "Asset ID");

    return this.transaction(() => {
      const existing = db.prepare("SELECT disk_path FROM assets WHERE id = ?").get(id);
      if (!existing) {
        return {
          deleted: false,
          diskPath: null,
          remainingReferences: 0,
        };
      }

      const diskPath = asString(existing.disk_path, "disk_path");
      db.prepare("DELETE FROM assets WHERE id = ?").run(id);

      const refRow = db
        .prepare("SELECT COUNT(*) AS count FROM assets WHERE disk_path = ?")
        .get(diskPath);
      const remainingReferences = refRow ? asNumber(refRow.count, "count") : 0;

      return {
        deleted: true,
        diskPath,
        remainingReferences,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // GEO Campaigns (Round 2: Q1-Q4 Commercial Attribution)
  // ---------------------------------------------------------------------------

  createCampaign(input: GeoCampaignCreateInput): GeoCampaign {
    const db = this.ensureOpen();
    const parsed = GeoCampaignCreateInputSchema.parse(input);
    const id = parsed.id ?? generateStorageId("camp");
    assertSafeId(id, "Campaign ID");

    const competitorsJson = JSON.stringify(parsed.competitors);
    const trackedQueriesJson = JSON.stringify(parsed.trackedQueries);
    assertNoBase64Images(competitorsJson);
    assertNoBase64Images(trackedQueriesJson);

    const timestamp = nowIso();
    const defaultAcvUsd = parsed.defaultAcvUsd ?? null;

    db.prepare(
      `INSERT INTO geo_campaigns (
         id, name, my_brand_name, my_url, competitors_json, tracked_queries_json,
         language, default_acv_usd, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      parsed.name,
      parsed.myBrandName,
      parsed.myUrl,
      competitorsJson,
      trackedQueriesJson,
      parsed.language,
      defaultAcvUsd,
      timestamp,
      timestamp,
    );

    const created = this.getCampaign(id);
    if (!created) {
      throw new StorageError("VALIDATION_ERROR", `Failed to reload campaign "${id}".`);
    }
    return created;
  }

  listCampaigns(): GeoCampaign[] {
    const db = this.ensureOpen();
    const rows = db
      .prepare(
        `SELECT id, name, my_brand_name, my_url, competitors_json, tracked_queries_json,
                language, default_acv_usd, created_at, updated_at
         FROM geo_campaigns
         ORDER BY updated_at DESC, id DESC`,
      )
      .all();
    return rows.map(mapCampaignRow);
  }

  getCampaign(id: string): GeoCampaign | null {
    const db = this.ensureOpen();
    assertSafeId(id, "Campaign ID");
    const row = db
      .prepare(
        `SELECT id, name, my_brand_name, my_url, competitors_json, tracked_queries_json,
                language, default_acv_usd, created_at, updated_at
         FROM geo_campaigns
         WHERE id = ?`,
      )
      .get(id);
    return row ? mapCampaignRow(row) : null;
  }

  updateCampaign(id: string, input: GeoCampaignUpdateInput): GeoCampaign | null {
    const db = this.ensureOpen();
    assertSafeId(id, "Campaign ID");
    const parsed = GeoCampaignUpdateInputSchema.parse(input);

    const existing = this.getCampaign(id);
    if (!existing) {
      return null;
    }

    const nextName = parsed.name ?? existing.name;
    const nextMyBrandName = parsed.myBrandName ?? existing.myBrandName;
    const nextMyUrl = parsed.myUrl ?? existing.myUrl;
    const nextCompetitors = parsed.competitors ?? existing.competitors;
    const nextTrackedQueries = parsed.trackedQueries ?? existing.trackedQueries;
    const nextLanguage = parsed.language ?? existing.language;
    const nextDefaultAcvUsd =
      parsed.defaultAcvUsd !== undefined ? parsed.defaultAcvUsd : (existing.defaultAcvUsd ?? null);

    const competitorsJson = JSON.stringify(nextCompetitors);
    const trackedQueriesJson = JSON.stringify(nextTrackedQueries);
    assertNoBase64Images(competitorsJson);
    assertNoBase64Images(trackedQueriesJson);

    const updatedAt = nowIso();
    db.prepare(
      `UPDATE geo_campaigns
       SET name = ?,
           my_brand_name = ?,
           my_url = ?,
           competitors_json = ?,
           tracked_queries_json = ?,
           language = ?,
           default_acv_usd = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(
      nextName,
      nextMyBrandName,
      nextMyUrl,
      competitorsJson,
      trackedQueriesJson,
      nextLanguage,
      nextDefaultAcvUsd,
      updatedAt,
      id,
    );

    return this.getCampaign(id);
  }

  deleteCampaign(id: string): boolean {
    const db = this.ensureOpen();
    assertSafeId(id, "Campaign ID");
    const result = db.prepare("DELETE FROM geo_campaigns WHERE id = ?").run(id);
    return Number(result.changes) > 0;
  }

  // ---------------------------------------------------------------------------
  // Citation Snapshots (Before / After AI Citation Tracking)
  // ---------------------------------------------------------------------------

  saveCitationSnapshot(input: CitationSnapshotCreateInput): CitationSnapshot {
    const db = this.ensureOpen();
    const parsed = CitationSnapshotCreateInputSchema.parse(input);
    assertSafeId(parsed.campaignId, "Campaign ID");

    const id = parsed.id ?? generateStorageId("snap");
    assertSafeId(id, "Citation snapshot ID");

    const reportJson = JSON.stringify(parsed.report);
    assertNoBase64Images(reportJson);

    const probeMode = parsed.probeMode ?? parsed.report.probeMode;
    const totalQueries = parsed.totalQueries ?? parsed.report.totalQueries;
    const myMentionCount = parsed.myMentionCount ?? parsed.report.myMentionCount;
    const myMentionRate = parsed.myMentionRate ?? parsed.report.myMentionRate;
    const myAvgRank = parsed.myAvgRank !== undefined ? parsed.myAvgRank : parsed.report.myAvgRank;
    const citedUrlCount = parsed.citedUrlCount ?? countCitedUrls(parsed.report);
    const createdAt = parsed.createdAt ?? nowIso();

    db.prepare(
      `INSERT INTO citation_snapshots (
         id, campaign_id, label, probe_mode, total_queries, my_mention_count,
         my_mention_rate, my_avg_rank, cited_url_count, report_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      parsed.campaignId,
      parsed.label,
      probeMode,
      totalQueries,
      myMentionCount,
      myMentionRate,
      myAvgRank,
      citedUrlCount,
      reportJson,
      createdAt,
    );

    const saved = this.getCitationSnapshot(id);
    if (!saved) {
      throw new StorageError("VALIDATION_ERROR", `Failed to reload citation snapshot "${id}".`);
    }
    return saved;
  }

  getCitationSnapshot(id: string): CitationSnapshot | null {
    const db = this.ensureOpen();
    assertSafeId(id, "Citation snapshot ID");
    const row = db
      .prepare(
        `SELECT id, campaign_id, label, probe_mode, total_queries, my_mention_count,
                my_mention_rate, my_avg_rank, cited_url_count, report_json, created_at
         FROM citation_snapshots
         WHERE id = ?`,
      )
      .get(id);
    return row ? mapCitationSnapshotRow(row) : null;
  }

  listCitationSnapshots(campaignId: string): CitationSnapshot[] {
    const db = this.ensureOpen();
    assertSafeId(campaignId, "Campaign ID");
    const rows = db
      .prepare(
        `SELECT id, campaign_id, label, probe_mode, total_queries, my_mention_count,
                my_mention_rate, my_avg_rank, cited_url_count, report_json, created_at
         FROM citation_snapshots
         WHERE campaign_id = ?
         ORDER BY created_at DESC, id DESC`,
      )
      .all(campaignId);
    return rows.map(mapCitationSnapshotRow);
  }

  deleteCitationSnapshot(id: string): boolean {
    const db = this.ensureOpen();
    assertSafeId(id, "Citation snapshot ID");
    const result = db.prepare("DELETE FROM citation_snapshots WHERE id = ?").run(id);
    return Number(result.changes) > 0;
  }

  // ---------------------------------------------------------------------------
  // Impact Metrics (Measured Referral Visits, Signups, Revenue & Cost)
  // ---------------------------------------------------------------------------

  recordImpactMetric(input: ImpactMetricInput): ImpactMetricRecord {
    const db = this.ensureOpen();
    const parsed = ImpactMetricInputSchema.parse(input);
    assertSafeId(parsed.campaignId, "Campaign ID");

    const id = parsed.id ?? generateStorageId("imp");
    assertSafeId(id, "Impact metric ID");

    const notes = parsed.notes ?? null;
    if (notes !== null) {
      assertNoBase64Images(notes);
    }

    const avgCustomerValueUsd = parsed.avgCustomerValueUsd ?? null;
    const estimatedLeadToPaidRate = parsed.estimatedLeadToPaidRate ?? null;
    const createdAt = parsed.createdAt ?? nowIso();

    db.prepare(
      `INSERT INTO impact_metrics (
         id, campaign_id, period_start, period_end, ai_referral_visits,
         social_referral_visits, signups, paid_conversions, actual_revenue_usd,
         campaign_cost_usd, avg_customer_value_usd, estimated_lead_to_paid_rate,
         notes, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      parsed.campaignId,
      parsed.periodStart,
      parsed.periodEnd,
      parsed.aiReferralVisits,
      parsed.socialReferralVisits,
      parsed.signups,
      parsed.paidConversions,
      parsed.actualRevenueUsd,
      parsed.campaignCostUsd,
      avgCustomerValueUsd,
      estimatedLeadToPaidRate,
      notes,
      createdAt,
    );

    return {
      id,
      campaignId: parsed.campaignId,
      periodStart: parsed.periodStart,
      periodEnd: parsed.periodEnd,
      aiReferralVisits: parsed.aiReferralVisits,
      socialReferralVisits: parsed.socialReferralVisits,
      signups: parsed.signups,
      paidConversions: parsed.paidConversions,
      actualRevenueUsd: parsed.actualRevenueUsd,
      campaignCostUsd: parsed.campaignCostUsd,
      avgCustomerValueUsd,
      estimatedLeadToPaidRate,
      notes,
      createdAt,
    };
  }

  listImpactMetrics(campaignId: string): ImpactMetricRecord[] {
    const db = this.ensureOpen();
    assertSafeId(campaignId, "Campaign ID");
    const rows = db
      .prepare(
        `SELECT id, campaign_id, period_start, period_end, ai_referral_visits,
                social_referral_visits, signups, paid_conversions, actual_revenue_usd,
                campaign_cost_usd, avg_customer_value_usd, estimated_lead_to_paid_rate,
                notes, created_at
         FROM impact_metrics
         WHERE campaign_id = ?
         ORDER BY period_end DESC, created_at DESC, id DESC`,
      )
      .all(campaignId);
    return rows.map(mapImpactMetricRow);
  }

  deleteImpactMetric(id: string): boolean {
    const db = this.ensureOpen();
    assertSafeId(id, "Impact metric ID");
    const result = db.prepare("DELETE FROM impact_metrics WHERE id = ?").run(id);
    return Number(result.changes) > 0;
  }
}

export async function openSqliteStorage(options?: SqliteStorageOptions): Promise<SqliteStorage> {
  return SqliteStorage.open(options);
}
