import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertSafeUrl,
  BuiltinHtmlScraper,
  createSsrfSafeDispatcher,
  type DnsLookupFn,
  type FetchLike,
  type FetchResponseLike,
  isBlockedIp,
  SsrfBlockedError,
  ssrfSafeFetch,
} from "../../src/core/scraper/index.js";

function makeStreamResponse(opts: {
  status?: number;
  headers?: Record<string, string>;
  chunks: Uint8Array[];
  onCancel?: () => void;
}): FetchResponseLike {
  const headerMap = new Map<string, string>();
  for (const [k, v] of Object.entries(opts.headers ?? {})) {
    headerMap.set(k.toLowerCase(), v);
  }
  let idx = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = opts.chunks[idx];
      idx += 1;
      if (next !== undefined) {
        controller.enqueue(next);
      } else {
        controller.close();
      }
    },
    cancel() {
      opts.onCancel?.();
    },
  });

  return {
    status: opts.status ?? 200,
    headers: {
      get: (name: string) => headerMap.get(name.toLowerCase()) ?? null,
      forEach: (cb: (value: string, key: string) => void) => {
        for (const [k, v] of headerMap.entries()) {
          cb(v, k);
        }
      },
    },
    body,
  };
}

function makeTextResponse(
  text: string,
  status = 200,
  headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" },
): FetchResponseLike {
  return makeStreamResponse({
    status,
    headers,
    chunks: [new TextEncoder().encode(text)],
  });
}

describe("isBlockedIp", () => {
  it("blocks all private, loopback, link-local, cloud metadata, CGNAT, multicast, and reserved IPv4 ranges", () => {
    const blockedIpv4 = [
      "0.0.0.0",
      "0.12.34.56",
      "10.0.0.1",
      "10.255.255.254",
      "100.64.0.1",
      "100.127.255.254",
      "127.0.0.1",
      "127.0.1.1",
      "127.255.255.254",
      "169.254.0.1",
      "169.254.169.254", // AWS/GCP/Azure metadata
      "172.16.0.1",
      "172.20.10.5",
      "172.31.255.254",
      "192.0.0.1",
      "192.168.0.1",
      "192.168.1.100",
      "198.18.0.1",
      "224.0.0.1",
      "239.255.255.255",
      "240.0.0.1",
      "255.255.255.255",
    ];

    for (const ip of blockedIpv4) {
      expect(isBlockedIp(ip), `expected ${ip} to be blocked`).toBe(true);
    }
  });

  it("allows public IPv4 addresses including range boundaries", () => {
    const allowedIpv4 = [
      "1.1.1.1",
      "8.8.8.8",
      "93.184.216.34",
      "100.63.255.255",
      "100.128.0.0",
      "172.15.255.255",
      "172.32.0.0",
      "192.167.255.255",
      "192.169.0.1",
      "223.255.255.255",
    ];

    for (const ip of allowedIpv4) {
      expect(isBlockedIp(ip), `expected ${ip} to be allowed`).toBe(false);
    }
  });

  it("blocks private, loopback, link-local, multicast, and IPv4-mapped IPv6 (dotted & hex)", () => {
    const blockedIpv6 = [
      "::",
      "::1",
      "[::1]",
      "::127.0.0.1",
      "::7f00:1",
      "fc00::1",
      "fd12:3456:789a::1",
      "fe80::1",
      "fe80::1%eth0",
      "febf:ffff::1",
      "fec0::1",
      "ff00::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "::ffff:10.0.0.1",
      "0:0:0:0:0:ffff:192.168.1.1",
      "::ffff:7f00:1",
      "::ffff:a9fe:a9fe",
      "[::ffff:a9fe:a9fe]",
      "0:0:0:0:0:ffff:7f00:1",
      "::ffff:0:127.0.0.1",
      "64:ff9b::127.0.0.1",
      "64:ff9b::a9fe:a9fe",
      "2002:7f00:0001::1",
      "2001::1",
      "100::1",
    ];

    for (const ip of blockedIpv6) {
      expect(isBlockedIp(ip), `expected ${ip} to be blocked`).toBe(true);
    }
  });

  it("allows global unicast public IPv6 addresses", () => {
    const allowedIpv6 = [
      "2606:4700:4700::1111",
      "2001:4860:4860::8888",
      "2606:2800:220:1:248:1893:25c8:1946",
      "[2606:4700:4700::1111]",
    ];

    for (const ip of allowedIpv6) {
      expect(isBlockedIp(ip), `expected ${ip} to be allowed`).toBe(false);
    }
  });

  it("fails closed on malformed or non-canonical shorthand IP strings", () => {
    for (const bad of [
      "",
      "not-an-ip",
      "0177.0.0.1",
      "0x7f000001",
      "2130706433",
      "127.1",
      "999.1.1.1",
    ]) {
      expect(isBlockedIp(bad), `expected ${bad} to fail closed`).toBe(true);
    }
  });
});

