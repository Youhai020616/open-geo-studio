import { describe, expect, it, vi } from "vitest";
import {
  buildFreepostIdempotencyKey,
  computeFreepostMediaFingerprint,
  FREEPOST_MAX_MEDIA_BYTES,
  FreepostAdapter,
  InMemoryPublisherMediaCache,
  rewriteMarkdownImages,
  type SafeFetchLike,
  validateFreepostBaseUrl,
} from "../../src/core/publishers/index.js";
import {
  FreepostCredentialCheckSchema,
  type PublishDraft,
  PublishResultSchema,
} from "../../src/shared/index.js";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const VALID_GIF = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "binary");
const VALID_WEBP = Buffer.concat([
  Buffer.from("RIFF", "ascii"),
  Buffer.from([0x1a, 0x00, 0x00, 0x00]),
  Buffer.from("WEBP", "ascii"),
  Buffer.from("VP8 ", "ascii"),
]);
const FAKE_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

function makeDraft(overrides?: Partial<PublishDraft>): PublishDraft {
  return {
    draftId: "draft_fp_01",
    title: "OpenGEO Studio Guide",
    content: "Practical guide to GEO citations.",
    contentFormat: "plain",
    platform: "xiaohongshu",
    tags: [],
    assets: [],
    ...overrides,
  };
}

describe("FreepostAdapter — Group 1: Auth, Scopes, 404 /me fallback & overprivilegedScopes", () => {
  it("succeeds for a Draft-Only key and aggregates accountsCount & postsLeftToday", async () => {
    const mockFetch = vi.fn<SafeFetchLike>(async (url) => {
      if (url.endsWith("/api/v1/me")) {
        return jsonResponse({
          data: {
            plan: "free",
            scopes: ["accounts:read", "media:write", "posts:write"],
          },
        });
      }
      if (url.endsWith("/api/v1/accounts")) {
        return jsonResponse({
          data: [
            { id: "acc_zhihu_1", platform: "zhihu", status: "active", postsLeftToday: 5 },
            { id: "acc_xhs_1", platform: "xiaohongshu", status: "active", postsLeftToday: 3 },
          ],
          supported_platforms: ["zhihu", "xiaohongshu"],
          postCreationsLeftToday: 8,
        });
      }
      if (url.endsWith("/api/v1/usage")) {
        return jsonResponse({
          data: {
            externalPublishes: { used: 4, allowance: 30, enforced: true },
            postsLeftToday: 7,
          },
        });
      }
      return jsonResponse({ error: { message: "Unexpected URL" } }, 404);
    });

    const adapter = new FreepostAdapter({
      apiKey: "fp_draft_only_key_123",
      safeFetch: mockFetch,
      retryBaseDelayMs: 0,
    });

    const check = await adapter.testConnection();
    expect(() => FreepostCredentialCheckSchema.parse(check)).not.toThrow();
    expect(check).toEqual({
      connected: true,
      plan: "free",
      scopes: ["accounts:read", "media:write", "posts:write"],
      missingScopes: [],
      overprivilegedScopes: [],
      postsLeftToday: 7,
      accountsCount: 2,
    });

    const accountsRes = await adapter.listAccounts();
    expect(accountsRes.accounts).toHaveLength(2);
    expect(accountsRes.supportedPlatforms).toEqual(["zhihu", "xiaohongshu"]);
    expect(accountsRes.postCreationsLeftToday).toBe(8);
  });

  it("flags overprivilegedScopes (publish:write, schedules:write) without blocking connection", async () => {
    const mockFetch = vi.fn<SafeFetchLike>(async (url) => {
      if (url.endsWith("/api/v1/me")) {
        return jsonResponse({
          data: {
            plan: "pro",
            scopes: [
              "accounts:read",
              "media:write",
              "posts:write",
              "publish:write",
              "schedules:write",
            ],
          },
        });
      }
      if (url.endsWith("/api/v1/accounts")) {
        return jsonResponse({
          data: [{ id: "acc_1", platform: "twitter", status: "active" }],
          postCreationsLeftToday: 20,
        });
      }
      if (url.endsWith("/api/v1/usage")) {
        return jsonResponse({ data: { postsLeftToday: 19 } });
      }
      return jsonResponse({}, 404);
    });

    const adapter = new FreepostAdapter({
      apiKey: "fp_overpriv_key_123",
      safeFetch: mockFetch,
      retryBaseDelayMs: 0,
    });

    const check = await adapter.testConnection();
    expect(check.connected).toBe(true);
    expect(check.missingScopes).toEqual([]);
    expect(check.overprivilegedScopes).toEqual(["publish:write", "schedules:write"]);
    expect(check.accountsCount).toBe(1);
    expect(check.postsLeftToday).toBe(19);
  });

  it("blocks when required Draft-Only scopes are missing (posts:write or optional media:write)", async () => {
    const mockFetch = vi.fn<SafeFetchLike>(async (url) => {
      if (url.endsWith("/api/v1/me")) {
        return jsonResponse({
          data: {
            plan: "free",
            scopes: ["accounts:read"],
          },
        });
      }
      throw new Error(`Should not call ${url} when scopes are missing`);
    });

    const adapter = new FreepostAdapter({
      apiKey: "fp_readonly_key",
      safeFetch: mockFetch,
      retryBaseDelayMs: 0,
    });

    const baseCheck = await adapter.testConnection();
    expect(baseCheck.connected).toBe(false);
    expect(baseCheck.errorCode).toBe("FORBIDDEN_SCOPE");
    expect(baseCheck.missingScopes).toEqual(["posts:write"]);

    const mediaCheck = await adapter.testConnection(undefined, undefined, {
      requireMediaScope: true,
    });
    expect(mediaCheck.connected).toBe(false);
    expect(mediaCheck.missingScopes).toEqual(["posts:write", "media:write"]);
  });

  it("gracefully degrades GET /api/v1/me 404 to { plan: null, scopes: null } and verifies live via /accounts + /usage", async () => {
    const mockFetch = vi.fn<SafeFetchLike>(async (url) => {
      if (url.endsWith("/api/v1/me")) {
        return jsonResponse({ error: { message: "Not Found" } }, 404);
      }
      if (url.endsWith("/api/v1/accounts")) {
        return jsonResponse({
          data: [{ id: "acc_x_1", platform: "twitter", status: "active" }],
          postCreationsLeftToday: 12,
        });
      }
      if (url.endsWith("/api/v1/usage")) {
        return jsonResponse({ error: { message: "Usage unavailable" } }, 404);
      }
      return jsonResponse({}, 404);
    });

    const adapter = new FreepostAdapter({
      apiKey: "fp_legacy_me_404",
      safeFetch: mockFetch,
      retryBaseDelayMs: 0,
    });

    const check = await adapter.testConnection();
    expect(check).toEqual({
      connected: true,
      plan: null,
      scopes: null,
      missingScopes: [],
      overprivilegedScopes: [],
      postsLeftToday: 12,
      accountsCount: 1,
    });
  });
});

