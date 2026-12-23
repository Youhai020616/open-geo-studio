import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface LoadedFontFace {
  name: string;
  data: Buffer;
  weight: 400 | 700;
  style: "normal";
  sourcePath: string;
}

export const BUNDLED_LATIN_FONT_FAMILY = "Inter";
export const CJK_FONT_FAMILY = "Noto Sans SC";
export const BUNDLED_REGULAR_FILENAME = "Inter-Regular.woff";
export const BUNDLED_BOLD_FILENAME = "Inter-Bold.woff";

export const NOTO_SANS_SC_URL =
  "https://raw.githubusercontent.com/notofonts/noto-cjk/Sans2.004/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf";
export const NOTO_SANS_SC_SHA256 =
  "2c76254f6fc379fddfce0a7e84fb5385bb135d3e399294f6eeb6680d0365b74b";
export const NOTO_SANS_SC_CACHE_FILENAME = "NotoSansSC-Regular.otf";

const CJK_REGEX =
  /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3000-\u303F\u3040-\u30FF\uAC00-\uD7AF\uFF00-\uFFEF]/;

const SYSTEM_CJK_FONT_CANDIDATES: readonly string[] = [
  // Linux (Debian / Ubuntu / Alpine / Docker Noto CJK)
  "/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf",
  "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.otf",
  "/usr/share/fonts/noto-cjk/NotoSansCJKsc-Regular.otf",
  "/usr/share/fonts/noto-cjk/NotoSansSC-Regular.otf",
  "/usr/share/fonts/truetype/noto/NotoSansSC-Regular.ttf",
  "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttf",
  "/usr/share/fonts/truetype/wqy/wqy-microhei.ttf",
  "/usr/share/fonts/opentype/ipafont-gothic/ipagp.ttf",
  "/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf",
  // macOS
  "/Library/Fonts/NotoSansSC-Regular.otf",
  "/Library/Fonts/SourceHanSansSC-Regular.otf",
  "/Library/Fonts/Arial Unicode.ttf",
  // Windows
  "C:\\Windows\\Fonts\\simhei.ttf",
  "C:\\Windows\\Fonts\\msyh.ttf",
];

const SYSTEM_FONT_SCAN_DIRS: readonly string[] = [
  "/usr/share/fonts",
  "/usr/local/share/fonts",
  "/Library/Fonts",
];

const CJK_FILENAME_HINT_RE =
  /(?:noto.*(?:cjk|sc|hans)|sourcehan(?:sans|serif).*sc|wqy|pingfang|simhei|simsun|msyh|ipag|droidsansfallback)/i;

export class CjkFontUnavailableError extends Error {
  readonly code = "CJK_FONT_UNAVAILABLE";

  constructor(message: string) {
    super(message);
    this.name = "CjkFontUnavailableError";
  }
}

export function hasCjk(text: string): boolean {
  return CJK_REGEX.test(text);
}

export function isUnsupportedCollectionFont(filePath: string): boolean {
  return /\.(?:ttc|otc)$/i.test(filePath.trim());
}

export function getDefaultFontsCacheDir(): string {
  const envDataDir = process.env.OPEN_GEO_DATA_DIR?.trim();
  if (envDataDir) {
    return path.resolve(envDataDir, "..", "fonts");
  }
  return path.join(os.homedir(), ".open-geo-studio", "fonts");
}

