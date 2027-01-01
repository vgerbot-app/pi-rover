import { describe, expect, it } from "vitest";
import {
	buildExportFilename,
	conversationsToJson,
	conversationToJson,
	conversationToMarkdown,
	type MarkdownLabels,
} from "@/shared/conversation-export";
import type { ConversationRecord } from "@/shared/types";

const LABELS: MarkdownLabels = {
	exportedAt: "L_EXPORTED",
	createdAt: "L_CREATED",
	updatedAt: "L_UPDATED",
	status: "L_STATUS",
	conversationId: "L_ID",
	mentionedTabs: "L_TABS",
	toolInput: "L_TOOLINPUT",
	toolResult: "L_TOOLRESULT",
	thinking: "L_THINK",
	error: "L_ERROR",
};

const NOW = Date.parse("2026-12-31T06:05:00.000Z");

function record(messages: unknown, patch: Partial<ConversationRecord> = {}): ConversationRecord {
	return {
		id: "conv_test_1",
		title: "测试对话",
		modelProfileId: null,
		status: "idle",
		createdAt: 0,
		updatedAt: 0,
		messages,
		...patch,
	} as ConversationRecord;
}

function render(messages: unknown, patch?: Partial<ConversationRecord>): string {
	return conversationToMarkdown(record(messages, patch), LABELS, NOW);
}

