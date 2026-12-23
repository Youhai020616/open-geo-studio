import type { LookupAddress } from "node:dns";
import { lookup as dnsLookup } from "node:dns/promises";
import type { LookupFunction } from "node:net";
import { isIP } from "node:net";
import { Agent, type Dispatcher, fetch as undiciFetch } from "undici";

export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB
export const DEFAULT_MAX_REDIRECTS = 3;
export const DEFAULT_USER_AGENT =
  "OpenGEO-Studio/0.1 (+https://github.com/Youhai020616/open-geo-studio)";

export type SsrfBlockedCode =
  | "INVALID_URL"
  | "BLOCKED_PROTOCOL"
  | "EMBEDDED_CREDENTIALS"
  | "BLOCKED_HOSTNAME"
  | "BLOCKED_IP"
  | "DNS_RESOLUTION_FAILED"
  | "TOO_MANY_REDIRECTS"
  | "RESPONSE_TOO_LARGE";

export class SsrfBlockedError extends Error {
  readonly code: SsrfBlockedCode;
  readonly url?: string;
  readonly ip?: string;

  constructor(
    message: string,
    code: SsrfBlockedCode,
    details?: { url?: string; ip?: string; cause?: unknown },
  ) {
    super(message, details?.cause !== undefined ? { cause: details.cause } : undefined);
    this.name = "SsrfBlockedError";
    this.code = code;
    this.url = details?.url;
    this.ip = details?.ip;
  }
}

export interface DnsAddress {
  address: string;
  family: 4 | 6;
}

export type DnsLookupFn = (
  hostname: string,
  options?: { family?: number; all?: boolean },
) => Promise<DnsAddress[]>;

export interface FetchResponseLike {
  status: number;
  headers: {
    get(name: string): string | null;
    forEach?(callback: (value: string, key: string) => void): void;
    entries?(): IterableIterator<[string, string]>;
  };
  body: ReadableStream<Uint8Array> | null;
  text?(): Promise<string>;
}

export interface FetchInitLike {
  method: string;
  headers: Record<string, string>;
  body?: string | Uint8Array;
  redirect: "manual";
  signal: AbortSignal;
  dispatcher?: Dispatcher;
}

export type FetchLike = (url: string, init: FetchInitLike) => Promise<FetchResponseLike>;

export interface SsrfFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /**
   * Behavior when streamed response body exceeds `maxBytes`.
   * - `"reject"` (default): cancels stream immediately and throws `SsrfBlockedError("RESPONSE_TOO_LARGE")`.
   * - `"truncate"`: cancels stream at `maxBytes` and returns truncated UTF-8 text with `truncated: true`.
   */
  exceedMaxBytesBehavior?: "reject" | "truncate";
  signal?: AbortSignal;
  /** Custom DNS resolver (useful for tests or custom resolution). */
  lookupFn?: DnsLookupFn;
  /** Injectable fetch implementation for offline unit tests. */
  fetchImpl?: FetchLike;
}

export interface SsrfFetchResult {
  status: number;
  finalUrl: string;
  headers: Record<string, string>;
  text: string;
  contentType: string;
  byteLength: number;
  truncated: boolean;
}

export type SafeFetcher = (rawUrl: string, opts?: SsrfFetchOptions) => Promise<SsrfFetchResult>;

const BLOCKED_IPV4_CIDRS: ReadonlyArray<readonly [number, number]> = [
  [0x00000000, 0xff000000], // 0.0.0.0/8       (this network)
  [0x0a000000, 0xff000000], // 10.0.0.0/8      (RFC 1918 private)
  [0x64400000, 0xffc00000], // 100.64.0.0/10   (RFC 6598 CGNAT)
  [0x7f000000, 0xff000000], // 127.0.0.0/8     (loopback)
  [0xa9fe0000, 0xffff0000], // 169.254.0.0/16  (link-local / cloud metadata)
  [0xac100000, 0xfff00000], // 172.16.0.0/12   (RFC 1918 private)
  [0xc0000000, 0xffffff00], // 192.0.0.0/24    (IETF protocol assignments)
  [0xc0a80000, 0xffff0000], // 192.168.0.0/16  (RFC 1918 private)
  [0xc6120000, 0xfffe0000], // 198.18.0.0/15   (benchmarking)
  [0xe0000000, 0xf0000000], // 224.0.0.0/4     (multicast)
  [0xf0000000, 0xf0000000], // 240.0.0.0/4     (reserved & broadcast)
];