async function fileReadable(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, fsConstants.R_OK);
    const stat = await fs.stat(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/**
 * Resolves `assets/fonts/` relative to `import.meta.url` so it works identically
 * when executed from `src/core/providers/image/` (tsx/vitest) or compiled `dist/`.
 */
export async function resolveBundledFontsDir(): Promise<string> {
  const currentFile = fileURLToPath(import.meta.url);
  const currentDir = path.dirname(currentFile);

  const candidates = [
    path.resolve(currentDir, "../../../../assets/fonts"),
    path.resolve(currentDir, "../../../assets/fonts"),
    path.resolve(currentDir, "../../assets/fonts"),
    path.resolve(currentDir, "../assets/fonts"),
    path.resolve(process.cwd(), "assets/fonts"),
  ];

  for (const dir of candidates) {
    const regularPath = path.join(dir, BUNDLED_REGULAR_FILENAME);
    const boldPath = path.join(dir, BUNDLED_BOLD_FILENAME);
    if ((await fileReadable(regularPath)) && (await fileReadable(boldPath))) {
      return dir;
    }
  }

  throw new Error(
    `Bundled Latin fonts (${BUNDLED_REGULAR_FILENAME}, ${BUNDLED_BOLD_FILENAME}) not found. Checked: ${candidates.join(", ")}`,
  );
}

let cachedLatinFontsPromise: Promise<LoadedFontFace[]> | null = null;

export async function loadBundledLatinFonts(): Promise<LoadedFontFace[]> {
  if (!cachedLatinFontsPromise) {
    cachedLatinFontsPromise = (async () => {
      const dir = await resolveBundledFontsDir();
      const regularPath = path.join(dir, BUNDLED_REGULAR_FILENAME);
      const boldPath = path.join(dir, BUNDLED_BOLD_FILENAME);
      const [regularData, boldData] = await Promise.all([
        fs.readFile(regularPath),
        fs.readFile(boldPath),
      ]);
      return [
        {
          name: BUNDLED_LATIN_FONT_FAMILY,
          data: regularData,
          weight: 400 as const,
          style: "normal" as const,
          sourcePath: regularPath,
        },
        {
          name: BUNDLED_LATIN_FONT_FAMILY,
          data: boldData,
          weight: 700 as const,
          style: "normal" as const,
          sourcePath: boldPath,
        },
      ];
    })().catch((err) => {
      cachedLatinFontsPromise = null;
      throw err;
    });
  }
  return cachedLatinFontsPromise;
}

async function scanSystemDirForCjkFont(rootDir: string, maxDepth = 3): Promise<string | null> {
  if (maxDepth < 0) {
    return null;
  }
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(rootDir, { withFileTypes: true });
  } catch {
    return null;
  }

  for (const entry of entries) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isFile()) {
      if (isUnsupportedCollectionFont(entry.name)) {
        continue;
      }
      if (/\.(?:ttf|otf)$/i.test(entry.name) && CJK_FILENAME_HINT_RE.test(entry.name)) {
        if (await fileReadable(fullPath)) {
          return fullPath;
        }
      }
    } else if (entry.isDirectory()) {
      const nested = await scanSystemDirForCjkFont(fullPath, maxDepth - 1);
      if (nested) {
        return nested;
      }
    }
  }
  return null;
}

export async function findLocalSystemCjkFont(): Promise<string | null> {
  for (const candidate of SYSTEM_CJK_FONT_CANDIDATES) {
    if (isUnsupportedCollectionFont(candidate)) {
      continue;
    }
    if (await fileReadable(candidate)) {
      return candidate;
    }
  }

  for (const dir of SYSTEM_FONT_SCAN_DIRS) {
    const found = await scanSystemDirForCjkFont(dir, 3);
    if (found) {
      return found;
    }
  }

  return null;
}

export interface ResolveCjkFontOptions {
  cjkFontPath?: string;
  fontCacheDir?: string;
  allowDownload?: boolean;
  skipSystemScan?: boolean;
  downloadUrl?: string;
  expectedSha256?: string;
  fetchImpl?: typeof fetch;
  stderrWriter?: (message: string) => void;
  signal?: AbortSignal;
}

async function readFontFace(filePath: string): Promise<LoadedFontFace> {
  if (isUnsupportedCollectionFont(filePath)) {
    throw new CjkFontUnavailableError(
      `TrueType/OpenType font collections (.ttc/.otc) are not supported by Satori: ${filePath}. Provide a single .ttf or .otf file via OPEN_GEO_CJK_FONT_PATH.`,
    );
  }
  const data = await fs.readFile(filePath);
  if (data.length === 0) {
    throw new CjkFontUnavailableError(`CJK font file is empty: ${filePath}`);
  }
  return {
    name: CJK_FONT_FAMILY,
    data,
    weight: 400,
    style: "normal",
    sourcePath: filePath,
  };
}

/**
 * Resolves a single-file (.ttf/.otf) CJK font for Satori rendering.
 * Priority:
 *   1. Explicit `cjkFontPath` or `process.env.OPEN_GEO_CJK_FONT_PATH`
 *   2. Local system single `.ttf`/`.otf` CJK fonts (skipping `.ttc`)
 *   3. Cached `~/.open-geo-studio/fonts/NotoSansSC-Regular.otf`
 *   4. On-demand download with explicit stderr notice + SHA-256 verification
 */
