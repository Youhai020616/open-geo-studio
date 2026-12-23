import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ConfigError,
  collectActiveSecrets,
  getConfigPath,
  getDataDir,
  getFontsCacheDir,
  getHomeDataDir,
  getRuntimeRulesPath,
  loadConfig,
  loadRuntimePlatformRules,
  maskSecret,
  redactSecret,
  toSettingsResponse,
  updateConfig,
} from "../../src/core/config.js";
import {
  AssetPathError,
  AssetValidationError,
  Base64PayloadRejectedError,
  createLocalStorage,
  DuplicateIdempotencyKeyError,
  extractImageDimensions,
  LocalAssetStore,
  MAX_ASSET_SIZE_BYTES,
  openSqliteStorage,
  resolveSafeAssetPath,
  SqliteStorage,
} from "../../src/core/storage/index.js";
import {
  DEFAULT_PLATFORM_RULES_DATASET,
  getActiveRulesDataset,
  getPlatformRule,
  HistorySummarySchema,
  resetPlatformRulesOverride,
  SettingsResponseSchema,
} from "../../src/shared/index.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix = "open-geo-studio-test-"): Promise<string> {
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

// -----------------------------------------------------------------------------
// Minimal valid binary fixtures for PNG / JPEG / GIF / WebP (VP8, VP8L, VP8X)
// -----------------------------------------------------------------------------

