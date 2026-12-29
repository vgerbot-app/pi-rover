import type { Runtime } from "webextension-polyfill";
import {
	createConversation,
	deleteConversation,
	getConversation,
	listConversations,
	saveConversation,
} from "@/background/conversation-store";
import { testModelProfile } from "@/background/model-runtime";
import { respondToPermission } from "@/background/permission-broker";
import { mcpManager, testMcpServer } from "@/mcp/manager";
import { browser } from "@/platform/extension-api";
import { PI_PORT, type ResponseEnvelope, type Snapshot, type UiToSwMessage } from "@/shared/protocol";
import {
	getMcpServers,
	getModelProfiles,
	getPermissions,
	getSelectedModelId,
	getSettings,
	getSkills,
	STORAGE_KEYS,
	setSelectedModelId,
} from "@/shared/storage";
import type { McpServerConfig, ModelProfile } from "@/shared/types";
import type { SessionManager } from "./session-manager";

const SNAPSHOT_KEYS = new Set<string>(Object.values(STORAGE_KEYS));

/**
 * Owns all side-panel message ports: sends the initial snapshot, routes
 * request/response envelopes and broadcasts unsolicited events.
 */
export class PortHub {
	private readonly ports = new Set<Runtime.Port>();
	sessions: SessionManager | null = null;

	init(): void {
		browser.runtime.onConnect.addListener((port) => {
			if (port.name !== PI_PORT) return;
			this.addPort(port);
		});
		browser.storage.onChanged.addListener((changes, areaName) => {
			if (areaName !== "local") return;
			if (Object.keys(changes).some((key) => SNAPSHOT_KEYS.has(key))) void this.broadcastSnapshot();
		});
	}

	private addPort(port: Runtime.Port): void {
		this.ports.add(port);
		port.onMessage.addListener((message) => void this.handleMessage(message as UiToSwMessage, port));
		port.onDisconnect.addListener((disconnected) => {
			this.ports.delete(disconnected);
		});
		void this.sendSnapshot(port);
	}

	connectionCount(): number {
		return this.ports.size;
	}

	broadcast(message: unknown): void {
		for (const port of this.ports) {
			try {
				port.postMessage(message);
			} catch (error) {
				console.warn("[pi-browser] broadcast failed on a port", error);
				this.ports.delete(port);
			}
		}
	}

	async buildSnapshot(): Promise<Snapshot> {
		const [conversations, modelProfiles, selectedModelId, skills, mcpServers, settings, permissions] =
			await Promise.all([
				listConversations(),
				getModelProfiles(),
				getSelectedModelId(),
				getSkills(),
				getMcpServers(),
				getSettings(),
				getPermissions(),
			]);
		const publicProfiles = modelProfiles.map(({ apiKey, ...rest }) => ({
			...rest,
			apiKey: "" as const,
			hasApiKey: Boolean(apiKey),
		}));
		return {
			type: "snapshot",
			conversations,
			modelProfiles: publicProfiles,
			selectedModelId,
			skills,
			mcpServers,
			settings,
			permissions,
			mcpErrors: mcpManager.getErrors(),
		};
	}

	async sendSnapshot(port: Runtime.Port): Promise<void> {
		const snapshot = await this.buildSnapshot();
		try {
			port.postMessage(snapshot);
		} catch {
			// port may have disconnected during the async read
		}
	}

	async broadcastSnapshot(): Promise<void> {
		const snapshot = await this.buildSnapshot();
		this.broadcast(snapshot);
	}

	private reply(
		port: Runtime.Port,
		requestId: string | undefined,
		payload: Omit<ResponseEnvelope, "type" | "requestId">,
	): void {
		if (!requestId) return;
		const envelope: ResponseEnvelope = { type: "response", requestId, ...payload };
		try {
			port.postMessage(envelope);
		} catch (error) {
			console.warn("[pi-browser] reply failed", error);
		}
	}

	private async handleMessage(message: UiToSwMessage, port: Runtime.Port): Promise<void> {
		const requestId = "requestId" in message ? message.requestId : undefined;
		try {
			switch (message.type) {
				case "hello":
					await this.sendSnapshot(port);
					return;
				case "conversation.list":
					this.reply(port, requestId, { ok: true, data: await listConversations() });
					return;
				case "conversation.create": {
					const settings = await getSettings();
					const title = settings.locale === "en-US" ? "New chat" : "新对话";
					const record = createConversation(message.modelProfileId ?? null, title);
					const saved = await saveConversation(record);
					this.broadcast({ type: "conversation.updated", conversation: saved });
					this.reply(port, requestId, { ok: true, data: saved });
					return;
				}
				case "conversation.delete": {
					await deleteConversation(message.conversationId);
					this.broadcast({ type: "conversation.deleted", conversationId: message.conversationId });
					this.reply(port, requestId, { ok: true });
					return;
				}
				case "conversation.rename": {
					const existing = await getConversation(message.conversationId);
					if (!existing) {
						this.reply(port, requestId, { ok: false, error: "Conversation not found" });
						return;
					}
					const saved = await saveConversation({ ...existing, title: message.title.slice(0, 120) });
					this.broadcast({ type: "conversation.updated", conversation: saved });
					this.reply(port, requestId, { ok: true, data: saved });
					return;
				}
				case "conversation.select-model": {
					const existing = await getConversation(message.conversationId);
					if (!existing) {
						this.reply(port, requestId, { ok: false, error: "Conversation not found" });
						return;
					}
					const saved = await saveConversation({ ...existing, modelProfileId: message.modelProfileId });
					await setSelectedModelId(message.modelProfileId);
					this.broadcast({ type: "conversation.updated", conversation: saved });
					this.reply(port, requestId, { ok: true, data: saved });
					return;
				}
				case "message.send": {
					if (!this.sessions) throw new Error("Session manager not initialized");
					const result = await this.sessions.sendMessage(message.params);
					this.reply(
						port,
						requestId,
						result.ok
							? { ok: true, data: result }
							: { ok: false, error: result.error, errorCode: result.errorCode },
					);
					return;
				}
				case "run.stop":
					await this.sessions?.stop(message.conversationId);
					this.reply(port, requestId, { ok: true });
					return;
				case "permission.respond": {
					const handled = respondToPermission(message.params.requestId, message.params.decision);
					this.reply(port, requestId, handled ? { ok: true } : { ok: false, error: "Unknown or expired request" });
					return;
				}
				case "model.test": {
					const result = await testModelProfile(message.profile as ModelProfile);
					this.reply(port, requestId, { ok: result.ok, data: result, error: result.error });
					return;
				}
				case "mcp.test": {
					const result = await testMcpServer(message.config as McpServerConfig);
					this.reply(port, requestId, { ok: result.ok, data: result, error: result.error });
					return;
				}
				default:
					this.reply(port, requestId, {
						ok: false,
						error: `Unknown message type: ${String((message as { type?: string }).type)}`,
					});
			}
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error);
			console.error("[pi-browser] port message handling failed", message.type, error);
			this.reply(port, requestId, { ok: false, error: text });
		}
	}
}
