import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { describe, expect, it } from "vitest";
import { prepareRetryMessages } from "@/background/retry-turn";

function user(text: string): AgentMessage {
	return { role: "user", content: [{ type: "text", text }], timestamp: 1 } as AgentMessage;
}

function assistant(stopReason: string, withToolCall = false): AgentMessage {
	return {
		role: "assistant",
		content: withToolCall
			? [{ type: "toolCall", id: "call_1", name: "read_page", arguments: {} }]
			: [{ type: "text", text: "partial" }],
		api: "test",
		provider: "test",
		model: "test",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason,
		timestamp: 2,
	} as AgentMessage;
}

function toolResult(): AgentMessage {
	return {
		role: "toolResult",
		toolCallId: "call_1",
		toolName: "read_page",
		content: [{ type: "text", text: "failed" }],
		isError: true,
		timestamp: 3,
	} as AgentMessage;
}

describe("prepareRetryMessages", () => {
	it("removes a terminal error assistant but keeps the user turn", () => {
		const messages = [user("do it"), assistant("error")];
		expect(prepareRetryMessages(messages)).toEqual({ messages: [user("do it")], replacePersistedHistory: true });
	});

	it("removes the whole failed tool turn after the last user", () => {
		const messages = [user("do it"), assistant("aborted", true), toolResult(), assistant("error")];
		expect(prepareRetryMessages(messages)).toEqual({ messages: [user("do it")], replacePersistedHistory: true });
	});

	it("removes a terminal aborted assistant", () => {
		const messages = [user("do it"), assistant("aborted")];
		expect(prepareRetryMessages(messages)).toEqual({ messages: [user("do it")], replacePersistedHistory: true });
	});

	it("continues from an interrupted user message or completed tool result", () => {
		const userOnly = [user("do it")];
		expect(prepareRetryMessages(userOnly)).toEqual({
			messages: [user("do it")],
			replacePersistedHistory: false,
		});

		const afterTool = [user("do it"), assistant("toolUse", true), toolResult()];
		expect(prepareRetryMessages(afterTool)).toEqual({
			messages: afterTool,
			replacePersistedHistory: false,
		});
	});

	it("does not retry a successful assistant response or empty transcript", () => {
		expect(prepareRetryMessages([user("do it"), assistant("stop")])).toBeNull();
		expect(prepareRetryMessages([toolResult()])).not.toBeNull();
		expect(prepareRetryMessages([])).toBeNull();
	});
});
