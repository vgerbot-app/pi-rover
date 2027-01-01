import { useCallback, useEffect, useMemo, useState } from "react";
import { type TranslateFn, useI18n } from "@/i18n";
import type {
	PermissionRequestMessage,
	PermissionRespondParams,
	ResponseEnvelope,
	RoutineSaveRequestMessage,
	RunStatusValue,
	SendResult,
} from "@/shared/protocol";
import { setSelectedModelId, updateSettings } from "@/shared/storage";
import type { ApprovalMode } from "@/shared/types";
import { ApprovalCard } from "@/sidepanel/components/approval-card";
import { ChatHeader } from "@/sidepanel/components/chat-header";
import { Composer, type ComposerSendDraft, type ComposerSendResult } from "@/sidepanel/components/composer";
import { getContextUsage } from "@/sidepanel/components/context-usage-ring";
import { MessageList } from "@/sidepanel/components/message-list";
import { RoutineSaveCard } from "@/sidepanel/components/routine-save-card";
import { useConversations } from "@/sidepanel/hooks/use-conversations";
import { usePort } from "@/sidepanel/hooks/use-port";

/**
 * The SW keeps the `message.send` response open until the whole agent run
 * finishes, while pre-run rejections (`conversation_busy`, `model_missing`)
 * settle immediately. Wait this grace for a fast rejection before treating the
 * message as accepted and clearing the composer.
 */
const SEND_ACK_GRACE_MS = 1_500;
/** Correlation cap for the run-long `message.send` response. */
const SEND_RUN_TIMEOUT_MS = 600_000;

function sendFailureResult(response: ResponseEnvelope<SendResult>, t: TranslateFn): ComposerSendResult {
	const errorCode = response.errorCode ?? response.data?.errorCode;
	const error = response.error ?? response.data?.error;
	return {
		ok: false,
		errorCode,
		error: errorCode === "model_missing" ? t("chat.modelMissing") : error,
	};
}

