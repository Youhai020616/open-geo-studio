# Freepost Publisher Adapter (Optional · Draft-Only)

The built-in **`freepost`** adapter (`src/core/publishers/freepost.ts`) lets you push verified GEO articles (including native Markdown with inline images) and deterministic visual cards from **OpenGEO Studio** into [Freepost](https://freepost.io/?utm_source=open_geo_studio_docs&utm_medium=publisher_guide&utm_campaign=open-geo-studio) as **review-ready drafts** across 22 Chinese & global platforms.

> **100% Optional · Hardcoded Draft-Only**
> - **OpenGEO Studio** works completely locally without a Freepost account.
> - `FreepostAdapter` **never** implements or calls `/api/v1/posts/{id}/publish` or `/api/v1/posts/{id}/schedule`. Every synced item is saved strictly as a draft for human review.
> - **Freepost Free Tier**: `$0/mo`, no credit card required — **2 accounts** (including same-platform matrix), **30 posts/mo**, **unlimited API/MCP/CLI** (13 core tools), Desktop runner. Optional Cloud IP add-on (`$5/acct/mo`), Starter (`$9/mo`), Pro (`$29/mo`, all 29 MCP tools).

---

## 1. Draft-Only API Key & Scope Setup

1. Create a free account at [freepost.io/sign-up](https://freepost.io/sign-up?utm_source=open_geo_studio_docs&utm_medium=publisher_guide&utm_campaign=open-geo-studio&utm_content=setup_signup) (or run `npx freepost setup`).
2. Generate a **Draft-Only** API key under **Settings → API Keys** with only the minimal scopes required:
   - `accounts:read` — list connected accounts and daily remaining creation allowance.
   - `media:write` — upload visual cards and inline Markdown images (`POST /api/v1/media`).
   - `posts:write` — run zero-quota validation (`POST /api/v1/posts/validate`) and save drafts (`POST /api/v1/posts`).
3. Configure the key in either:
   - **Web Studio**: open **Settings** (or the **Push Draft to Freepost** drawer) → paste `FREEPOST_API_KEY` (stored locally in `~/.open-geo-studio/config.json` with POSIX `0600` permissions), or
   - **Environment**: set `FREEPOST_API_KEY="fp_..."` (and optional `FREEPOST_API_URL` / `FREEPOST_BASE_URL`, defaulting to `https://freepost.io`).

### Credential & Scope Check (`testConnection()`)
When you click **Test & Load Accounts** (`POST /api/publishers/freepost/test`), the adapter runs:
1. `GET /api/v1/me` — reads `plan` and `scopes`. Gracefully degrades to `{ plan: null, scopes: null }` if an older deployment returns `404`, then verifies key validity via `/accounts`.
2. `GET /api/v1/accounts` + `GET /api/v1/usage` — loads connected accounts, supported platforms, and `postsLeftToday`.
3. **Least-privilege inspection**:
   - Missing `accounts:read`, `posts:write` (or `media:write` when uploading images) populates `missingScopes` and blocks submission with actionable guidance.
   - If the key also grants `publish:write` or `schedules:write`, `overprivilegedScopes` triggers a non-blocking info banner reminding you that OpenGEO Studio only saves drafts and recommends rotating to a Draft-Only key.

### Transport Security Invariants
- Base URL must use `https:` (`http:` is only allowed for `localhost`, `127.0.0.1`, or `[::1]`) and must not contain embedded credentials, query strings, or fragments.
- Every request sets `redirect: "error"` (and explicitly rejects any `3xx` status) so Bearer tokens can never leak across redirects.
- Timeouts: `30,000 ms` for standard requests, `120,000 ms` for multipart media uploads.
- All error messages pass through `redactSecret` before reaching logs, CLI stderr, or API responses.

---

## 2. Native Markdown Long-Form & Inline Image Rewriting

`FreepostAdapter` inspects the target platform and rewrites local asset references safely while **skipping fenced code blocks** (`` ``` `` / `~~~`) and **inline backtick code spans** so example snippets are never corrupted.

### Supported Local Image Sources
- `![alt](/api/assets/<assetId>)`
- `![alt](./images/<file>)` / `![alt](images/<file>)` (strictly path-traversal checked)
- `<img src="/api/assets/<assetId>">`
- Explicit attached `draft.assets[]` (e.g., Satori Visual Cards)

### Media Validation & SHA-256 Deduplication
Before calling `POST /api/v1/media` (multipart field `file`):
- Validates binary size `<= 10 MiB` and Magic Bytes (`image/png`, `image/jpeg`, `image/gif`, `image/webp` only; SVG rejected).
- Computes workspace-scoped fingerprint:
  ```text
  workspaceFingerprint = sha256(baseUrl + "\n" + apiKey)
  fingerprint          = sha256(workspaceFingerprint + "\0" + fileBuffer)
  ```
- Looks up `publisher_media_cache(adapter_id, fingerprint)` in SQLite so calling **Validate** followed by **Save Draft** uploads each image **once**. Cached IDs are optionally probed via `GET /api/v1/media/{id}/file` (`Range: bytes=0-0`); if `404`, the stale cache entry is evicted and re-uploaded automatically.

### Platform-Specific Content & Media Strategy

| Platform Group | Platforms | `contentFormat` | Image Handling |
| :--- | :--- | :---: | :--- |
| **Native Markdown Long-Form** | `zhihu`, `xueqiu`, `dayu` | `"markdown"` | Uploads inline local images and rewrites references to **`![alt](freepost-media://<mediaId>)`**, preserving full GFM headings, tables, blockquotes, and code blocks; also populates deduplicated `mediaIds`. |
| **Visual / Short Social Posts** | `xiaohongshu`, `douyin`, `kuaishou`, `instagram`, `twitter`, `threads`, `pinterest`, `facebook`, `facebook_page`, `reddit`, etc. | `"plain"` | Strips local `![alt](...)` syntax from body text so literal `freepost-media://` URLs never leak into social captions; attaches uploaded image IDs via `mediaIds`. |
| **Text-Only Platforms** | `linkedin` (`mediaMax: 0` on Freepost) | `"plain"` | Omits `mediaIds`, strips inline image tags, and attaches an informational `PLATFORM_MEDIA_OMITTED` note. |

---

## 3. Zero-Quota Validation, 1:1 Multi-Account Fan-Out & `Idempotency-Key`

### Pre-Flight Validation (`POST /api/v1/posts/validate`)
Runs server-side platform and account rule checks with **0 quota consumption**, returning `{ problems: [{ code, field, message, severity }] }`.

### 1:1 Multi-Account Fan-Out
Freepost OpenAPI v1 enforces `targetAccounts: { maxItems: 1 }` on `POST /api/v1/posts`. When you select multiple accounts in OpenGEO Studio (for example, a Xiaohongshu matrix or Zhihu + X), `FreepostAdapter.publish()` fans out **1:1 per account**, returning a structured `accountResults[]` array containing per-account `ok`, `idempotencyKey`, `replayed`, `externalId`, `externalUrl`, `problems`, `errorCode`, `errorMessage`, `retryAfterSeconds`, and `missingScopes`.

### Deterministic `Idempotency-Key` Formula
Every per-account `POST /api/v1/posts` request sends an `Idempotency-Key` header (43 characters):

```ts
const material = [
  accountId,
  title ?? "",
  contentFormat,
  content,
  mediaIds.join(","),
  canonicalJson(targetSettings ?? {}), // object keys sorted deterministically
].join("\0");

const idempotencyKey = `open-geo-studio-v1-${sha256(material).slice(0, 24)}`;
```

- Retrying after a network timeout or `503` reuses the exact same key, preventing duplicate drafts (`replayed: true`).
- Editing even a single character of the title, body, media list, or target settings generates a fresh key so legitimate revisions never collide with `409 Conflict`.

---

## 4. HTTP Error Code Mapping & Recovery

| HTTP Status | `PublishErrorCode` | Meaning & Adapter Behavior |
| :---: | :--- | :--- |
| `400` | `VALIDATION_FAILED` | Malformed parameters or missing header; surfaced immediately without retry. |
| `401` | `UNAUTHORIZED` | API key invalid, expired, or revoked; Web drawer prompts re-entering key from Freepost `Settings → API Keys`. |
| `402` | `QUOTA_EXCEEDED` | Monthly external quota reached (custom-quota deployments); suggests upgrading or exporting locally via ZIP/Markdown. |
| `403` | `FORBIDDEN_SCOPE` | Missing required scope (`accounts:read`, `media:write`, `posts:write`) or account not in key allowlist; populates `missingScopes[]`. |
| `404` | `NOT_FOUND` | Cached `mediaId` deleted upstream or target account unavailable. On media `404`, adapter evicts `publisher_media_cache` and retries upload once; on account `404`, prompts refreshing accounts. |
| `409` | `CONFLICT` | Same `Idempotency-Key` reused with a different payload or state conflict; never silently overwrites. |
| `410` | `GONE` | Replayed draft was previously deleted upstream; surfaced cleanly so user can re-save. |
| `422` | `VALIDATION_FAILED` | Platform rule or schema check failed; parses `error.details.problems[]` and highlights exact fields (`title`, `content`, `mediaIds`, `targetSettings`). |
| `429` | `RATE_LIMITED` | Rate limit (120 req/min reads, 30 req/min writes) or daily creation cap reached; extracts `Retry-After` header / `retryAfterSeconds` for UI countdown. |
| `503` / Timeout | `NETWORK_ERROR` | Upstream temporarily unavailable; retries reads/uploads and `POST /api/v1/posts` (with the **identical `Idempotency-Key`**) up to 2 times with exponential backoff. |

---

## 5. CLI & Agent Skill Integration

Prefer piping directly to `freepost-agent` or orchestrating via Claude Code / Codex / Cursor?
- See [skills/SKILL.md](../../skills/SKILL.md) for the full Agent Skill command reference.
- See [docs/recipes/agent-workflow-with-freepost.md](../recipes/agent-workflow-with-freepost.md) for copy-pasteable single-object stdin pipes, multi-platform `--out-dir` guardrails, native Zhihu Markdown workflows, and Pro+ analytics feedback loops.