describe("assertSafeUrl", () => {
  it("rejects non-http/https protocols", () => {
    for (const url of [
      "file:///etc/passwd",
      "ftp://example.com/resource.txt",
      "gopher://127.0.0.1:70/",
      "javascript:alert(1)",
      "data:text/html,<h1>x</h1>",
    ]) {
      expect(() => assertSafeUrl(url)).toThrow(SsrfBlockedError);
      try {
        assertSafeUrl(url);
      } catch (err) {
        expect(err).toBeInstanceOf(SsrfBlockedError);
        expect((err as SsrfBlockedError).code).toBe("BLOCKED_PROTOCOL");
      }
    }
  });

  it("rejects URLs with embedded credentials", () => {
    for (const url of [
      "https://user:pass@example.com/page",
      "https://admin@example.com/page",
      "http://:secret@example.com/",
    ]) {
      expect(() => assertSafeUrl(url)).toThrow(SsrfBlockedError);
      try {
        assertSafeUrl(url);
      } catch (err) {
        expect((err as SsrfBlockedError).code).toBe("EMBEDDED_CREDENTIALS");
      }
    }
  });

  it("rejects localhost, .local, .internal, and shorthand octal/hex/decimal hostnames", () => {
    const blockedUrls = [
      "http://localhost/",
      "http://localhost:3000/api",
      "http://LOCALHOST./",
      "http://sub.localhost/",
      "http://printer.local/",
      "http://metadata.google.internal/computeMetadata/v1/",
      "http://db.internal/",
      "http://127.0.0.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:a9fe:a9fe]/",
      "http://0x7f000001/",
      "http://2130706433/",
      "http://0177.0.0.1/",
      "http://0177.0.0.1./",
      "http://127.1/",
    ];

    for (const url of blockedUrls) {
      expect(() => assertSafeUrl(url), `expected ${url} to be blocked`).toThrow(SsrfBlockedError);
    }
  });

  it("allows valid public HTTP and HTTPS URLs", () => {
    const ok = assertSafeUrl("https://example.com/docs/geo?lang=en");
    expect(ok.hostname).toBe("example.com");
    expect(ok.pathname).toBe("/docs/geo");

    expect(assertSafeUrl("http://93.184.216.34/index.html").hostname).toBe("93.184.216.34");
    expect(assertSafeUrl("https://[2606:4700:4700::1111]/").hostname).toBe(
      "[2606:4700:4700::1111]",
    );
  });
});

