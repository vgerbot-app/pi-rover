import type { Agent } from "@earendil-works/pi-agent-core";
import type { ImageContent } from "@earendil-works/pi-ai";
import { createRunAgent } from "@/background/agent-factory";
import { getConversation, saveConversation } from "@/background/conversation-store";
import type { RoutineStorePort } from "@/background/routines/engine";
import { renderUserMessage } from "@/shared/mention";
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

	async sendMessage(params: {
		conversationId: string;
		text: string;
		mentionedTabs: MentionedTab[];
		skillId?: string;
		attachments?: AttachmentPayload[];
	}): Promise<SendResult> {
		const existing = this.runs.get(params.conversationId);
		if (existing && (existing.status === "running" || existing.status === "waiting_approval")) {
			return { ok: false, errorCode: "conversation_busy" };
		}

		const record = await getConversation(params.conversationId);
		if (!record) return { ok: false, errorCode: "conversation_not_found", error: "Conversation not found" };

		const profile = await this.resolveProfile(record);
		if (!profile) {
			this.emitStatus(record.id, "model_missing");
			return { ok: false, errorCode: "model_missing", error: "No model profile configured" };
		}

		const settings = await getSettings();
		const abort = new AbortController();
		let run!: ActiveRun;
		try {
			const bundle = await createRunAgent({
				conversationId: record.id,
				profile,
				history: record.messages,
				mentionedTabs: params.mentionedTabs,
				locale: settings.locale,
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

			record.status = "running";
			record.errorMessage = undefined;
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

			// First user turn renames the conversation from the raw text.
			const rawTitle = params.text.trim().replace(/\s+/g, " ").slice(0, 32);
			if (rawTitle && isDefaultTitle(record.title, settings.locale)) {
				record.title = rawTitle;
			}

			const renderedUserMessage = renderUserMessage(params.text, params.mentionedTabs);
			const images: ImageContent[] | undefined = params.attachments
				?.filter((attachment) => attachment.mimeType.startsWith("image/"))
				.map((attachment) => ({
					type: "image" as const,
					data: attachment.dataBase64,
					mimeType: attachment.mimeType,
				}));
			try {
				await bundle.agent.prompt(renderedUserMessage, images && images.length > 0 ? images : undefined);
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
