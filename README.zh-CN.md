<div align="center">
  <h1>OpenGEO Studio</h1>
  <p><strong>开源、本地优先的 GEO 诊断、内容生产与 ROI 归因工作台 — 诊断 AI 为何推荐竞品、查清缺失的可验证产品事实、生成证据驱动的行动计划与 22 平台引源包，并量化前后引用率提升与真实商业价值。</strong></p>
  <p>面向 AI 搜索与社媒搜索引用的全链路闭环：<strong>ChatGPT · Perplexity · Google AI Overviews · Claude · Gemini · DeepSeek · 豆包 · Kimi · 通义千问</strong></p>

  <p>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22c55e?style=flat-square" alt="MIT License" /></a>
    <a href="https://github.com/Youhai020616/open-geo-studio/actions/workflows/ci.yml"><img src="https://github.com/Youhai020616/open-geo-studio/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D22.13-339933?style=flat-square" alt="Node >=22.13" />
    <a href="./skills/SKILL.md"><img src="https://img.shields.io/badge/Agent_Skills-SKILL.md-6366f1?style=flat-square" alt="Agent Skills" /></a>
    <img src="https://img.shields.io/badge/Local--First-SQLite_%2B_BYOK-0f172a?style=flat-square" alt="Local-First SQLite + BYOK" />
  </p>

  <p>
    <a href="#直击创始人最关心的-4-个-geo-核心问题">4 大核心问题</a> ·
    <a href="#30-秒极速上手">快速上手</a> ·
    <a href="#为什么选择-opengeo-studio">核心优势</a> ·
    <a href="#独立开源版-vs--freepost-能力边界">开源版 vs Freepost</a> ·
    <a href="#cli-与-agent-skill-参考">CLI 与 Agent Skill</a> ·
    <a href="./docs/architecture.md">架构文档</a> ·
    <a href="./README.md">English</a>
  </p>
</div>

---

## 直击创始人最关心的 4 个 GEO 核心问题

市面上多数 GEO 工具只停留在写几篇博客或给一个黑盒分数。**OpenGEO Studio** 在本地 SQLite + BYOK 架构上打通完整的商业决策闭环，且严守「零编造、实测与预估严格分离」原则：

| 创始人核心 GEO 问题 | OpenGEO Studio 如何用证据回答 | CLI 与 Web 工作流 | 需要 Key |
| :--- | :--- | :--- | :---: |
| **1. 为什么 AI 推荐了竞品，而不是我们？** | 零 Key 站内结构与 8 维事实横向对比（`CompetitorAdvantage[]`）+ 无偏实时 AI 引用探测，诚实标注 `web_search` 联网搜索或 `knowledge_only` 内置知识模式，输出 Share of Voice、高频引用域名与逐题「竞品被推荐原因」。 | `compare` + `probe` · **`GEO Intelligence`** 页面 | 零 Key（`compare`）/ BYOK（`probe`） |
| **2. 我们的产品缺失哪些可验证事实信息？** | 自动扫描官网及最多 4 个高信号同源子页（`/pricing`、`/docs`、`/faq`、`/ai-info.md`），按 8 大可验证事实维度打分，并生成严格反幻觉的 `/ai-info.md`（缺项全部留 `[VERIFY_AND_FILL]` 占位符，绝不编造数字）与 `Product JSON-LD`。 | `facts --out-ai-info ./ai-info.md` · **`GEO Intelligence`** 页面 | **零 API Key** |
| **3. 应该修改、创作什么内容，发布到哪里？** | 基于前两步证据自动生成 `P0`/`P1`/`P2` 行动计划（**修改官网**、**创作新长文**、**站外优先渠道**）→ 一键带入 **`GEO Writer`** 生成权威长文（`article.md` + `schema.jsonld` + `llms.txt`）→ Satori 封面卡 → 22 平台 `repurpose` + 离线 `lint` → 本地导出或可选 Freepost 仅存草稿。 | `plan` → `write` → `card` → `repurpose` → `export` | 零 Key（`plan`/`card`/`lint`）/ BYOK（`write`/`repurpose`） |
| **4. 实际产生了多少商业价值（ROI）？** | 本地 SQLite 战役追踪：记录优化前后引用快照对比（`snapshot` + `diff`）、一键生成 UTM + GA4/Plausible/Umami 归因代码、严格分离 **实测数据（Actuals：净 ROI / CAC）** 与 **模型预估商机管线（Estimate）**、按需同步 Freepost 跨平台曝光与 AI 识别的高意向询价评论（`LEAD`），并一键生成中英文一页纸高管简报。 | `impact campaign` · `snapshot` · `diff` · `log` · `freepost` · `brief` · **`ROI & Impact`** 页面 | 本地 SQLite（`snapshot` 需 BYOK / Freepost 可选） |

