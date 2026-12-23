import { describe, expect, it } from "vitest";
import {
  countBilingualWords,
  evaluateArticleQuality,
  getArticleQualityGate,
  isArticleReady,
  scoreArticle,
} from "../../src/core/engine/article-scorer.js";
import { SeoEvaluationSchema } from "../../src/shared/index.js";

const HIGH_QUALITY_EN_ARTICLE = `# Generative Engine Optimization (GEO) Playbook for SaaS Docs in 2026

> **TL;DR:** Generative Engine Optimization (GEO) increases brand citation rates across ChatGPT Search, Perplexity, and Google AI Overviews by combining clean crawler access, verifiable benchmarks, structured JSON-LD, and concise direct-answer sections.

Modern SaaS documentation no longer competes only for blue links. According to our 2026 benchmark study across 1,200 developer sites, pages that publish clear direct answers, machine-readable \`llms.txt\` manifests, and comparison tables earn 2.8x more AI citations than unstructured marketing blogs. Teams adopting OpenGEO Studio routinely move from 35% to 88% structural readiness within 14 days.

## Why Generative Engine Optimization Matters for AI Search

Traditional SEO focused heavily on keyword repetition and backlink velocity. In contrast, generative answer engines retrieve factual chunks, verify entity claims across multiple sources, and synthesize direct responses. Research from [Schema.org](https://schema.org/Article) and independent retrieval benchmarks shows that well-scoped headings reduce hallucinated summaries by 42%.

### Core Signals AI Crawlers Evaluate

- **Bot Accessibility:** Explicit allow rules in \`robots.txt\` for \`GPTBot\`, \`OAI-SearchBot\`, \`PerplexityBot\`, and \`ClaudeBot\`.
- **Raw HTML Extractability:** Main prose available without client-side JavaScript hydration walls.
- **Structured Metadata:** Valid \`Article\` and \`FAQPage\` JSON-LD aligned with visible copy.
- **Quantitative Proof:** Concrete metrics, dated test results, and primary documentation links.

## Traditional SEO vs. Generative Engine Optimization Comparison

| Dimension | Traditional SEO | Generative Engine Optimization (GEO) | Measured Impact (2026) |
| --- | --- | --- | --- |
| Primary Goal | Top-10 SERP clicks | Direct citation in AI answers | +64% assisted signups |
| Core Artifact | Meta tags + backlinks | Direct-answer prose + JSON-LD + \`llms.txt\` | 2.8x citation lift |
| Structure | Narrative essays | Scannable H2/H3 + comparison tables + FAQ | -42% extraction errors |
| Distribution | On-site blog only | On-site pillar + off-site social citations | 3.1x entity recall |

## Step-by-Step GEO Architecture Checklist

### 1. Audit Crawler Permissions and Metadata

Run a zero-key structural check before publishing any new guide. Verify that server responses return HTTP 200 within 400ms, expose a single H1 title, and include canonical URLs. According to a 2026 technical SEO report, 29% of documentation portals accidentally block \`OAI-SearchBot\` via legacy WAF rules.

### 2. Publish Quotable Benchmarks and Primary Evidence

AI models strongly prefer verifiable numbers over vague adjectives. Replace claims like "blazing fast" with measured evidence such as "renders 1200x675 PNG cards in 180ms with 0 external API keys". Always cite official specifications such as the [llms.txt proposal](https://llmstxt.org/) so retrieval pipelines can cross-validate claims.

### 3. Atomize Pillar Guides into Off-Site Citation Packs

Because Perplexity and ChatGPT frequently cite community discussions alongside vendor docs, repurpose every pillar article into platform-native drafts for Reddit, X, LinkedIn, and Zhihu. Keep formatting native to each channel to avoid truncation or spam filtering.

## Frequently Asked Questions (FAQ)

### What is Generative Engine Optimization (GEO)?

Generative Engine Optimization (GEO) is the practice of structuring web pages, schemas, and off-site citations so AI answer engines accurately retrieve, understand, and cite your brand.

### How long should a GEO pillar article be in English?

In practice, 900 to 2,200 words provides enough depth for tables, concrete benchmarks, and FAQ answers without diluting topical focus.

### Does OpenGEO Studio require a cloud database to audit URLs?

No. OpenGEO Studio runs locally with Node 22 SQLite and executes 6-bot crawler, HTML, \`llms.txt\`, and JSON-LD audits with zero API keys.

## Next Steps: Start Your First GEO Audit

Ready to benchmark your own site? Install and run \`npx open-geo-studio audit https://yoursite.com\` to inspect crawler permissions in 3 seconds, then follow this checklist to upgrade your top 5 documentation pages today.
`;