describe("FreepostAdapter — Group 2: URL, redirect, timeout & secret redaction security", () => {
  it("validates baseUrl strictly (allows https & loopback http; rejects external http, credentials, query, hash)", () => {
    expect(validateFreepostBaseUrl("https://freepost.io/")).toBe("https://freepost.io");
    expect(validateFreepostBaseUrl("http://localhost:3000/")).toBe("http://localhost:3000");
    expect(validateFreepostBaseUrl("http://127.0.0.1:8787")).toBe("http://127.0.0.1:8787");
    expect(validateFreepostBaseUrl("http://[::1]:3000")).toBe("http://[::1]:3000");

    expect(() => validateFreepostBaseUrl("http://evil.com")).toThrow(/https:/);
    expect(() => validateFreepostBaseUrl("https://user:pass@freepost.io")).toThrow(/credentials/);
    expect(() => validateFreepostBaseUrl("https://freepost.io?token=1")).toThrow(/query/);
    expect(() => validateFreepostBaseUrl("https://freepost.io#section")).toThrow(/hash/);
    expect(() => validateFreepostBaseUrl("file:///etc/passwd")).toThrow();
  });

  it("enforces redirect: 'error', AbortSignal timeouts, rejects 302 redirects, and redacts API keys in errors", async () => {
    const secretKey = "fp_super_secret_token_987654321";
    const observedInits: RequestInit[] = [];

    const redirectFetch = vi.fn<SafeFetchLike>(async (_url, init) => {
      if (init) {
        observedInits.push(init);
      }
      return new Response(null, {
        status: 302,
        headers: { Location: "https://attacker.example/steal" },
      });
    });

    const adapter = new FreepostAdapter({
      apiKey: secretKey,
      safeFetch: redirectFetch,
      retryBaseDelayMs: 0,
    });

    const redirectCheck = await adapter.testConnection();
    expect(redirectCheck.connected).toBe(false);
    expect(redirectCheck.errorCode).toBe("NETWORK_ERROR");
    expect(observedInits[0]?.redirect).toBe("error");
    expect(observedInits[0]?.signal).toBeInstanceOf(AbortSignal);

    const leakingFetch = vi.fn<SafeFetchLike>(async () => {
      throw new Error(
        `Upstream auth failure for key=${secretKey} encoded=${encodeURIComponent(secretKey)}`,
      );
    });
    const leakAdapter = new FreepostAdapter({
      apiKey: secretKey,
      safeFetch: leakingFetch,
      retryBaseDelayMs: 0,
    });

    const checkRes = await leakAdapter.testConnection();
    expect(checkRes.connected).toBe(false);
    expect(checkRes.errorMessage).not.toContain(secretKey);
    expect(checkRes.errorMessage).toContain("[REDACTED]");

    const pubRes = await leakAdapter.publish(makeDraft(), { accountIds: ["acc_1"] });
    expect(pubRes.ok).toBe(false);
    expect(pubRes.errorMessage).not.toContain(secretKey);
    expect(pubRes.errorMessage).toContain("[REDACTED]");
  });

  it("hardcodes Draft-Only mode and exposes no publish/schedule endpoint methods", async () => {
    const calledUrls: string[] = [];
    const mockFetch = vi.fn<SafeFetchLike>(async (url) => {
      calledUrls.push(url);
      return jsonResponse(
        { data: { id: "post_draft_1", platform: "twitter" }, replayed: false },
        201,
      );
    });

    const adapter = new FreepostAdapter({
      apiKey: "fp_test_key",
      safeFetch: mockFetch,
      retryBaseDelayMs: 0,
    });

    expect(adapter.capabilities.draftOnlyDefault).toBe(true);
    expect("schedule" in adapter).toBe(false);
    expect("publishPost" in adapter).toBe(false);

    const res = await adapter.publish(makeDraft({ platform: "twitter" }), {
      accountIds: ["acc_1"],
    });
    expect(res.ok).toBe(true);
    expect(res.mode).toBe("draft");
    expect(calledUrls.every((u) => !u.includes("/publish") && !u.includes("/schedule"))).toBe(true);
  });
});