const BLOCKED_EXACT_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "broadcasthost",
  "metadata.google.internal",
  "metadata",
]);

const BLOCKED_HOSTNAME_SUFFIXES = [".localhost", ".local", ".internal", ".localdomain"];

const CANONICAL_DECIMAL_OCTET_RE = /^(?:0|[1-9]\d{0,2})$/;
const HEX_GROUP_RE = /^[0-9a-f]{1,4}$/;
const NUMERIC_SHORTHAND_LABEL_RE = /^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i;

function parseCanonicalIpv4ToUint32(input: string): number | null {
  const parts = input.split(".");
  if (parts.length !== 4) return null;

  let value = 0;
  for (const part of parts) {
    if (!CANONICAL_DECIMAL_OCTET_RE.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = (value * 256 + octet) >>> 0;
  }
  return value;
}

function isBlockedIpv4Uint32(addr: number): boolean {
  const unsigned = addr >>> 0;
  for (const [network, mask] of BLOCKED_IPV4_CIDRS) {
    if ((unsigned & mask) >>> 0 === network) {
      return true;
    }
  }
  return false;
}

function parseIpv6ToHextets(input: string): number[] | null {
  let addr = input.toLowerCase();

  // Strip optional zone index (e.g. fe80::1%eth0)
  const zoneIdx = addr.indexOf("%");
  if (zoneIdx !== -1) {
    addr = addr.slice(0, zoneIdx);
  }

  // Handle dotted-quad IPv4 tail (e.g. ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:169.254.169.254)
  if (addr.includes(".")) {
    const lastColon = addr.lastIndexOf(":");
    if (lastColon === -1) return null;
    const ipv4Tail = addr.slice(lastColon + 1);
    const ipv4Num = parseCanonicalIpv4ToUint32(ipv4Tail);
    if (ipv4Num === null) return null;
    const hi = ((ipv4Num >>> 16) & 0xffff).toString(16);
    const lo = (ipv4Num & 0xffff).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonSplit = addr.split("::");
  if (doubleColonSplit.length > 2) return null;

  if (doubleColonSplit.length === 1) {
    const groups = addr.split(":");
    if (groups.length !== 8) return null;
    const hextets: number[] = [];
    for (const group of groups) {
      if (!HEX_GROUP_RE.test(group)) return null;
      hextets.push(Number.parseInt(group, 16));
    }
    return hextets;
  }

  const leftPart = doubleColonSplit[0] ?? "";
  const rightPart = doubleColonSplit[1] ?? "";
  const leftGroups = leftPart === "" ? [] : leftPart.split(":");
  const rightGroups = rightPart === "" ? [] : rightPart.split(":");
  const missingZeros = 8 - (leftGroups.length + rightGroups.length);
  if (missingZeros < 1) return null;

  const hextets: number[] = [];
  for (const group of leftGroups) {
    if (!HEX_GROUP_RE.test(group)) return null;
    hextets.push(Number.parseInt(group, 16));
  }
  for (let i = 0; i < missingZeros; i += 1) {
    hextets.push(0);
  }
  for (const group of rightGroups) {
    if (!HEX_GROUP_RE.test(group)) return null;
    hextets.push(Number.parseInt(group, 16));
  }
  return hextets;
}

function isBlockedIpv6Hextets(h: readonly number[]): boolean {
  const h0 = h[0] ?? 0;
  const h1 = h[1] ?? 0;
  const h2 = h[2] ?? 0;
  const h3 = h[3] ?? 0;
  const h4 = h[4] ?? 0;
  const h5 = h[5] ?? 0;
  const h6 = h[6] ?? 0;
  const h7 = h[7] ?? 0;

  // ::/96 (covers :: unspecified, ::1 loopback, and deprecated IPv4-compatible ::a.b.c.d)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6, both dotted and hex forms)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
    return true;
  }

  // ::ffff:0:0:0/96 (IPv4-translated SIIT)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) {
    return true;
  }

  // 64:ff9b::/96 (NAT64 well-known prefix -> check embedded IPv4)
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    return isBlockedIpv4Uint32(((h6 << 16) | h7) >>> 0);
  }

  // 64:ff9b:1::/48 (NAT64 local-use)
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0x0001) {
    return true;
  }

  // 100::/64 (Discard-Only)
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) {
    return true;
  }

  // 2001::/32 (Teredo tunneling)
  if (h0 === 0x2001 && h1 === 0x0000) {
    return true;
  }

  // 2002::/16 (6to4 tunneling -> check embedded IPv4 in h1:h2)
  if (h0 === 0x2002) {
    return isBlockedIpv4Uint32(((h1 << 16) | h2) >>> 0);
  }

  // fc00::/7 (Unique Local Addresses: fc00:: - fdff::)
  if ((h0 & 0xfe00) === 0xfc00) {
    return true;
  }

  // fe80::/10 (Link-Local: fe80:: - febf::)
  if ((h0 & 0xffc0) === 0xfe80) {
    return true;
  }

  // fec0::/10 (Deprecated Site-Local)
  if ((h0 & 0xffc0) === 0xfec0) {
    return true;
  }

  // ff00::/8 (Multicast)
  if ((h0 & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

/**
 * Returns `true` if `ip` falls in any private, loopback, link-local, CGNAT,
 * multicast, reserved, cloud-metadata, or IPv4-mapped IPv6 range.
 *
 * Fails closed (`true`) for unparseable or non-canonical/shorthand IP strings.
 */
export function isBlockedIp(ip: string): boolean {
  let cleaned = ip.trim();
  if (cleaned.length === 0) return true;

  if (cleaned.startsWith("[") && cleaned.endsWith("]")) {
    cleaned = cleaned.slice(1, -1);
  }

  if (cleaned.includes(":")) {
    const hextets = parseIpv6ToHextets(cleaned);
    if (hextets === null) return true;
    return isBlockedIpv6Hextets(hextets);
  }

  const ipv4 = parseCanonicalIpv4ToUint32(cleaned);
  if (ipv4 === null) return true;
  return isBlockedIpv4Uint32(ipv4);
}

function isBlockedHostname(normalizedHost: string): boolean {
  if (BLOCKED_EXACT_HOSTNAMES.has(normalizedHost)) {
    return true;
  }
  for (const suffix of BLOCKED_HOSTNAME_SUFFIXES) {
    if (normalizedHost.endsWith(suffix)) {
      return true;
    }
  }
  return false;
}

function extractRawAuthorityHost(rawUrl: string): string | null {
  const schemeEnd = rawUrl.indexOf("://");
  if (schemeEnd === -1) return null;
  const afterScheme = rawUrl.slice(schemeEnd + 3);
  const authorityEndMatch = /[/?#]/.exec(afterScheme);
  const authority =
    authorityEndMatch !== null ? afterScheme.slice(0, authorityEndMatch.index) : afterScheme;

  const atIdx = authority.lastIndexOf("@");
  const hostPort = atIdx !== -1 ? authority.slice(atIdx + 1) : authority;
  if (hostPort.startsWith("[")) {
    const closeIdx = hostPort.indexOf("]");
    return closeIdx !== -1 ? hostPort.slice(0, closeIdx + 1) : hostPort;
  }
  const colonIdx = hostPort.indexOf(":");
  return colonIdx !== -1 ? hostPort.slice(0, colonIdx) : hostPort;
}

function isShorthandNumericIp(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/\.+$/, "");
  if (host.length === 0 || host.startsWith("[") || host.includes(":")) {
    return false;
  }
  const labels = host.split(".");
  if (labels.length < 1 || labels.length > 4) {
    return false;
  }
  if (!labels.every((label) => NUMERIC_SHORTHAND_LABEL_RE.test(label))) {
    return false;
  }
  // Canonical 4-part dotted decimal (no leading zeros, no 0x hex) is NOT shorthand
  if (labels.length === 4 && labels.every((label) => CANONICAL_DECIMAL_OCTET_RE.test(label))) {
    return false;
  }
  return true;
}

/**
 * Validates that `rawUrl` is a safe `http:` or `https:` URL with no embedded
 * credentials, no local/internal hostnames, no shorthand octal/hex/decimal IPs,
 * and no blocked IP literals.
 */
export function assertSafeUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch (err) {
    throw new SsrfBlockedError(`Invalid URL: ${rawUrl}`, "INVALID_URL", {
      url: rawUrl,
      cause: err,
    });
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SsrfBlockedError(
      `Blocked URL protocol "${parsed.protocol}"; only http: and https: are allowed`,
      "BLOCKED_PROTOCOL",
      { url: rawUrl },
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new SsrfBlockedError(
      "URLs with embedded credentials are not allowed",
      "EMBEDDED_CREDENTIALS",
      {
        url: rawUrl,
      },
    );
  }

  const rawAuthorityHost = extractRawAuthorityHost(rawUrl);
  if (rawAuthorityHost !== null && isShorthandNumericIp(rawAuthorityHost)) {
    throw new SsrfBlockedError(
      `Blocked shorthand numeric IP hostname "${rawAuthorityHost}"`,
      "BLOCKED_HOSTNAME",
      { url: rawUrl },
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname.length === 0) {
    throw new SsrfBlockedError("URL hostname is empty", "INVALID_URL", { url: rawUrl });
  }

  const normalizedHost = hostname.replace(/\.+$/, "");
  if (normalizedHost.length === 0 || isBlockedHostname(normalizedHost)) {
    throw new SsrfBlockedError(
      `Blocked local/internal hostname "${hostname}"`,
      "BLOCKED_HOSTNAME",
      {
        url: rawUrl,
      },
    );
  }

  if (isShorthandNumericIp(normalizedHost)) {
    throw new SsrfBlockedError(
      `Blocked shorthand numeric IP hostname "${hostname}"`,
      "BLOCKED_HOSTNAME",
      { url: rawUrl },
    );
  }

  const unbracketed =
    normalizedHost.startsWith("[") && normalizedHost.endsWith("]")
      ? normalizedHost.slice(1, -1)
      : normalizedHost;

  if (isIP(unbracketed) !== 0 || unbracketed.includes(":") || normalizedHost.startsWith("[")) {
    if (isBlockedIp(unbracketed)) {
      throw new SsrfBlockedError(`Blocked target IP address "${unbracketed}"`, "BLOCKED_IP", {
        url: rawUrl,
        ip: unbracketed,
      });
    }
  }

  return parsed;
}

async function defaultDnsLookup(hostname: string): Promise<DnsAddress[]> {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => ({
    address: entry.address,
    family: entry.family === 6 ? 6 : 4,
  }));
}

async function resolveAndValidateHost(
  hostname: string,
  lookupFn: DnsLookupFn,
  requestedFamily?: number,
): Promise<LookupAddress[]> {
  const normalizedHost = hostname.toLowerCase().replace(/\.+$/, "");
  if (normalizedHost.length === 0 || isBlockedHostname(normalizedHost)) {
    throw new SsrfBlockedError(`Blocked local/internal hostname "${hostname}"`, "BLOCKED_HOSTNAME");
  }

  const unbracketed =
    normalizedHost.startsWith("[") && normalizedHost.endsWith("]")
      ? normalizedHost.slice(1, -1)
      : normalizedHost;

  const literalFamily = isIP(unbracketed);
  if (literalFamily !== 0) {
    if (isBlockedIp(unbracketed)) {
      throw new SsrfBlockedError(`Blocked IP address "${unbracketed}"`, "BLOCKED_IP", {
        ip: unbracketed,
      });
    }
    return [{ address: unbracketed, family: literalFamily }];
  }

  let resolved: DnsAddress[];
  try {
    resolved = await lookupFn(normalizedHost, { all: true });
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err;
    throw new SsrfBlockedError(`DNS resolution failed for "${hostname}"`, "DNS_RESOLUTION_FAILED", {
      cause: err,
    });
  }

  if (resolved.length === 0) {
    throw new SsrfBlockedError(
      `DNS resolution returned no addresses for "${hostname}"`,
      "DNS_RESOLUTION_FAILED",
    );
  }

  // Zero-trust: reject the entire host if ANY resolved record points to a blocked IP
  for (const record of resolved) {
    if (isBlockedIp(record.address)) {
      throw new SsrfBlockedError(
        `Blocked resolved IP "${record.address}" for hostname "${hostname}"`,
        "BLOCKED_IP",
        { ip: record.address },
      );
    }
  }

  const filtered =
    requestedFamily === 4 || requestedFamily === 6
      ? resolved.filter((record) => record.family === requestedFamily)
      : resolved;

  if (filtered.length === 0) {
    throw new SsrfBlockedError(
      `No IPv${requestedFamily} addresses resolved for "${hostname}"`,
      "DNS_RESOLUTION_FAILED",
    );
  }

  return filtered.map((record) => ({
    address: record.address,
    family: record.family,
  }));
}

/**
 * Creates an `undici` `Agent` whose `connect.lookup` hook resolves DNS and
 * validates EVERY resolved IP address at socket-connection time, preventing
 * DNS rebinding (TOCTOU) attacks.
 */
export function createSsrfSafeDispatcher(lookupFn: DnsLookupFn = defaultDnsLookup): Agent {
  const safeLookup: LookupFunction = (hostname, options, callback) => {
    const opts = typeof options === "number" ? { family: options } : (options ?? {});
    const wantAll = Boolean(opts.all);
    const rawFamily = opts.family;
    const requestedFamily =
      rawFamily === 4 || rawFamily === "IPv4"
        ? 4
        : rawFamily === 6 || rawFamily === "IPv6"
          ? 6
          : undefined;

    resolveAndValidateHost(hostname, lookupFn, requestedFamily)
      .then((addresses) => {
        if (wantAll) {
          (callback as (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void)(
            null,
            addresses,
          );
          return;
        }
        const first = addresses[0];
        if (!first) {
          callback(
            new SsrfBlockedError(
              `No public IP addresses resolved for "${hostname}"`,
              "DNS_RESOLUTION_FAILED",
            ) as NodeJS.ErrnoException,
            "",
            4,
          );
          return;
        }
        callback(null, first.address, first.family);
      })
      .catch((err: unknown) => {
        const error = (
          err instanceof Error ? err : new Error(String(err))
        ) as NodeJS.ErrnoException;
        if (wantAll) {
          (callback as (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void)(
            error,
            [],
          );
        } else {
          callback(error, "", 4);
        }
      });
  };

  return new Agent({
    connect: {
      lookup: safeLookup,
    },
  });
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function collectHeaders(rawHeaders: FetchResponseLike["headers"]): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof rawHeaders.forEach === "function") {
    rawHeaders.forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
  } else if (typeof rawHeaders.entries === "function") {
    for (const [key, value] of rawHeaders.entries()) {
      out[key.toLowerCase()] = value;
    }
  }
  return out;
}

function unwrapSsrfError(err: unknown): SsrfBlockedError | null {
  if (err instanceof SsrfBlockedError) return err;
  if (err instanceof Error && err.cause !== undefined) {
    return unwrapSsrfError(err.cause);
  }
  return null;
}

async function readStreamWithLimit(
  response: FetchResponseLike,
  maxBytes: number,
  exceedBehavior: "reject" | "truncate",
  url: string,
): Promise<{ text: string; byteLength: number; truncated: boolean }> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader !== null && exceedBehavior === "reject") {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new SsrfBlockedError(
        `Response Content-Length (${declaredLength} bytes) exceeds limit of ${maxBytes} bytes`,
        "RESPONSE_TOO_LARGE",
        { url },
      );
    }
  }

  if (response.body === null) {
    if (typeof response.text === "function") {
      const fallbackText = await response.text();
      const buf = Buffer.from(fallbackText, "utf8");
      if (buf.byteLength > maxBytes) {
        if (exceedBehavior === "reject") {
          throw new SsrfBlockedError(
            `Response body (${buf.byteLength} bytes) exceeds limit of ${maxBytes} bytes`,
            "RESPONSE_TOO_LARGE",
            { url },
          );
        }
        const decoder = new TextDecoder("utf-8", { fatal: false });
        return {
          text: decoder.decode(buf.subarray(0, maxBytes)),
          byteLength: maxBytes,
          truncated: true,
        };
      }
      return { text: fallbackText, byteLength: buf.byteLength, truncated: false };
    }
    return { text: "", byteLength: 0, truncated: false };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      if (totalBytes + value.byteLength > maxBytes) {
        if (exceedBehavior === "reject") {
          await reader.cancel().catch(() => {});
          throw new SsrfBlockedError(
            `Response body exceeded maximum allowed size of ${maxBytes} bytes`,
            "RESPONSE_TOO_LARGE",
            { url },
          );
        }
        const remaining = maxBytes - totalBytes;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          totalBytes += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const decoder = new TextDecoder("utf-8", { fatal: false });
  return {
    text: decoder.decode(combined),
    byteLength: totalBytes,
    truncated,
  };
}

function stripCrossOriginSensitiveHeaders(headers: Record<string, string>): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (lower === "authorization" || lower === "cookie" || lower === "proxy-authorization") {
      continue;
    }
    next[key] = value;
  }
  return next;
}