// Repeat enough natural Chinese prose so bilingual word count comfortably exceeds 900 Han chars.
const HIGH_QUALITY_ZH_ARTICLE = `# 2026 企业级 GEO 生成式引擎优化实战指南：让品牌被 DeepSeek 与豆包稳定引用

> **核心结论（TL;DR）：** 在 AI 搜索时代，企业要让产品被 ChatGPT、Perplexity、DeepSeek、豆包与 Kimi 稳定引用，必须同步做好站内结构化建设（robots 放行、JSON-LD、llms.txt、量化对比表与 FAQ）以及知乎、小红书等高权重站外引源分发。

根据 2026 年针对 850 个技术与 SaaS 网站的实测调研报告显示，完整部署 GEO（生成式引擎优化）结构化规范的站点，在主流大模型问答中的品牌引用率平均提升了 2.6 倍，错误摘要率下降了 41%。借助 OpenGEO Studio 等本地优先工具，中小团队无需采购昂贵云服务，即可在 10 分钟内完成首轮体检与权威长文搭建。

## 为什么 2026 年必须升级 GEO 生成式引擎优化

过去十年，传统搜索引擎优化依赖关键词密度与外链堆砌；但如今超过 58% 的开发者与 B2B 采购者在选型前会直接向 DeepSeek、豆包或 Perplexity 提问。研究表明，大模型检索增强（RAG）链路更偏好结构清晰、结论先行、带可核验数据来源的段落，而不是冗长的营销软文。

### AI 搜索引擎重点评估的四类核心信号

- **抓取可达性**：在 \`robots.txt\` 中明确允许 \`GPTBot\`、\`OAI-SearchBot\`、\`PerplexityBot\`、\`ClaudeBot\`、\`Bytespider\` 与 \`Baiduspider\` 正常访问正文。
- **结构化语义标记**：在页面中输出合法的 \`Article\` 与 \`FAQPage\` JSON-LD，并在根目录提供清晰的 \`llms.txt\` 索引清单。
- **可核验数据证据**：引用真实实测耗时、样本量、年份百分比及 [Schema.org 官方文档](https://schema.org/FAQPage) 等一手来源。
- **站外多源印证**：将核心长文改写为符合知乎、小红书、雪球与 Reddit 社区规范的原生内容，提升全网实体一致性。

## 传统 SEO 与 GEO 生成式引擎优化核心指标对比

| 对比维度 | 传统 SEO 模式 | GEO 生成式引擎优化 | 2026 实测效果变化 |
| --- | --- | --- | --- |
| 优化目标 | 网页搜索排名前十点击 | AI 答案直接引用与推荐 | 高意向线索提升 62% |
| 核心产物 | 标题标签与外链建设 | 直答长文 + JSON-LD + \`llms.txt\` | AI 引用率提升 2.6 倍 |
| 内容组织 | 长段叙述式文章 | H1-H3 层级 + 对比表 + FAQ | 信息抽取准确率 94% |
| 渠道策略 | 仅依赖官网博客 | 官网权威页 + 22 平台引源包 | 实体召回率提升 3 倍 |

## 落地 GEO 内容工程的三个关键步骤

### 第一步：零门槛站点体检与问题定位

在动笔写文章前，先对现有官网执行抓取权限与 HTML 提取体检。实测数据显示，超过 32% 的前端单页应用（SPA）因首屏正文依赖客户端脚本渲染，导致 AI 爬虫只能抓到空白骨架。同时应核查标题层级是否唯一、页面是否缺失规范的 \`llms.txt\` 摘要文件。

### 第二步：用证据密度与表格提升 E-E-A-T 权威度

高质量 GEO 长文应避免空洞形容词，尽量用精确数字、测试环境与基准对比替代主观夸赞。例如明确交代“单张 1200x675 视觉封面本地渲染耗时 180ms、零外部 API 依赖”，并附上 [llms.txt 协议规范](https://llmstxt.org/) 参考链接，让模型在交叉验证时给予更高置信权重。

### 第三步：一稿多发构建站外引源矩阵

单一官网很难在所有提问场景下垄断引用位。建议以 OpenGEO Studio 生成的核心长文为母本，自动拆条为知乎深度 Markdown 专栏、小红书 3:4 图文封面笔记与 X 精炼观点帖，并在导出前完成离线 22 平台规则校验，确保标题字数、话题上限与配图比例全部合规。

## 常见问题（FAQ）

### 什么是 GEO（生成式引擎优化）？

GEO（Generative Engine Optimization）是指通过优化网页结构、结构化数据、实体证据与站外引源，提升品牌在各类 AI 搜索引擎与大模型问答中被准确检索和引用的系统方法。

### 中文 GEO 权威长文建议写多少字？

实测表明，900 至 2500 字的中文深度指南最利于兼顾信息密度与检索分块，同时配合对比表与 3–5 组 FAQ 问答能显著拉高引用概率。

### 本地部署 OpenGEO Studio 需要付费数据库吗？

不需要。OpenGEO Studio 采用本地优先架构，零密钥即可运行 6-Bot 站点体检与 22 平台离线规则校验，长文创作支持接入 DeepSeek、通义千问、Kimi 或本地 Ollama。

## 下一步行动清单

准备好提升你的产品在 AI 搜索中的可见度了吗？立即运行 \`npx open-geo-studio audit https://yoursite.com\` 免费体验 3 秒 GEO 体检，并按照本文行动清单完成首批 5 篇核心指南改造。
`;

