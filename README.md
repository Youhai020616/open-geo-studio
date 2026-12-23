<div align="center">
  <h1>OpenGEO Studio</h1>
  <p><strong>Open-source, local-first GEO &amp; AI SEO content studio — turn one URL or topic into AI-citable pillar articles, <code>JSON-LD</code> / <code>llms.txt</code>, deterministic brand visual cards, and 22-platform citation packs.</strong></p>
  <p>Built for AI Search &amp; Social-Search citations across <strong>ChatGPT · Perplexity · Google AI Overviews · Claude · Gemini · DeepSeek · Doubao · Kimi · Qwen</strong></p>

  <p>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22c55e?style=flat-square" alt="MIT License" /></a>
    <a href="https://github.com/Youhai020616/open-geo-studio/actions/workflows/ci.yml"><img src="https://github.com/Youhai020616/open-geo-studio/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D22.13-339933?style=flat-square" alt="Node >=22.13" />
    <a href="./skills/SKILL.md"><img src="https://img.shields.io/badge/Agent_Skills-SKILL.md-6366f1?style=flat-square" alt="Agent Skills" /></a>
    <img src="https://img.shields.io/badge/Local--First-SQLite_%2B_BYOK-0f172a?style=flat-square" alt="Local-First SQLite + BYOK" />
  </p>

  <p>
    <a href="#30-second-quickstart">Quickstart</a> ·
    <a href="#why-opengeo-studio">Why OpenGEO Studio</a> ·
    <a href="#standalone-opengeo-studio-vs--freepost">OSS vs Freepost</a> ·
    <a href="#cli--coding-agent-skill">CLI &amp; Agent Skill</a> ·
    <a href="./docs/architecture.md">Architecture</a> ·
    <a href="./README.zh-CN.md">简体中文</a>
  </p>
</div>

---

## Why OpenGEO Studio?

- **Local-first SQLite + BYOK — zero cloud lock-in**: Runs 100% locally on Node 22's built-in `node:sqlite` (zero native C++ build headaches), an SSRF-guarded built-in HTML scraper, and your own LLM key (`OpenAI`, `DeepSeek`, `Qwen`, `Kimi`, `Gemini`, `Claude`, `OpenRouter`, or keyless local `Ollama`). No mandatory Supabase, Postgres, or external scraper SaaS.
- **On-page *and* off-page AI citations in one pipeline**: Ranking on your own domain isn't enough when AI answers cite Zhihu, Xiaohongshu, Reddit, X, and LinkedIn alongside your docs. **OpenGEO Studio** generates the citation-ready pillar article (`article.md` + `schema.jsonld` + `llms.txt` + bilingual 4-dimension GEO score) **and** atomizes it into 1→N platform-native citation packs + deterministic Satori brand visual cards (`16:9` / `3:4` / `1:1`).
- **Zero-key instant utility**: Audit any URL's 6-bot AI crawler readiness (`GPTBot`, `OAI-SearchBot`, `PerplexityBot`, `ClaudeBot`, `Bytespider`, `Baiduspider`), lint drafts offline against 22 Chinese & global platform rules, and render brand visual cards before pasting a single API key.

---

## 30-Second Quickstart

> Requires **Node.js `>=22.13.0`** (or Docker). Both `open-geo-studio` and the short alias `geo-studio` are exposed on `PATH`.

### 1. Try with ZERO API Keys (3 seconds)

```bash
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

Open `http://127.0.0.1:3000` (bound strictly to loopback by default):
- **`GEO Writer`**: Zero-key Instant GEO Audit + Offline 22-Platform Linter strip → URL Brand DNA extraction + AI Prompt Fan-out → SSE streaming GEO pillar writer (`schema.jsonld` + `llms.txt` + bilingual 4-dimension score) → 1→N Citation Pack & equal-footing Export Bar.
- **`Visual Cards`**: Shared Brand DNA, `16:9` / `3:4` / `1:1` deterministic Satori cards (`editorial-hero`, `xhs-cover`, `social-quote`), instant PNG export.
- **`Library`**: Cursor-paginated local SQLite history and disk-backed asset gallery (no Base64 blobs, no 10s polling), plus real `EN / 简体中文` i18n, `Light / Dark / System` theme, and `Settings` drawer (`~/.open-geo-studio/config.json`, POSIX `0600`).

### 3. Install as a Coding Agent Skill (Claude Code / Codex / Cursor / OpenClaw)

```bash
npx skills add Youhai020616/open-geo-studio
```

