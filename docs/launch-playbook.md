# OpenGEO Studio — Maintainer Launch & Ecosystem Playbook

> Internal maintainer reference for launching **`OpenGEO Studio`** (`Youhai020616/open-geo-studio`), synchronizing ecosystem crosslinks across sibling repositories, recording the 45-second hero demo, executing the Day 0–14 launch cadence, and aligning `freepost.io` copy before release.

---

## 1. GitHub Repository Metadata

- **Repository**: `Youhai020616/open-geo-studio` (clean public repo, commit email set to GitHub noreply)
- **License**: `MIT`
- **Homepage URL**: `https://youhai020616.github.io/open-geo-studio` (static read-only demo / docs once published; fall back to `https://github.com/Youhai020616/open-geo-studio#readme` — avoid pointing GitHub Homepage directly at a commercial sign-up page)
- **Repository Description** (194 chars, front-loaded search keywords):
  ```text
  Local-first GEO (Generative Engine Optimization) & AI SEO content studio: zero-key URL audit, citation-ready articles + JSON-LD/llms.txt, brand cards & 22-platform packs (Web UI + CLI + Agent Skill).
  ```
- **Exact 14 GitHub Topics** (lowercase hyphenated; add `mcp-server` as topic #15 only when `v0.2.0` ships the standalone MCP Server):
  1. `generative-engine-optimization`
  2. `geo`
  3. `aeo`
  4. `ai-seo`
  5. `seo`
  6. `llms-txt`
  7. `agent-skills`
  8. `claude-code`
  9. `content-repurposing`
  10. `ai-content-generator`
  11. `marketing-automation`
  12. `local-first`
  13. `self-hosted`
  14. `open-source`
- **Social Preview Banner (`1280×640`, Settings → Social Preview)**:
  - High-contrast dark slate backdrop; left side displays **OpenGEO Studio** + subtitle `1 URL → GEO Article + JSON-LD/llms.txt + Brand Cards + 22-Platform Pack`; right side shows 3 crisp artifact thumbnails (6-bot GEO audit score card + `3:4` visual cover card + 22-platform green linter bar); footer badge: `MIT · Local-First · Web UI + CLI + Agent Skill`.
- **Naming Discipline**: Always write the full brand name **`OpenGEO Studio`** (`open-geo-studio`) across titles, READMEs, Show HN, Reddit, and skill directories—never shorten to `OpenGEO` or `GEO Studio`.

---

## 2. Ready-to-Paste Ecosystem Crosslink Tables

> Includes two sibling-repo fixes discovered during audit:
> 1. Updates broken `Youhai020616/stealth-cli` link to `Youhai020616/stealth-browser`.
> 2. Updates `freepost-agent` tool count from `24` to **`13 core Free / 29 Pro tools`**.

### A. Chinese Version — Paste into `Youhai020616/douyin` and `Youhai020616/xiaohongshu`

```markdown
## 🔗 开源内容与运营生态

从**热点采集 → GEO 内容与视觉生产 → 22 平台安全矩阵发布**的完整开源工具链：

| 环节 | 项目 | 说明 |
| :--- | :--- | :--- |
| **内容生产** | **[OpenGEO Studio](https://github.com/Youhai020616/open-geo-studio)** ⭐ | 本地优先 GEO / AI SEO 内容引擎：零 Key 体检、权威长文 + `JSON-LD`/`llms.txt`、品牌视觉卡与 22 平台引源包（Web + CLI + Skill） |
| **热点采集** | [dy-cli](https://github.com/Youhai020616/douyin) | 抖音 CLI — 搜索、无水印下载、热榜、直播录制与创作者数据 |
| **热点采集** | [redbook-cli](https://github.com/Youhai020616/xiaohongshu) | 小红书 CLI（MCP + CDP 双引擎）— 搜索、阅读、发布与数据分析 |
| **社媒工具** | [stealth-x](https://github.com/Youhai020616/stealth-x) | 基于 Camoufox 的 X/Twitter 反检测 CLI |
| **底层设施** | [stealth-browser](https://github.com/Youhai020616/stealth-browser) | Camoufox 反检测浏览器、SDK 与独立 MCP Server |
| **Agent 记忆** | [AgentMind](https://github.com/Youhai020616/Agentmind) | AI Agent 自学习记忆系统 |
| **下游发布** | [freepost-agent](https://github.com/Youhai020616/freepost-agent) | Freepost 官方 CLI、MCP Server（Free 13 核心 / Pro 29 工具）与 Agent Skill |
| **托管工作台** | [Freepost](https://freepost.io/zh/?utm_source=github&utm_medium=ecosystem_table&utm_campaign=open-geo-studio) | 22 个中英文平台 AI 社媒矩阵工作台（`$0` 免费版永久 2 账号 / 30 条月额 / 不限次 API/MCP/CLI，桌面端 + 云端隔离浏览器） |
```

### B. English Version — Paste into `Youhai020616/stealth-x` and `Youhai020616/freepost-agent`

```markdown
## 🔗 Open-Source Content & Distribution Ecosystem

End-to-end toolchain from **topic research → GEO content & visuals → 22-platform publishing**:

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
```

---

## 3. 45-Second Hero Demo GIF Storyboard (`docs/media/open-geo-studio-demo-45s.webp`)

- **Capture Spec**: `1280×720` (16:9), `18–20 fps`, crisp light Web Studio UI + dark terminal split; export master `.mp4` for X/YouTube/GitHub release notes and compress looping `.webp` (`<= 6 MB`) for README hero once recorded.
- **Demo Subject**: Use a synthetic developer product (`LumenDB — Local-first Vector DB`) so zero real customer data or credentials appear on screen.

| Segment | Duration | On-Screen Action | Overlay Caption | Conversion Hook |
| :---: | :---: | :--- | :--- | :--- |
| **00–05s** | 5s | Terminal runs `npx open-geo-studio audit https://lumendb.dev` → 3s colorized 0–100 score table (`GPTBot ✓ / ClaudeBot ✓ / Bytespider ✓ / llms.txt ✗ / FAQ JSON-LD ✗`). | `1. Zero-Key 6-Bot GEO Audit in 3s` | Instant utility before pasting any key |
| **05–13s** | 8s | Switch to Local Web Studio (`GEO Writer`) → click **Extract Brand DNA** (auto-fills positioning, USPs, brand colors) → click **Generate GEO Pillar**. | `2. Local Studio · BYOK Any LLM` | Zero cloud setup; automatic brand context |
| **13–23s** | 10s | Sped-up SSE streaming of structured GEO article (direct-answer intro + Markdown comparison table + FAQ); live 4-dimension bilingual GEO score (`88/100`); click `JSON-LD` & `llms.txt` tabs. | `3. Citation-Ready Article + JSON-LD + llms.txt` | Purpose-built for AI search citations |
| **23–32s** | 9s | Switch to `Visual Cards` + Step 3 Citation Pack: render `16:9` hero banner & `3:4` Xiaohongshu cover card with shared Brand DNA; show Zhihu / XHS / X / Reddit drafts passing offline 22-platform linter (`Title 17/20 ✓`, `X 241/280 ✓`). | `4. Satori Brand Cards + Offline 22-Platform Linter` | Visual punch + real platform rule depth |
| **32–40s** | 8s | Hover **Download ZIP** to show complete local bundle (`article.md`, `schema.jsonld`, `llms.txt`, `assets/`), then click **Push Draft to Freepost (Draft-only)** → `Validated (0 quota) ✓ · Saved as Draft`. | `5. Export Local ZIP — or Push Drafts to 22 Platforms` | Respects OSS purity while proving smooth handoff |
| **40–45s** | 5s | End card: **OpenGEO Studio** + 3 commands (`npx open-geo-studio audit`, `npx open-geo-studio studio`, `npx skills add Youhai020616/open-geo-studio`) + `MIT · Local-First`. | `Star OpenGEO Studio on GitHub ⭐` | Direct call-to-action |

---

## 4. Day 0–14 Launch Checklist

### Phase P0 — Pre-Launch Hygiene & Day 0–1 Spike
- [ ] **Day -1 · Sync `freepost.io` copy** (complete all 5 items in Section 5 below before sending developer traffic).
- [ ] **Day 0 · Clean Release & Cold-Start Verification**:
  - Verify `npm run ci` green, publish `open-geo-studio@0.1.0` to npm, tag GitHub `v0.1.0` Release.
  - Smoke-test on a clean machine: `npx open-geo-studio audit`, `npx open-geo-studio studio`, `npx skills add Youhai020616/open-geo-studio`, and `docker compose up -d`.
  - Upload `1280×640` Social Preview banner and record/embed `docs/media/open-geo-studio-demo-45s.webp` in `README.md` and `README.zh-CN.md`.
- [ ] **Day 0 · Ship Ecosystem Crosslinks**: Update bottom Ecosystem tables in `douyin`, `xiaohongshu`, `stealth-x`, and `freepost-agent`.
- [ ] **Day 1 (UTC 13:00 / 9:00 AM ET) · Show HN**:
  - Suggested title: `Show HN: OpenGEO Studio – Local-first GEO/AI SEO studio (zero-key audit, JSON-LD, brand cards, 22-platform linter)`
  - Keep the opening post 100% focused on local-first OSS architecture (`node:sqlite`, TOCTOU-safe SSRF guard, Satori cards, BYOK, why on-page + off-page citations matter). Mention the optional Draft-Only Freepost adapter only organically in replies with clear maker disclosure.
- [ ] **Day 1 · X (Twitter) English Launch Thread**:
  - Tweet 1: 45s native MP4 video + 3 bullet hooks + GitHub link.
  - Tweet 2: Architecture diagram + `npx open-geo-studio audit` screenshot.
  - Tweet 3: Unix pipe demo (`npx open-geo-studio repurpose ... --format freepost-json | npx freepost draft -`).

### Phase P1 — Targeted Communities & Directories (Day 2–7)
- [ ] **Day 2 · Staggered Reddit Launches (1 angle per community)**:
  - `r/selfhosted`: zero cloud deps, Docker Compose, built-in `node:sqlite`, 100% offline Ollama mode.
  - `r/ClaudeAI` & `r/codex`: `npx skills add Youhai020616/open-geo-studio` agent workflow + Unix pipe handoff.
  - `r/SEO` & `r/SideProject`: real case-study teardown auditing a site's AI crawler readiness, `llms.txt`, JSON-LD, and off-page citation pack.
- [ ] **Day 2–3 · Chinese Developer & Indie Maker Communities**:
  - **Linux.do**, **V2EX (`/go/create`)**, **Juejin (掘金)**, **Jike (即刻)**, **Sspai (少数派)**: emphasize MIT local-first GEO for DeepSeek / Doubao / Kimi / Perplexity, built-in DeepSeek / Qwen / Kimi / Ollama support (no proxy required), 3:4 Xiaohongshu Satori cover cards, and offline 22-platform linting.
- [ ] **Day 4–7 · Awesome Lists & Agent Skill Directories**:
  - Agent Skill registries: `skills.sh`, `VoltAgent/awesome-agent-skills`, `ComposioHQ/awesome-agent-skills`, `heilcheng/awesome-agent-skills`.
  - GEO / SEO curated lists: `cloudapp-dev/awesome-open-geo`, `RankSpotAI/awesome-seo-agent-skills`, `zhuyansen/awesome-claude-seo-skills`, `tentenco/awesome-geo`, `amplifying-ai/awesome-generative-engine-optimization`, `sasateguh/awesome-ai-search-visibility`, `i365dev/awesome-seo`, `awesome-social-media-skills`.
  - *(Defer Glama / Smithery / LobeHub / Official MCP Registry submissions until `v0.2.0` ships the standalone MCP Server.)*

### Phase P2 — Dogfooding Flywheel & Second Wave (Day 8–14)
- [ ] **Day 8–9 · Product Hunt Launch**: Position as *"Open-Source Local-First GEO Studio"* (MIT + zero-key instant audit); pin Maker Story explaining the clean OpenGEO Studio → Freepost boundary.
- [ ] **Day 10–11 · 3-Minute Bilingual Walkthrough Video** (YouTube EN + Bilibili / Xiaohongshu ZH): end-to-end Claude Code + **OpenGEO Studio** + `freepost-agent` workflow from 1 URL to validated Draft-Only multi-platform queue.
- [ ] **Day 12–14 · Dogfooding Case Study & Bidirectional Loop**: Generate a bilingual tutorial (*Open-Source GEO to 22-Platform Citation Pipeline with OpenGEO Studio & Freepost*) using **OpenGEO Studio** itself, publish on `freepost.io/blog`, distribute drafts to Zhihu / Xiaohongshu / X / Reddit / LinkedIn via Freepost, and add an **OpenGEO Studio** OSS footer link on `freepost.io/tools`.

---

## 5. Pre-Launch `freepost.io` Website Copy Sync Reminders (5 Items)

Fix these 5 copy/spec mismatches on `freepost.io` before driving GitHub traffic so developers auditing both docs see 100% consistent numbers:

1. **Tool count on `/`, `/developers`, and `/mcp`**: Update legacy `24 tools` references to **`29 tools`** (noting Free/Starter include 13 core tools + `accounts_warmupGet`, and Pro+ unlocks all 29 tools, matching `ai-info.md`, `skill.md`, and `/developers/mcp`).
2. **Free-tier API/MCP quota copy on `/`, `/developers`, and `/mcp`**: Replace outdated `20 external publishes per UTC month` / default `402 EXTERNAL_PUBLISH_LIMIT_REACHED` text to match `/pricing`, `ai-info.md`, and `skill.md` (**unlimited API/MCP/CLI & Agent Skill sharing the 30 posts/mo workspace quota**; `402` only applies to custom-quota deployments).
3. **Homepage `/` pricing card vs `/pricing`**: Reconcile two discrepancies — (a) Free tier AI image quota (`5 Standard 1K AI images/mo` on `/` vs `Not included` on `/pricing`), and (b) Cloud static residential IP seat billing (included seats for Pro/Team on `/` vs `$5/account/mo` standalone add-on across all plans on `/pricing`).
4. **OpenAPI spec (`https://freepost.io/api/v1/openapi.json`)**: Document the live **`GET /api/v1/me`** endpoint (`{ data: { plan, scopes } }`) already called by both `freepost-agent doctor` and `OpenGEO Studio`'s `FreepostAdapter.testConnection()`.
5. **API docs (`https://freepost.io/developers/api`)**: Highlight a native Markdown long-form example (`contentFormat: "markdown"` with `![alt](freepost-media://<mediaId>)`) for Zhihu, Xueqiu, and Dayu so **OpenGEO Studio** developers immediately see how rich GEO articles transfer cleanly.