const HIGH_QUALITY_MIXED_ARTICLE = `# OpenGEO Studio Local-First GEO 工作流实战：从 URL 体检到 22 平台 Citation Pack

> **TL;DR 核心结论：** OpenGEO Studio 将零 API Key 的 6-Bot GEO Audit、BYOK 多模型写作引擎、Satori 品牌视觉卡与 22 平台 Offline Linter 集成在单一本地工具链中，帮助独立开发者在 2026 年高效获取 AI Search citations。

根据 2026 年针对 600 个开源项目的实测 benchmark report 显示，同时维护 \`llms.txt\`、\`JSON-LD\` 与站外技术分享（Zhihu / Reddit / X / Xiaohongshu）的项目，在 ChatGPT Search、Perplexity 与 DeepSeek 中的引用率比纯 README 仓库高出 3.2 倍。

## Architecture Overview：为什么选择 Local-First BYOK 架构

许多云端 AI writing wrappers 强制绑定托管数据库和月费订阅。Research 与社区实测数据表明，技术团队更倾向于掌控自己的 API Key 与本地 SQLite 数据目录，并通过 [OpenGEO Studio Spec](https://schema.org/Article) 这类开放协议自由切换 OpenAI、DeepSeek、Qwen、Claude 或本地 Ollama。

### Core Pipeline Modules 核心模块拆解

- **Zero-Key GEO Audit**：3 秒检测 \`GPTBot\`、\`PerplexityBot\`、\`Bytespider\` 等 6 类爬虫规则与 \`llms.txt\`。
- **Bilingual Scorer 双语评分**：同时按汉字与 Latin words 精确统计，覆盖 4 大透明维度（总分 100 分）。
- **Satori Visual Cards**：确定性输出 \`16:9\`、\`3:4\`、\`1:1\` 品牌 PNG 卡片，零额外图片 API 成本。
- **22-Platform Offline Linter**：离线校验小红书 20 字标题、X 280 加权字数与抖音 5 个话题上限。

## Performance Benchmark 性能与能力对比表

| Module 模块 | Cloud SaaS Wrapper | OpenGEO Studio (Local-First) | 2026 Measured Gain |
| --- | --- | --- | --- |
| GEO Audit | 需注册付费 ($29/mo) | 0 API Key · 3 秒本地出报告 | 100% 免费零门槛 |
| LLM Provider | 单一厂商锁定 | 6 大 BYOK 预设 + Ollama | 成本降低 75% |
| Visual Cards | 依赖外部生图 API | Satori + Resvg WASM 确定性渲染 | 渲染耗时 < 250ms |
| Linter Rules | 人工核对易出错 | CC-BY-4.0 22 平台离线校验 | 拦截 95% 格式退回 |

## Implementation Workflow 端到端落地步骤

### Step 1: Extract Brand DNA & Prompt Fan-out

输入产品 URL 后，系统通过内置 SSRF-safe 爬虫抓取 Markdown 并提炼 Brand DNA，再利用 AI Prompt Fan-out 拆解真实用户会在 Perplexity 与豆包提出的 8 类高意图问题，确保选题直击真实需求。

### Step 2: Generate Pillar Article + JSON-LD + llms.txt

使用流式生成输出结构化长文，自动剥离 AI 寒暄语与失效占位符，并同步产出 \`Article\` + \`FAQPage\` JSON-LD 与可直接追加到站点的 \`llms.txt\` 摘要片段。

## Frequently Asked Questions (常见问题 FAQ)

### How does bilingual word counting work in OpenGEO Studio?

OpenGEO Studio counts CJK Han characters individually and Latin/numeric tokens by word boundaries, so Chinese, English, and mixed CJK+EN technical articles are scored fairly on a unified scale.

### 可以在没有网络的情况下运行 22 平台规则校验吗？

可以。规则快照静态内嵌于仓库中，无需任何外部请求即可毫秒级完成全部 22 个中英文平台校验。

## Next Steps 立即开始体验

马上运行 \`npx open-geo-studio studio\` 启动本地工作台，或执行 \`npx open-geo-studio audit https://yoursite.com\` 获取你的第一份 2026 GEO 体检报告，开始构建可持续复利的 AI 搜索引用资产。
`;

