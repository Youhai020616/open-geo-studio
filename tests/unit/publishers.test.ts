import { createHmac } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import {
  buildLocalZipBundle,
  computeWebhookSignature,
  createDefaultPublisherRegistry,
  formatFreepostJsonPayload,
  LocalBundleAdapter,
  PublisherRegistry,
  type SafeFetchLike,
  validateWebhookUrl,
  WEBHOOK_SIGNATURE_HEADER,
  WebhookAdapter,
} from "../../src/core/publishers/index.js";
import {
  type PublishDraft,
  PublisherStatusSchema,
  PublishResultSchema,
} from "../../src/shared/index.js";

const SAMPLE_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const SAMPLE_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

function makeSampleDraft(overrides?: Partial<PublishDraft>): PublishDraft {
  return {
    draftId: "draft_geo_01",
    historyItemId: "hist_01",
    title: "GEO Optimization Guide 2026",
    content: [
      "# GEO Optimization Guide 2026",
      "",
      "Hero visual: ![Hero Banner](/api/assets/ast_hero)",
      "",
      'Inline HTML image: <img src="/api/assets/ast_chart" alt="Benchmark Chart" />',
      "",
      "Keep inline code untouched: `![example](/api/assets/ast_hero)`",
      "",
      "```markdown",
      "![fenced](/api/assets/ast_hero)",
      "```",
    ].join("\n"),
    contentFormat: "markdown",
    platform: "zhihu",
    tags: ["GEO", "AI Search"],
    assets: [
      {
        assetId: "ast_hero",
        apiUrl: "/api/assets/ast_hero",
        mimeType: "image/png",
        sizeBytes: SAMPLE_PNG.byteLength,
        alt: "Hero Banner",
      },
      {
        assetId: "ast_chart",
        apiUrl: "/api/assets/ast_chart",
        mimeType: "image/jpeg",
        sizeBytes: SAMPLE_JPEG.byteLength,
        alt: "Benchmark Chart",
      },
    ],
    metadata: {
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "Article",
        headline: "GEO Optimization Guide 2026",
      },
      llmsTxt: "# OpenGEO Studio\n\n> Local-first GEO workbench\n",
      geoScore: 92,
    },
    ...overrides,
  };
}

describe("PublisherRegistry", () => {
  it("lists all default adapter statuses without making any outbound network calls", () => {
    const fetchSpy = vi.fn<SafeFetchLike>(() => {
      throw new Error("listStatuses must never trigger network I/O");
    });

    const registry = createDefaultPublisherRegistry({
      safeFetch: fetchSpy,
      webhook: {
        webhookUrl: "https://hooks.example.com/open-geo",
        webhookSecret: "whsec_test_123",
        configSource: "config",
      },
      freepost: {
        apiKey: "fp_live_test_key_secret",
        baseUrl: "https://freepost.io",
        configSource: "env",
      },
    });

    const statuses = registry.listStatuses();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(statuses.map((s) => s.id)).toEqual(["local-zip", "webhook", "freepost"]);

    for (const status of statuses) {
      expect(() => PublisherStatusSchema.parse(status)).not.toThrow();
    }

    const local = statuses.find((s) => s.id === "local-zip");
    const webhook = statuses.find((s) => s.id === "webhook");
    const freepost = statuses.find((s) => s.id === "freepost");

    expect(local?.configured).toBe(true);
    expect(webhook?.configured).toBe(true);
    expect(webhook?.source).toBe("config");
    expect(freepost?.configured).toBe(true);
    expect(freepost?.source).toBe("env");
    expect(freepost?.baseUrl).toBe("https://freepost.io");
    expect(freepost?.capabilities.supportsValidate).toBe(true);
    expect(freepost?.capabilities.supportsAccounts).toBe(true);
    expect(freepost?.capabilities.draftOnlyDefault).toBe(true);
    expect(registry.get("freepost")?.capabilities.supportsMultiAccount).toBe(true);
  });

  it("supports register, get, has, list, and unregister operations", () => {
    const registry = new PublisherRegistry();
    const local = new LocalBundleAdapter();
    expect(registry.has("local-zip")).toBe(false);

    registry.register(local);
    expect(registry.has("local-zip")).toBe(true);
    expect(registry.get("local-zip")).toBe(local);
    expect(registry.list()).toHaveLength(1);

    expect(registry.unregister("local-zip")).toBe(true);
    expect(registry.has("local-zip")).toBe(false);
  });
});

