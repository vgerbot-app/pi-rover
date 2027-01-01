import {
	type Api,
	createModels,
	createProvider,
	type Model,
	type Models,
	type ProviderStreams,
} from "@earendil-works/pi-ai";
// Use the static API modules, not the `.lazy` wrappers: lazy loading emits dynamic
// imports whose Vite preload helper touches `document`, which does not exist in
// the MV3 service worker.
import * as anthropicMessagesApi from "@earendil-works/pi-ai/api/anthropic-messages";
import * as openAICompletionsApi from "@earendil-works/pi-ai/api/openai-completions";
import type { ModelProfile } from "@/shared/types";

export interface ModelRuntime {
	models: Models;
	model: Model<Api>;
	providerId: string;
}

/**
 * Builds an isolated pi-ai provider + Models registry for one stored profile.
 * A fresh registry per run keeps per-request key overrides and provider state
 * scoped to the conversation run; the service worker may rebuild after restart.
 */
export function buildModelRuntime(profile: ModelProfile): ModelRuntime {
	const providerId = `pi_browser_${profile.id}`;
	const apiName = profile.protocol === "openai-compatible" ? "openai-completions" : "anthropic-messages";
	const baseUrl = profile.baseUrl.trim().replace(/\/+$/, "");

	const model = {
		id: profile.model,
		name: profile.label,
		api: apiName,
		provider: providerId,
		baseUrl,
		reasoning: false,
		input: ["text", "image"] as ("text" | "image")[],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: profile.contextWindow,
		maxTokens: profile.maxTokens,
		headers: profile.extraHeaders ?? {},
	} as unknown as Model<Api>;

	const api: ProviderStreams =
		profile.protocol === "openai-compatible"
			? (openAICompletionsApi as unknown as ProviderStreams)
			: (anthropicMessagesApi as unknown as ProviderStreams);

	const provider = createProvider({
		id: providerId,
		name: profile.label,
		baseUrl,
		auth: {
			apiKey: {
				name: `${profile.label} API key`,
				// Must be declared: the models layer resolves auth before per-request key overrides.
				resolve: async () => ({
					auth: { apiKey: profile.apiKey ? profile.apiKey : "pi-browser-no-key" },
				}),
			},
		},
		models: [model],
		api,
	} as Parameters<typeof createProvider>[0]);

	const models = createModels();
	models.setProvider(provider);
	return { models, model, providerId };
}

export interface ModelTestResult {
	ok: boolean;
	model?: string;
	error?: string;
}

/** Minimal completion used by the Options "Test" button. Never logs the apiKey. */
export async function testModelProfile(profile: ModelProfile): Promise<ModelTestResult> {
	try {
		const runtime = buildModelRuntime(profile);
		const response = await runtime.models.completeSimple(
			runtime.model,
			{
				messages: [{ role: "user", content: "Reply with OK.", timestamp: Date.now() }],
			},
			{ maxTokens: 16, signal: AbortSignal.timeout(20000) },
		);
		return { ok: true, model: typeof response.model === "string" ? response.model : profile.model };
	} catch (error) {
		return { ok: false, error: error instanceof Error ? error.message : String(error) };
	}
}