describe("conversationToMarkdown", () => {
	it("renders the header and a plain user string message", () => {
		const md = render([{ role: "user", content: "你好", timestamp: 1 }]);
		expect(md).toContain("# 测试对话");
		expect(md).toContain("conv_test_1");
		expect(md).toContain("- L_STATUS: idle");
		expect(md).toMatch(/- L_EXPORTED: \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
		expect(md).toContain("## User");
		expect(md).toContain("你好");
	});

	it("strips the mentioned_tabs envelope and renders unescaped tab links", () => {
		const raw =
			"前缀\n<mentioned_tabs>" +
			'<tab id="7" title="Example &amp; Co" url="https://example.com/a?x=1&amp;y=2"/>' +
			"</mentioned_tabs>\n正文";
		const md = render([{ role: "user", content: raw }]);
		expect(md).toContain("[Example & Co](https://example.com/a?x=1&y=2)");
		expect(md).toContain("前缀");
		expect(md).toContain("正文");
		expect(md).not.toContain("<mentioned_tabs>");
		expect(md).not.toContain("&amp;");
	});

	it("renders thinking before the answer, each in its own block", () => {
		const md = render([
			{
				role: "assistant",
				content: [
					{ type: "thinking", thinking: "秘密推理" },
					{ type: "text", text: "答案" },
				],
			},
		]);
		const thinkingIndex = md.indexOf("秘密推理");
		const answerIndex = md.indexOf("答案");
		expect(thinkingIndex).toBeGreaterThan(-1);
		expect(answerIndex).toBeGreaterThan(thinkingIndex);
		const detailsStart = md.lastIndexOf("<details>", thinkingIndex);
		const detailsEnd = md.indexOf("</details>", thinkingIndex);
		expect(md.slice(detailsStart, detailsEnd)).toContain("<summary>L_THINK</summary>");
	});

	it("pairs a toolCall with its toolResult inside one details block", () => {
		const md = render([
			{
				role: "assistant",
				content: [{ type: "toolCall", id: "call_1", name: "browser.navigate", arguments: { url: "https://x" } }],
			},
			{
				role: "toolResult",
				toolCallId: "call_1",
				toolName: "browser.navigate",
				isError: false,
				content: [{ type: "text", text: "OK" }],
			},
		]);
		expect(md).toContain("browser.navigate");
		expect(md).toContain('"url": "https://x"');
		expect(md).toContain("L_TOOLINPUT");
		expect(md).toContain("L_TOOLRESULT");
		const toolCallIndex = md.indexOf("browser.navigate");
		const start = md.lastIndexOf("<details>", toolCallIndex);
		const end = md.indexOf("</details>", toolCallIndex);
		expect(md.slice(start, end)).toContain("OK");
		// Paired result must not render again as an orphan section.
		expect(md.match(/## Tool result/g) ?? []).toHaveLength(0);
	});

	it("renders an orphan toolResult as its own section", () => {
		const md = render([
			{
				role: "toolResult",
				toolCallId: "orphan",
				toolName: "browser.snapshot",
				isError: false,
				content: [{ type: "text", text: "snapshot text" }],
			},
		]);
		expect(md).toContain("## Tool result: browser.snapshot");
		expect(md).toContain("snapshot text");
	});

	it("marks error tool results with a warning sign", () => {
		const md = render([
			{
				role: "toolResult",
				toolCallId: "x",
				toolName: "browser.click",
				isError: true,
				content: [{ type: "text", text: "boom" }],
			},
		]);
		expect(md).toContain("⚠");
	});

	it("inlines user and tool result images as data URLs", () => {
		const md = render([
			{
				role: "user",
				content: [
					{ type: "text", text: "看图" },
					{ type: "image", mimeType: "image/png", data: "QUJD" },
				],
			},
			{
				role: "toolResult",
				toolCallId: "c1",
				toolName: "browser.screenshot",
				isError: false,
				content: [{ type: "image", mimeType: "image/jpeg", data: "SKlQ" }],
			},
			{
				role: "assistant",
				content: [{ type: "toolCall", id: "c1", name: "browser.screenshot", arguments: {} }],
			},
		]);
		expect(md).toContain("![image](data:image/png;base64,QUJD)");
		expect(md).toContain("![tool-result-image](data:image/jpeg;base64,SKlQ)");
	});

	it("renders system and unknown roles without throwing", () => {
		const md = render([
			{ role: "system", content: "sys" },
			{ role: "future_role", hello: { a: 1 } },
		]);
		expect(md).toContain("## System");
		expect(md).toContain("sys");
		expect(md).toContain("## future_role");
		expect(md).toContain('"a": 1');
	});

	it("survives malformed records and messages", () => {
		expect(render(null as unknown as unknown[])).toContain("_(no messages)_");
		const emptyUser = render([{ role: "user" }]);
		expect(emptyUser).toContain("## User");
		expect(emptyUser).toContain("_(empty)_");
		const weirdAssistant = render([{ role: "assistant", content: [{ type: "weird" }] }]);
		expect(weirdAssistant).toContain("## Assistant");
	});

	it("passes through error status and errorMessage", () => {
		const md = render([], { status: "error", errorMessage: "boom" });
		expect(md).toContain("- L_STATUS: error");
		expect(md).toContain("boom");
	});
});

describe("JSON export", () => {
	it("wraps a single conversation in a parseable envelope", () => {
		const json = conversationToJson(record([{ role: "user", content: "hi" }]), NOW);
		const parsed = JSON.parse(json) as {
			format: string;
			version: number;
			exportedAt: string;
			conversation: ConversationRecord;
		};
		expect(parsed.format).toBe("pi-rover-conversation");
		expect(parsed.version).toBe(1);
		expect(parsed.exportedAt).toBe(new Date(NOW).toISOString());
		expect(parsed.conversation.id).toBe("conv_test_1");
		expect(parsed.conversation.messages).toHaveLength(1);
	});

	it("wraps a bundle of conversations with count", () => {
		const json = conversationsToJson([record([]), record([], { id: "conv_test_2" })], NOW);
		const parsed = JSON.parse(json) as { format: string; count: number; conversations: ConversationRecord[] };
		expect(parsed.format).toBe("pi-rover-conversations");
		expect(parsed.count).toBe(2);
		expect(parsed.conversations).toHaveLength(2);
	});
});

describe("buildExportFilename", () => {
	it("sanitizes illegal characters and keeps a timestamp suffix", () => {
		expect(buildExportFilename("Q3 计划/草案:v2", "md", NOW)).toMatch(/^Q3 计划_草案_v2-\d{8}-\d{4}\.md$/);
	});

	it("falls back to conversation for blank titles", () => {
		expect(buildExportFilename("   ", "json", NOW)).toMatch(/^conversation-\d{8}-\d{4}\.json$/);
	});

	it("truncates the stem to 80 characters", () => {
		const filename = buildExportFilename("a".repeat(120), "md", NOW);
		const stem = filename.replace(/-\d{8}-\d{4}\.md$/, "");
		expect(stem.length).toBeLessThanOrEqual(80);
	});

	it("removes filesystem-unsafe punctuation", () => {
		const filename = buildExportFilename('a\\b*c?d<e>f|g"h', "md", NOW);
		expect(filename).not.toMatch(/[\\*?<>|"]/);
	});
});
