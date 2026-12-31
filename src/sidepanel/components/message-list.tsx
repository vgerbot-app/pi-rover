import type { AgentEvent, AgentMessage } from "@earendil-works/pi-agent-core";
import { ArrowDown, Info } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { extractToolResultView } from "@/shared/message-content";
import type { ConversationRecord } from "@/shared/types";
import { MessageBubble, type ToolLiveState } from "@/sidepanel/components/message-bubble";
import type { UsePortResult } from "@/sidepanel/hooks/use-port";

interface MessageListProps {
	conversation: ConversationRecord | null;
	subscribe: UsePortResult["subscribe"];
}

/** Stable content signature used to dedupe replayed `message_start` copies. */
function messageSignature(message: AgentMessage): string {
	try {
		return JSON.stringify(message.content);
	} catch {
		return "";
	}
}

/**
 * Locates the message an in-place lifecycle event (`message_update`/`message_end`)
 * refers to. Events carry fresh spread copies, so reference equality is a first
 * try and the trailing message of the same role is the streaming fallback.
 */
function findActiveMessageIndex(previous: AgentMessage[], candidate: AgentMessage): number {
	const exact = previous.lastIndexOf(candidate);
	if (exact !== -1) return exact;
	for (let i = previous.length - 1; i >= 0; i -= 1) {
		if (previous[i].role === candidate.role) return i;
	}
	return -1;
}

function mergeAgentEvent(previous: AgentMessage[], event: AgentEvent): AgentMessage[] {
	if (event.type === "message_start") {
		const last = previous[previous.length - 1];
		if (last && last.role === event.message.role && messageSignature(last) === messageSignature(event.message)) {
			return previous;
		}
		return [...previous, event.message];
	}
	if (event.type === "message_update" || event.type === "message_end") {
		const index = findActiveMessageIndex(previous, event.message);
		if (index === -1) return [...previous, event.message];
		const next = previous.slice();
		next[index] = event.message;
		return next;
	}
	if (event.type === "agent_end") {
		// Final agent transcript is authoritative and includes every persisted message.
		return event.messages as AgentMessage[];
	}
	return previous;
}

function isTerminalStatus(status: ConversationRecord["status"]): boolean {
	return status === "idle" || status === "interrupted" || status === "error";
}

