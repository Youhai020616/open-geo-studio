# Agent Workflow Recipes: OpenGEO Studio + Freepost (`freepost-agent`)

> **Local-first by default · Draft-Only by design.**  
> **OpenGEO Studio** generates audited GEO articles, `schema.jsonld`, `llms.txt`, deterministic Satori visual cards, and offline-linted 22-platform drafts completely locally with zero external accounts. When you also want to move review-ready drafts into 22 Chinese & global social platforms, pair **OpenGEO Studio** with [`freepost-agent`](https://freepost.io/skill.md?utm_source=open_geo_studio_docs&utm_medium=skill_recipe&utm_campaign=open-geo-studio&utm_content=claude_code_pipeline) (Free tier: $0, 2 accounts, 30 posts/mo, unlimited API/MCP/CLI, no credit card).

---

## Setup (Claude Code / Codex / Cursor / OpenClaw)

Install both skills once:

```bash
# 1. OpenGEO Studio skill (GEO audit, pillar writing, visual cards, offline 22-platform linter)
npx skills add Youhai020616/open-geo-studio

# 2. Optional: Freepost Draft-Only publisher CLI / MCP ($0 Free tier)
npx freepost setup
# Recommended Draft-Only API key scopes: accounts:read, media:write, posts:write
```

---

## Recipe 1: End-to-End GEO Creation → 22-Platform Draft-Only Pipeline

### Channel A — Short Social Posts (Single-Object Stdin Pipe)

`npx freepost validate -` and `npx freepost draft -` read **one JSON object** from stdin. For single-platform piping, emit strict Freepost JSON directly to `stdout`:

```bash
# Step 1: Zero-key GEO audit (optional CI gate)
npx open-geo-studio audit https://example.com --min-score 70

# Step 2: Generate full GEO pillar bundle (article.md, schema.jsonld, llms.txt, report.json)
npx open-geo-studio write "How to optimize docs for AI search in 2026" \
  --url https://example.com \
  --lang zh \
  --out ./bundle

# Step 3: Render a zero-key 3:4 Xiaohongshu cover card via Satori
npx open-geo-studio card \
  --headline "2026 GEO 实战清单" \
  --subline "6 大 AI 爬虫体检 · JSON-LD · llms.txt" \
  --badge "实测指南" \
  --brand-name "OpenGEO Studio" \
  --ratio 3:4 \
  --template xhs-cover \
  --out ./bundle/xhs-cover.png

# Step 4: Upload cover image & pipe validated Draft-Only post to Freepost
MEDIA_ID=$(npx freepost upload ./bundle/xhs-cover.png --json | jq -r '.data.id')

npx open-geo-studio repurpose ./bundle/article.md \
  --platform xiaohongshu \
  --lang zh \
  --media "$MEDIA_ID" \
  --format freepost-json \
  | npx freepost validate -

npx open-geo-studio repurpose ./bundle/article.md \
  --platform xiaohongshu \
  --lang zh \
  --media "$MEDIA_ID" \
  --format freepost-json \
  | npx freepost draft - --account acc_xhs_01
```

#### Multi-Platform Batch Pipe Guardrail (`--out-dir`)

When targeting multiple platforms with `--format freepost-json`, **OpenGEO Studio** requires `--out-dir` so a JSON array never breaks `npx freepost draft -`:

```bash
npx open-geo-studio repurpose ./bundle/article.md \
  --platform xiaohongshu,twitter,reddit \
  --subreddit SideProject \
  --format freepost-json \
  --out-dir ./packs

# Validate (0 quota) and save each platform as Draft-Only:
cat ./packs/xiaohongshu.json | npx freepost validate -
cat ./packs/xiaohongshu.json | npx freepost draft - --account acc_xhs_01
cat ./packs/twitter.json     | npx freepost draft - --account acc_x_01
cat ./packs/reddit.json      | npx freepost draft - --account acc_reddit_01
```

---

### Channel B — Long-Form Native Markdown with Local Images (Zhihu / Xueqiu / Dayu)

Zhihu (`zhihu`), Xueqiu (`xueqiu`), and Dayu (`dayu`) support rich Markdown (`contentFormat: "markdown"`) with inline images rewritten to `freepost-media://<mediaId>`:

```bash
# Option 1: Export clean Markdown and hand off to freepost-agent (auto-uploads inline images)
npx open-geo-studio export ./bundle --platform zhihu --format markdown --out ./out/zhihu.md
npx freepost draft \
  --content-file ./out/zhihu.md \
  --format markdown \
  --title "2026 GEO 实战：让你的技术文档被 AI 搜索引擎稳定引用" \
  --platform zhihu \
  --account acc_zhihu_01

# Option 2: Direct Draft-Only handoff via OpenGEO Studio's built-in FreepostAdapter
FREEPOST_API_KEY="fp_..." npx open-geo-studio export ./bundle \
  --platform zhihu \
  --target freepost \
  --account acc_zhihu_01
```

---

### Copy-Paste Agent Prompt (Recipe 1 — English)

> Use the **OpenGEO Studio** skill to run a zero-key GEO audit on `https://example.com`, extract its Brand DNA, and generate a structured GEO pillar article (with comparison table, FAQ, `schema.jsonld`, and `llms.txt`) into `./bundle`. Render a `3:4` visual cover card with `open-geo-studio card`, then repurpose the article into native drafts for Zhihu, Xiaohongshu, X, and Reddit (all passing `open-geo-studio lint` with 0 errors). Finally, use the connected Freepost MCP or `npx freepost` (`https://freepost.io/skill.md`): call `accounts_list` first, upload the cover image, run `posts_validate` (0 quota) until there are zero problems, and save every item as **Draft-Only** in Freepost for my manual review. Never publish or schedule automatically.

### 一键复制 Agent 指令（配方 1 — 中文）

> 先用 **OpenGEO Studio** Skill 对 `https://example.com` 做零 Key GEO 体检并提取 Brand DNA，围绕高意图选题生成 1 篇带对比表和 FAQ 的 GEO 长文（含 `schema.jsonld` 和 `llms.txt`）输出到 `./bundle`，再用 `open-geo-studio card` 生成 1 张 `3:4` 封面卡并拆条为知乎长文、小红书图文笔记、X 单帖和 Reddit 讨论帖（全部通过 `open-geo-studio lint` 离线 22 平台校验且 0 错误）。最后读取 `https://freepost.io/skill.md`（或调用已连接的 Freepost MCP / `npx freepost`），先调 `accounts_list` 查询已连账号，上传封面图，逐条执行 `posts_validate`（0 额度）直到 0 错误，全部以 **草稿（Draft-Only）** 存入 Freepost 等我人工审核，切勿自动发布或排期。

---

## Recipe 2: Pro+ Analytics & Comments Feedback Flywheel

Close the loop between social engagement signals and next week's AI-search pillar content. When you have Freepost Pro+ MCP tools enabled (`analytics_performance`, `comments_list`, `comments_draftReply`), feed real audience questions back into **OpenGEO Studio**:

### Workflow Steps

1. **Pull engagement & real reader questions** via Freepost MCP:
   - `analytics_performance` — rank top-performing posts from the past 7 days across Xiaohongshu, Zhihu, and X.
   - `comments_list` — extract recurring user objections, comparison requests, and product questions.
   - `comments_draftReply` — prepare review-ready draft replies for high-intent inquiries (Draft-Only).
2. **Turn real questions into high-citation GEO pillar articles** via **OpenGEO Studio**:
   - `open-geo-studio write "<top question cluster>" --url https://example.com --out ./next-week/article-1`
   - `open-geo-studio card --headline "<key takeaway>" --ratio 3:4 --out ./next-week/cover-1.png`
   - `open-geo-studio repurpose ./next-week/article-1/article.md --platform xiaohongshu,zhihu,twitter --format freepost-json --out-dir ./next-week/packs`
3. **Validate & save next week's drafts** in Freepost (`posts_validate` → `posts_create` Draft-Only) for human approval.

### Copy-Paste Agent Prompt (Recipe 2 — English)

> Call Freepost MCP `analytics_performance` and `comments_list` for the last 7 days across my Xiaohongshu, Zhihu, and X accounts. Summarize the highest-engagement topics and recurring audience questions, and generate review-ready draft replies via `comments_draftReply` for any high-intent product questions. Then feed those real questions into **OpenGEO Studio** (`open-geo-studio write`, `card`, `repurpose`, and `lint`) to produce 2 evidence-backed GEO pillar articles (with `schema.jsonld` and `llms.txt`) plus validated citation packs, and save the cross-platform drafts in Freepost as **Draft-Only** for review.

### 一键复制 Agent 指令（配方 2 — 中文）

> 先调用 Freepost MCP 的 `analytics_performance` 和 `comments_list`，总结我过去 7 天小红书、知乎和 X 互动最高的话题以及评论区高频提问（顺手为高意向询盘调用 `comments_draftReply` 生成待审回复草稿）；然后把这些真实用户问题喂给 **OpenGEO Studio**（`write` + `card` + `repurpose` + `lint`），规划并生成下周的 2 篇高引用 GEO 长文（含 `schema.jsonld` 与 `llms.txt`）与配套社媒引源草稿包，最后经 `posts_validate` 预检后以 **草稿（Draft-Only）** 存入 Freepost 等我人工审核。

---

## Troubleshooting & Guardrails

- **Missing `FREEPOST_API_KEY`?** Local exports (`open-geo-studio export --format zip`, `--format markdown`, `--format freepost-json`) always work 100% offline without any Freepost account.
- **Keep rules fresh offline**: Run `npx open-geo-studio sync-rules` anytime to refresh `~/.open-geo-studio/rules/platform-rules-2026.json` from the CC-BY-4.0 dataset (`https://freepost.io/research/platform-rules-2026.json`).
- **Minimum privilege**: Create a Draft-Only Freepost key with only `accounts:read`, `media:write`, and `posts:write` — **OpenGEO Studio** never calls `/publish` or `/schedule`.