describe("buildLocalZipBundle & LocalBundleAdapter", () => {
  it("builds a ZIP archive with rewritten article.md, assets/*, schema.jsonld, llms.txt, and metadata.json", async () => {
    const draft = makeSampleDraft();
    const assetMap = new Map([
      ["ast_hero", { buffer: SAMPLE_PNG, mimeType: "image/png", filename: "hero.png" }],
      [
        "ast_chart",
        { buffer: SAMPLE_JPEG, mimeType: "image/jpeg", filename: "../unsafe/chart.jpg" },
      ],
    ]);

    const zipBuffer = await buildLocalZipBundle(draft, async (ref) => {
      const found = assetMap.get(ref.assetId);
      if (!found) {
        throw new Error(`Missing test asset ${ref.assetId}`);
      }
      return found;
    });

    const zip = await JSZip.loadAsync(zipBuffer);
    const fileNames = Object.keys(zip.files).sort();

    expect(fileNames).toContain("article.md");
    expect(fileNames).toContain("assets/hero.png");
    expect(fileNames).toContain("assets/chart.jpg");
    expect(fileNames).toContain("schema.jsonld");
    expect(fileNames).toContain("llms.txt");
    expect(fileNames).toContain("metadata.json");

    const articleMd = await zip.file("article.md")?.async("string");
    expect(articleMd).toContain("![Hero Banner](./assets/hero.png)");
    expect(articleMd).toContain('<img src="./assets/chart.jpg" alt="Benchmark Chart" />');
    // Code spans and fenced code blocks must remain untouched
    expect(articleMd).toContain("`![example](/api/assets/ast_hero)`");
    expect(articleMd).toContain("```markdown\n![fenced](/api/assets/ast_hero)\n```");

    const heroBytes = await zip.file("assets/hero.png")?.async("nodebuffer");
    const chartBytes = await zip.file("assets/chart.jpg")?.async("nodebuffer");
    expect(heroBytes?.equals(SAMPLE_PNG)).toBe(true);
    expect(chartBytes?.equals(SAMPLE_JPEG)).toBe(true);

    const schemaRaw = await zip.file("schema.jsonld")?.async("string");
    expect(JSON.parse(schemaRaw ?? "{}")).toEqual(draft.metadata?.jsonLd);

    const llmsTxt = await zip.file("llms.txt")?.async("string");
    expect(llmsTxt).toBe(draft.metadata?.llmsTxt);

    const metadataRaw = await zip.file("metadata.json")?.async("string");
    const metadata = JSON.parse(metadataRaw ?? "{}") as Record<string, unknown>;
    expect(metadata.generator).toBe("OpenGEO Studio");
    expect(metadata.draftId).toBe("draft_geo_01");
    expect(metadata.hasSchemaJsonLd).toBe(true);
    expect(metadata.hasLlmsTxt).toBe(true);
    expect(Array.isArray(metadata.assets)).toBe(true);
  });

  it("omits optional schema.jsonld and llms.txt when not provided and deduplicates colliding asset filenames", async () => {
    const draft = makeSampleDraft({
      metadata: undefined,
    });

    const zipBuffer = await buildLocalZipBundle(draft, {
      async readAsset(ref) {
        return {
          buffer: ref.assetId === "ast_hero" ? SAMPLE_PNG : SAMPLE_JPEG,
          mimeType: ref.mimeType,
          filename: "image.png",
        };
      },
    });

    const zip = await JSZip.loadAsync(zipBuffer);
    expect(zip.file("schema.jsonld")).toBeNull();
    expect(zip.file("llms.txt")).toBeNull();
    expect(zip.file("assets/image.png")).not.toBeNull();
    expect(zip.file("assets/image-2.png")).not.toBeNull();

    const articleMd = await zip.file("article.md")?.async("string");
    expect(articleMd).toContain("![Hero Banner](./assets/image.png)");
    expect(articleMd).toContain('<img src="./assets/image-2.png"');
  });

  it("writes ZIP bundle to outputDir via LocalBundleAdapter.publish() and respects dryRun", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "open-geo-zip-test-"));
    try {
      const adapter = new LocalBundleAdapter({
        assetReader: async () => ({
          buffer: SAMPLE_PNG,
          mimeType: "image/png",
          filename: "cover.png",
        }),
      });
      const draft = makeSampleDraft({
        assets: [
          {
            assetId: "ast_hero",
            apiUrl: "/api/assets/ast_hero",
            mimeType: "image/png",
            sizeBytes: SAMPLE_PNG.byteLength,
          },
        ],
      });

      const dryResult = await adapter.publish(draft, { outputDir: tempDir, dryRun: true });
      expect(dryResult.ok).toBe(true);
      expect(dryResult.outputPath).toBeUndefined();

      const writeResult = await adapter.publish(draft, { outputDir: tempDir });
      expect(() => PublishResultSchema.parse(writeResult)).not.toThrow();
      expect(writeResult.ok).toBe(true);
      expect(writeResult.mode).toBe("export");
      expect(writeResult.outputPath).toBe(path.join(tempDir, "draft_geo_01.zip"));

      const diskBytes = await readFile(writeResult.outputPath ?? "");
      const zip = await JSZip.loadAsync(diskBytes);
      expect(zip.file("article.md")).not.toBeNull();
      expect(zip.file("assets/cover.png")).not.toBeNull();
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe("formatFreepostJsonPayload (strict OpenAPI v1 schema)", () => {
  const ALLOWED_KEYS = new Set([
    "platform",
    "title",
    "content",
    "contentFormat",
    "targetAccounts",
    "mediaIds",
    "targetSettings",
  ]);

  function assertStrictKeys(payload: Record<string, unknown>): void {
    for (const key of Object.keys(payload)) {
      expect(ALLOWED_KEYS.has(key)).toBe(true);
    }
    expect("idempotencyKey" in payload).toBe(false);
    expect("draftId" in payload).toBe(false);
    expect("tags" in payload).toBe(false);
    expect("assets" in payload).toBe(false);
    expect("metadata" in payload).toBe(false);
  }

  it("formats zhihu with markdown contentFormat, title, optional single targetAccount and mediaIds", () => {
    const draft = makeSampleDraft({
      platform: "zhihu",
      title: "知乎深度 GEO 实战指南",
      content: "# 引言\n\n正文内容",
      contentFormat: "plain", // platform rule overrides to markdown
    });

    const payload = formatFreepostJsonPayload(draft, {
      accountId: "acc_zhihu_01",
      mediaIds: ["media_001_abcd", "media_001_abcd", "media_002_efgh"],
    });

    assertStrictKeys(payload as unknown as Record<string, unknown>);
    expect(payload).toEqual({
      platform: "zhihu",
      title: "知乎深度 GEO 实战指南",
      content: "# 引言\n\n正文内容",
      contentFormat: "markdown",
      targetAccounts: ["acc_zhihu_01"],
      mediaIds: ["media_001_abcd", "media_002_efgh"],
    });
    expect(payload.targetAccounts).toHaveLength(1);
  });

  it("formats xiaohongshu with plain contentFormat and omits optional fields when absent/empty", () => {
    const draft = makeSampleDraft({
      platform: "xiaohongshu",
      title: "GEO 体检三步法",
      content: "零配置 3 秒体检 #GEO #独立开发",
      contentFormat: "markdown",
      metadata: { targetSettings: {} },
    });

    const payload = formatFreepostJsonPayload(draft, {
      mediaIds: [],
    });

    assertStrictKeys(payload as unknown as Record<string, unknown>);
    expect(payload).toEqual({
      platform: "xiaohongshu",
      title: "GEO 体检三步法",
      content: "零配置 3 秒体检 #GEO #独立开发",
      contentFormat: "plain",
    });
    expect("targetAccounts" in payload).toBe(false);
    expect("mediaIds" in payload).toBe(false);
    expect("targetSettings" in payload).toBe(false);
  });

  it("omits title for twitter (titleRule === 'none') even when draft.title is populated", () => {
    const draft = makeSampleDraft({
      platform: "twitter",
      title: "Should Be Omitted On X",
      content: "Shipped OpenGEO Studio v0.1 with zero-key 6-bot GEO audit.",
      contentFormat: "markdown",
    });

    const payload = formatFreepostJsonPayload(draft, {
      accountId: "acc_x_01",
    });

    assertStrictKeys(payload as unknown as Record<string, unknown>);
    expect(payload).toEqual({
      platform: "twitter",
      content: "Shipped OpenGEO Studio v0.1 with zero-key 6-bot GEO audit.",
      contentFormat: "plain",
      targetAccounts: ["acc_x_01"],
    });
    expect("title" in payload).toBe(false);
  });

  it("formats reddit with plain contentFormat and normalized targetSettings.community", () => {
    const draft = makeSampleDraft({
      platform: "reddit",
      title: "We open-sourced a local-first GEO studio",
      content: "Check out our 6-bot crawler audit and offline 22-platform linter.",
      metadata: {
        targetSettings: { flair: "Showoff" },
      },
    });

    const payload = formatFreepostJsonPayload(draft, {
      subreddit: "r/SideProject",
    });

    assertStrictKeys(payload as unknown as Record<string, unknown>);
    expect(payload).toEqual({
      platform: "reddit",
      title: "We open-sourced a local-first GEO studio",
      content: "Check out our 6-bot crawler audit and offline 22-platform linter.",
      contentFormat: "plain",
      targetSettings: {
        flair: "Showoff",
        community: "SideProject",
      },
    });
  });
});

describe("WebhookAdapter", () => {
  it("delivers JSON payload with HMAC-SHA256 X-OpenGEO-Signature header via injected safeFetch", async () => {
    const secret = "whsec_super_secret_key_999";
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;

    const safeFetch = vi.fn<SafeFetchLike>(async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return new Response(JSON.stringify({ id: "evt_webhook_1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const adapter = new WebhookAdapter({
      webhookUrl: "https://hooks.example.com/ingest",
      webhookSecret: secret,
      safeFetch,
    });

    expect(adapter.isConfigured()).toBe(true);
    const result = await adapter.publish(makeSampleDraft());

    expect(() => PublishResultSchema.parse(result)).not.toThrow();
    expect(result.ok).toBe(true);
    expect(result.adapterId).toBe("webhook");
    expect(result.externalId).toBe("evt_webhook_1");
    expect(safeFetch).toHaveBeenCalledTimes(1);
    expect(capturedUrl).toBe("https://hooks.example.com/ingest");
    expect(capturedInit?.redirect).toBe("error");
    expect(capturedInit?.signal).toBeInstanceOf(AbortSignal);

    const body = String(capturedInit?.body ?? "");
    const headers = capturedInit?.headers as Record<string, string>;
    const expectedSig = `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;

    expect(headers[WEBHOOK_SIGNATURE_HEADER]).toBe(expectedSig);
    expect(computeWebhookSignature(body, secret)).toBe(expectedSig);
    expect(JSON.parse(body).event).toBe("draft.export");
  });

  it("omits X-OpenGEO-Signature when no secret is configured and allows localhost in dev", async () => {
    const safeFetch = vi.fn<SafeFetchLike>(async () => new Response(null, { status: 204 }));

    const adapter = new WebhookAdapter({
      webhookUrl: "http://localhost:4000/hook",
      safeFetch,
    });

    expect(adapter.isConfigured()).toBe(true);
    const res = await adapter.publish(makeSampleDraft());
    expect(res.ok).toBe(true);

    const headers = safeFetch.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers[WEBHOOK_SIGNATURE_HEADER]).toBeUndefined();
  });

  it("rejects unsafe URLs (non-https external, embedded credentials, non-http protocols, localhost when disallowed)", async () => {
    expect(() => validateWebhookUrl("http://evil.example.com/hook")).toThrow(/https:/);
    expect(() => validateWebhookUrl("https://user:pass@example.com/hook")).toThrow(/credentials/);
    expect(() => validateWebhookUrl("file:///etc/passwd")).toThrow(/protocol/);
    expect(() => validateWebhookUrl("http://localhost:3000/hook", false)).toThrow(/https:/);

    const safeFetch = vi.fn<SafeFetchLike>();
    const adapter = new WebhookAdapter({
      webhookUrl: "https://alice:secret@example.com/hook",
      safeFetch,
    });

    expect(adapter.isConfigured()).toBe(false);
    const result = await adapter.publish(makeSampleDraft());
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_FAILED");
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it("rejects redirect responses and redacts webhook secret from error messages", async () => {
    const secret = "whsec_do_not_leak_me";
    const redirectFetch = vi.fn<SafeFetchLike>(
      async () =>
        new Response(null, { status: 302, headers: { Location: "http://169.254.169.254" } }),
    );
    const redirectAdapter = new WebhookAdapter({
      webhookUrl: "https://hooks.example.com/redirect",
      webhookSecret: secret,
      safeFetch: redirectFetch,
    });
    const redirectRes = await redirectAdapter.publish(makeSampleDraft());
    expect(redirectRes.ok).toBe(false);
    expect(redirectRes.errorCode).toBe("NETWORK_ERROR");

    const leakFetch = vi.fn<SafeFetchLike>(async () => {
      throw new Error(`Failed with secret=${secret}`);
    });
    const leakAdapter = new WebhookAdapter({
      webhookUrl: "https://hooks.example.com/fail",
      webhookSecret: secret,
      safeFetch: leakFetch,
    });
    const leakRes = await leakAdapter.publish(makeSampleDraft());
    expect(leakRes.ok).toBe(false);
    expect(leakRes.errorMessage).not.toContain(secret);
    expect(leakRes.errorMessage).toContain("[REDACTED]");
  });

  it("interoperates directly with ssrfSafeFetch-shaped { status, headers, text } fetchers", async () => {
    const ssrfFetcher = vi.fn(async (_url: string, opts?: { maxRedirects?: number }) => {
      expect(opts?.maxRedirects).toBe(0);
      return {
        status: 429,
        finalUrl: "https://hooks.example.com/ssrf",
        headers: { "Retry-After": "18" },
        text: "Rate limit exceeded",
        contentType: "text/plain",
        byteLength: 19,
        truncated: false,
      };
    });

    const adapter = new WebhookAdapter({
      webhookUrl: "https://hooks.example.com/ssrf",
      safeFetch: ssrfFetcher,
    });

    const res = await adapter.publish(makeSampleDraft());
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe("RATE_LIMITED");
    expect(res.retryAfterSeconds).toBe(18);
    expect(ssrfFetcher).toHaveBeenCalledTimes(1);
  });
});