/**
 * Zero-trust SSRF-safe HTTP fetch using `undici` with connection-time DNS
 * validation (`connect.lookup`), manual redirect validation on every hop,
 * strict timeout, and streaming response byte limit enforcement.
 */
export async function ssrfSafeFetch(
  rawUrl: string,
  opts: SsrfFetchOptions = {},
): Promise<SsrfFetchResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = opts.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const exceedBehavior = opts.exceedMaxBytesBehavior ?? "reject";

  let currentMethod = (opts.method ?? "GET").toUpperCase();
  let currentBody = opts.body;
  let currentHeaders: Record<string, string> = {
    "User-Agent": DEFAULT_USER_AGENT,
    ...opts.headers,
  };

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal =
    opts.signal !== undefined ? AbortSignal.any([opts.signal, timeoutSignal]) : timeoutSignal;

  const dispatcher =
    opts.fetchImpl === undefined ? createSsrfSafeDispatcher(opts.lookupFn) : undefined;

  let currentUrl = assertSafeUrl(rawUrl).toString();

  try {
    for (let redirectCount = 0; ; redirectCount += 1) {
      const parsedCurrent = assertSafeUrl(currentUrl);

      // When using a mocked fetchImpl alongside a custom lookupFn, still validate DNS.
      if (opts.fetchImpl !== undefined && opts.lookupFn !== undefined) {
        await resolveAndValidateHost(parsedCurrent.hostname, opts.lookupFn);
      }

      let response: FetchResponseLike;
      try {
        if (opts.fetchImpl !== undefined) {
          response = await opts.fetchImpl(currentUrl, {
            method: currentMethod,
            headers: currentHeaders,
            body: currentBody,
            redirect: "manual",
            signal,
          });
        } else {
          response = await undiciFetch(currentUrl, {
            method: currentMethod,
            headers: currentHeaders,
            body: currentBody,
            redirect: "manual",
            signal,
            dispatcher,
          });
        }
      } catch (err) {
        const ssrfErr = unwrapSsrfError(err);
        if (ssrfErr !== null) {
          throw ssrfErr;
        }
        throw err;
      }

      const location = response.headers.get("location");
      if (REDIRECT_STATUSES.has(response.status) && location !== null && location.trim() !== "") {
        await response.body?.cancel().catch(() => {});

        if (redirectCount >= maxRedirects) {
          throw new SsrfBlockedError(
            `Exceeded maximum redirect hops (${maxRedirects})`,
            "TOO_MANY_REDIRECTS",
            { url: currentUrl },
          );
        }

        let resolvedRedirect: URL;
        try {
          resolvedRedirect = new URL(location, currentUrl);
        } catch (err) {
          throw new SsrfBlockedError(`Invalid redirect Location "${location}"`, "INVALID_URL", {
            url: location,
            cause: err,
          });
        }

        const safeRedirect = assertSafeUrl(resolvedRedirect.toString());

        if (safeRedirect.origin !== parsedCurrent.origin) {
          currentHeaders = stripCrossOriginSensitiveHeaders(currentHeaders);
        }

        if (
          response.status === 303 ||
          ((response.status === 301 || response.status === 302) && currentMethod === "POST")
        ) {
          currentMethod = "GET";
          currentBody = undefined;
        }

        currentUrl = safeRedirect.toString();
        continue;
      }

      const headers = collectHeaders(response.headers);
      const contentType = headers["content-type"] ?? response.headers.get("content-type") ?? "";
      const { text, byteLength, truncated } = await readStreamWithLimit(
        response,
        maxBytes,
        exceedBehavior,
        currentUrl,
      );

      return {
        status: response.status,
        finalUrl: currentUrl,
        headers,
        text,
        contentType,
        byteLength,
        truncated,
      };
    }
  } finally {
    if (dispatcher !== undefined) {
      await dispatcher.close().catch(() => {});
    }
  }
}
