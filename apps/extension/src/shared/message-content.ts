// Framework-free extraction of exportable text/images/tool views from persisted agent messages.
// IndexedDB records are a storage trust boundary: messages are asserted to the pi-ai shapes
// below once at this boundary, then individual fields are narrowed where legacy records may differ.
import type { MentionedTab } from "@/shared/types";

/** Structural subset of pi-ai message content blocks read by the exporter. */
type ContentBlock = {
	type?: unknown;
	text?: unknown;
	thinking?: unknown;
	data?: unknown;
	mimeType?: unknown;
	id?: unknown;
	name?: unknown;
	arguments?: unknown;
	argumentsError?: unknown;
};

type PersistedMessage = {
	role?: unknown;
	content?: unknown;
	toolCallId?: unknown;
	toolName?: unknown;
	isError?: unknown;
	errorMessage?: unknown;
};

function asMessage(value: unknown): PersistedMessage | null {
	return typeof value === "object" && value !== null ? (value as PersistedMessage) : null;
}

function asContentBlocks(content: unknown): ContentBlock[] {
	return Array.isArray(content) ? (content as ContentBlock[]) : [];
}

export function unescapeXml(text: string): string {
	return text
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&apos;", "'")
		.replaceAll("&#39;", "'")
		.replaceAll("&amp;", "&");
}

const TAB_TAG_RE = /<tab\s+id="(\d+)"\s+title="([^"]*)"\s+url="([^"]*)"\s*\/?>\s*(?:<\/tab>)?/g;

/** Parses the `<mentioned_tabs>` block persisted inside a user message. */
export function parseMentionedTabs(raw: string): MentionedTab[] {
	const blockMatch = /<mentioned_tabs>([\s\S]*?)<\/mentioned_tabs>/.exec(raw);
	const scope = blockMatch?.[1] ?? raw;
	const tabs: MentionedTab[] = [];
	for (const match of scope.matchAll(TAB_TAG_RE)) {
		const tabId = Number(match[1]);
		if (!Number.isFinite(tabId)) continue;
		tabs.push({ tabId, title: unescapeXml(match[2] ?? ""), url: unescapeXml(match[3] ?? "") });
	}
	return tabs;
}

/** Extracts the visible user text from the stable `<user_request>` envelope. */
export function extractUserText(raw: string): string {
	const match = /<user_request>([\s\S]*?)<\/user_request>/.exec(raw);
	if (match?.[1]) return match[1].trim();
	return raw.replace(/<mentioned_tabs>[\s\S]*?<\/mentioned_tabs>/g, "").trim();
}

/** Accepts both plain-string and block-array message content; joins text blocks. */
export function textFromContent(content: unknown): string {
	if (typeof content === "string") return content;
	return asContentBlocks(content)
		.filter(
			(block): block is ContentBlock & { text: string } => block.type === "text" && typeof block.text === "string",
		)
		.map((block) => block.text)
		.join("\n");
}

/** Collects image blocks as `data:` URLs from a user/toolResult content array. */
export function userImageSources(content: unknown): string[] {
	if (typeof content === "string") return [];
	const images: string[] = [];
	for (const block of asContentBlocks(content)) {
		if (block.type !== "image" || typeof block.data !== "string") continue;
		const mimeType = typeof block.mimeType === "string" && block.mimeType ? block.mimeType : "image/png";
		images.push(`data:${mimeType};base64,${block.data}`);
	}
	return images;
}

export interface ToolResultView {
	text: string;
	images: string[];
}

/** Extracts renderable text and image data URLs from a toolResult message. */
export function extractToolResultView(message: { content: unknown }): ToolResultView {
	const textParts: string[] = [];
	const images: string[] = [];
	for (const block of asContentBlocks(message.content)) {
		if (block.type === "text" && typeof block.text === "string") {
			textParts.push(block.text);
		} else if (block.type === "image" && typeof block.data === "string") {
			const mimeType = typeof block.mimeType === "string" && block.mimeType ? block.mimeType : "image/png";
			images.push(`data:${mimeType};base64,${block.data}`);
		}
	}
	return { text: textParts.join("\n"), images };
}

export type AssistantBlockView =
	| { kind: "text"; text: string }
	| { kind: "thinking"; thinking: string }
	| { kind: "toolCall"; id: string; name: string; argumentsText: string; argumentsError?: string };

export interface AssistantMessageView {
	textParts: string[];
	thinkingParts: string[];
	toolCalls: Array<{ id: string; name: string; argumentsText: string; argumentsError?: string }>;
	blocks: AssistantBlockView[];
	errorMessage?: string;
}

/** Ordered, lossy-free renderable view of an assistant message's content blocks. */
export function getAssistantMessageView(message: unknown): AssistantMessageView {
	const view: AssistantMessageView = { textParts: [], thinkingParts: [], toolCalls: [], blocks: [] };
	const persisted = asMessage(message);
	if (!persisted) return view;
	if (typeof persisted.errorMessage === "string") view.errorMessage = persisted.errorMessage;
	for (const block of asContentBlocks(persisted.content)) {
		if (block.type === "text" && typeof block.text === "string") {
			view.textParts.push(block.text);
			view.blocks.push({ kind: "text", text: block.text });
		} else if (block.type === "thinking" && typeof block.thinking === "string") {
			view.thinkingParts.push(block.thinking);
			view.blocks.push({ kind: "thinking", thinking: block.thinking });
		} else if (block.type === "toolCall") {
			const id = typeof block.id === "string" ? block.id : "";
			const name = typeof block.name === "string" && block.name ? block.name : "tool";
			const argumentsText = safeJson(block.arguments ?? {});
			const argumentsError = typeof block.argumentsError === "string" ? block.argumentsError : undefined;
			view.toolCalls.push({ id, name, argumentsText, argumentsError });
			view.blocks.push({ kind: "toolCall", id, name, argumentsText, argumentsError });
		}
		// Unknown blocks are skipped here; raw JSON export still preserves the original message.
	}
	return view;
}

/** Reads `message.content` at the persisted boundary; non-objects yield undefined. */
export function messageContent(message: unknown): unknown {
	return asMessage(message)?.content;
}

/** Reads the discriminant role of a persisted message; returns "" for malformed records. */
export function messageRole(message: unknown): string {
	const persisted = asMessage(message);
	return persisted && typeof persisted.role === "string" ? persisted.role : "";
}

/** Reads toolResult correlation fields from a persisted message. */
export function toolResultFields(message: unknown): { toolCallId: string; toolName: string; isError: boolean } {
	const persisted = asMessage(message);
	return {
		toolCallId: persisted && typeof persisted.toolCallId === "string" ? persisted.toolCallId : "",
		toolName: persisted && typeof persisted.toolName === "string" && persisted.toolName ? persisted.toolName : "tool",
		isError: persisted?.isError === true,
	};
}

/** Pretty JSON for export blocks, falling back to String() on circular values. */
export function safeJson(value: unknown): string {
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
}
