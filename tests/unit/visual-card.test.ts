import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateVisualCard } from "../../src/core/engine/visual-card.js";
import {
  BUNDLED_LATIN_FONT_FAMILY,
  CJK_FONT_FAMILY,
  CjkFontUnavailableError,
  createNoopImageProvider,
  createSatoriImageProvider,
  findLocalSystemCjkFont,
  hasCjk,
  ImageProviderUnavailableError,
  isUnsupportedCollectionFont,
  NOTO_SANS_SC_CACHE_FILENAME,
  resolveBundledFontsDir,
  resolveCjkFont,
  VISUAL_CARD_DIMENSIONS,
} from "../../src/core/providers/image/index.js";
import type { LlmClient } from "../../src/core/providers/llm/index.js";
import {
  VISUAL_CARD_RATIOS,
  VISUAL_CARD_TEMPLATES,
  type VisualCardRatio,
  VisualCardResultSchema,
  type VisualCardTemplateId,
} from "../../src/shared/index.js";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function assertValidPngDimensions(
  buffer: Buffer,
  expectedWidth: number,
  expectedHeight: number,
): void {
  expect(buffer.length).toBeGreaterThan(1024);
  expect(buffer.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
  // IHDR chunk starts at byte 8 (4 bytes length, 4 bytes 'IHDR', 4 bytes width, 4 bytes height)
  expect(buffer.subarray(12, 16).toString("ascii")).toBe("IHDR");
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  expect(width).toBe(expectedWidth);
  expect(height).toBe(expectedHeight);
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "open-geo-fonts-test-"));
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