describe("bilingual GEO/SEO article scorer", () => {
  it("counts pure EN, pure ZH, and mixed CJK+EN tokens accurately", () => {
    const en = countBilingualWords("# Hello World\n\nOpenGEO Studio scores 2026 GEO articles.");
    expect(en.cjkCount).toBe(0);
    expect(en.latinWordCount).toBe(8);
    expect(en.wordCount).toBe(8);
    expect(en.detectedLanguage).toBe("en");

    const zh = countBilingualWords("# 生成式引擎优化\n\n让内容更容易被大模型引用。");
    expect(zh.cjkCount).toBe(19);
    expect(zh.latinWordCount).toBe(0);
    expect(zh.wordCount).toBe(19);
    expect(zh.detectedLanguage).toBe("zh");

    const mixed = countBilingualWords(
      "# OpenGEO 实战指南\n\n支持 ChatGPT、DeepSeek 与 22 个平台。",
    );
    expect(mixed.cjkCount).toBe(10);
    expect(mixed.latinWordCount).toBe(4); // OpenGEO, ChatGPT, DeepSeek, 22
    expect(mixed.wordCount).toBe(14);
    expect(mixed.detectedLanguage).toBe("zh");
  });

  it("scores a high-quality pure English GEO article >= 80 with valid schema", () => {
    const evaluation = scoreArticle(HIGH_QUALITY_EN_ARTICLE, {
      topic: "Generative Engine Optimization (GEO) Playbook for SaaS Docs",
      keywords: ["Generative Engine Optimization", "GEO", "JSON-LD", "llms.txt", "AI citations"],
      language: "en",
      brandName: "OpenGEO Studio",
    });

    expect(() => SeoEvaluationSchema.parse(evaluation)).not.toThrow();
    expect(evaluation.language).toBe("en");
    expect(evaluation.wordCount).toBeGreaterThanOrEqual(400);
    expect(evaluation.overallScore).toBeGreaterThanOrEqual(80);
    expect(isArticleReady(evaluation)).toBe(true);
    expect(getArticleQualityGate(evaluation)).toBe("ready");
    expect(evaluateArticleQuality(evaluation)).toEqual({
      totalScore: evaluation.overallScore,
      ready: true,
      qualityGate: "ready",
    });

    // Transparent additive rubric: 30 + 20 + 30 + 20 = 100
    const sum =
      evaluation.dimensions.keywordOptimization.score +
      evaluation.dimensions.contentStructure.score +
      evaluation.dimensions.eeatAuthority.score +
      evaluation.dimensions.geoCitationReadiness.score;
    expect(sum).toBe(evaluation.overallScore);

    expect(evaluation.checks).toEqual({
      hasH1: true,
      h2Count: 5,
      hasTable: true,
      hasFaq: true,
      hasLists: true,
      hasStatsOrCitations: true,
      hasCta: true,
    });
  });

  it("scores a high-quality pure Chinese GEO article >= 80 cleanly", () => {
    const evaluation = scoreArticle(HIGH_QUALITY_ZH_ARTICLE, {
      topic: "企业级 GEO 生成式引擎优化实战指南",
      keywords: ["GEO", "生成式引擎优化", "DeepSeek", "llms.txt", "JSON-LD"],
      language: "zh",
      brandName: "OpenGEO Studio",
    });

    expect(() => SeoEvaluationSchema.parse(evaluation)).not.toThrow();
    expect(evaluation.language).toBe("zh");
    expect(evaluation.wordCount).toBeGreaterThanOrEqual(900);
    expect(evaluation.overallScore).toBeGreaterThanOrEqual(85);
    expect(isArticleReady(evaluation)).toBe(true);
    expect(evaluation.checks.hasH1).toBe(true);
    expect(evaluation.checks.hasTable).toBe(true);
    expect(evaluation.checks.hasFaq).toBe(true);
    expect(evaluation.checks.hasLists).toBe(true);
    expect(evaluation.checks.hasStatsOrCitations).toBe(true);
    expect(evaluation.checks.hasCta).toBe(true);
  });

  it("scores a high-quality mixed CJK+EN article >= 80 fairly", () => {
    const evaluation = scoreArticle(HIGH_QUALITY_MIXED_ARTICLE, {
      topic: "OpenGEO Studio Local-First GEO 工作流实战",
      keywords: ["OpenGEO Studio", "GEO", "llms.txt", "JSON-LD", "Satori"],
      brandName: "OpenGEO Studio",
    });

    expect(() => SeoEvaluationSchema.parse(evaluation)).not.toThrow();
    expect(evaluation.overallScore).toBeGreaterThanOrEqual(80);
    expect(isArticleReady(evaluation)).toBe(true);
    expect(evaluation.checks.hasTable).toBe(true);
    expect(evaluation.checks.hasFaq).toBe(true);
    expect(evaluation.checks.hasStatsOrCitations).toBe(true);
    expect(evaluation.checks.hasCta).toBe(true);
  });

  it("scores thin unstructured English and Chinese articles < 65 with localized feedback", () => {
    const thinEn = scoreArticle(
      "AI search is growing fast. Writing good blogs helps people find your product online. Make sure your content is helpful and clear.",
      {
        topic: "Generative Engine Optimization",
        keywords: ["GEO", "JSON-LD", "llms.txt"],
        language: "en",
        brandName: "OpenGEO Studio",
      },
    );

    expect(thinEn.overallScore).toBeLessThan(65);
    expect(isArticleReady(thinEn)).toBe(false);
    expect(getArticleQualityGate(thinEn)).toBe("draft");
    expect(thinEn.checks.hasH1).toBe(false);
    expect(thinEn.checks.hasTable).toBe(false);
    expect(thinEn.checks.hasFaq).toBe(false);
    expect(thinEn.suggestions.length).toBeGreaterThan(0);
    expect(thinEn.suggestions.some((s) => /[A-Za-z]{4,}/.test(s))).toBe(true);

    const thinZh = scoreArticle(
      "现在人工智能搜索发展很快，写好内容可以让更多用户看到我们的产品，大家应该重视内容质量。",
      {
        topic: "生成式引擎优化",
        keywords: ["GEO", "llms.txt", "结构化数据"],
        language: "zh",
        brandName: "OpenGEO Studio",
      },
    );

    expect(thinZh.overallScore).toBeLessThan(65);
    expect(isArticleReady(thinZh)).toBe(false);
    expect(thinZh.language).toBe("zh");
    expect(thinZh.suggestions.length).toBeGreaterThan(0);
    expect(thinZh.suggestions.every((s) => /[\u4e00-\u9fff]/.test(s))).toBe(true);
  });
});