function makePngBuffer(width: number, height: number, extraPayload = ""): Buffer {
  const header = Buffer.alloc(24);
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  // IHDR chunk length (13)
  header.writeUInt32BE(13, 8);
  // IHDR type
  header.write("IHDR", 12, "ascii");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  const rest = Buffer.from([0x08, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  return Buffer.concat([header, rest, Buffer.from(extraPayload, "utf8")]);
}

function makeJpegBuffer(width: number, height: number): Buffer {
  // SOI (FF D8) + APP0 (FF E0, len 4) + SOF0 (FF C0, len 11) + EOI (FF D9)
  const buf = Buffer.alloc(23);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  // APP0 marker
  buf[2] = 0xff;
  buf[3] = 0xe0;
  buf.writeUInt16BE(4, 4);
  buf[6] = 0x00;
  buf[7] = 0x00;
  // SOF0 marker
  buf[8] = 0xff;
  buf[9] = 0xc0;
  buf.writeUInt16BE(11, 10);
  buf[12] = 8; // precision
  buf.writeUInt16BE(height, 13);
  buf.writeUInt16BE(width, 15);
  buf[17] = 3; // components
  buf[18] = 1;
  buf[19] = 0x11;
  buf[20] = 0;
  // EOI
  buf[21] = 0xff;
  buf[22] = 0xd9;
  return buf;
}

function makeGifBuffer(width: number, height: number): Buffer {
  const buf = Buffer.alloc(14);
  buf.write("GIF89a", 0, "ascii");
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  buf[13] = 0x3b; // trailer
  return buf;
}

function makeWebpVp8Buffer(width: number, height: number): Buffer {
  const buf = Buffer.alloc(32);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(24, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8 ", 12, "ascii");
  buf.writeUInt32LE(12, 16);
  // Frame tag (keyframe bit0 === 0)
  buf[20] = 0x00;
  buf[21] = 0x00;
  buf[22] = 0x00;
  // VP8 start code
  buf[23] = 0x9d;
  buf[24] = 0x01;
  buf[25] = 0x2a;
  buf.writeUInt16LE(width & 0x3fff, 26);
  buf.writeUInt16LE(height & 0x3fff, 28);
  return buf;
}

function makeWebpVp8lBuffer(width: number, height: number): Buffer {
  const buf = Buffer.alloc(26);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(18, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8L", 12, "ascii");
  buf.writeUInt32LE(6, 16);
  buf[20] = 0x2f; // VP8L signature
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  buf.writeUInt32LE(bits >>> 0, 21);
  return buf;
}

function makeWebpVp8xBuffer(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(22, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8X", 12, "ascii");
  buf.writeUInt32LE(10, 16);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  buf[24] = wMinus1 & 0xff;
  buf[25] = (wMinus1 >> 8) & 0xff;
  buf[26] = (wMinus1 >> 16) & 0xff;
  buf[27] = hMinus1 & 0xff;
  buf[28] = (hMinus1 >> 8) & 0xff;
  buf[29] = (hMinus1 >> 16) & 0xff;
  return buf;
}

describe("SqliteStorage migrations and PRAGMAs", () => {
  it("runs idempotent migrations in :memory: with foreign_keys and busy_timeout enabled", async () => {
    const storage = await openSqliteStorage({ dbPath: ":memory:" });
    try {
      expect(storage.getAppliedMigrations().map((m) => m.version)).toEqual([1, 2]);
      expect(storage.runMigrations()).toEqual([]);
      expect(storage.getPragma("foreign_keys")).toBe(1);
      expect(storage.getPragma("busy_timeout")).toBe(5000);
    } finally {
      storage.close();
    }
  });

  it("enables WAL mode for file-backed SQLite and stays idempotent across reopen", async () => {
    const dir = await makeTempDir();
    const dbPath = path.join(dir, "nested", "open-geo-studio.db");

    const storage1 = await SqliteStorage.open({ dbPath });
    try {
      expect(String(storage1.getPragma("journal_mode")).toLowerCase()).toBe("wal");
      expect(storage1.getPragma("foreign_keys")).toBe(1);
      expect(storage1.getPragma("busy_timeout")).toBe(5000);
      storage1.upsertCurrentBrandProfile({
        name: "OpenGEO Studio",
        url: "https://example.com",
        dna: {
          name: "OpenGEO Studio",
          product: "Local-first GEO toolkit",
          advantages: ["Zero-key audit"],
          audience: "Developers",
          voice: "Technical",
          keywords: ["GEO", "llms.txt"],
        },
      });
    } finally {
      storage1.close();
    }

    const storage2 = await SqliteStorage.open({ dbPath });
    try {
      expect(storage2.runMigrations()).toEqual([]);
      const profile = storage2.getCurrentBrandProfile();
      expect(profile?.name).toBe("OpenGEO Studio");
      expect(profile?.dna.keywords).toEqual(["GEO", "llms.txt"]);
    } finally {
      storage2.close();
    }
  });
});

describe("BrandProfile repository", () => {
  it("supports upsertCurrentBrandProfile, getCurrentBrandProfile, and getBrandProfile", async () => {
    const storage = await openSqliteStorage({ dbPath: ":memory:" });
    try {
      expect(storage.getCurrentBrandProfile()).toBeNull();

      const created = storage.upsertCurrentBrandProfile({
        name: "Acme AI",
        url: "https://acme.example",
        dna: {
          name: "Acme AI",
          product: "Developer analytics",
          advantages: ["Fast", "Open source"],
          audience: "Engineering teams",
          voice: "Concise",
          keywords: ["analytics"],
        },
      });
      expect(created.id).toBe("brand_default");
      expect(created.name).toBe("Acme AI");

      const updated = storage.upsertCurrentBrandProfile({
        name: "Acme AI v2",
        url: "https://acme.example/v2",
        dna: {
          name: "Acme AI v2",
          product: "Developer analytics platform",
          advantages: ["Fast", "Open source", "Local-first"],
          audience: "Engineering teams",
          voice: "Direct",
          keywords: ["analytics", "geo"],
        },
      });
      expect(updated.id).toBe("brand_default");
      expect(updated.name).toBe("Acme AI v2");
      expect(updated.dna.advantages).toHaveLength(3);

      expect(storage.getCurrentBrandProfile()?.name).toBe("Acme AI v2");
      expect(storage.getBrandProfile("brand_default")?.url).toBe("https://acme.example/v2");
      expect(storage.getBrandProfile("nonexistent")).toBeNull();
    } finally {
      storage.close();
    }
  });
});

describe("History repository", () => {
  it("paginates summaries by cursor without selecting payload_json and loads full detail on demand", async () => {
    const storage = await openSqliteStorage({ dbPath: ":memory:" });
    try {
      const largeBody = "A".repeat(25_000);
      const timestamps = [
        "2026-12-23T01:00:00.000Z",
        "2026-12-23T02:00:00.000Z",
        "2026-12-23T02:00:00.000Z", // deliberate timestamp tie to verify id DESC tie-break
        "2026-12-23T03:00:00.000Z",
        "2026-12-23T04:00:00.000Z",
      ];

      const createdIds: string[] = [];
      for (let i = 0; i < timestamps.length; i += 1) {
        const id = `hist_00${i + 1}`;
        createdIds.push(id);
        storage.createHistoryItem({
          id,
          type: i % 2 === 0 ? "article" : "geo_audit",
          title: `History Entry ${i + 1}`,
          summary: `Short summary #${i + 1}`,
          score: 70 + i * 5,
          platform: i % 2 === 0 ? "zhihu" : null,
          payload: { markdown: largeBody, index: i + 1 },
          createdAt: timestamps[i],
        });
      }

      const page1 = storage.listHistorySummaries({ limit: 2 });
      expect(page1.total).toBe(5);
      expect(page1.items.map((item) => item.id)).toEqual(["hist_005", "hist_004"]);
      expect(page1.nextCursor).not.toBeNull();

      // Verify summaries strictly exclude payload_json and remain tiny.
      for (const item of page1.items) {
        HistorySummarySchema.parse(item);
        expect("payload" in item).toBe(false);
        expect("payload_json" in item).toBe(false);
      }
      expect(JSON.stringify(page1).length).toBeLessThan(2048);

      const page2 = storage.listHistorySummaries({
        limit: 2,
        cursor: page1.nextCursor ?? undefined,
      });
      // Tie-break on same timestamp 02:00:00.000Z -> hist_003 before hist_002
      expect(page2.items.map((item) => item.id)).toEqual(["hist_003", "hist_002"]);
      expect(page2.nextCursor).not.toBeNull();

      const page3 = storage.listHistorySummaries({
        limit: 2,
        cursor: page2.nextCursor ?? undefined,
      });
      expect(page3.items.map((item) => item.id)).toEqual(["hist_001"]);
      expect(page3.nextCursor).toBeNull();

      // Filter by type
      const auditsOnly = storage.listHistorySummaries({ type: "geo_audit" });
      expect(auditsOnly.total).toBe(2);
      expect(auditsOnly.items.every((item) => item.type === "geo_audit")).toBe(true);

      // Full detail retrieves payload on demand
      const detail = storage.getHistoryDetail("hist_005");
      expect(detail).not.toBeNull();
      expect(detail?.id).toBe("hist_005");
      expect((detail?.payload as { markdown?: string } | undefined)?.markdown).toHaveLength(25_000);

      expect(storage.deleteHistoryItem("hist_005")).toBe(true);
      expect(storage.getHistoryDetail("hist_005")).toBeNull();
    } finally {
      storage.close();
    }
  });

  it("rejects any history payload containing data:image/ Base64 strings", async () => {
    const storage = await openSqliteStorage({ dbPath: ":memory:" });
    try {
      expect(() =>
        storage.createHistoryItem({
          type: "article",
          title: "Bad Base64 Article",
          payload: {
            markdown: "# Hello\n\n![inline](data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==)",
          },
        }),
      ).toThrow(Base64PayloadRejectedError);

      expect(() =>
        storage.createHistoryItem({
          type: "visual_card",
          title: "Nested Base64 Card",
          payload: {
            nested: {
              image: "DATA:IMAGE/WEBP;base64,UklGRh4AAABXRUJQ",
            },
          },
        }),
      ).toThrow(Base64PayloadRejectedError);

      expect(storage.listHistorySummaries().total).toBe(0);
    } finally {
      storage.close();
    }
  });
});

describe("LocalAssetStore validation, dimensions, dedup, and reference-counted deletion", () => {
  it("accepts valid PNG, JPEG, GIF, and WebP (VP8/VP8L/VP8X) with pure-TS dimension extraction", async () => {
    const dir = await makeTempDir();
    const bundle = await createLocalStorage({ dataDir: dir });
    try {
      const png = await bundle.assets.saveAsset({
        buffer: makePngBuffer(1200, 675),
        name: "hero.png",
        declaredMimeType: "image/png",
        tags: ["hero", "16:9"],
        source: "card_satori",
      });
      expect(png.mimeType).toBe("image/png");
      expect(png.width).toBe(1200);
      expect(png.height).toBe(675);
      expect(png.url).toBe(`/api/assets/${png.id}`);
      expect(png.diskPath).toMatch(/^[a-f0-9]{12}_ast_[a-f0-9]{16}\.png$/);

      const jpeg = await bundle.assets.saveAsset({
        buffer: makeJpegBuffer(800, 600),
        name: "photo.jpg",
        declaredMimeType: "image/jpeg",
      });
      expect(jpeg.mimeType).toBe("image/jpeg");
      expect(jpeg.width).toBe(800);
      expect(jpeg.height).toBe(600);

      const gif = await bundle.assets.saveAsset({
        buffer: makeGifBuffer(320, 240),
        name: "anim.gif",
        declaredMimeType: "image/gif",
      });
      expect(gif.mimeType).toBe("image/gif");
      expect(gif.width).toBe(320);
      expect(gif.height).toBe(240);

      const webpLossy = await bundle.assets.saveAsset({
        buffer: makeWebpVp8Buffer(640, 480),
        name: "lossy.webp",
      });
      expect(webpLossy.mimeType).toBe("image/webp");
      expect(webpLossy.width).toBe(640);
      expect(webpLossy.height).toBe(480);

      expect(extractImageDimensions(makeWebpVp8lBuffer(1080, 1440), "image/webp")).toEqual({
        width: 1080,
        height: 1440,
      });
      expect(extractImageDimensions(makeWebpVp8xBuffer(1080, 1080), "image/webp")).toEqual({
        width: 1080,
        height: 1080,
      });

      const tagged = bundle.assets.listAssets({ tag: "HERO" });
      expect(tagged.total).toBe(1);
      expect(tagged.assets[0]?.id).toBe(png.id);

      const readerResult = await bundle.assetReader.readAsset({ assetId: png.id });
      expect(readerResult.mimeType).toBe("image/png");
      expect(readerResult.filename).toBe("hero.png");
      expect(readerResult.buffer.byteLength).toBe(png.sizeBytes);
    } finally {
      bundle.close();
    }
  });

  it("rejects SVG, forged extensions, fake .png text bytes, >10 MiB files, and path traversal", async () => {
    const dir = await makeTempDir();
    const storage = await openSqliteStorage({ dbPath: ":memory:" });
    const store = new LocalAssetStore({ storage, dataDir: dir });
    try {
      // Raw SVG payload
      await expect(
        store.saveAsset({
          buffer: Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
          ),
          name: "xss.svg",
          declaredMimeType: "image/svg+xml",
        }),
      ).rejects.toMatchObject({ code: "SVG_FORBIDDEN" });

      // SVG disguised with .png filename
      await expect(
        store.saveAsset({
          buffer: Buffer.from('<?xml version="1.0"?><svg></svg>'),
          name: "disguised.png",
        }),
      ).rejects.toMatchObject({ code: "SVG_FORBIDDEN" });

      // Fake .png containing plain text bytes
      await expect(
        store.saveAsset({
          buffer: Buffer.from("not actually a png file", "utf8"),
          name: "fake.png",
          declaredMimeType: "image/png",
        }),
      ).rejects.toMatchObject({ code: "UNSUPPORTED_MEDIA_TYPE" });

      // Forged extension: JPEG bytes masquerading as .png
      await expect(
        store.saveAsset({
          buffer: makeJpegBuffer(100, 100),
          name: "forged.png",
        }),
      ).rejects.toMatchObject({ code: "EXTENSION_MISMATCH" });

      // Declared MIME mismatch
      await expect(
        store.saveAsset({
          buffer: makePngBuffer(100, 100),
          name: "real.png",
          declaredMimeType: "image/jpeg",
        }),
      ).rejects.toMatchObject({ code: "MIME_MISMATCH" });

      // Over 10 MiB limit
      const oversized = Buffer.alloc(MAX_ASSET_SIZE_BYTES + 1);
      makePngBuffer(10, 10).copy(oversized, 0);
      await expect(
        store.saveAsset({
          buffer: oversized,
          name: "huge.png",
        }),
      ).rejects.toThrow(AssetValidationError);
      await expect(
        store.saveAsset({
          buffer: oversized,
          name: "huge.png",
        }),
      ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });

      // Path traversal guards
      await expect(store.readAssetFile("../secret")).rejects.toThrow(AssetPathError);
      await expect(store.deleteAsset("a/b")).rejects.toThrow(AssetPathError);
      expect(() => resolveSafeAssetPath(store.assetsDir, "../../etc/passwd")).toThrow(
        AssetPathError,
      );
      expect(() => resolveSafeAssetPath(store.assetsDir, "/etc/passwd")).toThrow(AssetPathError);
    } finally {
      storage.close();
    }
  });

  it("deduplicates identical bytes on disk and only unlinks physical file when last reference is deleted", async () => {
    const dir = await makeTempDir();
    const bundle = await createLocalStorage({ dataDir: dir });
    try {
      const pngBytes = makePngBuffer(1080, 1440, "unique-card-bytes");

      const first = await bundle.assets.saveAsset({
        buffer: pngBytes,
        name: "cover-v1.png",
        tags: ["xhs"],
      });
      const second = await bundle.assets.saveAsset({
        buffer: pngBytes,
        name: "cover-v2.png",
        tags: ["zhihu"],
      });

      expect(first.id).not.toBe(second.id);
      expect(first.sha256).toBe(second.sha256);
      expect(first.diskPath).toBe(second.diskPath);
      expect(first.diskPath).toBeDefined();

      const physicalFiles = await fs.readdir(bundle.assetsDir);
      expect(physicalFiles).toHaveLength(1);
      expect(bundle.sqlite.countAssetReferencesByDiskPath(first.diskPath ?? "")).toBe(2);

      // Deleting 1 of 2 references MUST preserve the physical disk file
      const del1 = await bundle.assets.deleteAsset(first.id);
      expect(del1).toEqual({ deleted: true, fileUnlinked: false, remainingReferences: 1 });
      expect(await bundle.assets.readAssetFile(first.id)).toBeNull();

      const readSecond = await bundle.assets.readAssetFile(second.id);
      expect(readSecond).not.toBeNull();
      expect(readSecond?.buffer.equals(pngBytes)).toBe(true);
      expect(await fs.readdir(bundle.assetsDir)).toHaveLength(1);

      // Deleting last reference MUST remove the physical disk file
      const del2 = await bundle.assets.deleteAsset(second.id);
      expect(del2).toEqual({ deleted: true, fileUnlinked: true, remainingReferences: 0 });
      expect(await bundle.assets.readAssetFile(second.id)).toBeNull();
      expect(await fs.readdir(bundle.assetsDir)).toHaveLength(0);
    } finally {
      bundle.close();
    }
  });
});

describe("publisher_media_cache and publish_logs repositories", () => {
  it("supports publisher_media_cache CRUD and isolated adapter namespaces", async () => {
    const storage = await openSqliteStorage({ dbPath: ":memory:" });
    try {
      const cache = storage.asMediaCache();
      expect(cache.get("freepost", "fp_hash_1")).toBeNull();

      const saved = cache.set({
        adapterId: "freepost",
        fingerprint: "fp_hash_1",
        externalMediaId: "cm_media_001",
        mimeType: "image/png",
      });
      expect(saved.externalMediaId).toBe("cm_media_001");

      // Isolated by adapterId
      expect(cache.get("other-adapter", "fp_hash_1")).toBeNull();

      // Update overwrites cleanly
      cache.set({
        adapterId: "freepost",
        fingerprint: "fp_hash_1",
        externalMediaId: "cm_media_002",
        mimeType: "image/webp",
      });
      const reloaded = storage.getCachedMedia("freepost", "fp_hash_1");
      expect(reloaded?.externalMediaId).toBe("cm_media_002");
      expect(reloaded?.mimeType).toBe("image/webp");

      expect(cache.delete("freepost", "fp_hash_1")).toBe(true);
      expect(cache.delete("freepost", "fp_hash_1")).toBe(false);
      expect(cache.get("freepost", "fp_hash_1")).toBeNull();
    } finally {
      storage.close();
    }
  });

  it("enforces publish_logs idempotency_key uniqueness, replay updates, and cascade deletion", async () => {
    const storage = await openSqliteStorage({ dbPath: ":memory:" });
    try {
      const history = storage.createHistoryItem({
        type: "repurpose",
        title: "XHS Citation Post",
        platform: "xiaohongshu",
        payload: { content: "Short note" },
      });

      const key = "open-geo-studio-v1-0123456789abcdef01234567";
      const first = storage.recordPublishLog({
        historyItemId: history.id,
        adapterId: "freepost",
        platform: "xiaohongshu",
        targetAccountId: "acc_xhs_01",
        idempotencyKey: key,
        status: "draft_saved",
        replayed: false,
        externalId: "post_abc",
        externalUrl: "https://freepost.io/posts",
      });
      expect(first.replayed).toBe(false);
      expect(storage.findPublishLogByIdempotencyKey(key)?.id).toBe(first.id);

      // Strict insert raises DuplicateIdempotencyKeyError via SQLite UNIQUE constraint
      expect(() =>
        storage.recordPublishLog(
          {
            historyItemId: history.id,
            adapterId: "freepost",
            idempotencyKey: key,
            status: "draft_saved",
          },
          { onConflict: "throw" },
        ),
      ).toThrow(DuplicateIdempotencyKeyError);

      // Default upsert handles replay idempotently without creating duplicate rows
      const replayed = storage.recordPublishLog({
        historyItemId: history.id,
        adapterId: "freepost",
        platform: "xiaohongshu",
        targetAccountId: "acc_xhs_01",
        idempotencyKey: key,
        status: "draft_saved",
        replayed: true,
        externalId: "post_abc",
        externalUrl: "https://freepost.io/posts",
      });
      expect(replayed.id).toBe(first.id);
      expect(replayed.replayed).toBe(true);
      expect(storage.listPublishLogs(history.id)).toHaveLength(1);

      // Deleting parent history item cascades to publish_logs
      expect(storage.deleteHistoryItem(history.id)).toBe(true);
      expect(storage.findPublishLogByIdempotencyKey(key)).toBeNull();
      expect(storage.listPublishLogs(history.id)).toHaveLength(0);
    } finally {
      storage.close();
    }
  });
});

describe("config.ts permissions, precedence, secret masking/redaction, and runtime rules", () => {
  it("resolves default paths under ~/.open-geo-studio and respects OPEN_GEO_DATA_DIR", async () => {
    const fakeHome = await makeTempDir("open-geo-home-");
    const env: NodeJS.ProcessEnv = {};

    expect(getHomeDataDir({ homeDir: fakeHome, env })).toBe(
      path.join(fakeHome, ".open-geo-studio"),
    );
    expect(getDataDir({ homeDir: fakeHome, env })).toBe(
      path.join(fakeHome, ".open-geo-studio", "data"),
    );
    expect(getConfigPath({ homeDir: fakeHome, env })).toBe(
      path.join(fakeHome, ".open-geo-studio", "config.json"),
    );
    expect(getRuntimeRulesPath({ homeDir: fakeHome, env })).toBe(
      path.join(fakeHome, ".open-geo-studio", "rules", "platform-rules-2026.json"),
    );
    expect(getFontsCacheDir({ homeDir: fakeHome, env })).toBe(
      path.join(fakeHome, ".open-geo-studio", "fonts"),
    );

    const customDataEnv: NodeJS.ProcessEnv = { OPEN_GEO_DATA_DIR: "~/custom-geo-data" };
    expect(getDataDir({ homeDir: fakeHome, env: customDataEnv })).toBe(
      path.join(fakeHome, "custom-geo-data"),
    );
  });

  it("writes config.json with 0600 permissions and enforces undefined/null/string update semantics", async () => {
    const fakeHome = await makeTempDir("open-geo-cfg-");
    const env: NodeJS.ProcessEnv = {};
    const opts = { homeDir: fakeHome, env };

    const initial = await updateConfig(
      {
        llm: {
          provider: "openai",
          model: "gpt-4o-mini",
          apiKey: "sk-proj-secret12349f2a",
        },
        publishers: {
          freepost: {
            apiKey: "fp_live_key_9999abcd",
            baseUrl: "https://freepost.io",
          },
        },
      },
      opts,
    );

    SettingsResponseSchema.parse(initial);
    expect(initial.llm.apiKey).toEqual({
      configured: true,
      hint: "sk-***9f2a",
      source: "config",
    });
    expect(initial.publishers.freepost.apiKey).toEqual({
      configured: true,
      hint: "fp_***abcd",
      source: "config",
    });
    // Ensure raw secrets never appear in SettingsResponse
    const serializedResponse = JSON.stringify(initial);
    expect(serializedResponse).not.toContain("sk-proj-secret12349f2a");
    expect(serializedResponse).not.toContain("fp_live_key_9999abcd");

    // Verify POSIX 0600 permissions on config.json
    const configPath = getConfigPath(opts);
    const stat = await fs.stat(configPath);
    expect(stat.mode & 0o777).toBe(0o600);

    // 1) Omitted (`undefined`) secret MUST preserve existing secret (prevents masked overwrite bug)
    const afterModelChange = await updateConfig(
      {
        llm: { model: "gpt-4.1-mini" },
      },
      opts,
    );
    expect(afterModelChange.llm.model).toBe("gpt-4.1-mini");
    expect(afterModelChange.llm.apiKey).toEqual({
      configured: true,
      hint: "sk-***9f2a",
      source: "config",
    });
    const loadedAfterPreserve = await loadConfig(opts);
    expect(loadedAfterPreserve.llm.apiKey.value).toBe("sk-proj-secret12349f2a");

    // 2) Explicit `null` clears the secret while keeping other secrets intact
    const afterClear = await updateConfig(
      {
        llm: { apiKey: null },
      },
      opts,
    );
    expect(afterClear.llm.apiKey).toEqual({
      configured: false,
      hint: null,
      source: "none",
    });
    expect(afterClear.publishers.freepost.apiKey.configured).toBe(true);

    // 3) Non-empty string replaces existing secret
    const afterReplace = await updateConfig(
      {
        publishers: {
          freepost: { apiKey: "fp_rotated_token_7777" },
        },
      },
      opts,
    );
    expect(afterReplace.publishers.freepost.apiKey).toEqual({
      configured: true,
      hint: "fp_***7777",
      source: "config",
    });
    expect((await loadConfig(opts)).publishers.freepost.apiKey.value).toBe("fp_rotated_token_7777");

    // 4) Empty string must be rejected by schema
    await expect(updateConfig({ llm: { apiKey: "" } }, opts)).rejects.toThrow();
  });

  it("enforces local precedence (override > config.json > env) and disables config.json in hosted mode", async () => {
    const fakeHome = await makeTempDir("open-geo-prec-");

    // Write local config.json first
    await updateConfig(
      {
        llm: { provider: "openai", model: "config-model", apiKey: "sk-from-config-1111" },
        publishers: { freepost: { apiKey: "fp-from-config-2222" } },
      },
      { homeDir: fakeHome, env: {} },
    );

    const env: NodeJS.ProcessEnv = {
      OPEN_GEO_LLM_PROVIDER: "openai",
      OPEN_GEO_LLM_MODEL: "env-model",
      OPENAI_API_KEY: "sk-from-env-3333",
      FREEPOST_API_KEY: "fp-from-env-4444",
    };

    // Local mode: config.json beats process.env
    const localResolved = await loadConfig({ homeDir: fakeHome, env });
    expect(localResolved.llm.model).toBe("config-model");
    expect(localResolved.llm.apiKey).toEqual({ value: "sk-from-config-1111", source: "config" });

    // Local mode: explicit override beats config.json
    const overrideResolved = await loadConfig({
      homeDir: fakeHome,
      env,
      overrides: {
        llm: { model: "override-model", apiKey: "sk-from-override-5555" },
      },
    });
    expect(overrideResolved.llm.model).toBe("override-model");
    expect(overrideResolved.llm.apiKey.value).toBe("sk-from-override-5555");

    // Hosted mode: NEVER reads or writes config.json
    const hostedEnv: NodeJS.ProcessEnv = { ...env, OPEN_GEO_MODE: "hosted" };
    const hostedResolved = await loadConfig({ homeDir: fakeHome, env: hostedEnv });
    expect(hostedResolved.mode).toBe("hosted");
    expect(hostedResolved.writable).toBe(false);
    expect(hostedResolved.configPath).toBeNull();
    expect(hostedResolved.llm.model).toBe("env-model");
    expect(hostedResolved.llm.apiKey).toEqual({ value: "sk-from-env-3333", source: "env" });
    expect(toSettingsResponse(hostedResolved).configPath).toBeNull();

    await expect(
      updateConfig({ llm: { model: "blocked" } }, { homeDir: fakeHome, env: hostedEnv }),
    ).rejects.toThrow(ConfigError);
    await expect(
      updateConfig({ llm: { model: "blocked" } }, { homeDir: fakeHome, env: hostedEnv }),
    ).rejects.toMatchObject({ code: "HOSTED_MODE_READ_ONLY" });
  });

  it("masks secrets safely and redacts secrets including URL-encoded forms", () => {
    expect(maskSecret("sk-proj-abcdefgh9f2a")).toEqual({
      configured: true,
      hint: "sk-***9f2a",
      source: "config",
    });
    expect(maskSecret("short")).toEqual({
      configured: true,
      hint: "***",
      source: "config",
    });
    expect(maskSecret(null)).toEqual({
      configured: false,
      hint: null,
      source: "none",
    });

    const keyWithSpecialChars = "fp_live_abc+def/ghi=9999";
    const errText = `Auth failed for Bearer ${keyWithSpecialChars} at https://freepost.io?k=${encodeURIComponent(keyWithSpecialChars)}`;
    const redacted = redactSecret(errText, [keyWithSpecialChars, undefined, null, ""]);
    expect(redacted).not.toContain(keyWithSpecialChars);
    expect(redacted).not.toContain(encodeURIComponent(keyWithSpecialChars));
    expect(redacted).toBe("Auth failed for Bearer [REDACTED] at https://freepost.io?k=[REDACTED]");

    const active = collectActiveSecrets({
      mode: "local",
      writable: true,
      homeDir: "/tmp",
      dataDir: "/tmp/data",
      configPath: "/tmp/config.json",
      databasePath: "/tmp/data/open-geo-studio.db",
      assetsDir: "/tmp/data/assets",
      rulesOverridePath: "/tmp/rules/platform-rules-2026.json",
      fontsCacheDir: "/tmp/fonts",
      host: "127.0.0.1",
      port: 3001,
      accessToken: "tok_123456",
      cjkFontPath: undefined,
      llm: {
        provider: "openai",
        model: "gpt-4o-mini",
        baseURL: undefined,
        temperature: undefined,
        apiKey: { value: "sk-test-secret", source: "config" },
      },
      publishers: {
        freepost: {
          apiKey: { value: "fp-test-secret", source: "env" },
          baseUrl: "https://freepost.io",
        },
        webhook: {
          url: undefined,
          secret: { value: undefined, source: "none" },
        },
      },
    });
    expect(active).toEqual(["sk-test-secret", "fp-test-secret", "tok_123456"]);
  });

  it("loads offline runtime platform rules override from ~/.open-geo-studio/rules/platform-rules-2026.json", async () => {
    const fakeHome = await makeTempDir("open-geo-rules-");
    const env: NodeJS.ProcessEnv = {};

    // Missing file -> returns loaded: false gracefully without network calls
    const missing = await loadRuntimePlatformRules({ homeDir: fakeHome, env });
    expect(missing.loaded).toBe(false);
    expect(missing.error).toBeUndefined();

    // Write valid customized rules snapshot
    const overrideDataset = structuredClone(DEFAULT_PLATFORM_RULES_DATASET);
    const xhs = overrideDataset.platforms.find((p) => p.id === "xiaohongshu");
    if (xhs) {
      xhs.titleMax = 25;
    }
    const rulesPath = getRuntimeRulesPath({ homeDir: fakeHome, env });
    await fs.mkdir(path.dirname(rulesPath), { recursive: true });
    await fs.writeFile(rulesPath, JSON.stringify(overrideDataset), "utf8");

    const loaded = await loadRuntimePlatformRules({ homeDir: fakeHome, env });
    expect(loaded.loaded).toBe(true);
    expect(loaded.platformCount).toBe(overrideDataset.platforms.length);
    expect(getPlatformRule("xiaohongshu").titleMax).toBe(25);
    expect(getActiveRulesDataset().platforms.length).toBeGreaterThanOrEqual(22);

    // Invalid JSON file returns error cleanly without crashing
    resetPlatformRulesOverride();
    await fs.writeFile(rulesPath, "{not-valid-json", "utf8");
    const corrupt = await loadRuntimePlatformRules({ homeDir: fakeHome, env });
    expect(corrupt.loaded).toBe(false);
    expect(corrupt.error).toBeDefined();
    expect(getPlatformRule("xiaohongshu").titleMax).toBe(20);
  });
});