---

## 为什么选择 OpenGEO Studio？

- **本地优先 SQLite + 自带模型 Key（BYOK），零云厂商锁定**：基于 Node 22 原生内置 `node:sqlite`（零 C++ 编译依赖）、内置 SSRF 防护爬虫与任意主流大模型（原生兼容 **DeepSeek / 通义千问 / Kimi / 硅基流动 / 本地 Ollama**，免翻墙即可使用，同时支持 OpenAI / Gemini / Claude / OpenRouter），无需强绑 Supabase、Postgres 或付费爬虫 SaaS。
- **从诊断、创作、站外引源到 ROI 复盘一气呵成**：在 DeepSeek、豆包、Perplexity、ChatGPT 搜索时代，AI 回答会同时引用官网文档与**知乎、小红书、微信公众号、百家号、Reddit、X、LinkedIn**。**OpenGEO Studio** 在一条流水线内完成竞品与事实诊断、行动计划生成、结构化 GEO 长文（`article.md` + `schema.jsonld` + `llms.txt` + `ai-info.md`）、**1→N 站外引源拆条**、零生图 Key 的 Satori 品牌视觉卡片（`16:9` / `3:4` / `1:1`），以及优化前后引用率与商业 ROI 追踪。
- **零 API Key 立即破冰**：无需配置任何密钥，3 秒即可完成 6 大 AI 爬虫体检（`GPTBot` / `OAI-SearchBot` / `PerplexityBot` / `ClaudeBot` / `Bytespider` / `Baiduspider`）、8 大可验证事实审计与反幻觉 `ai-info.md` 生成、竞品差异对比、证据驱动行动计划、离线 22 平台规则校验与中英文品牌视觉封面渲染。

---

## 30 秒极速上手

> 需要 **Node.js `>=22.13.0`**（或 Docker）。npm 包同时提供主命令 `open-geo-studio` 与短别名 `geo-studio`。

### 1. 零 API Key 立即体验（3 秒见结果）

```bash
# Q2：8 大可验证事实审计 + 导出反幻觉 /ai-info.md 事实模板
npx open-geo-studio facts https://yoursite.com --out-ai-info ./ai-info.md

# Q1：零 Key 竞品 GEO 与可验证事实横向对比（支持 1-3 个竞品 URL）
npx open-geo-studio compare https://yoursite.com --competitors https://competitor.com

# Q3：零 Key 证据驱动 P0/P1/P2 GEO 行动计划（修改官网 / 创作内容 / 站外渠道）
npx open-geo-studio plan https://yoursite.com --brand "你的品牌" --competitors https://competitor.com --lang zh

# 6 大 AI 爬虫 robots.txt、HTML 正文可提取性、llms.txt 与 JSON-LD 体检（0-100 分 + 一键修复建议）
npx open-geo-studio audit https://yoursite.com

# 离线 22 平台规则 Linter（零外网请求，检查小红书 20 字标题 / 抖音 ≤5 话题 / 雪球裸 # / X 加权字数等）
npx open-geo-studio lint ./post.txt --platform xiaohongshu --title "2026 GEO 实战清单" --media 1

# 确定性 Satori 品牌视觉卡片渲染（零生图 API Key，自动支持中文字体）
npx open-geo-studio card \
  --headline "2026 GEO 实战清单" \
  --subline "6 大 AI 爬虫体检 · JSON-LD · llms.txt" \
  --ratio 3:4 --template xhs-cover --out ./cover-3x4.png
```

