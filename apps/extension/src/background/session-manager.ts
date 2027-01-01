import type { Agent, AgentMessage } from "@earendil-works/pi-agent-core";
import type { ImageContent } from "@earendil-works/pi-ai";
import { createRunAgent } from "@/background/agent-factory";
import { getConversation, saveConversation } from "@/background/conversation-store";
import { prepareRetryMessages } from "@/background/retry-turn";
import type { RoutineStorePort } from "@/background/routines/engine";
import { parseMentionedTabs, renderUserMessage } from "@/shared/mention";
import type { RunStatusValue, SendResult, SwToUiMessage } from "@/shared/protocol";
import { getModelProfiles, getSelectedModelId, getSettings } from "@/shared/storage";
import type {
	AttachmentPayload,
	ConversationRecord,
	ConversationStatus,
	MentionedTab,
	ModelProfile,
} from "@/shared/types";

interface ActiveRun {
	agent: Agent;
	abort: AbortController;
	status: ConversationStatus;
	userStopped: boolean;
	saveTimer?: NodeJS.Timeout;
}

export interface RoutineAgentHooks {
	onRoutinesChanged(): Promise<void>;
	runRoutineNow(routineId: string): Promise<{ runId: string }>;
}

export interface SessionManagerDeps {
	broadcast: (message: SwToUiMessage) => void;
	routineStore: RoutineStorePort;
	routineHooks: RoutineAgentHooks;
}

const SAVE_DEBOUNCE_MS = 250;

/**
 * One active Agent run per conversation. Runs live only in the SW lifetime;
 * after recycling the map is empty and conversations resume from IndexedDB.
 */
export class SessionManager {
	private readonly runs = new Map<string, ActiveRun>();
	private readonly deps: SessionManagerDeps;

	constructor(deps: SessionManagerDeps) {
		this.deps = deps;
	}

	private emitStatus(conversationId: string, status: RunStatusValue, error?: string): void {
		this.deps.broadcast({ type: "run.status", conversationId, status, error });
	}

	private async persist(record: ConversationRecord): Promise<ConversationRecord> {
		const saved = await saveConversation(record);
		this.deps.broadcast({ type: "conversation.updated", conversation: saved });
		return saved;
	}

	private schedulePersist(run: ActiveRun, record: ConversationRecord): void {
		if (run.saveTimer) clearTimeout(run.saveTimer);
		run.saveTimer = setTimeout(() => {
			void this.persist({ ...record, messages: run.agent.state.messages }).catch((error) => {
				console.error("[pi-browser] debounced save failed", error);
			});
		}, SAVE_DEBOUNCE_MS);
	}

	async stop(conversationId: string): Promise<void> {
		const run = this.runs.get(conversationId);
		if (!run) return;
		run.userStopped = true;
		clearTimeout(run.saveTimer);
		run.abort.abort();
		run.agent.abort();
	}

	private async resolveProfile(record: ConversationRecord): Promise<ModelProfile | null> {
		const profiles = await getModelProfiles();
		const selectedId = record.modelProfileId ?? (await getSelectedModelId());
		if (selectedId) {
			const match = profiles.find((profile) => profile.id === selectedId);
			if (match) {
				if (record.modelProfileId !== match.id) {
					record.modelProfileId = match.id;
					await this.persist(record);
				}
				return match;
			}
		}
		return profiles[0] ?? null;
	}

	async retryLastTurn(conversationId: string): Promise<SendResult> {
		const record = await getConversation(conversationId);
		if (!record) return { ok: false, errorCode: "conversation_not_found", error: "Conversation not found" };

		const prepared = prepareRetryMessages(record.messages as AgentMessage[]);
		if (!prepared || prepared.messages.length === 0) {
			return { ok: false, errorCode: "nothing_to_retry", error: "Nothing to retry" };
		}
		const { messages: history, replacePersistedHistory: replaceHistory } = prepared;

		const lastUserIndex = history.findLastIndex((message) => message.role === "user");
		const lastUser = lastUserIndex >= 0 ? history[lastUserIndex] : undefined;
		const text = lastUser
			? typeof lastUser.content === "string"
				? lastUser.content
				: lastUser.content
						.filter((block): block is { type: "text"; text: string } => block.type === "text")
						.map((block) => block.text)
						.join("\n")
			: "";
		const mentionedTabs = parseMentionedTabs(text);
		return this.runTurn({
			record,
			history,
			replaceHistory,
			mentionedTabs,
			run: async (agent) => {
				// history is already truncated to the last user boundary for a failed
				// assistant; assign it in case agent-core state includes replay changes.
				if (replaceHistory) agent.state.messages = history;
				await agent.continue();
			},
		});
	}

