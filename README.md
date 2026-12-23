<div align="center">
  <h1>OpenGEO Studio</h1>
  <p><strong>Open-source, local-first GEO Intelligence, Content &amp; ROI Studio — diagnose why AI recommends competitors, uncover missing verifiable facts, build prioritized action plans &amp; 22-platform citation packs, and measure real commercial ROI.</strong></p>
  <p>Built for AI Search &amp; Social-Search citations across <strong>ChatGPT · Perplexity · Google AI Overviews · Claude · Gemini · DeepSeek · Doubao · Kimi · Qwen</strong></p>

  <p>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22c55e?style=flat-square" alt="MIT License" /></a>
    <a href="https://github.com/Youhai020616/open-geo-studio/actions/workflows/ci.yml"><img src="https://github.com/Youhai020616/open-geo-studio/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D22.13-339933?style=flat-square" alt="Node >=22.13" />
    <a href="./skills/SKILL.md"><img src="https://img.shields.io/badge/Agent_Skills-SKILL.md-6366f1?style=flat-square" alt="Agent Skills" /></a>
    <img src="https://img.shields.io/badge/Local--First-SQLite_%2B_BYOK-0f172a?style=flat-square" alt="Local-First SQLite + BYOK" />
  </p>

  <p>
    <a href="#answering-the-4-founder-geo-questions">4 Founder Questions</a> ·
    <a href="#30-second-quickstart">Quickstart</a> ·
    <a href="#why-opengeo-studio">Why OpenGEO Studio</a> ·
    <a href="#standalone-opengeo-studio-vs--freepost">OSS vs Freepost</a> ·
    <a href="#cli--coding-agent-skill">CLI &amp; Agent Skill</a> ·
    <a href="./docs/architecture.md">Architecture</a> ·
    <a href="./README.zh-CN.md">简体中文</a>
  </p>
</div>

---

## Answering the 4 Founder GEO Questions

Most GEO tools stop at writing generic blog posts or tracking vanity scores. **OpenGEO Studio** closes the full founder decision loop — locally on SQLite + BYOK, with zero fabricated data:

| Founder GEO Question | How OpenGEO Studio Answers It | CLI & Web Workflow | API Key |
| :--- | :--- | :--- | :---: |
| **1. Why did AI recommend competitors?** | Side-by-side GEO & 8-category fact diff (`CompetitorAdvantage[]`) + unbiased live AI citation probes showing honest `web_search` vs `knowledge_only` mode, Share of Voice, Top Cited Domains, and per-query *"Why competitor was recommended"*. | `compare` + `probe` · **`GEO Intelligence`** tab | Zero-Key (`compare`) / BYOK (`probe`) |
| **2. What verifiable facts are missing?** | Scans your site + up to 4 high-signal same-origin subpages (`/pricing`, `/docs`, `/faq`, `/ai-info.md`) across 8 evidence categories and generates a strictly anti-hallucination `/ai-info.md` (`[VERIFY_AND_FILL]` placeholders) + `Product JSON-LD`. | `facts --out-ai-info ./ai-info.md` · **`GEO Intelligence`** tab | **Zero API Keys** |
| **3. What content to modify/create & where to publish?** | Evidence-driven `P0`/`P1`/`P2` Action Plan (**Modify Site**, **Create Content**, **Off-Site Channels**) → 1-click prefill into **`GEO Writer`** (`article.md`, `schema.jsonld`, `llms.txt`) → Satori visual cards → 22-platform `repurpose` + offline `lint` → Local Export or optional Freepost Draft-Only. | `plan` → `write` → `card` → `repurpose` → `export` | Zero-Key (`plan`, `card`, `lint`) / BYOK (`write`, `repurpose`) |
| **4. What real commercial value was generated?** | Longitudinal local SQLite campaigns tracking Before/After citation lift (`snapshot` + `diff`), copyable UTM + GA4/Plausible/Umami snippets, strict separation of **Measured Actuals** (Net ROI, CAC) vs **Estimated Pipeline**, optional Freepost Views & AI Buying Leads, and a 1-page EN/ZH Executive Brief. | `impact campaign` · `snapshot` · `diff` · `log` · `freepost` · `brief` · **`ROI & Impact`** tab | Local SQLite (BYOK for `snapshot`, Optional Freepost) |