export function App() {
	const { t } = useI18n();
	const port = usePort();
	const { status, lastSnapshot, sendRequest, subscribe } = port;
	const {
		activeConversationId,
		activeConversation,
		createConversation,
		deleteConversation,
		renameConversation,
		selectModel,
	} = useConversations(port);

	const [permissionQueue, setPermissionQueue] = useState<PermissionRequestMessage[]>([]);
	const [saveQueue, setSaveQueue] = useState<RoutineSaveRequestMessage[]>([]);
	const [runStatus, setRunStatus] = useState<Record<string, RunStatusValue>>({});

	// Track immediate run status for the Stop/Send toggle.
	useEffect(
		() =>
			subscribe((message) => {
				if (message.type === "run.status") {
					setRunStatus((previous) => ({
						...previous,
						[message.conversationId]: message.status,
					}));
				} else if (message.type === "permission.request") {
					setPermissionQueue((previous) =>
						previous.some((item) => item.requestId === message.requestId) ? previous : [...previous, message],
					);
				} else if (message.type === "routine.save-request") {
					setSaveQueue((previous) =>
						previous.some((item) => item.requestId === message.requestId) ? previous : [...previous, message],
					);
				}
			}),
		[subscribe],
	);

	const liveStatus = runStatus[activeConversationId ?? ""];
	const recordStatus = activeConversation?.status;
	const running =
		liveStatus === "running" ||
		liveStatus === "waiting_approval" ||
		recordStatus === "running" ||
		recordStatus === "waiting_approval";

	const handleCreateConversation = useCallback(async () => {
		const created = await createConversation(lastSnapshot?.selectedModelId ?? null);
		return created;
	}, [createConversation, lastSnapshot?.selectedModelId]);

	const handleSelectModel = useCallback(
		async (modelProfileId: string) => {
			if (activeConversationId) {
				await selectModel(activeConversationId, modelProfileId);
			} else {
				// No conversation yet: persist the choice and start the first conversation with it.
				await setSelectedModelId(modelProfileId);
				await createConversation(modelProfileId);
			}
		},
		[activeConversationId, createConversation, selectModel],
	);

	const approvalMode = lastSnapshot?.settings.approvalMode ?? "approve_for_me";
	const contextUsage = useMemo(
		() =>
			getContextUsage(activeConversation, lastSnapshot?.modelProfiles ?? [], lastSnapshot?.selectedModelId ?? null),
		[activeConversation, lastSnapshot?.modelProfiles, lastSnapshot?.selectedModelId],
	);
	const handleApprovalModeChange = useCallback((mode: ApprovalMode) => {
		void updateSettings({ approvalMode: mode });
	}, []);

	const handleSend = useCallback(
		async (draft: ComposerSendDraft): Promise<ComposerSendResult> => {
			try {
				let conversationId = activeConversationId;
				if (!conversationId) {
					const created = await createConversation(lastSnapshot?.selectedModelId ?? null);
					conversationId = created.id;
				}
				const responsePromise = sendRequest<SendResult>(
					{
						type: "message.send",
						params: {
							conversationId,
							text: draft.text,
							mentionedTabs: draft.mentionedTabs,
							attachments: draft.attachments,
							...(draft.skillId ? { skillId: draft.skillId } : {}),
						},
					},
					SEND_RUN_TIMEOUT_MS,
				);

				const grace = Promise.withResolvers<{ settled: false }>();
				const graceTimer = window.setTimeout(() => grace.resolve({ settled: false }), SEND_ACK_GRACE_MS);
				const ack = await Promise.race([
					responsePromise.then(
						(envelope) => {
							window.clearTimeout(graceTimer);
							return { settled: true as const, envelope };
						},
						(error: unknown) => {
							window.clearTimeout(graceTimer);
							return { settled: true as const, error };
						},
					),
					grace.promise,
				]);

				if (!ack.settled) {
					// The run was accepted and is streaming; terminal errors arrive via
					// run.status / conversation.updated events, not the long-held response.
					return { ok: true };
				}

				if ("error" in ack) {
					return {
						ok: false,
						error: ack.error instanceof Error ? ack.error.message : String(ack.error),
					};
				}

				const response = ack.envelope;
				if (!response.ok || (response.data && response.data.ok === false)) {
					return sendFailureResult(response, t);
				}
				return { ok: true };
			} catch (error) {
				return {
					ok: false,
					error: error instanceof Error ? error.message : String(error),
				};
			}
		},
		[activeConversationId, createConversation, lastSnapshot?.selectedModelId, sendRequest, t],
	);

	const handleRetry = useCallback(async (): Promise<ComposerSendResult> => {
		if (!activeConversationId) {
			return { ok: false, errorCode: "nothing_to_retry", error: "Nothing to retry" };
		}
		const response = await sendRequest<SendResult>(
			{ type: "run.retry", conversationId: activeConversationId },
			SEND_RUN_TIMEOUT_MS,
		);
		if (!response.ok || response.data?.ok === false) {
			const failure = sendFailureResult(response, t);
			if (failure.errorCode === "nothing_to_retry") return { ...failure, error: t("chat.retryEmpty") };
			return failure;
		}
		return { ok: true };
	}, [activeConversationId, sendRequest, t]);

	const handleStop = useCallback(() => {
		if (!activeConversationId) return;
		void sendRequest({ type: "run.stop", conversationId: activeConversationId }).catch((error) => {
			console.error("[pi-sidepanel] stop failed", error);
		});
	}, [activeConversationId, sendRequest]);

	const handlePermissionRespond = useCallback(
		(requestId: string, decision: PermissionRespondParams["decision"]) => {
			void sendRequest({
				type: "permission.respond",
				params: { requestId, decision },
			}).catch((error) => {
				console.error("[pi-sidepanel] permission response failed", error);
			});
		},
		[sendRequest],
	);

	const handlePermissionDismiss = useCallback((requestId: string) => {
		setPermissionQueue((previous) => previous.filter((item) => item.requestId !== requestId));
	}, []);

	const handleSaveRespond = useCallback(
		(requestId: string, decision: "save" | "cancel") => {
			void sendRequest({ type: "routine.save-respond", params: { requestId, decision } })
				.then((response) => {
					if (!response.ok) {
						// The SW no longer holds this card (SW restart/expiry): drop it instead of leaving a dead button.
						setSaveQueue((previous) => previous.filter((item) => item.requestId !== requestId));
					}
				})
				.catch((error) => {
					console.error("[pi-sidepanel] routine save response failed", error);
				});
		},
		[sendRequest],
	);

	const handleSaveDismiss = useCallback((requestId: string) => {
		setSaveQueue((previous) => previous.filter((item) => item.requestId !== requestId));
	}, []);

	const pendingPermission = permissionQueue[0] ?? null;
	const pendingSave = saveQueue[0] ?? null;

	return (
		<div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
			<ChatHeader
				conversation={activeConversation}
				connectionStatus={status}
				onCreate={() => void handleCreateConversation()}
				onRename={(id, title) => void renameConversation(id, title)}
				onDelete={(id) => void deleteConversation(id)}
			/>

			<MessageList conversation={activeConversation} subscribe={subscribe} />

			{pendingPermission ? (
				<div className="shrink-0 border-t bg-background px-2 py-2">
					<ApprovalCard
						key={pendingPermission.requestId}
						request={pendingPermission}
						onRespond={handlePermissionRespond}
						onDismiss={handlePermissionDismiss}
					/>
				</div>
			) : null}

			{pendingSave ? (
				<div className="shrink-0 border-t bg-background px-2 py-2">
					<RoutineSaveCard
						key={pendingSave.requestId}
						request={pendingSave}
						onRespond={handleSaveRespond}
						onDismiss={handleSaveDismiss}
					/>
				</div>
			) : null}

			<Composer
				onRetry={handleRetry}
				skills={lastSnapshot?.skills ?? []}
				profiles={lastSnapshot?.modelProfiles ?? []}
				selectedModelId={lastSnapshot?.selectedModelId ?? null}
				onSelectModel={(id) => void handleSelectModel(id)}
				approvalMode={approvalMode}
				onApprovalModeChange={handleApprovalModeChange}
				contextUsage={contextUsage}
				sendOnEnter={lastSnapshot?.settings.sendOnEnter ?? true}
				running={running}
				onSend={handleSend}
				onStop={handleStop}
				onCreateConversation={handleCreateConversation}
			/>
		</div>
	);
}
