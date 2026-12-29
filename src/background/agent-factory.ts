import { Agent, type AgentMessage, type AgentTool } from "@earendil-works/pi-agent-core";
import { type BrowserBackend, createBrowserBackend } from "@/background/browser-backend";
import { buildModelRuntime } from "@/background/model-runtime";
import { createPermissionBeforeToolCall } from "@/background/permission-broker";
import { buildSystemPrompt } from "@/background/system-prompt";
import { createBrowserTools } from "@/background/tools/browser-tools";
import { mcpManager } from "@/mcp/manager";
import type { LocaleCode, MentionedTab, ModelProfile } from "@/shared/types";

export interface RunAgentInput {
	conversationId: string;
	profile: ModelProfile;
	history: unknown[];
	mentionedTabs: MentionedTab[];
	locale: LocaleCode;
	onWaitingChange?: (waiting: boolean) => void;
}

export interface RunAgentBundle {
	agent: Agent;
	backend: BrowserBackend;
	tools: AgentTool[];
}

/**
 * Constructs one Agent for one user turn: fresh model runtime, one browser
 * backend for the whole run, browser + MCP tools, and the permission gate.
 * The Agent is rebuilt per SW lifetime; history is replayed from IndexedDB.
 */
export async function createRunAgent(input: RunAgentInput): Promise<RunAgentBundle> {
	const runtime = buildModelRuntime(input.profile);
	const backend = createBrowserBackend();
	const browserTools = createBrowserTools({
		conversationId: input.conversationId,
		mentionedTabs: input.mentionedTabs,
		backend,
	});
	const mcpTools = await mcpManager.getTools();
	const tools = [...browserTools, ...mcpTools];

	const systemPrompt = buildSystemPrompt({ mentionedTabs: input.mentionedTabs, locale: input.locale });
	const permissionHook = createPermissionBeforeToolCall({
		conversationId: input.conversationId,
		mentionedTabs: input.mentionedTabs,
		onWaitingChange: input.onWaitingChange,
	});

	const agent = new Agent({
		streamFn: (model, context, options) => runtime.models.streamSimple(model, context, options),
		initialState: {
			model: runtime.model,
			messages: input.history as AgentMessage[],
			tools,
			systemPrompt,
		},
		beforeToolCall: permissionHook,
		toolExecution: "sequential",
	});
	return { agent, backend, tools };
}
