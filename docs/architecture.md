# OpenGEO Studio Architecture

**OpenGEO Studio** is a single-package, strictly layered TypeScript application (`open-geo-studio`) running on Node.js `>=22.13.0`. Every core capability—GEO auditing, scraping, BYOK content generation, deterministic visual card rendering, offline 22-platform linting, and Draft-Only publishing—lives in a headless `src/core` + `src/shared` engine shared cleanly by both the CLI and the unified Hono + React Web Studio.

---

## System Overview

```mermaid
flowchart TB
  subgraph Clients["Entrypoints & UI"]
    Web["Web Studio (src/web)<br/>React 19 · Vite 6 · Tailwind v4 · TanStack Query<br/>GEO Writer · Visual Cards · Library"]
    CLI["CLI (src/cli)<br/>8 subcommands: studio, audit, lint, card,<br/>write, repurpose, export, sync-rules"]
    Skill["Agent Skill (skills/SKILL.md)<br/>Claude Code · Codex · Cursor · OpenClaw"]
  end

  subgraph Server["Unified HTTP Server (src/server)"]
    MW["Security Middleware<br/>Host Check · CORS · X-OpenGEO-Token CSRF / Bearer<br/>Rate Limit · Body Limit · Redacted Errors"]
    API["Hono API Routes (/api/*)<br/>12 route modules + static dist/web SPA"]
  end

  subgraph Core["Headless Core Engine (src/core)"]
    Audit["URL Auditor & Scraper<br/>6-Bot robots.txt · llms.txt · JSON-LD<br/>undici SSRF Guard · linkedom + Readability"]
    Engine["GEO Content Engine<br/>Brand DNA · Prompt Fan-out · SSE Pillar Writer<br/>Bilingual 4-Dim Scorer · 1→N Repurpose"]
    Visual["Satori Visual Renderer<br/>satori + @resvg/resvg-wasm<br/>Bundled Inter + SHA-256 Noto Sans SC"]
    LLM["BYOK LLM Factory<br/>@ai-sdk/openai · @ai-sdk/google · @ai-sdk/anthropic"]
    Pub["Open PublisherRegistry<br/>local-zip · webhook · freepost (Draft-Only)"]
    Store["Local Storage<br/>node:sqlite (WAL) · LocalAssetStore · 0600 Config"]
  end

  subgraph Shared["Isomorphic Shared Layer (src/shared)"]
    Schemas["Zod Schemas<br/>Single Source of Truth"]
    Rules["Offline 22-Platform Rules & Linter<br/>CC-BY-4.0 JSON Snapshot + Pure Functions"]
  end

  Web -->|"Same-origin /api/* + X-OpenGEO-Token"| MW
  Web -.->|"Pure client-side types & linter only"| Shared
  Skill --> CLI
  CLI -->|"Direct headless calls (studio spawns server)"| Core
  MW --> API --> Core
  Core --> Shared
  Engine --> LLM
  Engine --> Audit
  Engine --> Visual
  Pub --> Store
```

---

## Directory Layout & Strict Layering

Enforced at compile time (`tsconfig.node.json`, `tsconfig.web.json`) and lint time (`biome.json` `noRestrictedImports`):

