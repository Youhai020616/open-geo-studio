---
name: open-geo-studio
description: Run OpenGEO Studio CLI workflows for zero-API-key 6-bot GEO URL audits, offline 22-platform content linting, BYOK multi-model GEO pillar article generation (article.md, schema.jsonld, llms.txt), deterministic Satori visual cards, 1-to-N platform repurposing, local ZIP/Markdown export, and optional Draft-Only handoff to Freepost.
---

# OpenGEO Studio Agent Skill

Use **OpenGEO Studio** (`npx open-geo-studio` / `geo-studio`) to audit websites for AI search visibility, generate structured GEO (Generative Engine Optimization) articles and deterministic visual cards locally, and validate social citation drafts against 22 Chinese & global platform rules.

All structured outputs go to `stdout`; progress logs, warnings, and hints go to `stderr`.
Exit codes: `0` = success, `1` = audit/lint threshold failure, `2` = invalid arguments or missing config.

## 1. Zero-API-Key Commands (Work Immediately Offline / Without Keys)

### 6-Bot GEO URL Audit
Check `robots.txt` for 6 AI crawlers (`GPTBot`, `OAI-SearchBot`, `PerplexityBot`, `ClaudeBot`, `Bytespider`, `Baiduspider`), `llms.txt`, `JSON-LD`, semantic HTML structure, and meta tags (0–100 score):

```bash
npx open-geo-studio audit https://example.com --format json
npx open-geo-studio audit https://example.com --format md
# CI quality gate (exits 1 if score < 70):
npx open-geo-studio audit https://example.com --min-score 70
```

### Offline 22-Platform Content Linter
Validate title lengths, body counting (standard code points, Bilibili UTF-16, X weighted 280-char with 23-char URLs, Dayu/Xueqiu half-unit titles), hashtag caps (Douyin <= 5, Kuaishou <= 4), Xueqiu bare `#` restrictions, media requirements, and Reddit subreddit settings without any network call:

```bash
npx open-geo-studio lint ./post.txt --platform xiaohongshu --title "2026 GEO 实战清单" --media 1 --format json
cat ./tweet.txt | npx open-geo-studio lint - --platform twitter --format json
npx open-geo-studio lint ./reddit.md --platform reddit --subreddit SideProject
```

### Deterministic Visual Cards (Satori + WASM, Zero Image API Keys)
Render clean PNG covers and social cards (`16:9` 1200×675, `3:4` 1080×1440, `1:1` 1080×1080):

```bash
npx open-geo-studio card \
  --headline "How to Rank in AI Search in 2026" \
  --subline "6-Bot Audit · JSON-LD · llms.txt Checklist" \
  --badge "GEO Playbook" \
  --brand-name "Acme Cloud" \
  --ratio 3:4 \
  --template xhs-cover \
  --theme brand \
  --out ./cover-3x4.png \
  --json
```

Templates: `editorial-hero` (`16:9`), `xhs-cover` (`3:4`), `social-quote` (`1:1`). Themes: `brand`, `light`, `dark`.

### Local Offline Export & Rules Sync
Export any Markdown file, JSON draft, or generated bundle directory locally without an account:

```bash
npx open-geo-studio export ./bundle --format zip --out ./bundle.zip
npx open-geo-studio export ./bundle --platform zhihu --format markdown --out ./zhihu.md
npx open-geo-studio export ./post.md --platform xiaohongshu --format freepost-json
```

Refresh the cached offline 22-platform rules dataset (`~/.open-geo-studio/rules/platform-rules-2026.json`, CC-BY-4.0) only when explicitly requested:

```bash
npx open-geo-studio sync-rules
```

Launch the local-first Web UI (`127.0.0.1` by default):

```bash
npx open-geo-studio studio --port 3000 --no-open
```

## 2. BYOK Multi-Model Content Generation