describe("FreepostAdapter — Group 3: Media upload, Magic Bytes, SHA-256 cache dedup & 404 eviction retry", () => {
  it("uploads valid PNG/JPEG/GIF/WebP via multipart field 'file' and accepts flexible media IDs", async () => {
    const uploadedFields: { name: string; type: string }[] = [];
    const returnedIds = [
      "media_png_0001",
      "c1234567890abcdefghijklm",
      "img-gif-9999",
      "webp_asset_42",
    ];
    let idx = 0;

    const mockFetch = vi.fn<SafeFetchLike>(async (_url, init) => {
      const form = init?.body as FormData;
      const file = form.get("file") as File;
      uploadedFields.push({ name: file.name, type: file.type });
      const id = returnedIds[idx] ?? "fallback_media_id";
      idx += 1;
      return jsonResponse({ data: { id, mime: file.type, size: file.size } }, 201);
    });

    const adapter = new FreepostAdapter({
      apiKey: "fp_media_key",
      safeFetch: mockFetch,
      retryBaseDelayMs: 0,
    });

    const rPng = await adapter.uploadMedia({ buffer: VALID_PNG, filename: "hero.png" });
    const rJpg = await adapter.uploadMedia({ buffer: VALID_JPEG, filename: "photo.jpg" });
    const rGif = await adapter.uploadMedia({ buffer: VALID_GIF, filename: "anim.gif" });
    const rWebp = await adapter.uploadMedia({ buffer: VALID_WEBP, filename: "card.webp" });

    expect(rPng.mediaId).toBe("media_png_0001");
    expect(rJpg.mediaId).toBe("c1234567890abcdefghijklm");
    expect(rGif.mediaId).toBe("img-gif-9999");
    expect(rWebp.mediaId).toBe("webp_asset_42");
    expect(uploadedFields.map((f) => f.type)).toEqual([
      "image/png",
      "image/jpeg",
      "image/gif",
      "image/webp",
    ]);
  });

  it("rejects SVG, forged non-image binaries, and files > 10 MiB before making any network calls", async () => {
    const mockFetch = vi.fn<SafeFetchLike>();
    const adapter = new FreepostAdapter({
      apiKey: "fp_media_key",
      safeFetch: mockFetch,
      retryBaseDelayMs: 0,
    });

    await expect(
      adapter.uploadMedia({ buffer: FAKE_SVG, filename: "evil.svg", mimeType: "image/svg+xml" }),
    ).rejects.toThrow(/SVG/i);

    await expect(
      adapter.uploadMedia({ buffer: FAKE_SVG, filename: "disguised.png", mimeType: "image/png" }),
    ).rejects.toThrow(/magic bytes/i);

    const oversized = Buffer.alloc(FREEPOST_MAX_MEDIA_BYTES + 1);
    VALID_PNG.copy(oversized, 0);
    await expect(adapter.uploadMedia({ buffer: oversized, filename: "huge.png" })).rejects.toThrow(
      /10 MiB/,
    );

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("deduplicates uploads across validate() + publish() via PublisherMediaCache and re-uploads on 404 probe", async () => {
    const cache = new InMemoryPublisherMediaCache();
    let mediaPostCount = 0;
    let probeCount = 0;
    let probeStatus = 206;

    const mockFetch = vi.fn<SafeFetchLike>(async (url, init) => {
      if (url.endsWith("/api/v1/media") && init?.method === "POST") {
        mediaPostCount += 1;
        return jsonResponse(
          { data: { id: `media_upload_000${mediaPostCount}`, mime: "image/png" } },
          201,
        );
      }
      if (url.includes("/api/v1/media/") && url.endsWith("/file") && init?.method === "GET") {
        probeCount += 1;
        const headers = init.headers as Record<string, string>;
        expect(headers.Range).toBe("bytes=0-0");
        return new Response(probeStatus === 206 ? new Uint8Array([0x89]) : null, {
          status: probeStatus,
        });
      }
      if (url.endsWith("/api/v1/posts/validate")) {
        return jsonResponse({ problems: [] }, 200);
      }
      if (url.endsWith("/api/v1/posts")) {
        return jsonResponse(
          { data: { id: "draft_saved_1", platform: "zhihu" }, replayed: false },
          201,
        );
      }
      return jsonResponse({}, 404);
    });

    const adapter = new FreepostAdapter({
      apiKey: "fp_cache_key",
      mediaCache: cache,
      assetReader: async () => ({
        buffer: VALID_PNG,
        mimeType: "image/png",
        filename: "diagram.png",
      }),
      safeFetch: mockFetch,
      retryBaseDelayMs: 0,
    });

    const draft = makeDraft({
      platform: "zhihu",
      content: "# Architecture\n\n![Diagram](/api/assets/ast_diag)",
      assets: [
        {
          assetId: "ast_diag",
          apiUrl: "/api/assets/ast_diag",
          mimeType: "image/png",
          sizeBytes: VALID_PNG.byteLength,
        },
      ],
    });

    // 1. validate() uploads once and caches
    const problems = await adapter.validate(draft, { accountIds: ["acc_zhihu_1"] });
    expect(problems).toEqual([]);
    expect(mediaPostCount).toBe(1);
    expect(cache.size).toBe(1);

    // 2. publish() hits cache + probes 206 -> NO second POST /api/v1/media!
    const pubResult = await adapter.publish(draft, { accountIds: ["acc_zhihu_1"] });
    expect(pubResult.ok).toBe(true);
    expect(mediaPostCount).toBe(1);
    expect(probeCount).toBe(1);

    // 3. When probe returns 404, cache is evicted and media is re-uploaded
    probeStatus = 404;
    const reuploaded = await adapter.uploadMedia({ buffer: VALID_PNG, filename: "diagram.png" });
    expect(reuploaded.cached).toBe(false);
    expect(reuploaded.mediaId).toBe("media_upload_0002");
    expect(mediaPostCount).toBe(2);

    // Fingerprint isolation across API keys / base URLs
    const fp1 = computeFreepostMediaFingerprint("https://freepost.io", "key_a", VALID_PNG);
    const fp2 = computeFreepostMediaFingerprint("https://freepost.io", "key_b", VALID_PNG);
    const fp3 = computeFreepostMediaFingerprint("http://localhost:3000", "key_a", VALID_PNG);
    expect(fp1).not.toBe(fp2);
    expect(fp1).not.toBe(fp3);
  });

  it("evicts stale media cache and retries POST /api/v1/posts once on 404 when probeMediaCache is disabled", async () => {
    const cache = new InMemoryPublisherMediaCache();
    const fp = computeFreepostMediaFingerprint("https://freepost.io", "fp_stale_key", VALID_PNG);
    cache.set({
      adapterId: "freepost",
      fingerprint: fp,
      externalMediaId: "media_stale_deleted",
      mimeType: "image/png",
    });

    let postCalls = 0;
    let uploadCalls = 0;
    const postPayloads: Record<string, unknown>[] = [];

    const mockFetch = vi.fn<SafeFetchLike>(async (url, init) => {
      if (url.endsWith("/api/v1/media")) {
        uploadCalls += 1;
        return jsonResponse({ data: { id: "media_fresh_9999", mime: "image/png" } }, 201);
      }
      if (url.endsWith("/api/v1/posts")) {
        postCalls += 1;
        const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        postPayloads.push(parsed);
        if (postCalls === 1) {
          return jsonResponse(
            { error: { code: "MEDIA_NOT_FOUND", message: "Media deleted" } },
            404,
          );
        }
        return jsonResponse({ data: { id: "draft_after_evict", platform: "xiaohongshu" } }, 201);
      }
      return jsonResponse({}, 404);
    });

    const adapter = new FreepostAdapter({
      apiKey: "fp_stale_key",
      mediaCache: cache,
      probeMediaCache: false,
      assetReader: async () => ({
        buffer: VALID_PNG,
        mimeType: "image/png",
        filename: "cover.png",
      }),
      safeFetch: mockFetch,
      retryBaseDelayMs: 0,
    });

    const res = await adapter.publish(
      makeDraft({
        platform: "xiaohongshu",
        assets: [
          {
            assetId: "ast_cover",
            apiUrl: "/api/assets/ast_cover",
            mimeType: "image/png",
            sizeBytes: VALID_PNG.byteLength,
          },
        ],
      }),
      { accountIds: ["acc_xhs_1"] },
    );

    expect(res.ok).toBe(true);
    expect(res.externalId).toBe("draft_after_evict");
    expect(uploadCalls).toBe(1);
    expect(postCalls).toBe(2);
    expect(postPayloads[0]?.mediaIds).toEqual(["media_stale_deleted"]);
    expect(postPayloads[1]?.mediaIds).toEqual(["media_fresh_9999"]);
    expect(cache.get("freepost", fp)?.externalMediaId).toBe("media_fresh_9999");
  });
});

describe("FreepostAdapter — Group 4: Markdown inline image rewriting", () => {
  const mixedMarkdown = [
    "# GEO Deep Dive",
    "",
    "Keep inline code untouched: `![demo](/api/assets/code_inline)` and ``![demo2](./images/code.png)``",
    "",
    "```markdown",
    "![fenced_bt](/api/assets/code_fenced_1)",
    '<img src="/api/assets/code_fenced_2" alt="Ignored" />',
    "```",
    "",
    "~~~html",
    '<img src="./images/tilde_fenced.png" alt="Ignored Tilde" />',
    "~~~",
    "",
    "Real API image: ![Architecture](/api/assets/ast_1)",
    "",
    "Repeated image: ![Architecture Again](/api/assets/ast_1)",
    "",
    "Relative image: ![Chart](./images/chart.png)",
    "",
    'HTML image: <img src="/api/assets/ast_2" alt="Benchmark" />',
  ].join("\n");

  it("rewrites zhihu/xueqiu/dayu inline images to freepost-media://, preserves code blocks & inline spans, and deduplicates mediaIds", async () => {
    for (const platform of ["zhihu", "xueqiu", "dayu"] as const) {
      const uploadedTargets: string[] = [];
      const idByRaw = new Map([
        ["/api/assets/ast_1", "media_arch_0001"],
        ["./images/chart.png", "media_chart_0002"],
        ["/api/assets/ast_2", "media_bench_0003"],
      ]);

      const rewritten = await rewriteMarkdownImages({
        content: mixedMarkdown,
        platform,
        resolveAndUpload: async (target) => {
          uploadedTargets.push(target.rawUrl);
          return { mediaId: idByRaw.get(target.rawUrl) ?? "media_unknown_01" };
        },
      });

      expect(rewritten.contentFormat).toBe("markdown");
      expect(rewritten.mediaIds).toEqual([
        "media_arch_0001",
        "media_chart_0002",
        "media_bench_0003",
      ]);
      // Repeated /api/assets/ast_1 only uploaded once
      expect(uploadedTargets).toEqual([
        "/api/assets/ast_1",
        "./images/chart.png",
        "/api/assets/ast_2",
      ]);

      // Rewritten real images
      expect(rewritten.content).toContain("![Architecture](freepost-media://media_arch_0001)");
      expect(rewritten.content).toContain(
        "![Architecture Again](freepost-media://media_arch_0001)",
      );
      expect(rewritten.content).toContain("![Chart](freepost-media://media_chart_0002)");
      expect(rewritten.content).toContain("![Benchmark](freepost-media://media_bench_0003)");

      // Code spans and fenced blocks strictly untouched
      expect(rewritten.content).toContain("`![demo](/api/assets/code_inline)`");
      expect(rewritten.content).toContain("``![demo2](./images/code.png)``");
      expect(rewritten.content).toContain("![fenced_bt](/api/assets/code_fenced_1)");
      expect(rewritten.content).toContain('<img src="/api/assets/code_fenced_2" alt="Ignored" />');
      expect(rewritten.content).toContain(
        '<img src="./images/tilde_fenced.png" alt="Ignored Tilde" />',
      );
    }
  });

  it("strips local image syntax on short social platforms (xiaohongshu, twitter) and populates mediaIds + contentFormat: 'plain'", async () => {
    const content = [
      "3 quick GEO wins for founders:",
      "",
      "![Cover](/api/assets/ast_cover)",
      "",
      "Keep code: `![example](/api/assets/not_uploaded)`",
      "",
      "#GEO #OpenSource",
    ].join("\n");

    const uploadSpy = vi.fn(async () => ({ mediaId: "media_xhs_cover_1" }));
    const res = await rewriteMarkdownImages({
      content,
      platform: "xiaohongshu",
      resolveAndUpload: uploadSpy,
    });

    expect(res.contentFormat).toBe("plain");
    expect(res.mediaIds).toEqual(["media_xhs_cover_1"]);
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(res.content).not.toContain("![Cover]");
    expect(res.content).not.toContain("freepost-media://");
    expect(res.content).toContain("`![example](/api/assets/not_uploaded)`");
    expect(res.content).toContain("#GEO #OpenSource");
  });

  it("omits mediaIds on linkedin (mediaMax === 0), skips uploads, and attaches an 'info' note", async () => {
    const uploadSpy = vi.fn(async () => ({ mediaId: "should_not_be_called" }));
    const res = await rewriteMarkdownImages({
      content: "LinkedIn thought leadership\n\n![Card](/api/assets/ast_card)",
      platform: "linkedin",
      assets: [
        {
          assetId: "ast_card",
          apiUrl: "/api/assets/ast_card",
          mimeType: "image/png",
          sizeBytes: VALID_PNG.byteLength,
        },
      ],
      resolveAndUpload: uploadSpy,
    });

    expect(uploadSpy).not.toHaveBeenCalled();
    expect(res.contentFormat).toBe("plain");
    expect(res.mediaIds).toEqual([]);
    expect(res.content).not.toContain("![Card]");
    expect(res.notes).toHaveLength(1);
    expect(res.notes[0]?.severity).toBe("info");
    expect(res.notes[0]?.field).toBe("media");
  });

  it("rejects path traversal in local image references", async () => {
    await expect(
      rewriteMarkdownImages({
        content: "![evil](./images/../../etc/passwd)",
        platform: "zhihu",
        resolveAndUpload: async () => ({ mediaId: "media_never" }),
      }),
    ).rejects.toThrow(/traversal/i);
  });
});

describe("FreepostAdapter — Group 5: 3-Account 1:1 fan-out & deterministic Idempotency-Key", () => {
  it("fans out 3 target accounts into 3 separate POST /api/v1/posts calls (targetAccounts.length === 1 each)", async () => {
    const requests: { body: Record<string, unknown>; idempotencyKey: string }[] = [];

    const mockFetch = vi.fn<SafeFetchLike>(async (url, init) => {
      if (url.endsWith("/api/v1/posts")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        const headers = init?.headers as Record<string, string>;
        const key = headers["Idempotency-Key"] ?? "";
        requests.push({ body, idempotencyKey: key });
        const acc = (body.targetAccounts as string[])[0] ?? "unknown";
        return jsonResponse(
          {
            data: { id: `draft_${acc}`, platform: "twitter" },
            replayed: acc === "acc_2",
          },
          201,
        );
      }
      return jsonResponse({}, 404);
    });

    const adapter = new FreepostAdapter({
      apiKey: "fp_fanout_key",
      safeFetch: mockFetch,
      retryBaseDelayMs: 0,
    });

    const draft = makeDraft({
      platform: "twitter",
      title: "Ignored title on X",
      content: "Launching OpenGEO Studio today!",
    });

    const result = await adapter.publish(draft, {
      accountIds: ["acc_1", "acc_2", "acc_3"],
    });

    expect(() => PublishResultSchema.parse(result)).not.toThrow();
    expect(result.ok).toBe(true);
    expect(result.mode).toBe("draft");
    expect(result.externalUrl).toBe("https://freepost.io/posts");
    expect(result.accountResults).toHaveLength(3);
    expect(requests).toHaveLength(3);

    const seenKeys = new Set<string>();
    for (const [idx, req] of requests.entries()) {
      expect(req.body.targetAccounts).toEqual([`acc_${idx + 1}`]);
      expect("idempotencyKey" in req.body).toBe(false);
      expect("title" in req.body).toBe(false);
      expect(req.idempotencyKey).toMatch(/^open-geo-studio-v1-[0-9a-f]{24}$/);
      seenKeys.add(req.idempotencyKey);
    }
    expect(seenKeys.size).toBe(3);
    expect(result.accountResults?.[1]?.replayed).toBe(true);
    expect(result.accountResults?.[0]?.externalId).toBe("draft_acc_1");
    expect(result.accountResults?.[2]?.externalId).toBe("draft_acc_3");
  });

  it("generates stable canonical Idempotency-Key regardless of targetSettings key order and mutates on any 1-char edit", () => {
    const keyA = buildFreepostIdempotencyKey({
      accountId: "acc_reddit_1",
      title: "OpenGEO Studio Launch",
      contentFormat: "plain",
      content: "Built an open-source GEO workbench.",
      mediaIds: ["m1", "m2"],
      targetSettings: { z: 1, community: "SideProject", nested: { b: true, a: false } },
    });

    const keyB = buildFreepostIdempotencyKey({
      accountId: "acc_reddit_1",
      title: "OpenGEO Studio Launch",
      contentFormat: "plain",
      content: "Built an open-source GEO workbench.",
      mediaIds: ["m1", "m2"],
      targetSettings: { nested: { a: false, b: true }, community: "SideProject", z: 1 },
    });

    const keyEditedContent = buildFreepostIdempotencyKey({
      accountId: "acc_reddit_1",
      title: "OpenGEO Studio Launch",
      contentFormat: "plain",
      content: "Built an open-source GEO workbench!",
      mediaIds: ["m1", "m2"],
      targetSettings: { community: "SideProject", nested: { a: false, b: true }, z: 1 },
    });

    expect(keyA).toBe(keyB);
    expect(keyA).toMatch(/^open-geo-studio-v1-[0-9a-f]{24}$/);
    expect(keyA.length).toBe(43);
    expect(keyEditedContent).not.toBe(keyA);
  });
});

describe("FreepostAdapter — Group 6: Full HTTP error mapping (400/401/402/403/404/409/410/422/429/503)", () => {
  it.each([
    { status: 400, expectedCode: "VALIDATION_FAILED" },
    { status: 401, expectedCode: "UNAUTHORIZED" },
    { status: 402, expectedCode: "QUOTA_EXCEEDED" },
    { status: 404, expectedCode: "NOT_FOUND" },
    { status: 409, expectedCode: "CONFLICT" },
    { status: 410, expectedCode: "GONE" },
  ] as const)(
    "maps HTTP $status to $expectedCode without retrying",
    async ({ status, expectedCode }) => {
      const mockFetch = vi.fn<SafeFetchLike>(async () =>
        jsonResponse({ error: { message: `Simulated ${status} error` } }, status),
      );
      const adapter = new FreepostAdapter({
        apiKey: "fp_err_key",
        safeFetch: mockFetch,
        retryBaseDelayMs: 0,
      });

      const result = await adapter.publish(makeDraft(), { accountIds: ["acc_1"] });
      expect(() => PublishResultSchema.parse(result)).not.toThrow();
      expect(result.ok).toBe(false);
      expect(result.errorCode).toBe(expectedCode);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    },
  );

  it("maps 403 to FORBIDDEN_SCOPE with missingScopes", async () => {
    const mockFetch = vi.fn<SafeFetchLike>(async () =>
      jsonResponse(
        {
          error: {
            message: "Insufficient scopes",
            details: { missingScopes: ["posts:write"] },
          },
        },
        403,
      ),
    );
    const adapter = new FreepostAdapter({
      apiKey: "fp_403_key",
      safeFetch: mockFetch,
      retryBaseDelayMs: 0,
    });

    const result = await adapter.publish(makeDraft(), { accountIds: ["acc_1"] });
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("FORBIDDEN_SCOPE");
    expect(result.missingScopes).toEqual(["posts:write"]);
  });

  it("maps 422 to VALIDATION_FAILED and parses error.details.problems", async () => {
    const mockFetch = vi.fn<SafeFetchLike>(async () =>
      jsonResponse(
        {
          error: {
            message: "Platform validation failed",
            details: {
              problems: [
                {
                  code: "TITLE_TOO_LONG",
                  field: "title",
                  message: "Xiaohongshu title exceeds 20 characters",
                },
                {
                  code: "MEDIA_REQUIRED",
                  field: "mediaIds",
                  message: "At least 1 image is required",
                },
              ],
            },
          },
        },
        422,
      ),
    );
    const adapter = new FreepostAdapter({
      apiKey: "fp_422_key",
      safeFetch: mockFetch,
      retryBaseDelayMs: 0,
    });

    const result = await adapter.publish(makeDraft(), { accountIds: ["acc_1"] });
    expect(() => PublishResultSchema.parse(result)).not.toThrow();
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("VALIDATION_FAILED");
    expect(result.problems).toEqual([
      {
        code: "TITLE_TOO_LONG",
        field: "title",
        message: "Xiaohongshu title exceeds 20 characters",
        severity: "error",
      },
      {
        code: "MEDIA_REQUIRED",
        field: "mediaIds",
        message: "At least 1 image is required",
        severity: "error",
      },
    ]);
  });

  it("maps 429 to RATE_LIMITED and extracts retryAfterSeconds from Retry-After header or error.details.retryAfter", async () => {
    const headerFetch = vi.fn<SafeFetchLike>(async () =>
      jsonResponse({ error: { message: "Slow down" } }, 429, { "Retry-After": "12" }),
    );
    const adapter1 = new FreepostAdapter({
      apiKey: "fp_429_key",
      safeFetch: headerFetch,
      retryBaseDelayMs: 0,
    });
    const res1 = await adapter1.publish(makeDraft(), { accountIds: ["acc_1"] });
    expect(res1.ok).toBe(false);
    expect(res1.errorCode).toBe("RATE_LIMITED");
    expect(res1.retryAfterSeconds).toBe(12);
    expect(headerFetch).toHaveBeenCalledTimes(1);

    const bodyFetch = vi.fn<SafeFetchLike>(async () =>
      jsonResponse({ error: { message: "Daily cap", details: { retryAfter: 25 } } }, 429),
    );
    const adapter2 = new FreepostAdapter({
      apiKey: "fp_429_key",
      safeFetch: bodyFetch,
      retryBaseDelayMs: 0,
    });
    const res2 = await adapter2.publish(makeDraft(), { accountIds: ["acc_1"] });
    expect(res2.errorCode).toBe("RATE_LIMITED");
    expect(res2.retryAfterSeconds).toBe(25);
  });

  it("retries 503 up to maxRetries reusing the EXACT SAME Idempotency-Key header, succeeding on recovery and failing cleanly when exhausted", async () => {
    const attemptKeys: string[] = [];
    let attempt = 0;

    const recoveringFetch = vi.fn<SafeFetchLike>(async (_url, init) => {
      attempt += 1;
      const headers = init?.headers as Record<string, string>;
      attemptKeys.push(headers["Idempotency-Key"] ?? "");
      if (attempt < 3) {
        return jsonResponse({ error: { message: "Service temporarily unavailable" } }, 503);
      }
      return jsonResponse({ data: { id: "draft_recovered_1", platform: "xiaohongshu" } }, 201);
    });

    const adapterRecover = new FreepostAdapter({
      apiKey: "fp_503_key",
      safeFetch: recoveringFetch,
      maxRetries: 2,
      retryBaseDelayMs: 0,
    });

    const recovered = await adapterRecover.publish(makeDraft(), { accountIds: ["acc_1"] });
    expect(recovered.ok).toBe(true);
    expect(recovered.externalId).toBe("draft_recovered_1");
    expect(attemptKeys).toHaveLength(3);
    expect(attemptKeys[0]).toBe(attemptKeys[1]);
    expect(attemptKeys[1]).toBe(attemptKeys[2]);

    const always503 = vi.fn<SafeFetchLike>(async () =>
      jsonResponse({ error: { message: "Down" } }, 503),
    );
    const adapterFail = new FreepostAdapter({
      apiKey: "fp_503_key",
      safeFetch: always503,
      maxRetries: 2,
      retryBaseDelayMs: 0,
    });
    const exhausted = await adapterFail.publish(makeDraft(), { accountIds: ["acc_1"] });
    expect(exhausted.ok).toBe(false);
    expect(exhausted.errorCode).toBe("NETWORK_ERROR");
    expect(always503).toHaveBeenCalledTimes(3);
  });
});