```text
open-geo-studio/
├── assets/fonts/                 # Bundled Latin fonts (Inter-Regular.woff, Inter-Bold.woff)
├── skills/SKILL.md               # Coding Agent Skill specification
├── scripts/
│   ├── check-web-secrets.ts      # CI gate ensuring zero secrets in dist/web/**
│   └── sync-rules.ts             # Maintainer script refreshing src/shared/rules/platform-rules-2026.json
├── src/
│   ├── shared/                   # Isomorphic TypeScript + Zod + static CC-BY-4.0 JSON (zero Node/React/Hono)
│   │   ├── schemas/              # audit, brand, article, repurpose, card, asset, history, publisher, settings
│   │   └── rules/                # platform-rules-2026.json, schema.ts, linter.ts
│   ├── core/                     # Headless Node 22 engine (zero React/Hono)
│   │   ├── config.ts             # Precedence resolution, 0600 atomic writes, masking & redaction
│   │   ├── scraper/              # ssrf.ts (undici connect.lookup), html-scraper.ts (linkedom + Readability + Turndown)
│   │   ├── audit/                # url-auditor.ts (6-bot robots.txt, llms.txt, JSON-LD, structure, meta)
│   │   ├── providers/
│   │   │   ├── llm/              # 3 AI SDK drivers covering 6 presets (openai, openai-compat, google, anthropic, openrouter, ollama)
│   │   │   └── image/            # fonts.ts, satori-renderer.ts (lazy satori + resvg-wasm), noop.ts
│   │   ├── engine/               # brand-dna, prompt-fanout, article-gen, article-scorer, repurpose, visual-card
│   │   ├── storage/              # sqlite.ts (lazy node:sqlite), local-assets.ts (Magic Bytes, ref-counted delete)
│   │   └── publishers/           # interface.ts, registry.ts, local-bundle.ts, webhook.ts, freepost.ts
│   ├── server/                   # Unified Hono server serving /api/* + built dist/web
│   │   ├── app.ts                # Full DI createServerApp() wiring middleware, routes, and static SPA
│   │   ├── node.ts               # @hono/node-server runtime entrypoint (default 127.0.0.1)
│   │   ├── middleware/           # security.ts, error-handler.ts
│   │   └── routes/               # health, audit, crawl, brands, articles, repurpose, lint, cards, assets, history, publishers, settings
│   ├── cli/                      # Commander CLI (bin: open-geo-studio, geo-studio)
│   │   ├── index.ts
│   │   └── commands/             # studio, audit, lint, card, write, repurpose, export, sync-rules
│   └── web/                      # Vite 6 + React 19 + Tailwind v4 + TanStack Query (imports src/shared/** only)
│       ├── i18n/                 # Real persisted EN / ZH translations
│       ├── theme/                # Real persisted Light / Dark / System theme
│       ├── lib/                  # api.ts (CSRF bootstrap, SSE), markdown.ts (safeUrlTransform), providers.ts
│       ├── components/           # layout, common (SafeMarkdown), writer, publish (FreepostDrawer), settings
│       └── pages/                # GeoWriterPage, VisualCardsPage, LibraryPage
└── tests/                        # Offline unit & integration tests (zero live network calls)
```

---

## Local Storage & SQLite Schema

Storage is backed by Node 22's built-in `node:sqlite` (`DatabaseSync`)—zero native C++ compilation—loaded lazily so zero-key CLI commands (`audit`, `lint`, `card`, `sync-rules`) never initialize SQLite or emit `ExperimentalWarning`.

Default paths (overridable via `OPEN_GEO_HOME_DIR` / `OPEN_GEO_DATA_DIR` / `OPEN_GEO_CONFIG_PATH`):
- Config: `~/.open-geo-studio/config.json` (POSIX `0600`)
- Database: `~/.open-geo-studio/data/open-geo-studio.db` (WAL mode, `busy_timeout = 5000ms`)
- Binary assets: `~/.open-geo-studio/data/assets/`
- Cached runtime rules override: `~/.open-geo-studio/rules/platform-rules-2026.json`
- On-demand CJK font cache: `~/.open-geo-studio/fonts/NotoSansSC-Regular.otf`

### Tables (Idempotent Startup Migration)

| Table | Purpose & Invariants |
| :--- | :--- |
| `schema_migrations` | Tracks applied migration versions (`version`, `applied_at`). |
| `brand_profiles` | Persists Brand DNA JSON (`brand_default` used by `GET/PUT /api/brands/current` across all views). |
| `assets` | Tracks uploaded and generated raster images (`png`/`jpeg`/`webp`/`gif`), dimensions, `sha256`, `disk_path`, tags, and source. Disk deletion checks remaining `COUNT(*) WHERE disk_path = ?` references before unlinking. |
| `history_items` | Stores audits, articles, repurpose packs, and visual cards. Rejects embedded `data:image/` Base64 strings (`Base64PayloadRejectedError`). Cursor pagination (`created_at DESC, id DESC`) selects lightweight summary columns only (`<10 KB` per page) without loading `payload_json`. |
| `publish_logs` | Records every validation, draft save, local export, or failure with unique `idempotency_key`, `adapter_id`, `platform`, `target_account_id`, `replayed`, `external_id`, `external_url`, and error metadata. |
| `publisher_media_cache` | Workspace-scoped SHA-256 media deduplication cache (`PRIMARY KEY (adapter_id, fingerprint)`) preventing duplicate uploads between `validate` and `publish`. |

---

## Configuration Precedence