### 2. 启动本地 Web 工作台（SQLite + BYOK）

```bash
npx open-geo-studio studio
# 或使用 Docker Compose 一键部署（内置 Noto Sans SC 字体，持久化数据至 ./data）：
docker compose up -d
```

浏览器打开 `http://127.0.0.1:3000`（默认仅监听本机回环地址，安全无暴露）—— 统一 **5 节点 GEO 闭环导航**：
- **`GEO Intelligence`（GEO 诊断情报台）**：一站式回答 Q1 / Q2 / Q3 —— 8 大可验证事实审计 + 一键复制/下载反幻觉 `ai-info.md` 与 `Product JSON-LD`、零 Key 竞品差异矩阵 + BYOK 实时 AI 引用探测（清晰标注联网检索 vs 内置知识）、证据驱动 `P0`/`P1`/`P2` 行动计划并支持一键 **`去 GEO Writer 创作 →`** 自动预填选题与平台。
- **`GEO Writer`（GEO 创作台）**：顶部零 Key 体检与离线 22 平台规则预检 → URL 自动提取 Brand DNA + AI Prompt Fan-out 选题建议 → BYOK 多模型 SSE 流式长文（含 `schema.jsonld`、`llms.txt` 与双语 4 维 GEO 评分）→ 1→N 站外引源拆条与平权导出栏。
- **`Visual Cards`（视觉卡片工坊）**：共享同一份 Brand DNA，内置 `16:9` 博客头图（`editorial-hero`）、`3:4` 小红书封面（`xhs-cover`）、`1:1` 社交金句卡（`social-quote`），秒出高清 PNG。
- **`ROI & Impact`（效果与商业价值）**：定量回答 Q4 —— 本地 SQLite GEO 战役管理、前后引用快照对比（提及率 / 平均顺位 / 引用 URL 变化）、严格区分 **实测数据（Actuals）** 与 **模型预估管线（Estimate）** 的 ROI/CAC 看板、可复制的 UTM 与 GA4/Plausible/Umami 归因工具箱、按需手动触发的 Freepost 曝光与高意向询价评论同步，以及一键生成中英文 4 问题高管一页纸简报（支持复制 Markdown 与打印 PDF）。
- **`Library`（本地资产与历史库）**：SQLite 游标分页历史记录（全面覆盖 8 类产物记录）+ 本地磁盘资产库（杜绝 Base64 入库与 10 秒轮询），底部支持真 `简体中文 / English` 切换、真 `Light / Dark / System` 主题与 `0600` 本地配置抽屉（`~/.open-geo-studio/config.json`）。

### 3. 安装为 Coding Agent Skill（Claude Code / Codex / Cursor / OpenClaw）

```bash
npx skills add Youhai020616/open-geo-studio
```

直接对你的 Agent 说：
> *「用 OpenGEO Studio 对比我的官网与两家竞品，做一次 8 大可验证事实审计并导出 `ai-info.md`，生成 P0/P1/P2 行动计划，针对最高优先级选题写出带对比表和 FAQ 的 GEO 长文（含 `JSON-LD` 和 `llms.txt`），渲染 `3:4` 小红书封面卡，拆条为知乎、小红书、X 和 Reddit 合规草稿包，最后建立本地效果追踪战役并生成一页纸高管简报。」*

完整双 Skill 串联指令参见 [skills/SKILL.md](./skills/SKILL.md) 与 [docs/recipes/agent-workflow-with-freepost.md](./docs/recipes/agent-workflow-with-freepost.md)。

---

## 端到端工作流

