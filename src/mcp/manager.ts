import type { AgentTool } from "@earendil-works/pi-agent-core";
import { getMcpServers, STORAGE_KEYS, subscribeStorageKey } from "@/shared/storage";
import type { McpServerConfig } from "@/shared/types";
import { McpHttpClient } from "./http-client";
import { createMcpAgentTool } from "./tool";
import type { McpCallResult, McpTool } from "./types";

interface ManagedServer {
	config: McpServerConfig;
	client: McpHttpClient;
	tools: AgentTool[];
}

export interface McpTestOutcome {
	ok: boolean;
	toolCount?: number;
	serverInfo?: { name: string; version?: string };
	error?: string;
}

/**
 * Owns the browser-lifetime MCP clients and their adapted agent tools.
 * Storage changes close deleted/changed clients and trigger a refresh;
 * a failing server is skipped (and surfaced via `getErrors`) rather than breaking chat.
 */
export class McpManager {
	private readonly servers = new Map<string, ManagedServer>();
	private readonly errors: Record<string, string> = {};
	private started = false;
	private refreshInFlight: Promise<AgentTool[]> | null = null;
	private unsubscribe: (() => void) | null = null;

	start(): void {
		if (this.started) return;
		this.started = true;
		this.unsubscribe = subscribeStorageKey<McpServerConfig[]>(STORAGE_KEYS.mcpServers, () => {
			void this.refresh();
		});
		void this.refresh();
	}

	stop(): void {
		this.unsubscribe?.();
		this.unsubscribe = null;
		for (const managed of this.servers.values()) void managed.client.close();
		this.servers.clear();
		this.started = false;
	}

	getErrors(): Record<string, string> {
		return { ...this.errors };
	}

	/** Closes clients for configs that were removed or changed, then rebuilds the tool list. */
	async refresh(): Promise<AgentTool[]> {
		if (this.refreshInFlight) return this.refreshInFlight;
		this.refreshInFlight = this.doRefresh().finally(() => {
			this.refreshInFlight = null;
		});
		return this.refreshInFlight;
	}

	private async doRefresh(): Promise<AgentTool[]> {
		const configs = await getMcpServers();
		const byId = new Map(configs.map((config) => [config.id, config]));

		for (const [id, managed] of this.servers) {
			const next = byId.get(id);
			if (!next || next.updatedAt !== managed.config.updatedAt || !next.enabled) {
				await managed.client.close().catch(() => {});
				this.servers.delete(id);
				delete this.errors[id];
			}
		}

		const tools: AgentTool[] = [];
		await Promise.all(
			configs
				.filter((config) => config.enabled)
				.map(async (config) => {
					try {
						let managed = this.servers.get(config.id);
						if (!managed) {
							const client = new McpHttpClient(config);
							const init = await client.start();
							const mcpTools: McpTool[] = await client.listTools();
							const agentTools = mcpTools.map((tool) =>
								createMcpAgentTool(config.slug, tool, (args) => client.callTool(tool.name, args)),
							);
							managed = { config, client, tools: agentTools };
							this.servers.set(config.id, managed);
							delete this.errors[config.id];
							if (init.serverInfo) {
								// serverInfo is available for diagnostics; keep it on the error channel-free path.
								managed.config = { ...config };
							}
						}
						tools.push(...managed.tools);
					} catch (error) {
						const message = error instanceof Error ? error.message : String(error);
						this.errors[config.id] = message;
						console.warn(`[pi-browser] MCP server ${config.name} unavailable:`, message);
						const stale = this.servers.get(config.id);
						if (stale) {
							await stale.client.close().catch(() => {});
							this.servers.delete(config.id);
						}
					}
				}),
		);
		return tools;
	}

	/** Returns the current MCP agent tools, refreshing once when nothing is loaded yet. */
	async getTools(): Promise<AgentTool[]> {
		if (this.servers.size === 0) return this.refresh();
		const tools: AgentTool[] = [];
		for (const managed of this.servers.values()) tools.push(...managed.tools);
		return tools;
	}

	async callServerTool(serverId: string, toolName: string, args: Record<string, unknown>): Promise<McpCallResult> {
		const managed = this.servers.get(serverId);
		if (!managed) throw new Error(`MCP server ${serverId} is not connected`);
		return managed.client.callTool(toolName, args);
	}
}

/** Singleton used by the background entry and session runs. */
export const mcpManager = new McpManager();

/** Temporary initialize + tools/list + close used by the Options Test button. */
export async function testMcpServer(config: McpServerConfig): Promise<McpTestOutcome> {
	const client = new McpHttpClient(config);
	try {
		const init = await client.start();
		const tools = await client.listTools();
		return {
			ok: true,
			toolCount: tools.length,
			serverInfo: init.serverInfo ? { name: init.serverInfo.name, version: init.serverInfo.version } : undefined,
		};
	} catch (error) {
		return { ok: false, error: error instanceof Error ? error.message : String(error) };
	} finally {
		await client.close().catch(() => {});
	}
}