| Mode | Precedence Order | Notes |
| :--- | :--- | :--- |
| **Local** (`OPEN_GEO_MODE=local`, default) | Explicit CLI flags / overrides → `~/.open-geo-studio/config.json` (`0600`) → `process.env` → built-in defaults | `PUT /api/settings` updates `config.json` atomically with three-state field semantics (`undefined` preserves, `null` clears). |
| **Hosted** (`OPEN_GEO_MODE=hosted`) | Explicit overrides → `process.env` → built-in defaults | Never reads or writes local `config.json`; `PUT /api/settings` returns `403`. |

---

## REST API Surface (`/api/*`)

All mutating routes require `X-OpenGEO-Token` in local mode (obtained from `GET /api/health`) or `Authorization: Bearer <token>` in hosted mode.

| Route | Method | Description |
| :--- | :--- | :--- |
| `/api/health` | `GET` | Service status, version, runtime mode, and local-mode `csrfToken`. |
| `/api/audit` | `POST` | Zero-key 6-bot URL GEO audit (`{ report, historyId }`). |
| `/api/crawl` | `POST` | SSRF-guarded URL crawl + LLM or heuristic Brand DNA extraction. |
| `/api/brands/current` | `GET`, `PUT` | Read or update shared active Brand DNA profile. |
| `/api/articles/fanout` | `POST` | AI Prompt Fan-out topic & question cluster generation. |
| `/api/articles/generate` | `POST` | GEO pillar article generation (SSE stream `stage\|delta\|image\|bundle\|done\|error` or JSON `{ bundle }`). |
| `/api/repurpose` | `POST` | 1→N platform citation pack generation with automatic offline linting. |
| `/api/lint/platforms` | `POST` | Offline 22-platform content validation (code points, UTF-16, X-weighted, half-unit titles, hashtags, media, Reddit). |
| `/api/cards/generate` | `POST` | Deterministic Satori + WASM PNG visual card generation saved to `LocalAssetStore` & history. |
| `/api/assets` | `GET`, `POST` | List local assets or upload raster images via `multipart/form-data` (Magic Bytes validated, SVG blocked). |
| `/api/assets/:id` | `GET`, `DELETE` | Serve sandboxed binary image (`nosniff`, `CSP: default-src 'none'; sandbox`) or delete with ref-count check. |
| `/api/history` | `GET` | Cursor-paginated lightweight history summaries (`limit`, `cursor`, `type`, `q`). |
| `/api/history/:id` | `GET`, `DELETE` | Fetch full `HistoryDetail` (including `payload_json`) or delete an entry. |
| `/api/publishers` | `GET` | Synchronous local status of all registered adapters (zero outbound network calls). |
| `/api/publishers/local-zip/download` | `POST` | Streams a complete local ZIP bundle (`application/zip`). |
| `/api/publishers/:id/test` | `POST` | Verifies credentials, plan, scopes, missing/overprivileged scopes, and daily quota. |
| `/api/publishers/:id/accounts` | `GET` | Fetches live connected accounts on demand. |
| `/api/publishers/:id/validate` | `POST` | Runs remote zero-quota validation (e.g., Freepost `POST /api/v1/posts/validate`). |
| `/api/publishers/:id/publish` | `POST` | Executes export or Draft-Only multi-account handoff and logs to `publish_logs`. |
| `/api/settings` | `GET`, `PUT` | Read masked configuration descriptors or update local `config.json` (`403` in hosted mode). |

---

## Visual Card Rendering & CJK Font Pipeline

`src/core/providers/image/satori-renderer.ts` lazily imports `satori` and `@resvg/resvg-wasm` only when rendering a card, keeping CLI startup fast:

1. **Latin text**: Always loads the bundled `Inter-Regular.woff` and `Inter-Bold.woff` (~277 KB total in `assets/fonts/`), resolved via `import.meta.url`.
2. **CJK text detection (`hasCjk`)**: When CJK characters are present, `src/core/providers/image/fonts.ts` resolves a single-file `.otf`/`.ttf` font (explicitly rejecting `.ttc`/`.otc` font collections that Satori cannot parse) in priority order:
   1. `OPEN_GEO_CJK_FONT_PATH` environment variable.
   2. Local system single-file CJK fonts (starting with `/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf`, which is pre-installed and SHA-256-verified in the official `Dockerfile`).
   3. Cached `~/.open-geo-studio/fonts/NotoSansSC-Regular.otf`.
   4. One-time on-demand download (with explicit `stderr` notice and SHA-256 verification against `2c76254f6fc379fddfce0a7e84fb5385bb135d3e399294f6eeb6680d0365b74b`; disable with `OPEN_GEO_DISABLE_FONT_DOWNLOAD=1`).
