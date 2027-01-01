// Pure Markdown/JSON serialization for conversation export; no DOM or extension APIs.
import {
	extractToolResultView,
	extractUserText,
	getAssistantMessageView,
	messageContent,
	messageRole,
	parseMentionedTabs,
	safeJson,
	textFromContent,
	toolResultFields,
	userImageSources,
} from "@/shared/message-content";
import type { ConversationRecord } from "@/shared/types";

export const EXPORT_FORMAT_MD = "text/markdown;charset=utf-8";
export const EXPORT_FORMAT_JSON = "application/json;charset=utf-8";

/** Local-time `YYYY-MM-DD HH:mm` for export headings. */
export function formatExportTimestamp(ms: number): string {
	if (!Number.isFinite(ms)) return String(ms);
	const date = new Date(ms);
	const datePart = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
	return `${datePart} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function pad2(value: number): string {
	return String(value).padStart(2, "0");
}

/** Local-time compact suffix `YYYYMMDD-HHMM` for filenames. */
function filenameTimestamp(ms: number): string {
	const date = new Date(ms);
	return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}`;
}

/** Sanitizes a title into a cross-platform file stem and appends a timestamp suffix. */
export function buildExportFilename(title: string, extension: "md" | "json", now: number): string {
	const stem = (title ?? "")
		.replace(/[\\/:*?"<>|\r\n\t]+/g, "_")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 80)
		.trim();
	return `${stem || "conversation"}-${filenameTimestamp(now)}.${extension}`;
}

export interface ConversationExportEnvelope {
	format: "pi-rover-conversation";
	version: 1;
	exportedAt: string;
	conversation: ConversationRecord;
}

export interface ConversationBundleEnvelope {
	format: "pi-rover-conversations";
	version: 1;
	exportedAt: string;
	count: number;
	conversations: ConversationRecord[];
}

/** Full-fidelity single-conversation JSON envelope. */
export function conversationToJson(record: ConversationRecord, now: number): string {
	const envelope: ConversationExportEnvelope = {
		format: "pi-rover-conversation",
		version: 1,
		exportedAt: new Date(now).toISOString(),
		conversation: record,
	};
	return JSON.stringify(envelope, null, 2);
}

/** Full-fidelity bundle of every exported conversation. */
export function conversationsToJson(records: ConversationRecord[], now: number): string {
	const envelope: ConversationBundleEnvelope = {
		format: "pi-rover-conversations",
		version: 1,
		exportedAt: new Date(now).toISOString(),
		count: records.length,
		conversations: records,
	};
	return JSON.stringify(envelope, null, 2);
}

/** UI-supplied localized labels for the Markdown scaffolding; message roles stay fixed English. */
export interface MarkdownLabels {
	exportedAt: string;
	createdAt: string;
	updatedAt: string;
	status: string;
	conversationId: string;
	mentionedTabs: string;
	toolInput: string;
	toolResult: string;
	thinking: string;
	error: string;
}

function detailsBlock(summary: string, body: string): string {
	return `<details>\n<summary>${summary}</summary>\n\n${body}\n\n</details>`;
}

function renderUser(message: unknown, labels: MarkdownLabels): string {
	const content = messageContent(message);
	const raw = textFromContent(content);
	const tabs = parseMentionedTabs(raw);
	const text = extractUserText(raw);
	const images = userImageSources(content);

	const parts: string[] = ["## User", ""];
	if (tabs.length > 0) {
		parts.push(`**${labels.mentionedTabs}**`);
		for (const tab of tabs) parts.push(`- [${tab.title || tab.url}](${tab.url})`);
		parts.push("");
	}
	if (text) parts.push(text, "");
	for (const src of images) parts.push(`![image](${src})`, "");
	if (!text && images.length === 0 && tabs.length === 0) parts.push("_(empty)_", "");
	return parts.join("\n").trimEnd();
}

function renderToolResultBody(resultMessage: unknown, labels: MarkdownLabels): string {
	const view = extractToolResultView({ content: messageContent(resultMessage) });
	const fields = toolResultFields(resultMessage);
	const bodyParts: string[] = [];
	bodyParts.push(`**${labels.toolResult}${fields.isError ? " ⚠" : ""}**`, "");
	bodyParts.push("```", view.text || "_(empty)_", "```");
	for (const src of view.images) bodyParts.push("", `![tool-result-image](${src})`);
	return bodyParts.join("\n");
}

function renderAssistant(
	message: unknown,
	labels: MarkdownLabels,
	results: Map<string, unknown>,
	consumed: Set<string>,
): string {
	const view = getAssistantMessageView(message);
	const parts: string[] = ["## Assistant", ""];

	if (view.blocks.length === 0 && !view.errorMessage) {
		parts.push("_(empty)_");
		return parts.join("\n");
	}

	for (const block of view.blocks) {
		if (block.kind === "text") {
			if (block.text) parts.push(block.text, "");
			continue;
		}
		if (block.kind === "thinking") {
			parts.push(detailsBlock(labels.thinking, block.thinking), "");
			continue;
		}
		const body: string[] = [];
		body.push(`**${labels.toolInput}**`, "");
		body.push("```json", block.argumentsText, "```");
		if (block.argumentsError) body.push("", `> ⚠ ${block.argumentsError}`);
		const result = results.get(block.id);
		if (result !== undefined) {
			consumed.add(block.id);
			body.push("", renderToolResultBody(result, labels));
		}
		parts.push(detailsBlock(`🛠 ${block.name}${block.argumentsError ? " ⚠" : ""}`, body.join("\n")), "");
	}

	if (view.errorMessage) parts.push(`> ⚠ ${labels.error}: ${view.errorMessage}`, "");
	return parts.join("\n").trimEnd();
}

function renderOrphanToolResult(message: unknown, labels: MarkdownLabels): string {
	const fields = toolResultFields(message);
	const view = extractToolResultView({ content: messageContent(message) });
	const body: string[] = [view.text || "_(empty)_"];
	for (const src of view.images) body.push("", `![tool-result-image](${src})`);
	return [
		`## Tool result: ${fields.toolName}`,
		"",
		detailsBlock(`${labels.toolResult}${fields.isError ? " ⚠" : ""}`, body.join("\n")),
	].join("\n");
}

function renderSystem(message: unknown): string {
	const text = textFromContent(messageContent(message));
	return ["## System", "", text || "_(empty)_"].join("\n");
}

function renderUnknown(message: unknown): string {
	const role = messageRole(message) || "unknown";
	return [`## ${role}`, "", "```json", safeJson(message), "```"].join("\n");
}

/** Renders one conversation to self-contained Markdown (images inlined as data URLs). */
export function conversationToMarkdown(record: ConversationRecord, labels: MarkdownLabels, now: number): string {
	const header = [
		`# ${record.title.trim() || "Conversation"}`,
		"",
		`- ${labels.exportedAt}: ${formatExportTimestamp(now)}`,
		`- ${labels.createdAt}: ${formatExportTimestamp(record.createdAt)}`,
		`- ${labels.updatedAt}: ${formatExportTimestamp(record.updatedAt)}`,
		`- ${labels.status}: ${record.status}`,
		`- ${labels.conversationId}: \`${record.id}\``,
	];
	if (record.errorMessage) header.push(`- ${labels.error}: ${record.errorMessage}`);

	const messages = Array.isArray(record.messages) ? record.messages : [];

	const results = new Map<string, unknown>();
	for (const message of messages) {
		if (messageRole(message) !== "toolResult") continue;
		const fields = toolResultFields(message);
		if (fields.toolCallId) results.set(fields.toolCallId, message);
	}

	const consumed = new Set<string>();
	const blocks: string[] = [];
	for (const message of messages) {
		const role = messageRole(message);
		if (role === "user") blocks.push(renderUser(message, labels));
		else if (role === "assistant") blocks.push(renderAssistant(message, labels, results, consumed));
		else if (role === "toolResult") {
			const id = toolResultFields(message).toolCallId;
			if (id && consumed.has(id)) continue;
			if (id) consumed.add(id);
			blocks.push(renderOrphanToolResult(message, labels));
		} else if (role === "system") blocks.push(renderSystem(message));
		else blocks.push(renderUnknown(message));
	}
	if (blocks.length === 0) blocks.push("_(no messages)_");

	return `${header.join("\n")}\n\n---\n\n${blocks.join("\n\n---\n\n")}\n`;
}
