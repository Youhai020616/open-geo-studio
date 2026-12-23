# OpenGEO Studio Publisher Adapters

**OpenGEO Studio** treats every export and publishing integration as an equal citizen behind a single open **`PublisherAdapter`** interface (`src/core/publishers/interface.ts`). Local offline exports (`local-zip`), generic automation (`webhook`), and optional multi-platform handoffs (`freepost`) all conform to the same contract—**Draft-Only by default**, with zero vendor lock-in.

---

## Built-In Adapters

| Adapter ID | Display Name | Markdown | Media | Remote Validate | Accounts / Multi-Account | Draft-Only Default | Configuration |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `local-zip` | Local ZIP Bundle | ✅ | ✅ | — | — | ✅ | None (always ready offline) |
| `webhook` | Generic Webhook | ✅ | — | — | — | ✅ | `OPEN_GEO_WEBHOOK_URL`, optional `OPEN_GEO_WEBHOOK_SECRET` |
| `freepost` | Freepost (Draft-Only) | ✅ | ✅ | ✅ (0 quota) | ✅ / ✅ (1:1 fan-out) | ✅ | `FREEPOST_API_KEY`, optional `FREEPOST_API_URL` — see [freepost.md](./freepost.md) |

---

## Adapter Details

### 1. `local-zip` (`LocalBundleAdapter`)
Always configured and 100% offline. Produces a deterministic DEFLATE ZIP archive containing:
- `article.md` — Markdown content with local `/api/assets/<id>` links safely rewritten to `./assets/<filename>` (code fences and inline backticks preserved untouched).
- `assets/<filename>` — Referenced and attached raster images with sanitized, collision-free filenames.
- `schema.jsonld` — Pretty-printed JSON-LD graph when present.
- `llms.txt` — Generated `llms.txt` entry when present.
- `metadata.json` — Generator version, `draftId`, `contentFormat`, tags, asset list, GEO score, and export timestamp.

### 2. `webhook` (`WebhookAdapter`)
Delivers a signed JSON `POST` payload to any HTTPS automation endpoint (n8n, Make, Zapier, internal CMS ingest, Cloudflare Workers, etc.; loopback `http://localhost` / `127.0.0.1` permitted in local mode):
- **Security**: Uses `ssrfSafeFetch` (`undici` `connect.lookup` IP guard), rejects embedded URL credentials, rejects HTTP redirects (`redirect: "error"`, `maxRedirects: 0`), enforces a 30s timeout, and redacts webhook secrets from all errors.
- **Request headers**:
  - `Content-Type: application/json`
  - `X-OpenGEO-Event: draft.export`
  - `X-OpenGEO-Idempotency-Key: open-geo-studio-webhook-<sha256[0..24]>`
  - `X-OpenGEO-Signature: sha256=<hmac-sha256-hex>` (present whenever `OPEN_GEO_WEBHOOK_SECRET` is configured)
- **Payload shape**:
  ```json
  {
    "event": "draft.export",
    "source": "open-geo-studio",
    "timestamp": "2026-12-23T06:00:00.000Z",
    "draft": {
      "draftId": "draft_123",
      "historyItemId": "hist_456",
      "title": "Your GEO Article Title",
      "content": "# ...",
      "contentFormat": "markdown",
      "platform": "zhihu",
      "tags": ["geo", "ai-search"],
      "assets": [],
      "metadata": {}
    }
  }
  ```

### 3. `freepost` (`FreepostAdapter`)
Optional Draft-Only adapter for 22 Chinese & global social platforms via Freepost OpenAPI v1 (Free tier: `$0/mo`, 2 accounts, 30 posts/mo, unlimited API/MCP/CLI, no credit card). See the complete contract and error code guide in [docs/publishers/freepost.md](./freepost.md).

---

## `PublisherAdapter` Interface Specification

Defined in [`src/core/publishers/interface.ts`](../../src/core/publishers/interface.ts) with shared Zod schemas in [`src/shared/schemas/publisher.ts`](../../src/shared/schemas/publisher.ts):

```ts
export interface PublisherAdapterCapabilities {
  supportsMarkdown: boolean;
  supportsMedia: boolean;
  supportsValidate: boolean;
  supportsAccounts: boolean;
  supportsMultiAccount: boolean;
  draftOnlyDefault: boolean;
}

export interface PublisherAdapter {
  readonly id: string;
  readonly name: string;
  readonly capabilities: PublisherAdapterCapabilities;

  // Strictly synchronous — MUST NEVER make outbound network calls.
  isConfigured(): boolean;
  getConfigSource?(): "config" | "env" | "none";
  getBaseUrl?(): string | undefined;

  // Optional live capability hooks invoked only on explicit user action.
  testConnection?(
    overrideKey?: string,
    overrideBaseUrl?: string,
    opts?: PublisherTestOptions,
  ): Promise<FreepostCredentialCheck>;
  listAccounts?(
    overrideKey?: string,
    overrideBaseUrl?: string,
  ): Promise<FreepostAccountsResponse>;
  validate?(
    draft: PublishDraft,
    opts?: PublisherValidateOptions,
  ): Promise<ValidationProblem[]>;

  // Core export or Draft-Only publish action.
  publish(draft: PublishDraft, opts?: PublisherPublishOptions): Promise<PublishResult>;
}
```

### Standard `PublishErrorCode` Values
All adapters map failures onto a uniform enum so CLI and Web UI handle errors consistently:
`UNAUTHORIZED` · `QUOTA_EXCEEDED` · `FORBIDDEN_SCOPE` · `NOT_FOUND` · `CONFLICT` · `GONE` · `VALIDATION_FAILED` · `RATE_LIMITED` · `NETWORK_ERROR`.

---

## PR Guide: Adding a New Adapter (WordPress, Ghost, Hashnode, Dev.to, etc.)

We welcome PRs adding CMS and publishing adapters! Follow this checklist:

1. **Implement `PublisherAdapter`** in `src/core/publishers/<name>.ts`:
   - Enforce **`draftOnlyDefault: true`** (create drafts by default; e.g. `status: "draft"` in WordPress/Ghost).
   - Keep `isConfigured()`, `getConfigSource()`, and `getBaseUrl()` synchronous with zero network I/O (powers `GET /api/publishers` on startup).
   - Use `ssrfSafeFetch` (`src/core/scraper/ssrf.ts`) for user-supplied endpoints (such as self-hosted WordPress/Ghost URLs), enforce HTTPS (except loopback in local dev), reject redirects when transmitting credentials (`redirect: "error"`), and sanitize error strings with `redactSecret`.
   - Use `PublisherMediaCache` (`publisher_media_cache` table) if your adapter uploads binary images so retries never duplicate uploads.
2. **Register the adapter** in `createDefaultPublisherRegistry()` inside [`src/core/publishers/registry.ts`](../../src/core/publishers/registry.ts) and wire optional masked settings in `src/shared/schemas/settings.ts` and `src/core/config.ts`.
3. **Add offline Vitest unit tests** under `tests/unit/` using mocked `safeFetch` (never call real external services in tests).
4. **Document setup & scope requirements** in `docs/publishers/<name>.md` and add a row to the table at the top of this file.
5. **Run `npm run ci`** and verify 0 errors before opening your pull request (see [CONTRIBUTING.md](../../CONTRIBUTING.md)).
