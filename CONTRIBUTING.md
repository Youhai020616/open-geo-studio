# Contributing to OpenGEO Studio

Thank you for contributing to **OpenGEO Studio**! Whether you are fixing a bug, adding a new `PublisherAdapter` (such as WordPress, Ghost, Hashnode, or Dev.to), improving GEO scoring heuristics, or updating documentation, this guide covers everything you need to get started cleanly.

---

## Prerequisites

- **Node.js `>=22.13.0`** (required for built-in `node:sqlite`, zero native C++ build dependencies)
- **npm** (ships with Node.js 22)

```bash
git clone https://github.com/Youhai020616/open-geo-studio.git
cd open-geo-studio
npm ci
```

---

## Development Commands

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts Hono API server (`tsx watch src/server/node.ts` on `:3001`) + Vite Web UI (`:5173`) concurrently |
| `npm run typecheck` | Typechecks both Node (`tsconfig.node.json`) and Web (`tsconfig.web.json`) targets |
| `npm run lint` | Runs Biome lint + format checks (including layer boundary `noRestrictedImports`) |
| `npm run format` | Auto-formats code and organizes imports with Biome |
| `npm test` | Runs all offline Vitest unit and integration tests (`tests/unit/**`, `tests/integration/**`) |
| `npm run build` | Builds `dist/web` (Vite) and `dist/` CLI + server bundles (`tsup`) |
| `npm run check:secrets` | Verifies zero secret patterns or server env literals leaked into `dist/web/**` |
| `npm run ci` | Full local verification pipeline (`typecheck && lint && test && build && check:secrets`) |
| `npm run sync-rules` | Maintainer script to refresh `src/shared/rules/platform-rules-2026.json` from the CC-BY-4.0 dataset |

Always run **`npm run ci`** and verify exit code `0` before opening a pull request.

---

## Single-Package Strict Layer Boundaries

**OpenGEO Studio** ships as a single npm package (`open-geo-studio`) with strict internal layering enforced by `tsconfig.node.json`, `tsconfig.web.json`, and `biome.json`:

| Directory | Runtime | Allowed Imports | Forbidden Imports |
| :--- | :--- | :--- | :--- |
| `src/shared/**` | Isomorphic (Node + Browser) | TypeScript, `zod`, static JSON inside `src/shared/` | `node:*`, `react`, `react-dom`, `hono`, `undici`, `src/core`, `src/server`, `src/cli`, `src/web` |
| `src/web/**` | Browser (Vite + React 19 + Tailwind v4) | `src/shared/**`, browser-safe packages | `src/core/**`, `src/server/**`, `src/cli/**`, `node:*`, `hono`, `@hono/*`, `undici` |
| `src/core/**` | Node.js 22 (Headless engine) | `src/shared/**`, `node:*`, core providers/storage | `src/web/**`, `src/server/**`, `src/cli/**`, React, Hono |
| `src/server/**` | Node.js 22 (Hono HTTP API) | `src/shared/**`, `src/core/**`, `hono`, `@hono/node-server` | `src/web/**` source imports (serves built `dist/web` only) |
| `src/cli/**` | Node.js 22 (Commander CLI) | `src/shared/**`, `src/core/**`, lazy `../server/node.js` (`studio` only) | `src/web/**`; avoid importing `node:sqlite` on zero-key commands (`audit`, `lint`, `card`, `sync-rules`) |

> **Why this matters**: Enforcing `src/web/**` → `src/shared/**` only guarantees that server-only credentials, filesystem APIs, and SQLite bindings can never accidentally bundle into browser JavaScript.

---

## Contributing a New `PublisherAdapter` (e.g., WordPress / Ghost / Hashnode)

OpenGEO Studio treats all downstream export/publish adapters on equal footing via the open [`PublisherAdapter`](./docs/publishers/README.md) interface.

1. **Create your adapter module** under `src/core/publishers/<adapter>.ts` implementing `PublisherAdapter` from [`src/core/publishers/interface.ts`](./src/core/publishers/interface.ts):
   - Provide a stable `id` (lowercase kebab-case, e.g. `wordpress`, `ghost`), human-readable `name`, and `capabilities` with `draftOnlyDefault: true`.
   - Keep `isConfigured()`, `getConfigSource()`, and `getBaseUrl()` **strictly synchronous with zero network calls**.
   - Default to **Draft-Only** creation—never auto-publish live content without explicit opt-in.
   - Protect outbound URLs with `ssrfSafeFetch` (`src/core/scraper/ssrf.ts`), reject HTTP redirects (`redirect: "error"`) when sending credentials, set explicit timeouts (`AbortSignal.timeout`), and sanitize all errors through `redactSecret`.
2. **Wire configuration & registration**:
   - Add optional settings fields (using masked `{ configured, hint, source }` read semantics and three-state `undefined`/`null`/value update semantics) in `src/shared/schemas/settings.ts` and `src/core/config.ts`.
   - Register the adapter in `createDefaultPublisherRegistry()` inside [`src/core/publishers/registry.ts`](./src/core/publishers/registry.ts).
3. **Add offline tests**:
   - Add unit tests in `tests/unit/publishers.test.ts` (or a dedicated `tests/unit/<adapter>-adapter.test.ts`) using injected mock `safeFetch`—**unit and integration tests must never make live network calls**.
   - Cover auth errors (`401`/`403`), validation errors (`422`), rate limits (`429` + `Retry-After`), redirect rejection, secret redaction, and Draft-Only payload invariants.
4. **Document the adapter**:
   - Add a setup & API guide under `docs/publishers/<adapter>.md` and list it in [`docs/publishers/README.md`](./docs/publishers/README.md).

---

## Pull Request Checklist

- [ ] `npm run ci` passes with zero errors (`typecheck`, `lint`, `test`, `build`, `check:secrets`).
- [ ] New or modified behavior includes offline Vitest unit/integration tests (zero live external network requests).
- [ ] No secrets, tokens, or personal data in code, fixtures, or commit history.
- [ ] Any new user-facing Web UI strings are added to both `src/web/i18n/en.ts` and `src/web/i18n/zh.ts`.
- [ ] Documentation (`README.md`, `README.zh-CN.md`, `docs/**`) stays synchronized with CLI flags, API routes, and environment variables.