Then prompt your agent:
> *"Audit my product URL with OpenGEO Studio, write a citation-ready GEO pillar article with `JSON-LD` and `llms.txt`, render a `3:4` cover card, and export a validated Zhihu + Xiaohongshu + X + Reddit citation pack."*

See [skills/SKILL.md](./skills/SKILL.md) and [docs/recipes/agent-workflow-with-freepost.md](./docs/recipes/agent-workflow-with-freepost.md) for copy-pasteable agent workflows.

---

## End-to-End Workflow

```mermaid
flowchart LR
  A["1. Research (Optional)<br/>Prompt Fan-out / dy-cli / redbook-cli"] --> B["2. Audit & Brand DNA<br/>Zero-Key 6-Bot GEO Audit + Built-in Scraper"]
  B --> C["3. GEO Pillar Engine<br/>Article + JSON-LD + llms.txt + Bilingual Score"]
  C --> D["4. Visual Cards & 1→N Citation Pack<br/>Satori Cards + Offline 22-Platform Linter"]
  D --> E1["Local Exports (100% Free Forever)<br/>ZIP · Markdown · Print PDF · Webhook"]
  D --> E2["Optional: Freepost Draft-Only Handoff<br/>22 Platforms · Native Markdown · Matrix Ops"]
```

---

## Standalone OpenGEO Studio vs + Freepost

**OpenGEO Studio** is **100% free, MIT-licensed, and complete locally** — no account, no watermark, no telemetry.
When you are ready to move review-ready drafts (including native Markdown long-form articles on Zhihu, Xueqiu, and Dayu) and visual cards into **22 Chinese & global social platforms** without maintaining brittle browser scripts:

| Capability | OpenGEO Studio Standalone (MIT · Local) | + [Freepost](https://freepost.io/?utm_source=github&utm_medium=readme_table&utm_campaign=open-geo-studio&utm_content=oss_vs_freepost) ($0 Free / Paid) |
| --- | :---: | :---: |
| Zero-key 6-bot URL GEO audit (`robots.txt`, `llms.txt`, `JSON-LD`) | ✅ 100% Local | ✅ |
| BYOK GEO/SEO pillar writing, 4-dimension bilingual scoring & Brand DNA | ✅ 100% Local | ✅ |
| Deterministic Satori brand visual cards (`16:9` / `3:4` / `1:1`) & 1→N repurposing | ✅ 100% Local | ✅ |
| Offline 22-platform rule linting (CC-BY-4.0 open dataset) | ✅ 100% Local | ✅ + Live account-level `posts_validate` (0 quota) |
| Local export (Markdown, ZIP with images, Print PDF, signed Generic Webhook) | ✅ 100% Local | ✅ |
| Push review-ready drafts to 22 platforms (Xiaohongshu, Douyin, Zhihu, WeChat Channels, X, IG, Reddit, LinkedIn…) | — (Export locally) | ✅ **Free (`$0/mo`, no card)**: 2 accounts (incl. same-platform matrix), 30 posts/mo, unlimited API/MCP/CLI (13 core tools), Desktop runner |
| Native Markdown long-form upload w/ inline images (`Zhihu` / `Xueqiu` / `Dayu`) | — | ✅ Auto-uploads & rewrites to `freepost-media://` |
| Isolated multi-account matrix, 24/7 cloud residential IP scheduling, comment lead inbox & AI reports | — | ✅ Optional Cloud IP add-on (`$5/acct/mo`) · Starter (`$9/mo`) · Pro (`$29/mo`, all 29 MCP tools) |

> **Draft-Only by default**: OpenGEO Studio's optional [`FreepostAdapter`](./docs/publishers/freepost.md) requests minimal Draft-Only scopes (`accounts:read`, `media:write`, `posts:write`) and **never** calls `/publish` or `/schedule` — nothing goes live without your explicit approval.

---

## CLI & Coding Agent Skill

All structured outputs go to `stdout`; progress logs, warnings, and hints go to `stderr`.
Exit codes: `0` = success · `1` = audit threshold / lint error · `2` = invalid arguments or missing config.

| Command | API Key | Description |
| :--- | :---: | :--- |
| `open-geo-studio studio [--port 3000] [--host 127.0.0.1] [--no-open] [--data-dir <dir>]` | None | Launch the local Web Studio & Hono API server |
| `open-geo-studio audit <url> [--format pretty\|json\|md] [--min-score <n>]` | None | Zero-key 6-bot GEO audit (usable as a CI quality gate) |
| `open-geo-studio lint [file\|-] --platform <id> [--title] [--media <n>] [--subreddit] [--format pretty\|json]` | None | Offline 22-platform character, hashtag, media & setting linter |
| `open-geo-studio card --headline <text> [--subline] [--badge] [--brand-name] [--ratio 16:9\|3:4\|1:1] [--template] [--theme] [--out] [--json]` | None | Render deterministic brand PNG visual cards via Satori + WASM |
| `open-geo-studio write <topic> [--url <brandUrl>] [--lang en\|zh] [--voice] [--keywords] [--out <dir>] [--format md\|json]` | BYOK | Generate full GEO pillar bundle (`article.md`, `schema.jsonld`, `llms.txt`, `report.json`) |
| `open-geo-studio repurpose <file\|-> --platform <p1[,p2...]> [--format md\|json\|freepost-json] [--out-dir <dir>] [--account] [--media] [--subreddit] [--lang]` | BYOK | Repurpose into 1→N platform-native drafts with automatic offline linting |
| `open-geo-studio export <file\|dir> [--platform <id>] [--format zip\|markdown\|freepost-json] [--target freepost] [--account] [--subreddit] [--out]` | None / Optional Freepost | Export local ZIP / clean Markdown / strict Freepost JSON, or push Draft-Only to Freepost |
| `open-geo-studio sync-rules [--json]` | None | Manually refresh cached CC-BY-4.0 rules into `~/.open-geo-studio/rules/platform-rules-2026.json` |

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
| `openai` | OpenAI (`gpt-4o-mini` / `gpt-4.1-mini`) | Yes (`OPENAI_API_KEY`) |
| `openai-compat` | DeepSeek (`deepseek-chat`), Qwen (`qwen-plus`), Kimi (`moonshot-v1-8k`), SiliconFlow, vLLM | Yes (`OPENAI_API_KEY` or `OPEN_GEO_LLM_API_KEY`) |
| `google` | Google Gemini (`gemini-2.5-flash`) | Yes (`GEMINI_API_KEY`) |
| `anthropic` | Anthropic Claude (`claude-sonnet-4-20250514`) | Yes (`ANTHROPIC_API_KEY`) |
| `openrouter` | OpenRouter 200+ models (`openai/gpt-4o-mini`) | Yes (`OPENROUTER_API_KEY`) |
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
- **TOCTOU-safe SSRF guard**: `undici` `Agent` `connect.lookup` validates resolved IPs at socket connection time across scraper, auditor, and `WebhookAdapter`, with `2 MiB` streaming body caps.
- **Asset & Markdown XSS hardening**: Magic-byte validation (PNG/JPEG/WebP/GIF only; `.svg` blocked), sandboxed `CSP` asset headers, `0600` local config storage, and `<SafeMarkdown>` URL protocol allowlisting.

---

## Roadmap

- [x] **`v0.1.0` (Shipped)** — Zero-key 6-Bot GEO Audit, offline 22-platform linter (CC-BY-4.0), Brand DNA scraper + AI Prompt Fan-out, BYOK multi-model SSE GEO pillar writer (`schema.jsonld` + `llms.txt` + 4-dimension bilingual scorer), Satori deterministic visual cards (`16:9`/`3:4`/`1:1`) with CJK font support, 1→N repurposing, `node:sqlite` + local asset store, 8-command CLI + `skills/SKILL.md`, `local-zip`/`webhook`/`freepost` Draft-Only adapters, Docker Compose, EN/ZH + Dark Mode Web Studio.
- [ ] **`v0.1.1`** — Optional AI image generation / editing `ImageProvider` (Gemini Image / OpenAI `gpt-image-1`), standalone `Topic Radar` tab + optional DataForSEO plugin.
- [ ] **`v0.2.0`** — Standalone stdio + Streamable HTTP **MCP Server** (Glama / Smithery / LobeHub / Official MCP Registry), WordPress / Ghost / Hashnode `PublisherAdapter`s, optional PostgreSQL / Supabase / S3 / R2 `StorageAdapter`, multi-site Brand DNA profiles & AI citation visibility sampling.

---

## Ecosystem

End-to-end open-source toolchain from **topic research → GEO content & visuals → 22-platform publishing**:

| Stage | Project | Description |
| :--- | :--- | :--- |
| **Create (GEO)** | **[OpenGEO Studio](https://github.com/Youhai020616/open-geo-studio)** | Local-first GEO/AI SEO content studio: zero-key URL audit, citation-ready articles + `JSON-LD`/`llms.txt`, brand visual cards & 22-platform packs (Web UI + CLI + Agent Skill) |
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
