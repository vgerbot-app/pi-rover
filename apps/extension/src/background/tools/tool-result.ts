import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";

export const MAX_TEXT_CHARS = 50_000;

export function truncateText(text: string, limit = MAX_TEXT_CHARS): string {
	if (text.length <= limit) return text;
	return `${text.slice(0, limit)}\n…[output truncated]`;
}

/** Standard text tool result with opaque details for the UI. */
export function textResult(text: string, details: Record<string, unknown> = {}): AgentToolResult {
	const clipped = truncateText(text);
	const content: TextContent[] = [{ type: "text", text: clipped }];
	return { content, details: { truncated: text.length > MAX_TEXT_CHARS, ...details } };
}

/** Image (PNG base64, no data URL prefix) tool result. */
export function imageResult(
	base64Png: string,
	details: Record<string, unknown> = {},
	caption?: string,
): AgentToolResult {
	const content: (TextContent | ImageContent)[] = [];
	if (caption) content.push({ type: "text", text: caption });
	content.push({
		type: "image",
		data: base64Png,
		mimeType: "image/png",
	});
	return { content, details: { hasImage: true, ...details } };
}

/** Error result that keeps the stable English message in model-facing content. */
export function errorResult(message: string, details: Record<string, unknown> = {}): AgentToolResult {
	return {
		content: [{ type: "text", text: `Error: ${message}` }],
		details: { error: message, ...details },
		isError: true,
	};
}
