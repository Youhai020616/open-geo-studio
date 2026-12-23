# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :---: |
| `0.1.x` | ✅ |

---

## Security Architecture

**OpenGEO Studio** is designed as a local-first tool whose security boundaries hold up under developer and self-hosted scrutiny:

### 1. Zero Frontend Secrets
- **Compile-time & lint-time isolation**: `src/web/**` is strictly isolated from `src/core/**`, `src/server/**`, `src/cli/**`, `node:*`, `hono`, and `undici` via `tsconfig.web.json` and Biome `noRestrictedImports` (`biome.json`).
- **No secret injection in Vite**: `vite.config.ts` never injects API keys or secrets into `define`.
- **Masked settings API**: `GET /api/settings` returns only `{ configured, hint, source }` descriptors (for example, `sk-***9f2a`). `PUT /api/settings` uses three-state semantics (`undefined` preserves existing secret, `null` clears it, non-empty string replaces it) to prevent masked values from overwriting real credentials.
- **CI enforcement**: GitHub Actions runs `npm run check:secrets` (`scripts/check-web-secrets.ts`) against `dist/web/**` and Gitleaks across repository history on every push and PR.

### 2. Loopback Default, Anti-DNS-Rebinding & CSRF Protection
- **Loopback bind by default**: `open-geo-studio studio` and `src/server/node.ts` bind to `127.0.0.1` unless explicitly overridden via `--host` or `OPEN_GEO_HOST`.
- **Host header validation**: `createHostValidationMiddleware` (`src/server/middleware/security.ts`) rejects malformed or non-loopback `Host` headers in local loopback mode to prevent DNS rebinding attacks. For Docker or reverse-proxy deployments, configure `OPEN_GEO_ALLOWED_HOSTS` explicitly.
- **Restricted CORS**: `/api/*` allows only `http://localhost:*`, `http://127.0.0.1:*`, `http://[::1]:*`, and explicitly configured `OPEN_GEO_CORS_ORIGINS`.
- **CSRF in local mode**: On startup, the server generates a random 256-bit `csrfToken` exposed to same-origin UI clients via `GET /api/health`. All mutating `/api/*` requests (`POST`, `PUT`, `PATCH`, `DELETE`) require constant-time (`timingSafeEqual`) verification of the `X-OpenGEO-Token` header.
- **Hosted mode hardening (`OPEN_GEO_MODE=hosted`)**:
  - Disables reading and writing `~/.open-geo-studio/config.json` (`PUT /api/settings` returns `403`).
  - Requires `Authorization: Bearer <token>` (configured via `OPEN_GEO_ACCESS_TOKEN` or `APP_ACCESS_TOKEN`) on all `/api/*` endpoints except `GET /api/health`.
  - Applies stricter sliding-window rate limits (`60 req/min` vs `300 req/min` locally) and enforces `OPEN_GEO_ALLOWED_HOSTS` when configured.
- **Streaming request body caps**: Enforced on both `Content-Length` and the raw incoming stream (`2 MiB` for standard API/JSON routes, `10 MiB` + multipart envelope for `POST /api/assets`), returning `413` before buffering oversized payloads.

### 3. SSRF & DNS-Rebinding (TOCTOU) Guard
- `src/core/scraper/ssrf.ts` protects URL auditing, Brand DNA crawling, and outbound `WebhookAdapter` requests using an `undici` `Agent` with a custom `connect.lookup` hook that validates resolved IPs at socket connection time.
- Blocked destinations include:
  - Non-HTTP(S) schemes and URLs containing embedded `username:password` credentials.
  - IPv4 loopback (`127.0.0.0/8`), RFC 1918 private networks (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), CGNAT (`100.64.0.0/10`), link-local / cloud metadata (`169.254.0.0/16`), multicast, and reserved ranges.
  - IPv6 loopback (`::1`), unique-local (`fc00::/7`), link-local (`fe80::/10`), and IPv6-mapped IPv4 addresses (`::ffff:*`).
  - Cross-hop redirect targets (each redirect hop is re-validated up to `maxRedirects: 3` in the scraper; redirects are completely forbidden with `redirect: "error"` in `WebhookAdapter` and `FreepostAdapter`).
- Response bodies are read incrementally and cut off at `2 MiB` to prevent memory exhaustion when `Content-Length` is absent or spoofed.

### 4. Asset Upload & Markdown XSS Defense
- **Strict binary validation (`src/core/storage/local-assets.ts`)**: Uploaded assets must match real Magic Bytes for `image/png`, `image/jpeg`, `image/webp`, or `image/gif` (`<= 10 MiB`). `.svg` / `.svgz` and executable/HTML/script file types are rejected unconditionally.
- **Path containment & sandboxed serving**: `GET /api/assets/:id` validates `:id` against `/^[a-zA-Z0-9_-]{1,128}$/`, verifies resolved path containment inside the assets directory, and responds with `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, and `Cache-Control: private, max-age=31536000, immutable`.
- **Safe Markdown rendering (`src/web/lib/markdown.ts`)**: All rendered Markdown uses `<SafeMarkdown>` with `remark-gfm` and `safeUrlTransform`, allowing only `http:`, `https:`, `mailto:`, `#anchor`, safe `/api/assets/<id>`, and raster `data:image/(png|jpeg|webp|gif);base64,` URIs while rejecting `javascript:`, `vbscript:`, `data:text/html`, `data:image/svg+xml`, control-character obfuscation, and path traversal.

### 5. Local Credential Storage, Error Sanitization & External Adapters
- **POSIX `0600` config**: `~/.open-geo-studio/config.json` is written atomically via temp file + rename inside a `0700` directory with explicit `0600` file permissions.
- **Redacted error responses**: `src/server/middleware/error-handler.ts` returns only whitelisted `{ error: { code, message, details? } }` payloads—never serializing `stack` or `cause`—and redacts all active secrets (including URL-encoded forms) via `redactSecret`.
- **Draft-Only Freepost boundary**: `FreepostAdapter` rejects non-HTTPS base URLs (except loopback), rejects HTTP redirects (`redirect: "error"`) so Bearer tokens never leak across hosts, and is hardcoded Draft-Only (never calls `/publish` or `/schedule`).
- **Zero silent telemetry**: No analytics beacons, no phone-home checks at startup, and `GET /api/publishers` never triggers outbound network requests.

---

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

1. Open a private report via **GitHub Security Advisories**:  
   `https://github.com/Youhai020616/open-geo-studio/security/advisories/new`
2. Include:
   - Affected version / commit hash and runtime mode (`local` CLI/Web vs Docker / `OPEN_GEO_MODE=hosted`).
   - Clear reproduction steps or a minimal proof-of-concept.
   - Expected vs. actual security impact.
3. **Response timeline**:
   - Initial acknowledgment within **72 hours**.
   - Triage & fix plan within **7 days** for confirmed vulnerabilities.
   - Coordinated public disclosure once a patched release is available.
