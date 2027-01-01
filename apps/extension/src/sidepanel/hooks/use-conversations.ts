import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n";
import type { ResponseEnvelope } from "@/shared/protocol";
import { setSelectedModelId } from "@/shared/storage";
import type { ConversationRecord } from "@/shared/types";
import type { UsePortResult } from "@/sidepanel/hooks/use-port";

const ACTIVE_CONVERSATION_KEY = "pi_browser_active_conversation_v1";
const CREATE_FALLBACK_TIMEOUT_MS = 5_000;

function readStoredActiveId(): string | null {
	try {
		return localStorage.getItem(ACTIVE_CONVERSATION_KEY);
	} catch {
		return null;
	}
}

function writeStoredActiveId(id: string | null): void {
	try {
		if (id) localStorage.setItem(ACTIVE_CONVERSATION_KEY, id);
		else localStorage.removeItem(ACTIVE_CONVERSATION_KEY);
	} catch {
		// storage may be unavailable in exotic embedder modes; in-memory state still works
	}
}

function upsertConversation(list: ConversationRecord[], record: ConversationRecord): ConversationRecord[] {
	const index = list.findIndex((item) => item.id === record.id);
	if (index === -1) return [record, ...list];
	const next = list.slice();
	next[index] = record;
	return next;
}

export interface UseConversationsResult {
	conversations: ConversationRecord[];
	activeConversationId: string | null;
	activeConversation: ConversationRecord | null;
	switchConversation: (id: string) => void;
	createConversation: (modelProfileId?: string | null) => Promise<ConversationRecord>;
	deleteConversation: (id: string) => Promise<void>;
	renameConversation: (id: string, title: string) => Promise<void>;
	selectModel: (conversationId: string, modelProfileId: string | null) => Promise<void>;
}

/**
 * Conversation list/active-selection state for the side panel.
 * The authoritative list comes from port snapshots and conversation.* events;
 * the active id is UI-only and persisted to localStorage.
 */
export function useConversations(port: UsePortResult): UseConversationsResult {
	const { t } = useI18n();
	const { lastSnapshot, sendRequest, subscribe } = port;

	const [conversations, setConversations] = useState<ConversationRecord[]>(lastSnapshot?.conversations ?? []);
	const [activeConversationId, setActiveConversationId] = useState<string | null>(readStoredActiveId);
	// Don't enforce the fallback selection until the first authoritative snapshot arrives,
	// otherwise the pre-snapshot empty list wipes a valid persisted active id.
	const [hydrated, setHydrated] = useState<boolean>(Boolean(lastSnapshot));
	const activeIdRef = useRef<string | null>(activeConversationId);
	activeIdRef.current = activeConversationId;

	// Full snapshots replace the list (SW is authoritative).
	useEffect(() => {
		if (lastSnapshot) {
			setConversations(lastSnapshot.conversations);
			setHydrated(true);
		}
	}, [lastSnapshot]);

	// Incremental conversation events.
	useEffect(
		() =>
			subscribe((message) => {
				if (message.type === "conversation.updated") {
					setConversations((prev) => upsertConversation(prev, message.conversation));
				} else if (message.type === "conversation.deleted") {
					setConversations((prev) => prev.filter((item) => item.id !== message.conversationId));
					if (activeIdRef.current === message.conversationId) setActiveConversationId(null);
				}
			}),
		[subscribe],
	);

	// Keep the active selection valid: stored id may belong to another browser profile,
	// and a deleted active conversation falls back to the most recent one.
	useEffect(() => {
		if (!hydrated) return;
		if (conversations.length === 0) {
			if (activeConversationId !== null) setActiveConversationId(null);
			return;
		}
		if (!activeConversationId || !conversations.some((item) => item.id === activeConversationId)) {
			setActiveConversationId(conversations[0]?.id ?? null);
		}
	}, [conversations, activeConversationId, hydrated]);

	useEffect(() => {
		writeStoredActiveId(activeConversationId);
	}, [activeConversationId]);

	const activeConversation = useMemo(
		() => conversations.find((item) => item.id === activeConversationId) ?? null,
		[conversations, activeConversationId],
	);

	const switchConversation = useCallback((id: string) => {
		setActiveConversationId(id);
	}, []);

	const createConversation = useCallback(
		async (modelProfileId?: string | null): Promise<ConversationRecord> => {
			const response = await sendRequest<ConversationRecord>({
				type: "conversation.create",
				modelProfileId: modelProfileId ?? null,
			});

			const data = response.data;
			if (response.ok && data && typeof data.id === "string") {
				setConversations((prev) => upsertConversation(prev, data));
				setActiveConversationId(data.id);
				return data;
			}

			// Older/newer SW shapes may only acknowledge; wait for the broadcast event.
			const deferred = Promise.withResolvers<ConversationRecord>();
			let unsubscribe = () => {};
			const timer = window.setTimeout(() => {
				unsubscribe();
				deferred.reject(new Error("Timed out waiting for the new conversation record"));
			}, CREATE_FALLBACK_TIMEOUT_MS);
			unsubscribe = subscribe((message) => {
				if (message.type === "conversation.updated") {
					window.clearTimeout(timer);
					unsubscribe();
					setConversations((prev) => upsertConversation(prev, message.conversation));
					setActiveConversationId(message.conversation.id);
					deferred.resolve(message.conversation);
				}
			});
			return deferred.promise;
		},
		[sendRequest, subscribe],
	);

	const deleteConversation = useCallback(
		async (id: string) => {
			const confirmed = window.confirm(t("chat.deleteConfirm"));
			if (!confirmed) return;
			setConversations((prev) => prev.filter((item) => item.id !== id));
			if (activeIdRef.current === id) setActiveConversationId(null);
			try {
				const response: ResponseEnvelope = await sendRequest({
					type: "conversation.delete",
					conversationId: id,
				});
				if (!response.ok) throw new Error(response.error ?? "delete failed");
			} catch (error) {
				console.error("[pi-sidepanel] delete conversation failed", error);
			}
		},
		[sendRequest, t],
	);

	const renameConversation = useCallback(
		async (id: string, title: string) => {
			const trimmed = title.trim();
			if (!trimmed) return;
			setConversations((prev) => prev.map((item) => (item.id === id ? { ...item, title: trimmed } : item)));
			try {
				await sendRequest({ type: "conversation.rename", conversationId: id, title: trimmed });
			} catch (error) {
				console.error("[pi-sidepanel] rename conversation failed", error);
			}
		},
		[sendRequest],
	);

	const selectModel = useCallback(
		async (conversationId: string, modelProfileId: string | null) => {
			setConversations((prev) =>
				prev.map((item) => (item.id === conversationId ? { ...item, modelProfileId } : item)),
			);
			// The global selected id is also written directly so a newly created conversation inherits it.
			await setSelectedModelId(modelProfileId);
			try {
				await sendRequest({
					type: "conversation.select-model",
					conversationId,
					modelProfileId,
				});
			} catch (error) {
				console.error("[pi-sidepanel] select model failed", error);
			}
		},
		[sendRequest],
	);

	return {
		conversations,
		activeConversationId,
		activeConversation,
		switchConversation,
		createConversation,
		deleteConversation,
		renameConversation,
		selectModel,
	};
}