---

## Why OpenGEO Studio?

- **Local-first SQLite + BYOK — zero cloud lock-in**: Runs 100% locally on Node 22's built-in `node:sqlite` (zero native C++ build headaches), an SSRF-guarded built-in HTML scraper, and your own LLM key (`OpenAI`, `DeepSeek`, `Qwen`, `Kimi`, `Gemini`, `Claude`, `OpenRouter`, or keyless local `Ollama`). No mandatory Supabase, Postgres, or external scraper SaaS.
- **On-page *and* off-page AI citations in one closed loop**: Ranking on your own domain isn't enough when AI answers cite Zhihu, Xiaohongshu, Reddit, X, and LinkedIn alongside your docs. **OpenGEO Studio** diagnoses why competitors win, exposes missing verifiable facts, builds a prioritized action plan, generates the citation-ready pillar bundle (`article.md` + `schema.jsonld` + `llms.txt` + `ai-info.md`), atomizes it into 22-platform drafts + deterministic Satori brand visual cards (`16:9` / `3:4` / `1:1`), and tracks Before/After citation lift and commercial ROI.
- **Zero-key instant utility**: Audit 6-bot AI crawler readiness (`GPTBot`, `OAI-SearchBot`, `PerplexityBot`, `ClaudeBot`, `Bytespider`, `Baiduspider`), audit 8 verifiable fact categories & export anti-hallucination `ai-info.md`, diff competitors side-by-side, build a prioritized GEO action plan, lint drafts offline against 22 Chinese & global platform rules, and render brand visual cards before pasting a single API key.

---

## 30-Second Quickstart

> Requires **Node.js `>=22.13.0`** (or Docker). Both `open-geo-studio` and the short alias `geo-studio` are exposed on `PATH`.

### 1. Try with ZERO API Keys (3 seconds)

```bash
# Q2: 8-category verifiable fact audit + anti-hallucination /ai-info.md template
npx open-geo-studio facts https://yoursite.com --out-ai-info ./ai-info.md

# Q1: Side-by-side Competitor GEO & Verifiable Fact Diff (1-3 competitors)
npx open-geo-studio compare https://yoursite.com --competitors https://competitor.com

# Q3: Evidence-driven P0/P1/P2 Action Plan (Modify Site / Create Content / Off-Site Channels)
npx open-geo-studio plan https://yoursite.com --brand "Your Brand" --competitors https://competitor.com

# 6-bot robots.txt, HTML extractability, llms.txt & JSON-LD audit (0-100 score + copyable fixes)
npx open-geo-studio audit https://yoursite.com

# Offline 22-platform rule linter (no network call, no API key)
npx open-geo-studio lint ./post.txt --platform xiaohongshu --title "2026 GEO 实战清单" --media 1

# Deterministic brand visual card PNG via Satori + WASM (zero image API keys)
npx open-geo-studio card \
  --headline "How to Rank in AI Search in 2026" \
  --subline "6-Bot Audit · JSON-LD · llms.txt Checklist" \
  --ratio 3:4 --template xhs-cover --out ./cover-3x4.png
```

### 2. Launch the Local Web Studio (SQLite + BYOK)

```bash
npx open-geo-studio studio
# Or with Docker Compose (persists SQLite, assets & 0600 config in ./data):
docker compose up -d
```

