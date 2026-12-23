---
name: open-geo-studio
description: Run OpenGEO Studio CLI workflows answering all 4 Founder GEO Questions — zero-API-key 6-bot URL audit, 8-category verifiable fact audit + anti-hallucination ai-info.md, competitor diff, BYOK live AI citation probe, evidence-driven P0/P1/P2 action plans, GEO pillar article generation (article.md, schema.jsonld, llms.txt), deterministic Satori visual cards, offline 22-platform linting & 1-to-N repurposing, longitudinal ROI/citation impact tracking + 1-page Executive Briefs, and optional Draft-Only handoff to Freepost.
---

# OpenGEO Studio Agent Skill

Use **OpenGEO Studio** (`npx open-geo-studio` / `geo-studio`) to run the complete local-first GEO (Generative Engine Optimization) loop answering the **4 Founder GEO Questions**:

1. **Why did AI recommend competitors?** (`compare` zero-key diff + `probe` live BYOK AI citation probe)
2. **What verifiable product facts are missing?** (`facts` 8-category audit + anti-hallucination `/ai-info.md`)
3. **What content should we modify/create & where should we publish?** (`plan` → `write` → `card` → `repurpose` + offline 22-platform `lint` → local `export` or optional Freepost Draft-Only)
4. **What real commercial value was generated?** (`impact` Before/After citation snapshots, GA4/UTM attribution, Measured Actuals vs Estimated Pipeline, optional Freepost Views & Buying Leads, and 1-page Executive Brief)

All structured outputs go to `stdout`; progress logs, warnings, and hints go to `stderr`.
Exit codes: `0` = success, `1` = audit/lint threshold or execution failure, `2` = invalid arguments or missing config.
Zero-key commands (`audit`, `facts`, `compare`, `plan`, `lint`, `card`, `export --format zip|markdown|freepost-json`) never load SQLite or emit `ExperimentalWarning: SQLite`.

## 1. Zero-API-Key Commands (Work Immediately Without Keys)

### Q2: 8-Category Verifiable Fact Audit & Anti-Hallucination `ai-info.md`
Scan the target site (plus up to 4 high-signal same-origin subpages like `/pricing`, `/docs`, `/faq`, `/ai-info.md`) across 8 verifiable fact categories and emit a strictly anti-hallucination `ai-info.md` template using `[VERIFY_AND_FILL]` placeholders for any missing facts:

```bash
npx open-geo-studio facts https://example.com --brand "Acme Cloud"
npx open-geo-studio facts https://example.com --format json
# Output anti-hallucination ai-info.md directly or write it to disk:
npx open-geo-studio facts https://example.com --format md
npx open-geo-studio facts https://example.com --out-ai-info ./public/ai-info.md
# Root page only (skip subpage crawl):
npx open-geo-studio facts https://example.com --no-subpages --format json
```

### Q1 (Zero-Key): Side-by-Side Competitor GEO & Fact Diff
Compare your site against 1–3 competitors across GEO Score, Fact Score, 6-Bot access, `llms.txt`, `JSON-LD`, comparison tables, FAQ structure, and all 8 verifiable fact categories to see concretely why competitors currently win:

```bash
npx open-geo-studio compare https://example.com \
  --competitors https://rival-a.io,https://rival-b.io \
  --brand "Acme Cloud"
npx open-geo-studio compare https://example.com \
  --competitors https://rival-a.io \
  --format json
```

### Q3 (Zero-Key): Evidence-Driven GEO Action Plan
Turn fact audit + optional competitor diff evidence directly into prioritized `P0`/`P1`/`P2` tasks across **Modify Site**, **Create Content**, and **Off-Site Channels** with zero LLM keys:

```bash
npx open-geo-studio plan https://example.com --brand "Acme Cloud"
npx open-geo-studio plan https://example.com \
  --brand "Acme Cloud" \
  --competitors https://rival-a.io \
  --lang en \
  --format md
npx open-geo-studio plan https://example.com --brand "Acme Cloud" --format json
```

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

### Local Offline Export, Rules Sync & Web Studio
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

Launch the local-first Web UI (`127.0.0.1` by default — 5-node GEO Loop: `GEO Intelligence`, `GEO Writer`, `Visual Cards`, `ROI & Impact`, `Library`):

```bash
npx open-geo-studio studio --port 3000 --no-open
```

## 2. BYOK Multi-Model Diagnostics & Content Generation

