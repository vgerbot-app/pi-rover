export type ModelProtocol = "openai-compatible" | "anthropic-compatible";

export interface ModelProfile {
	id: string;
	label: string;
	protocol: ModelProtocol;
	baseUrl: string;
	model: string;
	apiKey: string;
	extraHeaders: Record<string, string>;
	contextWindow: number;
	maxTokens: number;
	createdAt: number;
	updatedAt: number;
}

/** Model profile as sent in snapshots: the secret is redacted. */
export type PublicModelProfile = Omit<ModelProfile, "apiKey"> & { apiKey: ""; hasApiKey: boolean };

export interface Skill {
	id: string;
	name: string;
	/** Stored with leading slash, e.g. `/greet`. */
	slash: string;
	description: string;
	prompt: string;
	createdAt: number;
	updatedAt: number;
}

export interface McpServerConfig {
	id: string;
	name: string;
	slug: string;
	url: string;
	bearerToken: string;
	enabled: boolean;
	createdAt: number;
	updatedAt: number;
}

export type ApprovalMode = "approve_for_me" | "full_access";

export type LocaleCode = "zh-CN" | "en-US";

export type ThemeMode = "light" | "dark" | "system";

export interface BrowserSettings {
	approvalMode: ApprovalMode;
	locale: LocaleCode;
	/** UI color scheme; `system` follows the OS preference. */
	theme: ThemeMode;
	/** When true (default), plain Enter sends; when false, Enter inserts a newline and Ctrl/Cmd+Enter sends. */
	sendOnEnter: boolean;
}

export type PermissionAction = "navigate" | "read_page" | "interact" | "execute_js" | "mcp";

/** Keyed by target key, e.g. `example.com` or `mcp:mock`. */
export type PermissionMap = Record<string, PermissionAction[]>;

export interface MentionedTab {
	tabId: number;
	title: string;
	url: string;
}

/** Image attachment carried from the composer through message.send. */
export interface AttachmentPayload {
	id: string;
	name: string;
	mimeType: string;
	/** Raw base64 content without a `data:` prefix. */
	dataBase64: string;
}

export type ConversationStatus = "idle" | "running" | "waiting_approval" | "interrupted" | "error";

export interface ConversationRecord {
	id: string;
	title: string;
	modelProfileId: string | null;
	status: ConversationStatus;
	errorMessage?: string;
	createdAt: number;
	updatedAt: number;
	/** Persisted `AgentMessage[]`, consumed by agent-core on reconstruction. */
	messages: unknown[];
}