Open `http://127.0.0.1:3000` (bound strictly to loopback by default) — unified **5-node GEO Loop**:
- **`GEO Intelligence`**: Answers Q1, Q2, and Q3 in one workspace — 8-category Verifiable Fact Audit + copy/download anti-hallucination `ai-info.md` & `Product JSON-LD`, Zero-Key Competitor Diff + BYOK Live AI Citation Probe (`Web Search Grounded` vs `Knowledge Only`), and Evidence-Driven Action Plan with 1-click **`Draft in GEO Writer →`** handoff.
- **`GEO Writer`**: Zero-key Instant GEO Audit + Offline 22-Platform Linter strip → URL Brand DNA extraction + AI Prompt Fan-out → SSE streaming GEO pillar writer (`schema.jsonld` + `llms.txt` + bilingual 4-dimension score) → 1→N Citation Pack & equal-footing Export Bar.
- **`Visual Cards`**: Shared Brand DNA, `16:9` / `3:4` / `1:1` deterministic Satori cards (`editorial-hero`, `xhs-cover`, `social-quote`), instant PNG export.
- **`ROI & Impact`**: Answers Q4 quantitatively — local SQLite GEO campaigns, Before/After Citation Snapshots & query transition deltas, strict **Measured Actuals** (Net ROI, CAC) vs **Estimated Pipeline** separation, copyable UTM + GA4/Plausible/Umami kit, optional explicit Freepost Views & Buying Leads sync, and 1-page EN/ZH Executive Brief (Copy Markdown / Print PDF).
- **`Library`**: Cursor-paginated local SQLite history across all 8 artifact types and disk-backed asset gallery (no Base64 blobs, no 10s polling), plus real `EN / 简体中文` i18n, `Light / Dark / System` theme, and `Settings` drawer (`~/.open-geo-studio/config.json`, POSIX `0600`).

### 3. Install as a Coding Agent Skill (Claude Code / Codex / Cursor / OpenClaw)

```bash
npx skills add Youhai020616/open-geo-studio
```

Then prompt your agent:
> *"Run OpenGEO Studio to compare my URL against two competitors, audit missing verifiable facts into `ai-info.md`, generate a P0/P1/P2 GEO action plan, write the top-priority pillar article with `JSON-LD` and `llms.txt`, render a `3:4` cover card, export a validated Zhihu + Xiaohongshu + X + Reddit citation pack, and save a baseline impact campaign brief."*

See [skills/SKILL.md](./skills/SKILL.md) and [docs/recipes/agent-workflow-with-freepost.md](./docs/recipes/agent-workflow-with-freepost.md) for copy-pasteable agent workflows.

---

## End-to-End Workflow

```mermaid
flowchart LR
  A["1. Diagnose Q1 & Q2<br/>Zero-Key Facts + Competitor Diff<br/>+ Live BYOK Citation Probe"] --> B["2. Plan Q3<br/>P0/P1/P2 Site Fixes,<br/>Content & Off-Site Channels"]
  B --> C["3. Create & Atomize<br/>GEO Pillar + JSON-LD + llms.txt<br/>Satori Cards + 22-Platform Lint"]
  C --> D1["Local Exports (100% Free Forever)<br/>ZIP · Markdown · Print PDF · Webhook"]
  C --> D2["Optional: Freepost Draft-Only<br/>22 Platforms · Native Markdown · Matrix Ops"]
  D1 --> E["4. Measure Impact Q4<br/>Before/After Citation Lift + GA4/UTM<br/>Actual ROI/CAC + Optional Freepost Leads<br/>+ 1-Page Executive Brief"]
  D2 --> E
```

---

## Standalone OpenGEO Studio vs + Freepost

**OpenGEO Studio** is **100% free, MIT-licensed, and complete locally** — no account, no watermark, no telemetry.
When you are ready to move review-ready drafts (including native Markdown long-form articles on Zhihu, Xueqiu, and Dayu) and visual cards into **22 Chinese & global social platforms** — or optionally pull live cross-platform views and AI-tagged buying-lead comments into your Q4 Impact dashboard — you can connect Freepost on demand:

| Capability | OpenGEO Studio Standalone (MIT · Local) | + [Freepost](https://freepost.io/?utm_source=github&utm_medium=readme_table&utm_campaign=open-geo-studio&utm_content=oss_vs_freepost) ($0 Free / Paid) |
| --- | :---: | :---: |
| Zero-key 6-bot URL GEO audit, 8-category verifiable fact audit (`ai-info.md`), competitor diff & P0/P1/P2 action plan | ✅ 100% Local | ✅ |
| BYOK live AI citation probe (`web_search` / `knowledge_only`), GEO pillar writer, 4-dimension bilingual scoring & Brand DNA | ✅ 100% Local | ✅ |
| Deterministic Satori brand visual cards (`16:9` / `3:4` / `1:1`) & 1→N repurposing | ✅ 100% Local | ✅ |
| Offline 22-platform rule linting (CC-BY-4.0 open dataset) | ✅ 100% Local | ✅ + Live account-level `posts_validate` (0 quota) |
| Local export (Markdown, ZIP with images, Print PDF, signed Generic Webhook) | ✅ 100% Local | ✅ |
| Q4 Impact Tracker: Before/After citation snapshots, GA4/UTM attribution kit, Measured Actuals vs Estimated Pipeline & 1-page Executive Brief | ✅ 100% Local (SQLite) | ✅ + Optional cross-platform Views (`analytics:read`, Starter/Pro) & AI Buying Leads (`posts:read`, Pro) |
| Push review-ready drafts to 22 platforms (Xiaohongshu, Douyin, Zhihu, WeChat Channels, X, IG, Reddit, LinkedIn…) | — (Export locally) | ✅ **Free (`$0/mo`, no card)**: 2 accounts (incl. same-platform matrix), 30 posts/mo, unlimited API/MCP/CLI (13 core tools), Desktop runner |
| Native Markdown long-form upload w/ inline images (`Zhihu` / `Xueqiu` / `Dayu`) | — | ✅ Auto-uploads & rewrites to `freepost-media://` |
| Isolated multi-account matrix, 24/7 cloud residential IP scheduling, comment lead inbox & AI reports | — | ✅ Optional Cloud IP add-on (`$5/acct/mo`) · Starter (`$9/mo`) · Pro (`$29/mo`, all 29 MCP tools) |

> **Draft-Only by default**: OpenGEO Studio's optional [`FreepostAdapter`](./docs/publishers/freepost.md) requests minimal Draft-Only scopes (`accounts:read`, `media:write`, `posts:write`) and **never** calls `/publish` or `/schedule` — nothing goes live without your explicit approval. Impact sync (`impact freepost` / Web button) is strictly opt-in and never polls silently.

---

## CLI & Coding Agent Skill

All structured outputs go to `stdout`; progress logs, warnings, and hints go to `stderr`.
Exit codes: `0` = success · `1` = audit threshold / lint / runtime failure · `2` = invalid arguments or missing config.
Zero-key commands never load `node:sqlite`, keeping `stderr` completely clean of `ExperimentalWarning: SQLite`.

| Command | API Key | Description |
| :--- | :---: | :--- |
| `open-geo-studio studio [--port 3000] [--host 127.0.0.1] [--no-open] [--data-dir <dir>]` | None | Launch the local Web Studio & Hono API server |
| `open-geo-studio audit <url> [--format pretty\|json\|md] [--min-score <n>]` | None | Zero-key 6-bot GEO audit (usable as a CI quality gate) |
| `open-geo-studio facts <url> [--brand <name>] [--no-subpages] [--format pretty\|json\|md] [--out-ai-info <path>]` | None | Q2: 8-category verifiable fact audit + anti-hallucination `ai-info.md` generator |
| `open-geo-studio compare <myUrl> --competitors <u1,u2,...> [--brand <name>] [--no-subpages] [--format pretty\|json]` | None | Q1: Side-by-side GEO & verifiable fact diff vs 1–3 competitors |
| `open-geo-studio probe --brand <name> [--domain] --competitors <c1,c2> --queries <q1,q2> [--lang en\|zh] [--no-web-search] [--campaign <id>] [--label] [--format pretty\|json]` | BYOK | Q1: Live AI citation probe (`web_search` / `knowledge_only`), Share of Voice & cited domains |
| `open-geo-studio plan <myUrl> --brand <name> [--competitors <u1,u2>] [--lang en\|zh] [--format pretty\|json\|md]` | None | Q3: Evidence-driven `P0`/`P1`/`P2` Action Plan (Modify Site, Create Content, Off-Site Channels) |
| `open-geo-studio impact <campaign\|snapshot\|diff\|log\|freepost\|brief> ...` | Local SQLite / BYOK (`snapshot`) / Optional Freepost | Q4: Campaigns, Before/After citation diffs, measured ROI/CAC logging, optional Freepost views/leads & 1-page Executive Brief |
| `open-geo-studio lint [file\|-] --platform <id> [--title] [--media <n>] [--subreddit] [--format pretty\|json]` | None | Offline 22-platform character, hashtag, media & setting linter |
| `open-geo-studio card --headline <text> [--subline] [--badge] [--brand-name] [--ratio 16:9\|3:4\|1:1] [--template] [--theme] [--out] [--json]` | None | Render deterministic brand PNG visual cards via Satori + WASM |
| `open-geo-studio write <topic> [--url <brandUrl>] [--lang en\|zh] [--voice] [--keywords] [--out <dir>] [--format md\|json]` | BYOK | Generate full GEO pillar bundle (`article.md`, `schema.jsonld`, `llms.txt`, `report.json`) |
| `open-geo-studio repurpose <file\|-> --platform <p1[,p2...]> [--format md\|json\|freepost-json] [--out-dir <dir>] [--account] [--media] [--subreddit] [--lang]` | BYOK | Repurpose into 1→N platform-native drafts with automatic offline linting |
| `open-geo-studio export <file\|dir> [--platform <id>] [--format zip\|markdown\|freepost-json] [--target freepost] [--account] [--subreddit] [--out]` | None / Optional Freepost | Export local ZIP / clean Markdown / strict Freepost JSON, or push Draft-Only to Freepost |
| `open-geo-studio sync-rules [--json]` | None | Manually refresh cached CC-BY-4.0 rules into `~/.open-geo-studio/rules/platform-rules-2026.json` |

### Impact Tracking & Executive Brief Quick Reference

```bash
npx open-geo-studio impact campaign create --name "Q1 GEO" --brand "Acme" --url https://acme.dev --competitors "RivalA" --queries "best geo tools" --acv 2400
npx open-geo-studio impact campaign list [--json]
npx open-geo-studio impact snapshot --campaign <id> --label "Baseline" [--no-web-search] [--json]
npx open-geo-studio impact diff --campaign <id> [--json]
npx open-geo-studio impact log --campaign <id> --start 2026-12-01 --end 2026-12-14 --ai-visits 120 --social-visits 80 --signups 15 --paid 2 --revenue 4800 --cost 1200 --acv 2400 --lead-rate 0.1
npx open-geo-studio impact freepost --campaign <id> --period 30d [--json]
npx open-geo-studio impact brief --campaign <id> --lang en --out ./executive-brief.md
```

### Unix Pipe Examples (OpenGEO Studio → `freepost-agent`)

```bash
# 1. Single-platform short post stdin pipe (0-quota validate -> Draft-Only save)
npx open-geo-studio repurpose ./bundle/article.md --platform xiaohongshu --format freepost-json \
  | npx freepost validate -

npx open-geo-studio repurpose ./bundle/article.md --platform xiaohongshu --format freepost-json \
  | npx freepost draft - --account <accountId>

# 2. Multi-platform batch guardrail (--out-dir prevents JSON arrays from breaking single-object stdin pipes)
npx open-geo-studio repurpose ./bundle/article.md \
  --platform xiaohongshu,twitter,reddit --subreddit SideProject \
  --format freepost-json --out-dir ./packs

# 3. Native Markdown long-form with local inline images (Zhihu / Xueqiu / Dayu)
npx open-geo-studio export ./bundle --platform zhihu --format markdown --out ./out/zhihu.md
npx freepost draft --content-file ./out/zhihu.md --format markdown \
  --title "Your Zhihu Article Title" --platform zhihu --account <accountId>
```

> **Free No-Login Web Tools** (linked contextually from the offline linter): [22-Platform Rule Checker](https://freepost.io/tools/platform-checker?utm_source=github&utm_medium=readme_tools&utm_campaign=open-geo-studio), [Xiaohongshu Title Preview](https://freepost.io/tools/xiaohongshu-title-preview?utm_source=github&utm_medium=readme_tools&utm_campaign=open-geo-studio), [X Character & Thread Counter](https://freepost.io/tools/x-character-counter?utm_source=github&utm_medium=readme_tools&utm_campaign=open-geo-studio), [Cover Safe-Zone Preview](https://freepost.io/tools/cover-preview?utm_source=github&utm_medium=readme_tools&utm_campaign=open-geo-studio), [Matrix Similarity Checker](https://freepost.io/tools/post-similarity-checker?utm_source=github&utm_medium=readme_tools&utm_campaign=open-geo-studio).

---

## Supported Providers & Open Adapters

### LLM Providers (BYOK — 3 Vercel AI SDK drivers cover all presets)

| Preset (`OPEN_GEO_LLM_PROVIDER`) | Examples / Default Model | Key Required? |
| :--- | :--- | :---: |
| `openai` | OpenAI (`gpt-4o-mini` / `gpt-4.1-mini`) · supports live `web_search` grounding | Yes (`OPENAI_API_KEY`) |
| `openai-compat` | DeepSeek (`deepseek-chat`), Qwen (`qwen-plus`), Kimi (`moonshot-v1-8k`), SiliconFlow, vLLM | Yes (`OPENAI_API_KEY` or `OPEN_GEO_LLM_API_KEY`) |
| `google` | Google Gemini (`gemini-2.5-flash`) · supports live Google Search grounding | Yes (`GEMINI_API_KEY`) |
| `anthropic` | Anthropic Claude (`claude-sonnet-4-20250514`) · supports live `web_search` grounding | Yes (`ANTHROPIC_API_KEY`) |
| `openrouter` | OpenRouter 200+ models (`openai/gpt-4o-mini`, `:online` for web search) | Yes (`OPENROUTER_API_KEY`) |
| `ollama` | Local Ollama (`qwen2.5:14b` at `http://127.0.0.1:11434/v1`) | **No (100% offline)** |

### Open `PublisherAdapter` Architecture

All export/publish targets implement the same open [`PublisherAdapter`](./docs/publishers/README.md) interface on equal footing:

| Adapter ID | Type | Description |
| :--- | :--- | :--- |
| `local-zip` | Built-in (Offline) | Exports `article.md` (with rewritten `./assets/*` links), `schema.jsonld`, `llms.txt`, images & `metadata.json` |
| `webhook` | Built-in (SSRF-guarded) | Signed JSON `POST` (`X-OpenGEO-Signature: sha256=...`, `X-OpenGEO-Idempotency-Key`, redirects rejected) |
| `freepost` | Built-in (Optional, Draft-Only) | 22-platform Draft-Only handoff with SHA-256 media dedupe, `freepost-media://` rewriting & 1:1 fan-out — see [docs/publishers/freepost.md](./docs/publishers/freepost.md) |

Want to add a **WordPress**, **Ghost**, **Hashnode**, or **Dev.to** adapter? See [CONTRIBUTING.md](./CONTRIBUTING.md) and [docs/publishers/README.md](./docs/publishers/README.md).

---

## Security Highlights

Built to pass skeptical developer audits out of the box — see [SECURITY.md](./SECURITY.md) and [docs/architecture.md](./docs/architecture.md):

- **Zero frontend secrets**: Enforced at typecheck (`tsconfig.web.json`), lint (`biome.json` `noRestrictedImports`), and CI bundle verification (`npm run check:secrets` + Gitleaks).
- **Loopback default & anti-DNS-rebinding**: Binds to `127.0.0.1` by default, validates `Host` headers, locks CORS to localhost origins, and protects mutating `/api/*` calls with constant-time `X-OpenGEO-Token` CSRF tokens (or `Authorization: Bearer` in `OPEN_GEO_MODE=hosted`).
- **TOCTOU-safe SSRF guard**: `undici` `Agent` `connect.lookup` validates resolved IPs at socket connection time across scraper, auditor, fact/competitor diagnostics, and `WebhookAdapter`, with `2 MiB` streaming body caps.
- **Asset & Markdown XSS hardening**: Magic-byte validation (PNG/JPEG/WebP/GIF only; `.svg` blocked), sandboxed `CSP` asset headers, `0600` local config storage, and `<SafeMarkdown>` URL protocol allowlisting.

---

## Roadmap

- [x] **`v0.1.0` — GEO Creation Core (Shipped)** — Zero-key 6-Bot GEO Audit, offline 22-platform linter (CC-BY-4.0), Brand DNA scraper + AI Prompt Fan-out, BYOK multi-model SSE GEO pillar writer (`schema.jsonld` + `llms.txt` + 4-dimension bilingual scorer), Satori deterministic visual cards (`16:9`/`3:4`/`1:1`) with CJK font support, 1→N repurposing, `node:sqlite` + local asset store, CLI + `skills/SKILL.md`, `local-zip`/`webhook`/`freepost` Draft-Only adapters, Docker Compose, EN/ZH + Dark Mode Web Studio.
- [x] **`v0.1.0` R2 — 4 Founder GEO Questions & ROI Loop (Shipped)** — Zero-key 8-category Verifiable Fact Audit + anti-hallucination `/ai-info.md` & `Product JSON-LD`, Zero-key Side-by-Side Competitor Diff, BYOK Live AI Citation Probe (`web_search` grounding vs `knowledge_only`), Evidence-Driven `P0`/`P1`/`P2` Action Plan with 1-click GEO Writer prefill, Longitudinal `node:sqlite` GEO Campaigns (`snapshot` + Before/After `diff`), GA4/Plausible/Umami UTM Attribution Kit, strict Measured Actuals vs Estimated Pipeline ROI/CAC tracking, optional Freepost Views & AI Buying-Lead sync, 1-page EN/ZH Executive Brief, 13-command CLI & **`GEO Intelligence` + `ROI & Impact`** Studio tabs.
- [ ] **`v0.1.1`** — Optional AI image generation / editing `ImageProvider` (Gemini Image / OpenAI `gpt-image-1`), standalone `Topic Radar` tab + optional DataForSEO plugin.
- [ ] **`v0.2.0`** — Standalone stdio + Streamable HTTP **MCP Server** (Glama / Smithery / LobeHub / Official MCP Registry), WordPress / Ghost / Hashnode `PublisherAdapter`s, optional PostgreSQL / Supabase / S3 / R2 `StorageAdapter`, scheduled recurring citation snapshots & multi-site workspaces.

---

## Ecosystem

End-to-end open-source toolchain from **GEO diagnostics & research → pillar content & visuals → 22-platform publishing → ROI attribution**:

| Stage | Project | Description |
| :--- | :--- | :--- |
| **Diagnose & Create (GEO)** | **[OpenGEO Studio](https://github.com/Youhai020616/open-geo-studio)** | Local-first GEO Intelligence, Content & ROI Studio: competitor/citation diagnostics, verifiable fact audits (`ai-info.md`), action plans, pillar articles + `JSON-LD`/`llms.txt`, brand visual cards, 22-platform packs & executive ROI briefs (Web UI + 13-command CLI + Agent Skill) |
| **Publish (CLI/MCP)** | [freepost-agent](https://github.com/Youhai020616/freepost-agent) | Official Freepost CLI, MCP server (13 core Free / 29 Pro tools) & Agent Skill for 22 platforms |
| **Platform CLI** | [dy-cli](https://github.com/Youhai020616/douyin) | Agent-friendly Douyin CLI (search, trending, download, analytics) |
| **Platform CLI** | [redbook-cli](https://github.com/Youhai020616/xiaohongshu) | Agent-friendly Xiaohongshu (RedNote) CLI (MCP + CDP dual engine) |
| **Platform CLI** | [stealth-x](https://github.com/Youhai020616/stealth-x) | Anti-detection X/Twitter CLI via Camoufox |
| **Infrastructure** | [stealth-browser](https://github.com/Youhai020616/stealth-browser) | Camoufox stealth browser, SDKs & standalone MCP server |
| **Agent Memory** | [AgentMind](https://github.com/Youhai020616/Agentmind) | Self-learning memory system for AI coding agents |
| **Managed Ops** | [Freepost](https://freepost.io/?utm_source=github&utm_medium=ecosystem_table&utm_campaign=open-geo-studio) | AI social media matrix workbench across 22 Chinese & global platforms (`$0` Free tier: 2 accounts, 30 posts/mo, unlimited API/MCP/CLI) |

---

## Disclosure & Credits

- Maintained by the team behind [Freepost](https://freepost.io/?utm_source=github&utm_medium=readme_footer&utm_campaign=open-geo-studio&utm_content=maker_disclosure).
- Offline 22-platform rule checks are powered by Freepost's open [CC-BY-4.0 Platform Rules Dataset](https://freepost.io/research/platform-rules-2026?utm_source=github&utm_medium=readme_footer&utm_campaign=open-geo-studio&utm_content=rules_dataset).
- Contributions are welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md) and [SECURITY.md](./SECURITY.md).

## License

[MIT](./LICENSE) © OpenGEO Studio Contributors
