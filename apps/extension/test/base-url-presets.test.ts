import { describe, expect, it } from "vitest";
import {
	BASE_URL_PRESETS,
	filterBaseUrlPresets,
	resolveProtocolForPreset,
} from "@/options/components/base-url-presets";

describe("Base URL presets", () => {
	it("includes first-party, mainland China, and aggregator endpoints", () => {
		const urls = BASE_URL_PRESETS.map((preset) => preset.url);
		expect(urls).toEqual(
			expect.arrayContaining([
				"https://api.anthropic.com",
				"https://api.openai.com/v1",
				"https://generativelanguage.googleapis.com/v1beta/openai",
				"https://api.x.ai/v1",
				"https://dashscope.aliyuncs.com/compatible-mode/v1",
				"https://ark.cn-beijing.volces.com/api/v3",
				"https://open.bigmodel.cn/api/paas/v4",
				"https://api.deepseek.com",
				"https://openrouter.ai/api/v1",
			]),
		);
	});

	it("filters by Chinese vendor names, aliases, and group terms", () => {
		expect(filterBaseUrlPresets("智谱").map((preset) => preset.id)).toEqual(["zhipu-bigmodel"]);
		expect(filterBaseUrlPresets("moonshot").map((preset) => preset.id)).toEqual([
			"moonshot-kimi-openai",
			"moonshot-kimi-anthropic",
		]);
		expect(filterBaseUrlPresets("中国").length).toBeGreaterThanOrEqual(12);
		expect(filterBaseUrlPresets("聚合").length).toBeGreaterThanOrEqual(3);
	});

	it("uses the preset's first protocol when the current protocol is unsupported", () => {
		const anthropicPreset = BASE_URL_PRESETS.find((preset) => preset.id === "anthropic-official")!;
		const openAiPreset = BASE_URL_PRESETS.find((preset) => preset.id === "openai-official")!;
		const openAiOnlyPreset = BASE_URL_PRESETS.find((preset) => preset.id === "deepseek-openai")!;

		expect(resolveProtocolForPreset(anthropicPreset, "openai-compatible")).toBe("anthropic-compatible");
		expect(resolveProtocolForPreset(anthropicPreset, "anthropic-compatible")).toBe("anthropic-compatible");
		expect(resolveProtocolForPreset(openAiPreset, "anthropic-compatible")).toBe("openai-compatible");
		expect(resolveProtocolForPreset(openAiOnlyPreset, "openai-compatible")).toBe("openai-compatible");
	});
});