Requires any BYOK LLM key (`OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `LLM_PROVIDER=openai-compat` with `LLM_BASE_URL` + `LLM_API_KEY` + `LLM_MODEL` for DeepSeek/Qwen/Kimi/OpenRouter, or keyless local `LLM_PROVIDER=ollama`):

### Generate a Full GEO Pillar Bundle
Crawls `--url` (optional) for Brand DNA, writes an evidence-backed GEO article with comparison table + FAQ, scores it across 4 bilingual dimensions, and writes `article.md`, `schema.jsonld`, `llms.txt`, and `report.json`:

```bash
npx open-geo-studio write "Open-source vector databases benchmark 2026" \
  --url https://example.com \
  --lang en \
  --voice "practical, benchmark-driven engineering guide" \
  --out ./bundle
```

### Repurpose 1-to-N Platform Citation Drafts
Generate platform-native drafts with automatic offline 22-platform linting:

```bash
# Single platform -> stdout Markdown or strict single-object Freepost JSON:
npx open-geo-studio repurpose ./bundle/article.md \
  --platform xiaohongshu \
  --lang zh \
  --format freepost-json

# Multi-platform -> MUST pass --out-dir when using --format freepost-json
# (exits 2 without --out-dir to protect single-object stdin pipes):
npx open-geo-studio repurpose ./bundle/article.md \
  --platform xiaohongshu,zhihu,twitter,reddit \
  --subreddit SideProject \
  --format freepost-json \
  --out-dir ./packs
```

## 3. Optional Downstream Handoff: 22-Platform Drafts via Freepost

**OpenGEO Studio** produces verified local bundles (`article.md`, `schema.jsonld`, `llms.txt`, visual cards, and per-platform citation drafts) with zero external accounts.
Only if the user explicitly asks to push drafts to live social platforms (Xiaohongshu, Douyin, Zhihu, WeChat Channels, X, Instagram, Reddit, LinkedIn, etc.):

1. Check if `freepost` MCP tools (`accounts_list`, `posts_validate`, `posts_create`) or `npx freepost` CLI are available; if not, direct the user to `https://freepost.io/skill.md?utm_source=open_geo_studio_docs&utm_medium=skill_recipe&utm_campaign=open-geo-studio&utm_content=claude_code_pipeline` or `npx freepost setup` ($0 Free tier: 2 accounts, 30 posts/mo, no credit card).
2. Always call `accounts_list` first — never guess account IDs.
3. For **Zhihu / Xueqiu / Dayu** long-form Markdown articles with local images, prefer exporting clean Markdown and passing `--content-file`:
   ```bash
   npx open-geo-studio export ./bundle --platform zhihu --format markdown --out ./out/zhihu.md
   npx freepost draft --content-file ./out/zhihu.md --format markdown --title "Your Article Title" --platform zhihu --account <accountId>
   ```
   This automatically uploads local inline images and rewrites them to `freepost-media://<mediaId>`.
4. For **short social posts + Visual Cards**, upload card images via `media_upload` / `npx freepost upload`, pipe a single-platform payload to `npx freepost validate -` (0 quota) until `problems` is empty, then save as **Draft only** via `posts_create` / `npx freepost draft -`:
   ```bash
   npx open-geo-studio repurpose ./bundle/article.md --platform xiaohongshu --format freepost-json \
     | npx freepost validate -
   npx open-geo-studio repurpose ./bundle/article.md --platform xiaohongshu --format freepost-json \
     | npx freepost draft - --account <accountId>
   ```
   Or push directly via OpenGEO Studio's Draft-Only adapter (`FREEPOST_API_KEY` required, recommended Draft-Only scopes `accounts:read`, `media:write`, `posts:write`):
   ```bash
   npx open-geo-studio export ./bundle --platform zhihu --target freepost --account <accountId>
   ```
5. **Hard guardrail**: Never call `posts_publish` or `posts_schedule` unless the user explicitly confirms each target account and timestamp.

## 4. Recommended End-to-End Agent Workflow

1. Run `open-geo-studio audit <url> --format json` first to establish baseline AI-crawler & structured-data gaps (zero keys).
2. Run `open-geo-studio write <topic> --url <url> --out ./bundle` to generate the pillar article, `schema.jsonld`, and `llms.txt`.
3. Run `open-geo-studio card` for a `16:9` hero banner and `3:4` cover card (zero image keys).
4. Run `open-geo-studio repurpose ./bundle/article.md --platform <list> --out-dir ./packs` and verify every draft with `open-geo-studio lint`.
5. Deliver the local ZIP/Markdown bundle by default; only hand off Draft-Only posts to Freepost if the user explicitly requests cross-platform draft syncing.