describe("Satori deterministic visual card renderer & font loader", () => {
  it("resolves bundled Inter Regular + Bold WOFF fonts under <= 500 KB total", async () => {
    const dir = await resolveBundledFontsDir();
    const regStat = await fs.stat(path.join(dir, "Inter-Regular.woff"));
    const boldStat = await fs.stat(path.join(dir, "Inter-Bold.woff"));
    expect(regStat.size).toBeGreaterThan(20_000);
    expect(boldStat.size).toBeGreaterThan(20_000);
    expect(regStat.size + boldStat.size).toBeLessThanOrEqual(500 * 1024);
  });

  it("renders valid PNGs across all 3 ratios (16:9, 3:4, 1:1) and all 3 templates with exact pixel dimensions", async () => {
    const provider = createSatoriImageProvider();
    expect(provider.isAvailable()).toBe(true);

    const brandDna = {
      name: "OpenGEO Studio",
      tagline: "Local-First GEO Content Workbench",
      url: "https://github.com/Youhai020616/open-geo-studio",
      product: "GEO audit, writing, and visual cards",
      advantages: ["Zero-key 6-bot audit", "Offline 22-platform linter"],
      audience: "Developers",
      voice: "Direct",
      keywords: ["GEO"],
      colors: {
        primary: "#0f172a",
        secondary: "#334155",
        accent: "#2563eb",
        background: "#ffffff",
        text: "#0f172a",
      },
    };

    const cases: Array<{
      ratio: VisualCardRatio;
      templateId: VisualCardTemplateId;
      theme: "brand" | "dark" | "light";
    }> = [
      { ratio: "16:9", templateId: "editorial-hero", theme: "brand" },
      { ratio: "3:4", templateId: "xhs-cover", theme: "light" },
      { ratio: "1:1", templateId: "social-quote", theme: "dark" },
      // Cover remaining ratio/template diversity
      { ratio: "16:9", templateId: "social-quote", theme: "brand" },
      { ratio: "3:4", templateId: "editorial-hero", theme: "dark" },
      { ratio: "1:1", templateId: "xhs-cover", theme: "brand" },
    ];

    expect(VISUAL_CARD_RATIOS).toEqual(["16:9", "3:4", "1:1"]);
    expect(VISUAL_CARD_TEMPLATES).toEqual(["editorial-hero", "xhs-cover", "social-quote"]);

    for (const tc of cases) {
      const rendered = await provider.renderCard(
        {
          mode: "satori",
          ratio: tc.ratio,
          templateId: tc.templateId,
          theme: tc.theme,
          language: "en",
          headline: "Turn 1 URL into AI-Citable GEO Pillars & 22-Platform Packs",
          subline: "Zero-key 6-bot audit, JSON-LD, llms.txt, and deterministic brand cards.",
          eyebrow: "2026 PLAYBOOK",
          badge: "GEO GUIDE",
          brandDna,
          generateCaption: false,
        },
        { allowCjkDownload: false },
      );

      const dims = VISUAL_CARD_DIMENSIONS[tc.ratio];
      assertValidPngDimensions(rendered.buffer, dims.width, dims.height);
      expect(rendered.width).toBe(dims.width);
      expect(rendered.height).toBe(dims.height);
      expect(rendered.mimeType).toBe("image/png");
      // ASCII-only text must NEVER trigger CJK font loading
      expect(rendered.fontsUsed).toEqual([BUNDLED_LATIN_FONT_FAMILY]);
    }
  }, 30_000);

  it("detects CJK characters accurately and rejects unsupported .ttc collections", async () => {
    expect(hasCjk("OpenGEO Studio 2026")).toBe(false);
    expect(hasCjk("2026 企业级 GEO 实战指南")).toBe(true);
    expect(hasCjk("Mixed 混排 Text")).toBe(true);
    expect(isUnsupportedCollectionFont("/usr/share/fonts/NotoSansCJK-Regular.ttc")).toBe(true);
    expect(isUnsupportedCollectionFont("/usr/share/fonts/NotoSansSC-Regular.otf")).toBe(false);

    await expect(
      resolveCjkFont({
        cjkFontPath: "/usr/share/fonts/fake-collection.ttc",
        allowDownload: false,
      }),
    ).rejects.toBeInstanceOf(CjkFontUnavailableError);
  });

  it("handles CJK font fallback, explicit stderr download notice, SHA-256 verification, and disk caching offline", async () => {
    const cacheDir = await makeTempDir();

    // 1. Disabled download + no system scan + empty cache -> actionable error without network call
    await expect(
      resolveCjkFont({
        fontCacheDir: cacheDir,
        skipSystemScan: true,
        allowDownload: false,
      }),
    ).rejects.toThrow(/OPEN_GEO_CJK_FONT_PATH/);

    // 2. Mocked download with SHA-256 mismatch -> rejected & never written to cache
    const badBytes = Buffer.from("corrupted-font-bytes");
    const stderrLogs: string[] = [];
    await expect(
      resolveCjkFont({
        fontCacheDir: cacheDir,
        skipSystemScan: true,
        allowDownload: true,
        expectedSha256: "0".repeat(64),
        stderrWriter: (msg) => stderrLogs.push(msg),
        fetchImpl: vi.fn(async () => new Response(badBytes, { status: 200 })) as typeof fetch,
      }),
    ).rejects.toThrow(/SHA-256 verification failed/);
    expect(stderrLogs.some((m) => m.includes("CJK text detected"))).toBe(true);
    await expect(fs.access(path.join(cacheDir, NOTO_SANS_SC_CACHE_FILENAME))).rejects.toThrow();

    // 3. Mocked download with valid SHA-256 -> cached & reused without refetching
    const validBytes = Buffer.from("synthetic-otf-font-payload-for-cache-test");
    const validHash = createHash("sha256").update(validBytes).digest("hex");
    const mockFetch = vi.fn(async () => new Response(validBytes, { status: 200 }));

    const first = await resolveCjkFont({
      fontCacheDir: cacheDir,
      skipSystemScan: true,
      allowDownload: true,
      expectedSha256: validHash,
      stderrWriter: () => undefined,
      fetchImpl: mockFetch as typeof fetch,
    });
    expect(first.name).toBe(CJK_FONT_FAMILY);
    expect(first.data.equals(validBytes)).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Second lookup reads directly from cache with allowDownload: false
    const second = await resolveCjkFont({
      fontCacheDir: cacheDir,
      skipSystemScan: true,
      allowDownload: false,
    });
    expect(second.sourcePath).toBe(path.join(cacheDir, NOTO_SANS_SC_CACHE_FILENAME));
    expect(second.data.equals(validBytes)).toBe(true);
  });

  it("renders a real CJK visual card when a single local .ttf/.otf font is present on the host", async () => {
    const localFont = await findLocalSystemCjkFont();
    if (!localFont) {
      return;
    }

    const provider = createSatoriImageProvider();
    const rendered = await provider.renderCard(
      {
        mode: "satori",
        ratio: "3:4",
        templateId: "xhs-cover",
        theme: "brand",
        language: "zh",
        headline: "2026 GEO 内容优化实战封面",
        subline: "一键生成结构化长文与多平台引源卡片",
        badge: "干货指南",
        generateCaption: false,
      },
      {
        cjkFontPath: localFont,
        allowCjkDownload: false,
      },
    );

    assertValidPngDimensions(rendered.buffer, 1080, 1440);
    expect(rendered.fontsUsed).toContain(BUNDLED_LATIN_FONT_FAMILY);
    expect(rendered.fontsUsed).toContain(CJK_FONT_FAMILY);
  });

  it("supports NoopImageProvider and visual-card engine with saveAsset + LLM caption + platform linter", async () => {
    const noop = createNoopImageProvider();
    expect(noop.isAvailable()).toBe(false);
    await expect(
      noop.renderCard({
        mode: "satori",
        ratio: "1:1",
        templateId: "social-quote",
        theme: "dark",
        language: "en",
        headline: "Disabled test",
        generateCaption: false,
      }),
    ).rejects.toBeInstanceOf(ImageProviderUnavailableError);

    const mockLlm: LlmClient = {
      provider: "openai",
      model: "mock-model",
      async generateText() {
        return {
          text: "Ship AI-citable docs with zero-key 6-bot audits and deterministic visual cards. #GEO #AISEO",
        };
      },
      async generateObject() {
        throw new Error("not used");
      },
      async *streamText() {
        yield "";
      },
    };

    const saveAsset = vi.fn(async () => ({
      assetId: "ast_card_01",
      imageUrl: "/api/assets/ast_card_01",
    }));

    const output = await generateVisualCard(
      {
        mode: "satori",
        ratio: "3:4",
        templateId: "xhs-cover",
        theme: "brand",
        language: "en",
        headline: "GEO Audit Checklist",
        subline: "Verify 6 AI crawlers, llms.txt, and JSON-LD in 3 seconds.",
        generateCaption: true,
        targetPlatform: "xiaohongshu",
      },
      {
        renderer: createSatoriImageProvider(),
        rendererOptions: { allowCjkDownload: false },
        saveAsset,
        llm: mockLlm,
      },
    );

    expect(() => VisualCardResultSchema.parse(output.result)).not.toThrow();
    expect(saveAsset).toHaveBeenCalledTimes(1);
    expect(output.result.assetId).toBe("ast_card_01");
    expect(output.result.imageUrl).toBe("/api/assets/ast_card_01");
    expect(output.result.caption).toContain("AI-citable docs");
    expect(output.result.lint).toBeDefined();
    expect(output.result.lint?.platform).toBe("xiaohongshu");
    expect(output.result.lint?.valid).toBe(true);
    assertValidPngDimensions(output.buffer, 1080, 1440);
  });
});