	async sendMessage(params: {
		conversationId: string;
		text: string;
		mentionedTabs: MentionedTab[];
		skillId?: string;
		attachments?: AttachmentPayload[];
	}): Promise<SendResult> {
		const record = await getConversation(params.conversationId);
		if (!record) return { ok: false, errorCode: "conversation_not_found", error: "Conversation not found" };

		const settings = await getSettings();
		const renderedUserMessage = renderUserMessage(params.text, params.mentionedTabs);
		const images: ImageContent[] | undefined = params.attachments
			?.filter((attachment) => attachment.mimeType.startsWith("image/"))
			.map((attachment) => ({
				type: "image" as const,
				data: attachment.dataBase64,
				mimeType: attachment.mimeType,
			}));

		return this.runTurn({
			record,
			history: record.messages as AgentMessage[],
			mentionedTabs: params.mentionedTabs,
			beforeStart: (nextRecord) => {
				// First user turn renames the conversation from the raw text.
				const rawTitle = params.text.trim().replace(/\s+/g, " ").slice(0, 32);
				if (rawTitle && isDefaultTitle(nextRecord.title, settings.locale)) {
					nextRecord.title = rawTitle;
				}
			},
			run: async (agent) => {
				await agent.prompt(renderedUserMessage, images && images.length > 0 ? images : undefined);
			},
		});
	}

	private async runTurn(params: {
		record: ConversationRecord;
		history: AgentMessage[];
		replaceHistory?: boolean;
		mentionedTabs: MentionedTab[];
		beforeStart?: (record: ConversationRecord) => void;
		run: (agent: Agent) => Promise<void>;
	}): Promise<SendResult> {
		const { record } = params;
		const existing = this.runs.get(record.id);
		if (existing && (existing.status === "running" || existing.status === "waiting_approval")) {
			return { ok: false, errorCode: "conversation_busy" };
		}

		const profile = await this.resolveProfile(record);
		if (!profile) {
			this.emitStatus(record.id, "model_missing");
			return { ok: false, errorCode: "model_missing", error: "No model profile configured" };
		}

		const abort = new AbortController();
		let run!: ActiveRun;
		try {
			const bundle = await createRunAgent({
				conversationId: record.id,
				profile,
				history: params.history,
				mentionedTabs: params.mentionedTabs,
				locale: (await getSettings()).locale,
				broadcast: this.deps.broadcast,
				routineStore: this.deps.routineStore,
				routineHooks: this.deps.routineHooks,
				onWaitingChange: (waiting) => {
					if (!this.runs.has(record.id)) return;
					run.status = waiting ? "waiting_approval" : "running";
					this.emitStatus(record.id, run.status);
					void this.persist({ ...record, status: run.status }).catch(() => {});
				},
			});
			run = { agent: bundle.agent, abort, status: "running", userStopped: false };
			this.runs.set(record.id, run);

			if (params.replaceHistory) record.messages = params.history;
			record.status = "running";
			record.errorMessage = undefined;
			params.beforeStart?.(record);
			await this.persist(record);
			this.emitStatus(record.id, "running");

			const unsubscribe = bundle.agent.subscribe((event) => {
				this.deps.broadcast({ type: "agent.event", conversationId: record.id, event });
				if (event.type === "message_end" || event.type === "tool_execution_end") {
					this.schedulePersist(run, record);
				}
				if (event.type === "agent_end") {
					clearTimeout(run.saveTimer);
					void this.persist({ ...record, messages: run.agent.state.messages }).catch(() => {});
				}
			});

			try {
				await params.run(bundle.agent);
			} finally {
				unsubscribe();
			}

			const finalStatus: ConversationStatus = run.userStopped ? "interrupted" : "idle";
			record.status = finalStatus;
			record.messages = bundle.agent.state.messages;
			await this.persist(record);
			this.emitStatus(record.id, finalStatus);
			return { ok: true };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			console.error("[pi-browser] run failed", error);
			const activeRun = this.runs.get(record.id);
			if (activeRun) record.messages = activeRun.agent.state.messages;
			record.status = "error";
			record.errorMessage = message;
			try {
				await this.persist(record);
			} catch {
				// storage failure must not mask the run error
			}
			this.emitStatus(record.id, "error", message);
			return { ok: false, errorCode: "run_failed", error: message };
		} finally {
			clearTimeout(this.runs.get(record.id)?.saveTimer);
			this.runs.delete(record.id);
		}
	}
}

function isDefaultTitle(title: string, locale: string): boolean {
	return title === "新对话" || title === "New chat" || title === locale;
}
