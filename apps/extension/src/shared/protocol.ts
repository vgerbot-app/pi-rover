import type { AgentEvent } from "@earendil-works/pi-agent-core";
import type { Routine, RoutineRisk, RoutineRun, RoutineSaveInput, RoutineTrigger } from "@/shared/routines";
import type {
	AttachmentPayload,
	BrowserSettings,
	ConversationRecord,
	McpServerConfig,
	MentionedTab,
	PermissionAction,
	PermissionMap,
	PublicModelProfile,
	Skill,
} from "@/shared/types";

export const PI_PORT = "pi-browser-sidepanel";

// ---------------------------------------------------------------------------
// UI -> Service Worker messages
// ---------------------------------------------------------------------------

export interface HelloMessage {
	type: "hello";
}

export interface ConversationListMessage {
	type: "conversation.list";
}

export interface ConversationCreateMessage {
	type: "conversation.create";
	modelProfileId?: string | null;
}

export interface ConversationDeleteMessage {
	type: "conversation.delete";
	conversationId: string;
}

export interface ConversationRenameMessage {
	type: "conversation.rename";
	conversationId: string;
	title: string;
}

export interface ConversationSelectModelMessage {
	type: "conversation.select-model";
	conversationId: string;
	modelProfileId: string | null;
}

export interface MessageSendParams {
	conversationId: string;
	text: string;
	mentionedTabs: MentionedTab[];
	skillId?: string;
	attachments?: AttachmentPayload[];
}

export interface MessageSendMessage {
	type: "message.send";
	params: MessageSendParams;
}

export interface RunStopMessage {
	type: "run.stop";
	conversationId: string;
}
export interface RunRetryMessage {
	type: "run.retry";
	conversationId: string;
}

export interface PermissionRespondParams {
	requestId: string;
	decision: "allow_once" | "allow_domain" | "deny";
}

export interface PermissionRespondMessage {
	type: "permission.respond";
	params: PermissionRespondParams;
}

export interface ModelTestMessage {
	type: "model.test";
	/** Full profile (including apiKey) as edited in the options form. */
	profile: unknown;
}

export interface McpTestMessage {
	type: "mcp.test";
	config: unknown;
}

export interface RoutineListMessage {
	type: "routine.list";
}

export interface RoutineRunsMessage {
	type: "routine.runs";
	routineId?: string;
	limit?: number;
}

export interface RoutineSaveMessage {
	type: "routine.save";
	input: RoutineSaveInput;
}

export interface RoutineDeleteMessage {
	type: "routine.delete";
	routineId: string;
}

export interface RoutineSetEnabledMessage {
	type: "routine.set-enabled";
	routineId: string;
	enabled: boolean;
}

export interface RoutineRunNowMessage {
	type: "routine.run-now";
	routineId: string;
}

export interface RoutineSaveRespondParams {
	requestId: string;
	decision: "save" | "cancel";
}

export interface RoutineSaveRespondMessage {
	type: "routine.save-respond";
	params: RoutineSaveRespondParams;
}

export type UiToSwMessage =
	| (HelloMessage & { requestId?: string })
	| (ConversationListMessage & { requestId?: string })
	| (ConversationCreateMessage & { requestId?: string })
	| (ConversationDeleteMessage & { requestId?: string })
	| (ConversationRenameMessage & { requestId?: string })
	| (ConversationSelectModelMessage & { requestId?: string })
	| (MessageSendMessage & { requestId?: string })
	| (RunStopMessage & { requestId?: string })
	| (RunRetryMessage & { requestId?: string })
	| (PermissionRespondMessage & { requestId?: string })
	| (ModelTestMessage & { requestId?: string })
	| (McpTestMessage & { requestId?: string })
	| (RoutineListMessage & { requestId?: string })
	| (RoutineRunsMessage & { requestId?: string })
	| (RoutineSaveMessage & { requestId?: string })
	| (RoutineDeleteMessage & { requestId?: string })
	| (RoutineSetEnabledMessage & { requestId?: string })
	| (RoutineRunNowMessage & { requestId?: string })
	| (RoutineSaveRespondMessage & { requestId?: string });

// ---------------------------------------------------------------------------
// Service Worker -> UI messages
// ---------------------------------------------------------------------------

