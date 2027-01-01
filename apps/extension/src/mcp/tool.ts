import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import { truncateText } from "@/background/tools/tool-result";
import type { McpCallResult, McpTool } from "./types";

const MAX_TOOL_NAME = 64;

/** Stable short hash (djb2, hex) used only to keep generated names within provider limits. */
function shortHash(input: string): string {
	let hash = 5381;
	for (let i = 0; i < input.length; i += 1) {
		hash = ((hash << 5) + hash + input.charCodeAt(i)) | 0;
	}
	return (hash >>> 0).toString(16).padStart(8, "0").slice(0, 8);
}

/** Builds the wire tool name `mcp__<slug>__<tool>` with sanitization and a length cap. */
export function mcpToolName(serverSlug: string, toolName: string): string {
	const sanitized = toolName.replace(/[^A-Za-z0-9_-]/g, "_");
	const full = `mcp__${serverSlug}__${sanitized}`;
	if (full.length <= MAX_TOOL_NAME) return full;
	const suffix = `__${shortHash(full)}`;
	return `${full.slice(0, MAX_TOOL_NAME - suffix.length)}${suffix}`;
}

function toAgentResult(result: McpCallResult, displayName: string): AgentToolResult {
	const content: (TextContent | ImageContent)[] = [];
	for (const block of result.content ?? []) {
		if (block.type === "text" && typeof block.text === "string") {
			content.push({ type: "text", text: truncateText(block.text) });
		} else if (block.type === "image" && typeof block.data === "string") {
			content.push({ type: "image", data: block.data, mimeType: block.mimeType || "image/png" });
		} else {
			content.push({ type: "text", text: truncateText(JSON.stringify(block)) });
		}
	}
	if (content.length === 0) content.push({ type: "text", text: "" });
	return {
		content,
		details: { mcpTool: displayName, isError: result.isError === true },
		isError: result.isError === true,
	};
}

/**
 * Converts one discovered MCP tool into an agent tool.
 * `call` performs the JSON-RPC `tools/call` against the owning server's client.
 */
export function createMcpAgentTool(
	serverSlug: string,
	tool: McpTool,
	call: (args: Record<string, unknown>) => Promise<McpCallResult>,
): AgentTool {
	const name = mcpToolName(serverSlug, tool.name);
	return {
		name,
		label: tool.name,
		description: tool.description
			? `[MCP:${serverSlug}] ${tool.description}`
			: `MCP tool ${tool.name} from ${serverSlug}`,
		parameters: (tool.inputSchema ?? { type: "object", properties: {} }) as AgentTool["parameters"],
		executionMode: "sequential",
		async execute(_toolCallId, params) {
			const args = (params ?? {}) as Record<string, unknown>;
			const result = await call(args);
			return toAgentResult(result, tool.name);
		},
	};
}
