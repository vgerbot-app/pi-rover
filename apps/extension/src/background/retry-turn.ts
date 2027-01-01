import type { AgentMessage } from "@earendil-works/pi-agent-core";

/**
 * Finds the number of trailing messages that form the failed turn.
 *
 * Agent-core appends a terminal assistant for provider/run failure, including
 * aborts. The whole failed turn after the last user is removed; the user message
 * stays as the continuation boundary. SW interruption can leave the initiating
 * user message or a completed tool result as the last record. A successful
 * assistant response is not retryable.
 */
export function findRetryCut(messages: readonly AgentMessage[]): number | null {
	const last = messages[messages.length - 1];
	if (!last) return null;

	if (last.role === "assistant") {
		if (last.stopReason !== "error" && last.stopReason !== "aborted") return null;
		const lastUserIndex = findLastUserIndex(messages);
		return lastUserIndex >= 0 ? messages.length - lastUserIndex - 1 : 1;
	}

	// The SW can die after tool execution but before the follow-up assistant event.
	if (last.role === "toolResult" || last.role === "user") return 0;
	return null;
}

function findLastUserIndex(messages: readonly AgentMessage[]): number {
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		if (messages[i]?.role === "user") return i;
	}
	return -1;
}

export interface RetryPreparation {
	messages: AgentMessage[];
	/** True when failed trailing messages were removed from the transcript. */
	replacePersistedHistory: boolean;
}

/** Removes a terminal failed assistant and prepares the transcript to continue. */
export function prepareRetryMessages(messages: readonly AgentMessage[]): RetryPreparation | null {
	const cut = findRetryCut(messages);
	if (cut === null) return null;
	return {
		messages: messages.slice(0, messages.length - cut) as AgentMessage[],
		replacePersistedHistory: cut > 0,
	};
}
