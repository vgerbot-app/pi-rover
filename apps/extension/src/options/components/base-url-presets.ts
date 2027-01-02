import type { ModelProtocol } from "@/shared/types";

export type BaseUrlGroupId = "official" | "china" | "aggregators";

export interface BaseUrlPreset {
	id: string;
	label: string;
	url: string;
	group: BaseUrlGroupId;
	/** Search aliases: Chinese/English vendor names and common product names. */
	keywords: string;
	protocols: readonly ModelProtocol[];
}

export const BASE_URL_GROUP_ORDER: readonly BaseUrlGroupId[] = ["official", "china", "aggregators"];

/**
 * Preset roots are chosen for the SDK protocol used by this extension:
 * - OpenAI SDK appends `/chat/completions`.
 * - Anthropic SDK appends `/v1/messages`.
 * Therefore an Anthropic-compatible preset points at the root that already
 * includes any vendor-specific compatibility prefix (for example `/anthropic`).
 */
export const BASE_URL_PRESETS: readonly BaseUrlPreset[] = [
	// Official first-party APIs.
	// Note: the OpenAI SDK appends `/chat/completions`, while the Anthropic SDK
	// appends `/v1/messages`; roots below follow each vendor's SDK examples.
	{
		id: "anthropic-official",
		label: "Anthropic Claude",
		url: "https://api.anthropic.com",
		group: "official",
		keywords: "anthropic claude 克劳德",
		protocols: ["anthropic-compatible"],
	},
	{
		id: "openai-official",
		label: "OpenAI",
		url: "https://api.openai.com/v1",
		group: "official",
		keywords: "openai chatgpt gpt",
		protocols: ["openai-compatible"],
	},
	{
		id: "gemini-official",
		label: "Google Gemini",
		url: "https://generativelanguage.googleapis.com/v1beta/openai",
		group: "official",
		keywords: "google gemini 谷歌",
		protocols: ["openai-compatible"],
	},
	{
		id: "xai-grok-official",
		label: "xAI Grok",
		url: "https://api.x.ai/v1",
		group: "official",
		keywords: "xai grok 马斯克",
		protocols: ["openai-compatible"],
	},

	// Mainland China model vendors and their official compatible endpoints.
	{
		id: "deepseek-openai",
		label: "DeepSeek",
		url: "https://api.deepseek.com",
		group: "china",
		keywords: "deepseek 深度求索",
		protocols: ["openai-compatible"],
	},
	{
		id: "deepseek-anthropic",
		label: "DeepSeek (Anthropic)",
		url: "https://api.deepseek.com/anthropic",
		group: "china",
		keywords: "deepseek anthropic 深度求索 claude",
		protocols: ["anthropic-compatible"],
	},
	{
		id: "aliyun-bailian-openai",
		label: "阿里云百炼 Qwen",
		url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
		group: "china",
		keywords: "alibaba aliyun dashscope bailian qwen tongyi 阿里 阿里云 百炼 通义千问",
		protocols: ["openai-compatible"],
	},
	{
		id: "aliyun-bailian-anthropic",
		label: "阿里云百炼 Qwen (Anthropic)",
		url: "https://dashscope.aliyuncs.com/apps/anthropic",
		group: "china",
		keywords: "alibaba aliyun dashscope bailian qwen anthropic 阿里 阿里云 百炼 通义千问 claude",
		protocols: ["anthropic-compatible"],
	},
	{
		id: "volcengine-ark-openai",
		label: "火山方舟 豆包 Ark",
		url: "https://ark.cn-beijing.volces.com/api/v3",
		group: "china",
		keywords: "volcengine ark doubao bytedance 火山引擎 火山方舟 豆包 字节",
		protocols: ["openai-compatible"],
	},
	{
		id: "volcengine-ark-anthropic",
		label: "火山方舟 豆包 Ark (Anthropic)",
		url: "https://ark.cn-beijing.volces.com/api/compatible",
		group: "china",
		keywords: "volcengine ark doubao anthropic claude 火山引擎 火山方舟 豆包 字节",
		protocols: ["anthropic-compatible"],
	},
	{
		id: "zhipu-bigmodel",
		label: "智谱 GLM BigModel",
		url: "https://open.bigmodel.cn/api/paas/v4",
		group: "china",
		keywords: "zhipu glm chatglm bigmodel 智谱",
		protocols: ["openai-compatible"],
	},
	{
		id: "moonshot-kimi-openai",
		label: "月之暗面 Kimi",
		url: "https://api.moonshot.cn/v1",
		group: "china",
		keywords: "moonshot kimi 月之暗面",
		protocols: ["openai-compatible"],
	},
	{
		id: "moonshot-kimi-anthropic",
		label: "月之暗面 Kimi (Anthropic)",
		url: "https://api.moonshot.cn/anthropic",
		group: "china",
		keywords: "moonshot kimi anthropic claude 月之暗面",
		protocols: ["anthropic-compatible"],
	},
	{
		id: "minimax-cn-openai",
		label: "MiniMax 国内",
		url: "https://api.minimax.cn/v1",
		group: "china",
		keywords: "minimax hailuo 海螺",
		protocols: ["openai-compatible"],
	},
	{
		id: "minimax-cn-anthropic",
		label: "MiniMax 国内 (Anthropic)",
		url: "https://api.minimax.cn/anthropic",
		group: "china",
		keywords: "minimax hailuo anthropic 海螺 claude",
		protocols: ["anthropic-compatible"],
	},
	{
		id: "baidu-qianfan",
		label: "百度智能云千帆",
		url: "https://qianfan.baidubce.com/v2",
		group: "china",
		keywords: "baidu qianfan ernie wenxin 百度 千帆 文心",
		protocols: ["openai-compatible"],
	},
	{
		id: "tencent-hunyuan",
		label: "腾讯混元",
		url: "https://api.hunyuan.cloud.tencent.com/v1",
		group: "china",
		keywords: "tencent hunyuan 腾讯 混元",
		protocols: ["openai-compatible"],
	},
	{
		id: "tencent-tokenhub-openai",
		label: "腾讯云 TokenHub",
		url: "https://tokenhub.tencentmaas.com/v1",
		group: "china",
		keywords: "tencent tokenhub 腾讯 混元 deepseek glm kimi minimax 聚合",
		protocols: ["openai-compatible"],
	},
	{
		id: "tencent-tokenhub-anthropic",
		label: "腾讯云 TokenHub (Anthropic)",
		url: "https://tokenhub.tencentmaas.com",
		group: "china",
		keywords: "tencent tokenhub anthropic claude 腾讯 混元 deepseek glm kimi minimax 聚合",
		protocols: ["anthropic-compatible"],
	},
	{
		id: "iflytek-spark",
		label: "讯飞星火 Spark",
		url: "https://spark-api-open.xf-yun.com/v1",
		group: "china",
		keywords: "iflytek xunfei spark 讯飞 星火",
		protocols: ["openai-compatible"],
	},
	{
		id: "baichuan",
		label: "百川智能 Baichuan",
		url: "https://api.baichuan-ai.com/v1",
		group: "china",
		keywords: "baichuan 百川",
		protocols: ["openai-compatible"],
	},
	{
		id: "stepfun",
		label: "阶跃星辰 StepFun",
		url: "https://api.stepfun.com/v1",
		group: "china",
		keywords: "stepfun step 阶跃星辰",
		protocols: ["openai-compatible"],
	},
	{
		id: "siliconflow-cn",
		label: "硅基流动 SiliconFlow",
		url: "https://api.siliconflow.cn/v1",
		group: "china",
		keywords: "siliconflow 硅基流动",
		protocols: ["openai-compatible"],
	},

	// International aggregators, inference clouds and OpenAI-compatible platforms.
	{
		id: "openrouter-openai",
		label: "OpenRouter",
		url: "https://openrouter.ai/api/v1",
		group: "aggregators",
		keywords: "openrouter router aggregator 聚合 代理",
		protocols: ["openai-compatible"],
	},
	{
		id: "openrouter-anthropic",
		label: "OpenRouter (Anthropic)",
		url: "https://openrouter.ai/api",
		group: "aggregators",
		keywords: "openrouter anthropic claude router aggregator 聚合 代理",
		protocols: ["anthropic-compatible"],
	},
	{
		id: "302ai",
		label: "302.AI",
		url: "https://api.302.ai/v1",
		group: "aggregators",
		keywords: "302.ai 302ai aggregator proxy 聚合 代理",
		protocols: ["openai-compatible"],
	},
	{
		id: "aihubmix",
		label: "AIHubMix",
		url: "https://aihubmix.com/v1",
		group: "aggregators",
		keywords: "aihubmix inferera aggregator proxy 聚合 代理",
		protocols: ["openai-compatible"],
	},
	{
		id: "groq",
		label: "Groq",
		url: "https://api.groq.com/openai/v1",
		group: "aggregators",
		keywords: "groq inference lpu",
		protocols: ["openai-compatible"],
	},
	{
		id: "together-ai",
		label: "Together AI",
		url: "https://api.together.ai/v1",
		group: "aggregators",
		keywords: "together ai inference",
		protocols: ["openai-compatible"],
	},
	{
		id: "fireworks-ai",
		label: "Fireworks AI",
		url: "https://api.fireworks.ai/inference/v1",
		group: "aggregators",
		keywords: "fireworks ai inference",
		protocols: ["openai-compatible"],
	},
	{
		id: "deepinfra",
		label: "DeepInfra",
		url: "https://api.deepinfra.com/v1/openai",
		group: "aggregators",
		keywords: "deepinfra inference",
		protocols: ["openai-compatible"],
	},
	{
		id: "cerebras",
		label: "Cerebras",
		url: "https://api.cerebras.ai/v1",
		group: "aggregators",
		keywords: "cerebras inference wafer",
		protocols: ["openai-compatible"],
	},
	{
		id: "sambanova",
		label: "SambaNova",
		url: "https://api.sambanova.ai/v1",
		group: "aggregators",
		keywords: "sambanova inference",
		protocols: ["openai-compatible"],
	},
	{
		id: "mistral",
		label: "Mistral AI",
		url: "https://api.mistral.ai/v1",
		group: "aggregators",
		keywords: "mistral le chat",
		protocols: ["openai-compatible"],
	},
	{
		id: "nvidia-nim",
		label: "NVIDIA NIM",
		url: "https://integrate.api.nvidia.com/v1",
		group: "aggregators",
		keywords: "nvidia nim integrate inference",
		protocols: ["openai-compatible"],
	},
	{
		id: "novita-ai",
		label: "Novita AI",
		url: "https://api.novita.ai/v3/openai",
		group: "aggregators",
		keywords: "novita ai inference",
		protocols: ["openai-compatible"],
	},
	{
		id: "huggingface-router",
		label: "Hugging Face Router",
		url: "https://router.huggingface.co/v1",
		group: "aggregators",
		keywords: "hugging face huggingface hf router inference providers",
		protocols: ["openai-compatible"],
	},
	{
		id: "perplexity",
		label: "Perplexity",
		url: "https://api.perplexity.ai",
		group: "aggregators",
		keywords: "perplexity sonar search",
		protocols: ["openai-compatible"],
	},
];

const GROUP_SEARCH_TERMS: Record<BaseUrlGroupId, string> = {
	official: "official first-party 官方",
	china: "china chinese mainland 中国 中国内地 中国大陆 国内",
	aggregators: "aggregator aggregators proxy router 聚合 代理商 中转",
};

/** Case-insensitive match across display name, URL, vendor aliases and group. */
export function filterBaseUrlPresets(query: string): readonly BaseUrlPreset[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return BASE_URL_PRESETS;
	return BASE_URL_PRESETS.filter((preset) =>
		[preset.label, preset.url, preset.keywords, preset.group, GROUP_SEARCH_TERMS[preset.group]]
			.join(" ")
			.toLowerCase()
			.includes(needle),
	);
}

/** Keep the current protocol when the preset supports it; otherwise switch to the preset's first supported protocol. */
export function resolveProtocolForPreset(preset: BaseUrlPreset, current: ModelProtocol): ModelProtocol {
	return preset.protocols.includes(current) ? current : preset.protocols[0];
}
