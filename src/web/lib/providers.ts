import type { LlmProviderId } from "../../shared/index.js";

export interface LlmProviderPreset {
  id: LlmProviderId;
  labelEn: string;
  labelZh: string;
  defaultModel: string;
  defaultBaseUrl?: string;
  requiresKey: boolean;
  descriptionEn: string;
  descriptionZh: string;
  quickEndpoints?: ReadonlyArray<{
    label: string;
    baseURL: string;
    model: string;
  }>;
}

export const LLM_PROVIDER_PRESETS: readonly LlmProviderPreset[] = [
  {
    id: "openai",
    labelEn: "OpenAI",
    labelZh: "OpenAI",
    defaultModel: "gpt-4.1-mini",
    requiresKey: true,
    descriptionEn: "Official OpenAI API (GPT-4.1 / GPT-4o series).",
    descriptionZh: "OpenAI 官方接口（GPT-4.1 / GPT-4o 系列）。",
  },
  {
    id: "openai-compat",
    labelEn: "OpenAI-Compatible",
    labelZh: "OpenAI 兼容（DeepSeek / 通义 / Kimi）",
    defaultModel: "deepseek-chat",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    requiresKey: true,
    descriptionEn: "DeepSeek, Qwen (DashScope), Kimi (Moonshot), SiliconFlow, or custom gateways.",
    descriptionZh: "支持 DeepSeek、通义千问、Kimi、硅基流动或任意兼容中转网关。",
    quickEndpoints: [
      {
        label: "DeepSeek",
        baseURL: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
      },
      {
        label: "Qwen (DashScope)",
        baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        model: "qwen-plus",
      },
      {
        label: "Kimi (Moonshot)",
        baseURL: "https://api.moonshot.cn/v1",
        model: "moonshot-v1-8k",
      },
    ],
  },
  {
    id: "google",
    labelEn: "Google Gemini",
    labelZh: "Google Gemini",
    defaultModel: "gemini-2.5-flash",
    requiresKey: true,
    descriptionEn: "Google AI Studio Gemini models (fast bilingual generation).",
    descriptionZh: "Google Gemini 系列模型，中英文长文与结构化生成速度快。",
  },
  {
    id: "anthropic",
    labelEn: "Anthropic Claude",
    labelZh: "Anthropic Claude",
    defaultModel: "claude-3-7-sonnet-latest",
    requiresKey: true,
    descriptionEn: "Claude Sonnet / Haiku for crisp editorial structure & tone.",
    descriptionZh: "Claude 系列模型，擅长深度专业写作与结构化表达。",
  },
  {
    id: "openrouter",
    labelEn: "OpenRouter",
    labelZh: "OpenRouter",
    defaultModel: "openai/gpt-4.1-mini",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    requiresKey: true,
    descriptionEn: "Unified routing to 200+ models with a single key.",
    descriptionZh: "一个密钥接入 200+ 全球主流模型。",
  },
  {
    id: "ollama",
    labelEn: "Ollama (Local)",
    labelZh: "Ollama（本机离线）",
    defaultModel: "qwen2.5:14b",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    requiresKey: false,
    descriptionEn: "100% offline local inference via Ollama — no API key required.",
    descriptionZh: "100% 本机离线推理，无需任何 API 密钥。",
  },
];

const DEFAULT_PROVIDER_PRESET: LlmProviderPreset = {
  id: "openai",
  labelEn: "OpenAI",
  labelZh: "OpenAI",
  defaultModel: "gpt-4.1-mini",
  requiresKey: true,
  descriptionEn: "Official OpenAI API (GPT-4.1 / GPT-4o series).",
  descriptionZh: "OpenAI 官方接口（GPT-4.1 / GPT-4o 系列）。",
};

export function getProviderPreset(id: LlmProviderId): LlmProviderPreset {
  return LLM_PROVIDER_PRESETS.find((preset) => preset.id === id) ?? DEFAULT_PROVIDER_PRESET;
}