Requires any BYOK LLM key (`OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `LLM_PROVIDER=openai-compat` with `LLM_BASE_URL` + `LLM_API_KEY` + `LLM_MODEL` for DeepSeek/Qwen/Kimi/OpenRouter, or keyless local `LLM_PROVIDER=ollama`):

### Q1 (BYOK): Live AI Citation Probe
Run unbiased buying-intent queries to measure brand Share of Voice, Top Cited Domains (Reddit, Zhihu, Xiaohongshu, official docs, review sites), honest `web_search` vs `knowledge_only` mode, and per-query `"Why competitor was recommended"`:

```bash
npx open-geo-studio probe \
  --brand "Acme Cloud" \
  --domain acme.dev \
  --competitors "RivalA=rivala.io,RivalB=rivalb.io" \
  --queries "best open source geo tools,top ai seo audit platforms 2026" \
  --lang en

# Persist directly as a campaign snapshot in local SQLite:
npx open-geo-studio probe \
  --brand "Acme Cloud" \
  --domain acme.dev \
  --competitors "RivalA,RivalB" \
  --queries "best open source geo tools" \
  --campaign <campaignId> \
  --label "Baseline" \
  --format json
```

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

## 3. Q4: Longitudinal Citation Lift, Commercial ROI & Executive Briefs (`impact`)

Store GEO campaigns locally in `node:sqlite`, capture Before/After AI citation snapshots, log real GA4/UTM conversion metrics (strictly separating **Measured Actuals** from **Estimated Pipeline**), optionally sync Freepost views & AI buying-lead comments, and generate a 1-page 4-Question Executive Brief:

```bash
# 1. Create a campaign (also prints ready-to-use UTM attribution links)
npx open-geo-studio impact campaign create \
  --name "Q1 GEO Launch" \
  --brand "Acme Cloud" \
  --url https://acme.dev \
  --competitors "RivalA=rivala.io,RivalB" \
  --queries "best open source geo tools,ai search audit checklist" \
  --lang en \
  --acv 2400

npx open-geo-studio impact campaign list --json

# 2. Capture Before & After citation snapshots (BYOK) and diff them
npx open-geo-studio impact snapshot --campaign <id> --label "Baseline"
# ... deploy /ai-info.md, publish pillar & off-site citations ...
npx open-geo-studio impact snapshot --campaign <id> --label "Day 14"
npx open-geo-studio impact diff --campaign <id>

# 3. Log measured commercial metrics (strict Actuals vs Estimated Pipeline)
npx open-geo-studio impact log \
  --campaign <id> \
  --start 2026-12-01 \
  --end 2026-12-14 \
  --ai-visits 140 \
  --social-visits 95 \
  --signups 18 \
  --paid 3 \
  --revenue 7200 \
  --cost 1200 \
  --acv 2400 \
  --lead-rate 0.1

# 4. Optional: explicitly pull Freepost views & AI-tagged buying lead comments
npx open-geo-studio impact freepost --campaign <id> --period 30d

# 5. Generate 1-page 4-Question Founder Executive Brief (EN or ZH)
npx open-geo-studio impact brief --campaign <id> --lang en --out ./executive-brief.md
```

## 4. Optional Downstream Handoff: 22-Platform Drafts via Freepost

**OpenGEO Studio** produces verified local bundles (`article.md`, `schema.jsonld`, `llms.txt`, `ai-info.md`, visual cards, executive briefs, and per-platform citation drafts) with zero external accounts.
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

## 5. Recommended End-to-End Agent Workflow (4 Founder GEO Questions)

1. **Diagnose Q2 (Zero Keys)**: Run `open-geo-studio facts <url> --out-ai-info ./ai-info.md` and `open-geo-studio audit <url> --format json` to identify missing verifiable product facts and 6-bot/schema gaps.
2. **Diagnose Q1**: Run `open-geo-studio compare <url> --competitors <u1,u2>` (zero keys) and `open-geo-studio probe` (BYOK) to quantify why AI recommends competitors and which domains get cited.
3. **Plan & Execute Q3**: Run `open-geo-studio plan <url> --brand <name> --competitors <u1,u2> --format md`, then generate the highest-priority pillar bundle via `open-geo-studio write`, render `16:9`/`3:4` visual cards via `open-geo-studio card`, and produce lint-verified off-site drafts via `open-geo-studio repurpose` + `open-geo-studio lint`. Deliver the local ZIP/Markdown bundle by default; only hand off Draft-Only posts to Freepost if explicitly requested.
4. **Measure Q4**: Create an `impact` campaign, record Baseline & Follow-up `impact snapshot` runs, verify lift with `impact diff`, log GA4/UTM conversion actuals via `impact log` (plus optional `impact freepost` if connected), and export the 1-page Founder Brief via `open-geo-studio impact brief --out ./executive-brief.md`.