export async function resolveCjkFont(opts?: ResolveCjkFontOptions): Promise<LoadedFontFace> {
  // 1. Explicit override / environment variable
  const explicitPath = opts?.cjkFontPath?.trim() || process.env.OPEN_GEO_CJK_FONT_PATH?.trim();
  if (explicitPath) {
    if (isUnsupportedCollectionFont(explicitPath)) {
      throw new CjkFontUnavailableError(
        `OPEN_GEO_CJK_FONT_PATH points to a font collection (${explicitPath}), which Satori cannot parse. Please point to a single .ttf or .otf file.`,
      );
    }
    if (!(await fileReadable(explicitPath))) {
      throw new CjkFontUnavailableError(
        `Configured CJK font path does not exist or is unreadable: ${explicitPath}`,
      );
    }
    return readFontFace(explicitPath);
  }

  // 2. Local system single .ttf/.otf CJK fonts
  if (!opts?.skipSystemScan) {
    const systemFont = await findLocalSystemCjkFont();
    if (systemFont) {
      return readFontFace(systemFont);
    }
  }

  // 3. Cached Noto Sans SC font
  const cacheDir = opts?.fontCacheDir?.trim() || getDefaultFontsCacheDir();
  const cachedPath = path.join(cacheDir, NOTO_SANS_SC_CACHE_FILENAME);
  if (await fileReadable(cachedPath)) {
    return readFontFace(cachedPath);
  }

  // 4. On-demand download (never silent, never runs when disabled)
  const downloadDisabledByEnv = process.env.OPEN_GEO_DISABLE_FONT_DOWNLOAD === "1";
  if (opts?.allowDownload === false || downloadDisabledByEnv) {
    throw new CjkFontUnavailableError(
      `CJK characters detected but no local CJK font was found and on-demand download is disabled. Set OPEN_GEO_CJK_FONT_PATH to a single .ttf/.otf font or place ${NOTO_SANS_SC_CACHE_FILENAME} in ${cacheDir}.`,
    );
  }

  const downloadUrl = opts?.downloadUrl ?? NOTO_SANS_SC_URL;
  const expectedSha256 = opts?.expectedSha256 ?? NOTO_SANS_SC_SHA256;
  const writeStderr = opts?.stderrWriter ?? ((msg: string) => process.stderr.write(msg));
  const fetchFn = opts?.fetchImpl ?? fetch;

  writeStderr(
    `[OpenGEO Studio] CJK text detected; downloading Noto Sans SC font to ${cachedPath} (one-time cache)...\n`,
  );

  let buffer: Buffer;
  try {
    const response = await fetchFn(downloadUrl, {
      signal: opts?.signal ?? AbortSignal.timeout(60_000),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    buffer = Buffer.from(arrayBuffer);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new CjkFontUnavailableError(
      `Failed to download CJK font from ${downloadUrl} (${detail}). Set OPEN_GEO_CJK_FONT_PATH to a local .ttf/.otf CJK font or install fonts-noto-cjk.`,
    );
  }

  if (expectedSha256) {
    const actualSha256 = createHash("sha256").update(buffer).digest("hex");
    if (actualSha256.toLowerCase() !== expectedSha256.toLowerCase()) {
      throw new CjkFontUnavailableError(
        `Downloaded CJK font SHA-256 verification failed (expected ${expectedSha256}, got ${actualSha256}). Refusing to cache unverified font.`,
      );
    }
  }

  await fs.mkdir(cacheDir, { recursive: true });
  const tempPath = `${cachedPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    await fs.writeFile(tempPath, buffer);
    await fs.rename(tempPath, cachedPath);
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    const detail = error instanceof Error ? error.message : String(error);
    throw new CjkFontUnavailableError(
      `Downloaded CJK font could not be written to cache ${cachedPath}: ${detail}`,
    );
  }

  return {
    name: CJK_FONT_FAMILY,
    data: buffer,
    weight: 400,
    style: "normal",
    sourcePath: cachedPath,
  };
}

export async function loadFontsForText(
  text: string,
  opts?: ResolveCjkFontOptions,
): Promise<LoadedFontFace[]> {
  const latinFonts = await loadBundledLatinFonts();
  if (!hasCjk(text)) {
    return latinFonts;
  }
  const cjkFont = await resolveCjkFont(opts);
  return [...latinFonts, cjkFont];
}

export function resetFontCachesForTest(): void {
  cachedLatinFontsPromise = null;
}
