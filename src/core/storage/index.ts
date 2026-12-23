import path from "node:path";
import { getDataDir } from "../config.js";
import { type LocalAssetReader, LocalAssetStore } from "./local-assets.js";
import { openSqliteStorage, type PublisherMediaCache, type SqliteStorage } from "./sqlite.js";

export * from "./local-assets.js";
export * from "./sqlite.js";

export interface CreateLocalStorageOptions {
  dataDir?: string;
  dbPath?: string;
  assetsDir?: string;
}

export interface LocalStorageBundle {
  sqlite: SqliteStorage;
  assets: LocalAssetStore;
  mediaCache: PublisherMediaCache;
  assetReader: LocalAssetReader;
  dataDir: string;
  dbPath: string;
  assetsDir: string;
  close(): void;
}

/**
 * Convenience helper that lazily opens `SqliteStorage` and initializes
 * `LocalAssetStore` under the same `dataDir`.
 */
export async function createLocalStorage(
  options?: CreateLocalStorageOptions,
): Promise<LocalStorageBundle> {
  const dataDir = path.resolve(options?.dataDir ?? getDataDir());
  const dbPath = options?.dbPath ?? path.join(dataDir, "open-geo-studio.db");
  const assetsDir = path.resolve(options?.assetsDir ?? path.join(dataDir, "assets"));

  const sqlite = await openSqliteStorage({ dbPath });
  const assets = new LocalAssetStore({ storage: sqlite, assetsDir });

  return {
    sqlite,
    assets,
    mediaCache: sqlite.asMediaCache(),
    assetReader: assets.asAssetReader(),
    dataDir,
    dbPath,
    assetsDir,
    close: () => sqlite.close(),
  };
}