describe("ssrfSafeFetch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fetches allowed public HTTPS URLs with mocked DNS and fetch", async () => {
    const lookupFn: DnsLookupFn = vi.fn(async () => [
      { address: "93.184.216.34", family: 4 as const },
    ]);
    const fetchImpl: FetchLike = vi.fn(async () =>
      makeTextResponse("<html><body>Hello Public World</body></html>", 200, {
        "content-type": "text/html; charset=utf-8",
        "x-custom": "ok",
      }),
    );

    const res = await ssrfSafeFetch("https://example.com/hello", { lookupFn, fetchImpl });

    expect(res.status).toBe(200);
    expect(res.finalUrl).toBe("https://example.com/hello");
    expect(res.contentType).toContain("text/html");
    expect(res.headers["x-custom"]).toBe("ok");
    expect(res.text).toContain("Hello Public World");
    expect(res.truncated).toBe(false);
    expect(lookupFn).toHaveBeenCalledWith("example.com", { all: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("blocks multi-hop redirects into 127.0.0.1 and 169.254.169.254 without fetching blocked targets", async () => {
    const seenUrls: string[] = [];
    const fetchImpl: FetchLike = vi.fn(async (url) => {
      seenUrls.push(url);
      if (url === "https://public.example/start") {
        return makeTextResponse("", 302, { location: "https://public.example/hop2" });
      }
      if (url === "https://public.example/hop2") {
        return makeTextResponse("", 302, { location: "http://127.0.0.1/secret" });
      }
      return makeTextResponse("should never run", 200);
    });

    await expect(
      ssrfSafeFetch("https://public.example/start", { fetchImpl }),
    ).rejects.toMatchObject({
      name: "SsrfBlockedError",
      code: "BLOCKED_IP",
    });
    expect(seenUrls).toEqual(["https://public.example/start", "https://public.example/hop2"]);

    // Also verify redirect into AWS metadata endpoint
    const metadataFetch: FetchLike = vi.fn(async (url) => {
      if (url === "https://public.example/meta") {
        return makeTextResponse("", 301, {
          location: "http://169.254.169.254/latest/meta-data/iam/security-credentials/",
        });
      }
      return makeTextResponse("never", 200);
    });

    await expect(
      ssrfSafeFetch("https://public.example/meta", { fetchImpl: metadataFetch }),
    ).rejects.toMatchObject({
      name: "SsrfBlockedError",
      code: "BLOCKED_IP",
    });
    expect(metadataFetch).toHaveBeenCalledTimes(1);

    // Protocol-relative redirect into cloud metadata IP must also be blocked
    const protoRelativeFetch: FetchLike = vi.fn(async () =>
      makeTextResponse("", 302, {
        location: "//169.254.169.254/latest/meta-data/",
      }),
    );
    await expect(
      ssrfSafeFetch("https://public.example/proto-rel", { fetchImpl: protoRelativeFetch }),
    ).rejects.toMatchObject({
      name: "SsrfBlockedError",
      code: "BLOCKED_IP",
    });
  });

  it("supports safe relative redirects and POST requests (for WebhookAdapter reuse)", async () => {
    const fetchImpl: FetchLike = vi.fn(async (url, init) => {
      if (url === "https://hooks.example.com/start") {
        return makeTextResponse("", 307, { location: "/final" });
      }
      expect(init.method).toBe("POST");
      expect(init.body).toBe('{"event":"draft_saved"}');
      return makeTextResponse('{"ok":true}', 200, { "content-type": "application/json" });
    });

    const res = await ssrfSafeFetch("https://hooks.example.com/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"event":"draft_saved"}',
      fetchImpl,
    });

    expect(res.status).toBe(200);
    expect(res.finalUrl).toBe("https://hooks.example.com/final");
    expect(res.text).toBe('{"ok":true}');
  });

  it("rejects redirect chains exceeding maxRedirects and strips sensitive headers across origins", async () => {
    const capturedHeaders: Array<Record<string, string>> = [];
    const tooManyFetch: FetchLike = vi.fn(async (url, init) => {
      capturedHeaders.push({ ...init.headers });
      const hop = Number(new URL(url).pathname.replace("/hop", "") || "0");
      return makeTextResponse("", 302, {
        location: `https://other-${hop + 1}.example/hop${hop + 1}`,
      });
    });

    await expect(
      ssrfSafeFetch("https://origin.example/hop0", {
        maxRedirects: 3,
        headers: { Authorization: "Bearer top-secret", Cookie: "sid=123" },
        fetchImpl: tooManyFetch,
      }),
    ).rejects.toMatchObject({
      name: "SsrfBlockedError",
      code: "TOO_MANY_REDIRECTS",
    });

    // 1 initial + 3 redirects = 4 fetch attempts; 4th response triggers maxRedirects exceeded
    expect(tooManyFetch).toHaveBeenCalledTimes(4);
    expect(capturedHeaders[0]?.Authorization).toBe("Bearer top-secret");
    expect(capturedHeaders[1]?.Authorization).toBeUndefined();
    expect(capturedHeaders[1]?.Cookie).toBeUndefined();
  });

  it("enforces streaming maxBytes without Content-Length (both reject and truncate modes)", async () => {
    let canceledReject = false;
    const hugeChunk = new Uint8Array(600).fill(65); // 'A' * 600
    const rejectFetch: FetchLike = vi.fn(async () =>
      makeStreamResponse({
        status: 200,
        // Intentionally omit Content-Length (and test lied Content-Length next)
        headers: { "content-type": "text/plain" },
        chunks: [hugeChunk, hugeChunk, hugeChunk],
        onCancel: () => {
          canceledReject = true;
        },
      }),
    );

    await expect(
      ssrfSafeFetch("https://example.com/stream", {
        maxBytes: 1024,
        fetchImpl: rejectFetch,
      }),
    ).rejects.toMatchObject({
      name: "SsrfBlockedError",
      code: "RESPONSE_TOO_LARGE",
    });
    expect(canceledReject).toBe(true);

    // Server lies with tiny Content-Length: 10, then streams 1800 bytes
    let canceledLied = false;
    const liedFetch: FetchLike = vi.fn(async () =>
      makeStreamResponse({
        status: 200,
        headers: { "content-type": "text/plain", "content-length": "10" },
        chunks: [hugeChunk, hugeChunk, hugeChunk],
        onCancel: () => {
          canceledLied = true;
        },
      }),
    );

    await expect(
      ssrfSafeFetch("https://example.com/lied", {
        maxBytes: 1024,
        fetchImpl: liedFetch,
      }),
    ).rejects.toMatchObject({
      name: "SsrfBlockedError",
      code: "RESPONSE_TOO_LARGE",
    });
    expect(canceledLied).toBe(true);

    // Truncate mode stops cleanly at maxBytes and cancels stream
    let canceledTruncate = false;
    const truncateFetch: FetchLike = vi.fn(async () =>
      makeStreamResponse({
        status: 200,
        headers: { "content-type": "text/plain" },
        chunks: [hugeChunk, hugeChunk, hugeChunk],
        onCancel: () => {
          canceledTruncate = true;
        },
      }),
    );

    const truncated = await ssrfSafeFetch("https://example.com/truncate", {
      maxBytes: 1024,
      exceedMaxBytesBehavior: "truncate",
      fetchImpl: truncateFetch,
    });
    expect(truncated.truncated).toBe(true);
    expect(truncated.byteLength).toBe(1024);
    expect(truncated.text.length).toBe(1024);
    expect(canceledTruncate).toBe(true);
  });

  it("blocks DNS rebinding / mixed private+public DNS records at connection time via undici Agent", async () => {
    // Spin up a real local HTTP server on 127.0.0.1 and verify it is NEVER hit
    let localServerHits = 0;
    const server = createServer((_req, res) => {
      localServerHits += 1;
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("INTERNAL_SECRET");
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    try {
      const { port } = server.address() as AddressInfo;

      // Simulate DNS returning a public IP + 127.0.0.1 (dual-record rebinding)
      const maliciousLookup: DnsLookupFn = async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ];

      await expect(
        ssrfSafeFetch(`http://rebind.example.test:${port}/secret`, {
          lookupFn: maliciousLookup,
          timeoutMs: 3_000,
        }),
      ).rejects.toMatchObject({
        name: "SsrfBlockedError",
        code: "BLOCKED_IP",
      });

      expect(localServerHits).toBe(0);

      // Verify createSsrfSafeDispatcher closes cleanly
      const dispatcher = createSsrfSafeDispatcher(maliciousLookup);
      await dispatcher.close();
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});

describe("BuiltinHtmlScraper", () => {
  it("extracts article markdown via Readability and falls back cleanly on minimalist pages", async () => {
    const richHtml = `<!doctype html>
      <html lang="en">
        <head>
          <title>GEO Guide</title>
          <meta name="description" content="Practical guide to Generative Engine Optimization." />
        </head>
        <body>
          <main>
            <article>
              <h1>GEO Guide</h1>
              <p>Generative Engine Optimization improves how AI search engines discover, parse, and cite your pages with verifiable facts and clear headings.</p>
              <h2>Key Principles</h2>
              <p>Publish structured JSON-LD, keep /robots.txt welcoming to AI crawlers, and maintain a concise /llms.txt index.</p>
            </article>
          </main>
        </body>
      </html>`;

    const scraper = new BuiltinHtmlScraper(async (url) => ({
      status: 200,
      finalUrl: url,
      headers: { "content-type": "text/html" },
      text: richHtml,
      contentType: "text/html",
      byteLength: Buffer.byteLength(richHtml, "utf8"),
      truncated: false,
    }));

    const result = await scraper.scrape("https://example.com/guide");
    expect(result.extractedBy).toBe("builtin");
    expect(result.title).toBe("GEO Guide");
    expect(result.description).toBe("Practical guide to Generative Engine Optimization.");
    expect(result.markdown).toContain("Generative Engine Optimization");
    expect(result.rawHtml).toBe(richHtml);

    // Minimalist landing page fallback + markdown truncation
    const minimalHtml =
      "<html><head><title>Tiny</title></head><body><h1>Launch Fast</h1><p>One line.</p><script>evil()</script></body></html>";
    const minimalScraper = new BuiltinHtmlScraper(async (url) => ({
      status: 200,
      finalUrl: url,
      headers: { "content-type": "text/html" },
      text: minimalHtml,
      contentType: "text/html",
      byteLength: Buffer.byteLength(minimalHtml, "utf8"),
      truncated: false,
    }));

    const minimalRes = await minimalScraper.scrape("https://example.com/tiny", {
      maxMarkdownChars: 20,
    });
    expect(minimalRes.title).toBe("Tiny");
    expect(minimalRes.markdown.length).toBeLessThanOrEqual(20);
    expect(minimalRes.markdown).not.toContain("evil()");
  });
});