```mermaid
flowchart LR
  A["1. 诊断 Q1 & Q2<br/>零 Key 事实审计 + 竞品对比<br/>+ 实时 BYOK 引用探测"] --> B["2. 规划 Q3<br/>P0/P1/P2 改官网、<br/>写长文与站外优先渠道"]
  B --> C["3. 创作与拆条<br/>GEO 权威长文 + JSON-LD + llms.txt<br/>Satori 封面卡 + 离线 22 平台 Linter"]
  C --> D1["本地导出（永久 100% 免费）<br/>ZIP · Markdown · 打印 PDF · Webhook"]
  C --> D2["可选：Freepost 仅存草稿交接<br/>22 平台 · 原生 Markdown · 矩阵运营"]
  D1 --> E["4. 量化复盘 Q4<br/>前后引用率对比 + GA4/UTM<br/>实测 ROI/CAC + 可选 Freepost 线索<br/>+ 一页纸高管简报"]
  D2 --> E
```

---

## 独立开源版 vs + Freepost 能力边界

**OpenGEO Studio** **100% 免费、MIT 开源、本地功能完整**——无需注册账号、无水印、无遥测。
当你希望将创作好的 GEO 长文（知乎 / 雪球 / 大鱼号支持原生 Markdown 带内联图直传）与视觉封面卡一键同步至 **22 个中英文社媒平台**，或按需把跨平台真实曝光与 AI 评论区高意向询价线索拉入 Q4 效果看板时，可按需接入可选的 Freepost 适配器：