export function MessageList({ conversation, subscribe }: MessageListProps) {
	const { t } = useI18n();
	const conversationId = conversation?.id ?? null;

	const [messages, setMessages] = useState<AgentMessage[]>(
		() => (conversation?.messages as AgentMessage[] | undefined) ?? [],
	);
	const [liveTools, setLiveTools] = useState<Map<string, ToolLiveState>>(new Map());
	const [showJump, setShowJump] = useState(false);

	const scrollRef = useRef<HTMLDivElement>(null);
	const stickToBottomRef = useRef(true);

	// Switching conversations hard-resets the view to that record's persisted transcript.
	useEffect(() => {
		setMessages(((conversation?.messages as AgentMessage[] | undefined) ?? []) as AgentMessage[]);
		setLiveTools(new Map());
		stickToBottomRef.current = true;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [conversationId]);

	// Live agent events + authoritative record updates.
	useEffect(
		() =>
			subscribe((message) => {
				if (message.type === "agent.event" && message.conversationId === conversationId) {
					const event = message.event;
					if (event.type === "tool_execution_start") {
						setLiveTools((prev) => {
							const next = new Map(prev);
							next.set(event.toolCallId, {
								toolCallId: event.toolCallId,
								toolName: event.toolName,
								args: event.args,
								status: "running",
							});
							return next;
						});
						return;
					}
					if (event.type === "tool_execution_update") {
						setLiveTools((prev) => {
							const next = new Map(prev);
							const old = next.get(event.toolCallId);
							next.set(event.toolCallId, {
								toolCallId: event.toolCallId,
								toolName: event.toolName,
								args: event.args ?? old?.args,
								status: "running",
							});
							return next;
						});
						return;
					}
					if (event.type === "tool_execution_end") {
						setLiveTools((prev) => {
							const next = new Map(prev);
							const old = next.get(event.toolCallId);
							next.set(event.toolCallId, {
								toolCallId: event.toolCallId,
								toolName: event.toolName,
								args: old?.args,
								status: event.isError ? "error" : "done",
								isError: event.isError,
							});
							return next;
						});
						return;
					}
					setMessages((prev) => mergeAgentEvent(prev, event));
					return;
				}

				if (
					message.type === "conversation.updated" &&
					message.conversation.id === conversationId &&
					isTerminalStatus(message.conversation.status)
				) {
					setMessages(message.conversation.messages as AgentMessage[]);
				}
			}),
		[subscribe, conversationId],
	);

	// Merge persisted toolResult messages (renderable content/images) with live execution status.
	const toolStates = useMemo(() => {
		const map = new Map<string, ToolLiveState>();
		for (const [id, state] of liveTools) map.set(id, state);
		for (const message of messages) {
			if (message.role !== "toolResult") continue;
			const view = extractToolResultView(message);
			const previous = map.get(message.toolCallId);
			map.set(message.toolCallId, {
				toolCallId: message.toolCallId,
				toolName: message.toolName,
				args: previous?.args,
				status: message.isError ? "error" : "done",
				isError: message.isError,
				resultText: view.text || previous?.resultText,
				imageDataUrls: view.images.length > 0 ? view.images : previous?.imageDataUrls,
			});
		}
		return map;
	}, [messages, liveTools]);

	// Tool calls rendered inside assistant messages already surface their paired toolResult;
	// only orphan toolResult messages render as standalone cards.
	const assistantToolCallIds = useMemo(() => {
		const ids = new Set<string>();
		for (const message of messages) {
			if (message.role !== "assistant") continue;
			for (const block of message.content) {
				if (block.type === "toolCall") ids.add(block.id);
			}
		}
		return ids;
	}, [messages]);

	const scrollToBottom = useCallback((smooth: boolean) => {
		const element = scrollRef.current;
		if (!element) return;
		element.scrollTo({ top: element.scrollHeight, behavior: smooth ? "smooth" : "auto" });
	}, []);

	useEffect(() => {
		if (stickToBottomRef.current) scrollToBottom(false);
	}, [messages, toolStates, scrollToBottom]);

	const handleScroll = () => {
		const element = scrollRef.current;
		if (!element) return;
		const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
		const atBottom = distance < 60;
		stickToBottomRef.current = atBottom;
		setShowJump(!atBottom);
	};

	const statusNotice =
		conversation?.status === "interrupted"
			? t("chat.interrupted")
			: conversation?.status === "error"
				? [t("chat.error"), conversation.errorMessage].filter(Boolean).join(": ")
				: null;

	return (
		<div className="relative min-h-0 flex-1">
			<div ref={scrollRef} onScroll={handleScroll} className="pi-sp-scroll h-full overflow-y-auto">
				<div className="mx-auto flex min-h-full max-w-3xl flex-col justify-end gap-3 px-3 py-4">
					{statusNotice ? (
						<div className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
							<Info className="mt-0.5 size-3.5 shrink-0" />
							<span className="whitespace-pre-wrap">{statusNotice}</span>
						</div>
					) : null}

					{messages.length === 0 && !statusNotice ? (
						<div className="flex flex-1 items-center justify-center py-10 text-center text-sm text-muted-foreground">
							{t("chat.empty")}
						</div>
					) : (
						messages.map((message, index) => {
							if (message.role === "toolResult" && assistantToolCallIds.has(message.toolCallId)) {
								return null;
							}
							return (
								<MessageBubble
									key={`${conversationId ?? "none"}-${index}`}
									message={message}
									toolStates={toolStates}
								/>
							);
						})
					)}
				</div>
			</div>

			{showJump ? (
				<Button
					type="button"
					variant="secondary"
					size="sm"
					className="absolute bottom-3 left-1/2 h-7 -translate-x-1/2 rounded-full px-3 text-xs shadow-md"
					onClick={() => {
						stickToBottomRef.current = true;
						setShowJump(false);
						scrollToBottom(true);
					}}
				>
					<ArrowDown className="size-3.5" />
					{t("chat.jumpToLatest")}
				</Button>
			) : null}
		</div>
	);
}