export interface Snapshot {
	type: "snapshot";
	conversations: ConversationRecord[];
	modelProfiles: PublicModelProfile[];
	selectedModelId: string | null;
	skills: Skill[];
	mcpServers: McpServerConfig[];
	settings: BrowserSettings;
	permissions: PermissionMap;
	mcpErrors?: Record<string, string>;
}

export interface ConversationUpdatedEvent {
	type: "conversation.updated";
	conversation: ConversationRecord;
}

export interface ConversationDeletedEvent {
	type: "conversation.deleted";
	conversationId: string;
}

export interface AgentEventMessage {
	type: "agent.event";
	conversationId: string;
	event: AgentEvent;
}

export type RunStatusValue = ConversationRecord["status"] | "conversation_busy" | "model_missing";

export interface RunStatusMessage {
	type: "run.status";
	conversationId: string;
	status: RunStatusValue;
	error?: string;
}

export interface PermissionRequestPreview {
	toolName: string;
	action: PermissionAction;
	target: string;
	url?: string;
	ref?: string;
	preview?: string;
	/** Routine approval cards reuse the permission request wire. */
	source?: "agent" | "routine";
	routineId?: string;
	routineName?: string;
	/** Action summary produced by summarizeRoutine. */
	routineSummary?: string;
	routineRisk?: RoutineRisk;
}

export interface PermissionRequestMessage {
	type: "permission.request";
	requestId: string;
	conversationId?: string;
	request: PermissionRequestPreview;
}

export interface ResponseEnvelope<T = unknown> {
	type: "response";
	requestId: string;
	ok: boolean;
	data?: T;
	error?: string;
	errorCode?: string;
}

export interface RoutineSaveRequestMessage {
	type: "routine.save-request";
	requestId: string;
	routine: Routine;
	summary: string;
	/** True only when an existing routine id is being updated; the draft always carries a generated id. */
	isUpdate: boolean;
}

export interface RoutineRunEvent {
	type: "routine.run";
	run: RoutineRun;
}

export interface RoutineChangedEvent {
	type: "routine.changed";
	routine: Routine;
}

export interface RoutineDeletedEvent {
	type: "routine.deleted";
	routineId: string;
}

export type SwToUiMessage =
	| Snapshot
	| ConversationUpdatedEvent
	| ConversationDeletedEvent
	| AgentEventMessage
	| RunStatusMessage
	| PermissionRequestMessage
	| ResponseEnvelope
	| RoutineSaveRequestMessage
	| RoutineRunEvent
	| RoutineChangedEvent
	| RoutineDeletedEvent;

// ---------------------------------------------------------------------------
// Content script -> Service Worker messages (runtime.onMessage channel)
// ---------------------------------------------------------------------------

export interface MonitorHelloMessage {
	type: "monitor.hello";
	url: string;
	title: string;
}

export interface MonitorPageLoadMessage {
	type: "monitor.page-load";
	routineId: string;
	url: string;
	title: string;
}

export interface MonitorDomStateMessage {
	type: "monitor.dom-state";
	routineId: string;
	url: string;
	title: string;
}

export interface MonitorTimeoutMessage {
	type: "monitor.timeout";
	routineId: string;
	url: string;
}

export interface MonitorErrorMessage {
	type: "monitor.error";
	routineId: string;
	url: string;
	error: string;
}

export type ContentToSwMessage =
	| MonitorHelloMessage
	| MonitorPageLoadMessage
	| MonitorDomStateMessage
	| MonitorTimeoutMessage
	| MonitorErrorMessage;

export interface MonitorHelloResponse {
	routines: Array<{ id: string; trigger: RoutineTrigger }>;
}

// ---------------------------------------------------------------------------
// Response payloads
// ---------------------------------------------------------------------------

export interface ModelTestResult {
	ok: boolean;
	model?: string;
	error?: string;
}

export interface McpTestResult {
	ok: boolean;
	toolCount?: number;
	serverInfo?: { name: string; version?: string };
	error?: string;
}

export interface SendResult {
	ok: boolean;
	errorCode?: "conversation_busy" | "model_missing" | "nothing_to_retry" | string;
	error?: string;
}