| 能力对比 | OpenGEO Studio 独立开源版（MIT · 本地） | + [Freepost](https://freepost.io/zh/?utm_source=github&utm_medium=readme_table&utm_campaign=open-geo-studio&utm_content=oss_vs_freepost)（`$0` 免费版 / 付费版） |
| --- | :---: | :---: |
| 零 Key 6 爬虫 GEO 体检、8 大可验证事实审计（`ai-info.md`）、竞品横向对比与 P0/P1/P2 行动计划 | ✅ 100% 本地 | ✅ |
| BYOK 实时 AI 引用探测（`web_search` / `knowledge_only`）、GEO 长文写作、双语 4 维评分与 Brand DNA 提取 | ✅ 100% 本地 | ✅ |
| 确定性 Satori 品牌视觉卡片（`16:9` / `3:4` / `1:1`）与 1→N 拆条 | ✅ 100% 本地 | ✅ |
| 离线 22 平台合规校验（CC-BY-4.0 开源规则数据集） | ✅ 100% 本地 | ✅ + 账号级实时 `posts_validate`（0 额度） |
| 本地导出（Markdown、含图 ZIP、打印 PDF、HMAC 签名 Webhook） | ✅ 100% 本地 | ✅ |
| Q4 效果追踪：前后引用快照对比、GA4/UTM 归因代码、实测 ROI/CAC vs 预估管线与一页纸高管简报 | ✅ 100% 本地（SQLite） | ✅ + 按需同步跨平台曝光（`analytics:read`，Starter/Pro）与 AI 询价线索评论（`posts:read`，Pro） |
| 推送待审草稿至 22 个中英文平台（小红书、抖音、知乎、视频号、X、IG、Reddit、LinkedIn…） | —（本地导出） | ✅ **免费版（`$0/月`，免信用卡）**：2 个账号（支持同平台矩阵）、每月 30 条额度、不限次 API/MCP/CLI（13 核心工具）、桌面端执行器 |
| 知乎 / 雪球 / 大鱼号原生 Markdown 长文带图上传 | — | ✅ 自动传图并重写为 `freepost-media://` |
| 隔离多号矩阵、24/7 云端静态住宅 IP 排期、评论区线索箱与 AI 周报 | — | ✅ 可选云端 IP 加购（`$5/号/月`）· Starter（`$9/月`）· Pro（`$29/月`，全部 29 个 MCP 工具） |

> **默认硬编码仅存草稿（Draft-Only）**：OpenGEO Studio 的可选 [`FreepostAdapter`](./docs/publishers/freepost.md) 仅申请最小权限 Scope（`accounts:read`、`media:write`、`posts:write`），代码中**绝不调用**发布或定时排期接口，所有内容均以草稿入库待你人工确认。效果同步（`impact freepost` / Web 手动按钮）完全按需触发，绝不静默轮询。

---

## CLI 与 Agent Skill 参考

所有结构化数据仅输出至 `stdout`，进度日志、警告与提示全部输出至 `stderr`。
退出码规范：`0` = 成功 · `1` = 体检阈值未达标、Linter 报错或执行失败 · `2` = 参数无效或缺少配置。
所有零 Key 命令均采用懒加载机制，绝不触发 `ExperimentalWarning: SQLite` 噪音。

| 子命令 | 需要 Key | 说明 |
| :--- | :---: | :--- |
| `open-geo-studio studio [--port 3000] [--host 127.0.0.1] [--no-open] [--data-dir <dir>]` | 否 | 启动本地 Web 工作台与统一 Hono API 服务 |
| `open-geo-studio audit <url> [--format pretty\|json\|md] [--min-score <n>]` | 否 | 零 Key 6 爬虫 GEO 体检（支持 `--min-score` 接入 CI 门禁） |
| `open-geo-studio facts <url> [--brand <name>] [--no-subpages] [--format pretty\|json\|md] [--out-ai-info <path>]` | 否 | Q2：8 大可验证事实审计 + 导出反幻觉 `ai-info.md` 事实模板 |
| `open-geo-studio compare <myUrl> --competitors <u1,u2,...> [--brand <name>] [--no-subpages] [--format pretty\|json]` | 否 | Q1：与 1–3 个竞品进行 GEO 结构与 8 维可验证事实横向对比 |
| `open-geo-studio probe --brand <name> [--domain] --competitors <c1,c2> --queries <q1,q2> [--lang en\|zh] [--no-web-search] [--campaign <id>] [--label] [--format pretty\|json]` | BYOK | Q1：实时 AI 引用探测（`web_search` / `knowledge_only`）、声量份额与高频引用域名 |
| `open-geo-studio plan <myUrl> --brand <name> [--competitors <u1,u2>] [--lang en\|zh] [--format pretty\|json\|md]` | 否 | Q3：证据驱动 `P0`/`P1`/`P2` 行动计划（修改官网 / 创作内容 / 站外渠道） |
| `open-geo-studio impact <campaign\|snapshot\|diff\|log\|freepost\|brief> ...` | 本地 SQLite / BYOK（`snapshot`）/ 可选 Freepost | Q4：战役管理、前后引用快照对比、实测 ROI/CAC 录入、可选 Freepost 曝光与线索同步及一页纸简报 |
| `open-geo-studio lint [file\|-] --platform <id> [--title] [--media <n>] [--subreddit] [--format pretty\|json]` | 否 | 离线 22 平台字数、话题数、雪球 `#`、媒体与版块规则校验 |
| `open-geo-studio card --headline <text> [--subline] [--badge] [--brand-name] [--ratio 16:9\|3:4\|1:1] [--template] [--theme] [--out] [--json]` | 否 | 使用 Satori + WASM 离线渲染品牌视觉卡片 PNG |
| `open-geo-studio write <topic> [--url <brandUrl>] [--lang en\|zh] [--voice] [--keywords] [--out <dir>] [--format md\|json]` | BYOK | 生成完整 GEO 长文产物包（`article.md`、`schema.jsonld`、`llms.txt`、`report.json`） |
| `open-geo-studio repurpose <file\|-> --platform <p1[,p2...]> [--format md\|json\|freepost-json] [--out-dir <dir>] [--account] [--media] [--subreddit] [--lang]` | BYOK | 1→N 多平台引源拆条并自动执行离线 22 平台规则校验 |
| `open-geo-studio export <file\|dir> [--platform <id>] [--format zip\|markdown\|freepost-json] [--target freepost] [--account] [--subreddit] [--out]` | 否 / 可选 Freepost | 导出本地 ZIP / 干净 Markdown / 严格 Freepost JSON，或仅存草稿推送至 Freepost |
| `open-geo-studio sync-rules [--json]` | 否 | 手动刷新本地缓存的 CC-BY-4.0 规则库至 `~/.open-geo-studio/rules/platform-rules-2026.json` |

### 效果追踪与高管简报命令速查（`impact`）

```bash
npx open-geo-studio impact campaign create --name "Q1 GEO 增长" --brand "Acme" --url https://acme.dev --competitors "RivalA" --queries "2026 GEO 工具推荐" --lang zh --acv 2400
npx open-geo-studio impact campaign list [--json]
npx open-geo-studio impact snapshot --campaign <id> --label "基线" [--no-web-search] [--json]
npx open-geo-studio impact diff --campaign <id> [--json]
npx open-geo-studio impact log --campaign <id> --start 2026-12-01 --end 2026-12-14 --ai-visits 120 --social-visits 80 --signups 15 --paid 2 --revenue 4800 --cost 1200 --acv 2400 --lead-rate 0.1
npx open-geo-studio impact freepost --campaign <id> --period 30d [--json]
npx open-geo-studio impact brief --campaign <id> --lang zh --out ./executive-brief.zh.md
```

### Unix 管道直连示例（OpenGEO Studio → `freepost-agent`）

```bash
# 1. 社媒短文单平台管道（零额度实时预检 -> 仅存草稿）
npx open-geo-studio repurpose ./bundle/article.md --platform xiaohongshu --lang zh --format freepost-json \
  | npx freepost validate -

npx open-geo-studio repurpose ./bundle/article.md --platform xiaohongshu --lang zh --format freepost-json \
  | npx freepost draft - --account <accountId>

# 2. 多平台批量保护（使用 --format freepost-json 时必须指定 --out-dir，防止 JSON 数组破坏单对象管道）
npx open-geo-studio repurpose ./bundle/article.md \
  --platform xiaohongshu,zhihu,twitter,reddit --subreddit SideProject \
  --format freepost-json --out-dir ./packs

# 3. 知乎 / 雪球 / 大鱼号原生 Markdown 带图长文通道（自动传图并重写为 freepost-media://）
npx open-geo-studio export ./bundle --platform zhihu --format markdown --out ./out/zhihu.md
npx freepost draft --content-file ./out/zhihu.md --format markdown \
  --title "2026 GEO 实战：让你的技术文档被 AI 搜索引擎稳定引用" \
  --platform zhihu --account <accountId>
```

> **免登录免费在线工具**（离线 Linter 与卡片工坊亦会按平台按需提供直链）：[22 平台实测规则在线检测](https://freepost.io/zh/tools/platform-checker?utm_source=github&utm_medium=readme_tools&utm_campaign=open-geo-studio) · [小红书 20 字标题瀑布流预览](https://freepost.io/zh/tools/xiaohongshu-title-preview?utm_source=github&utm_medium=readme_tools&utm_campaign=open-geo-studio) · [封面安全区裁切预览](https://freepost.io/zh/tools/cover-preview?utm_source=github&utm_medium=readme_tools&utm_campaign=open-geo-studio) · [X 加权字数与长推文拆分](https://freepost.io/zh/tools/x-character-counter?utm_source=github&utm_medium=readme_tools&utm_campaign=open-geo-studio) · [多号矩阵文案防查重检测](https://freepost.io/zh/tools/post-similarity-checker?utm_source=github&utm_medium=readme_tools&utm_campaign=open-geo-studio)。

---

## 支持的模型与开放适配器

### BYOK 大模型预设（3 套 Vercel AI SDK 驱动覆盖全部主流模型）

| 预设（`OPEN_GEO_LLM_PROVIDER`） | 适用模型 / 默认值 | 是否需要 API Key |
| :--- | :--- | :---: |
| `openai-compat` | **DeepSeek**（`deepseek-chat`）、**通义千问**（`qwen-plus`）、**Kimi**（`moonshot-v1-8k`）、硅基流动、vLLM（国内直连） | 是（`OPENAI_API_KEY` 或 `OPEN_GEO_LLM_API_KEY`） |
| `ollama` | **本地 Ollama**（`qwen2.5:14b`，`http://127.0.0.1:11434/v1`） | **否（100% 离线免 Key）** |
| `openai` | OpenAI 官方接口（`gpt-4o-mini` / `gpt-4.1-mini`）· 支持实时 `web_search` 联网检索 | 是（`OPENAI_API_KEY`） |
| `google` | Google Gemini（`gemini-2.5-flash`）· 支持 Google Search 实时检索 | 是（`GEMINI_API_KEY`） |
| `anthropic` | Anthropic Claude（`claude-sonnet-4-20250514`）· 支持实时 `web_search` 联网检索 | 是（`ANTHROPIC_API_KEY`） |
| `openrouter` | OpenRouter 统一路由 200+ 模型（`openai/gpt-4o-mini`，`:online` 后缀开启联网） | 是（`OPENROUTER_API_KEY`） |

### 开放 `PublisherAdapter` 发布适配器

所有本地导出与外部交接均平权实现同一开放 [`PublisherAdapter`](./docs/publishers/README.md) 接口：

| 适配器 ID | 类型 | 说明 |
| :--- | :--- | :--- |
| `local-zip` | 内置（离线） | 打包导出 `article.md`（自动重写 `./assets/*`）、`schema.jsonld`、`llms.txt`、配图与 `metadata.json` |
| `webhook` | 内置（SSRF 防护） | 发送 HMAC-SHA256 签名 JSON 推送（`X-OpenGEO-Signature`、`X-OpenGEO-Idempotency-Key`，禁用重定向） |
| `freepost` | 内置（可选 · 仅草稿） | 22 平台 Draft-Only 交接，含 SHA-256 图片去重、`freepost-media://` 重写与 1:1 拆单，详见 [docs/publishers/freepost.md](./docs/publishers/freepost.md) |

欢迎通过 PR 贡献 **WordPress / Ghost / Hashnode / 微信公众号** 等新适配器，详见 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [docs/publishers/README.md](./docs/publishers/README.md)。

---

## 安全设计亮点

完整安全模型与漏洞披露流程见 [SECURITY.md](./SECURITY.md) 与 [docs/architecture.md](./docs/architecture.md)：

- **零前端密钥泄露**：通过 `tsconfig.web.json`、Biome `noRestrictedImports` 与 CI 构建门禁（`npm run check:secrets` + Gitleaks）三重隔离 `src/web` 与服务端密钥。
- **默认回环绑定与防跨站利用**：默认监听 `127.0.0.1`，校验 `Host` 头防 DNS Rebinding，CORS 严锁本机来源，写接口强制恒定时间校验 `X-OpenGEO-Token`（`OPEN_GEO_MODE=hosted` 模式切换为 Bearer 鉴权并禁用写本地配置）。
- **防 DNS Rebinding（TOCTOU）的 SSRF 守卫**：爬虫、体检、事实与竞品诊断引擎以及 `WebhookAdapter` 统一复用 `undici` `connect.lookup` 建连期 IP 校验与 `2 MiB` 流式截断。
- **资产与 Markdown XSS 防护**：上传严格校验 PNG/JPEG/WebP/GIF 魔数（拒绝 SVG），资产响应加 `nosniff` + `CSP: default-src 'none'; sandbox`，本地配置文件强制 POSIX `0600`，前端 Markdown 全量走 `<SafeMarkdown>` 协议白名单。

---

## 演进路线图

- [x] **`v0.1.0` — GEO 创作核心（已发布）** — 零 Key 6 爬虫 GEO 体检、离线 22 平台规则 Linter（CC-BY-4.0）、Brand DNA 爬虫 + AI Prompt Fan-out、BYOK 多模型 SSE 流式长文（含 `schema.jsonld`、`llms.txt` 与中英文 4 维评分）、确定性 Satori 品牌视觉卡（`16:9`/`3:4`/`1:1` + 中文字体支持）、1→N 引源拆条、`node:sqlite` + 本地资产库、CLI + `skills/SKILL.md`、`local-zip`/`webhook`/`freepost` 仅草稿适配器、Docker Compose、中英双语与深浅色 Web 工作台。
- [x] **`v0.1.0` R2 — 创始人 4 大 GEO 问题与 ROI 闭环（已发布）** — 零 Key 8 大可验证事实审计 + 反幻觉 `/ai-info.md` 与 `Product JSON-LD`、零 Key 竞品横向差异矩阵、BYOK 实时 AI 引用探测（诚实区分 `web_search` 与 `knowledge_only`）、证据驱动 `P0`/`P1`/`P2` 行动计划（一键预填 `GEO Writer`）、本地 SQLite 战役追踪（前后引用快照对比）、GA4/Plausible/Umami UTM 归因工具箱、严格分离实测数据与预估管线的 ROI/CAC 看板、可选 Freepost 曝光与 AI 询价线索同步、中英文一页纸高管简报、13 条 CLI 子命令与 **`GEO Intelligence` + `ROI & Impact`** 工作台页面。
- [ ] **`v0.1.1`** — 可选 AI 生图 / 局部修图 `ImageProvider`（Gemini Image / OpenAI `gpt-image-1`）、独立 `Topic Radar` 选题雷达页 + 可选 DataForSEO 插件。
- [ ] **`v0.2.0`** — 独立 stdio + Streamable HTTP **MCP Server**（上架 Glama / Smithery / LobeHub / Official MCP Registry）、WordPress / Ghost / Hashnode 发布适配器、PostgreSQL / Supabase / S3 / R2 可选云存储适配器、定时引用快照巡检与多站点 Brand DNA 工作区。

---

## 开源内容与运营生态

从**GEO 诊断与热点采集 → 权威内容与视觉生产 → 22 平台安全矩阵发布 → ROI 归因复盘**的完整开源工具链：

| 环节 | 项目 | 说明 |
| :--- | :--- | :--- |
| **诊断与创作** | **[OpenGEO Studio](https://github.com/Youhai020616/open-geo-studio)** | 本地优先 GEO 诊断、内容与 ROI 引擎：竞品/引用诊断、可验证事实审计（`ai-info.md`）、行动计划、权威长文 + `JSON-LD`/`llms.txt`、品牌视觉卡、22 平台引源包与一页纸 ROI 简报（Web + 13 命令 CLI + Skill） |
| **下游发布** | [freepost-agent](https://github.com/Youhai020616/freepost-agent) | Freepost 官方 CLI、MCP Server（Free 13 核心 / Pro 29 工具）与 Agent Skill |
| **热点采集** | [dy-cli](https://github.com/Youhai020616/douyin) | 抖音 CLI — 搜索、无水印下载、热榜、直播录制与创作者数据 |
| **热点采集** | [redbook-cli](https://github.com/Youhai020616/xiaohongshu) | 小红书 CLI（MCP + CDP 双引擎）— 搜索、阅读、发布与数据分析 |
| **社媒工具** | [stealth-x](https://github.com/Youhai020616/stealth-x) | 基于 Camoufox 的 X/Twitter 反检测 CLI |
| **底层设施** | [stealth-browser](https://github.com/Youhai020616/stealth-browser) | Camoufox 反检测浏览器、SDK 与独立 MCP Server |
| **Agent 记忆** | [AgentMind](https://github.com/Youhai020616/Agentmind) | AI Agent 自学习记忆系统 |
| **托管工作台** | [Freepost](https://freepost.io/zh/?utm_source=github&utm_medium=ecosystem_table&utm_campaign=open-geo-studio) | 22 个中英文平台 AI 社媒矩阵工作台（`$0` 免费版永久 2 账号 / 30 条月额 / 不限次 API/MCP/CLI，桌面端 + 云端隔离浏览器） |

---

## 开源声明与致谢

- 本项目由 [Freepost](https://freepost.io/zh/?utm_source=github&utm_medium=readme_footer&utm_campaign=open-geo-studio&utm_content=maker_disclosure) 背后团队维护。
- 离线 22 平台合规校验规则数据源自 Freepost 开源的 [CC-BY-4.0 Platform Rules Dataset](https://freepost.io/research/platform-rules-2026?utm_source=github&utm_medium=readme_footer&utm_campaign=open-geo-studio&utm_content=rules_dataset)。
- 欢迎参与贡献，请参阅 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [SECURITY.md](./SECURITY.md)。

## 开源协议

[MIT](./LICENSE) © OpenGEO Studio Contributors
