import type { McpServerConfig } from "@/shared/types";
import type { InitializeResult, JsonRpcResponse, McpCallResult, McpTool } from "./types";

export class McpHttpError extends Error {
	readonly status: number;
	readonly bodyText: string;
	constructor(status: number, bodyText: string) {
		super(`MCP HTTP ${status}: ${bodyText.slice(0, 300)}`);
		this.name = "McpHttpError";
		this.status = status;
		this.bodyText = bodyText;
	}
}

const PROTOCOL_VERSION = "2025-11-25";
declare const __PI_ROVER_VERSION__: string;

const CLIENT_INFO = { name: "pi-rover", version: __PI_ROVER_VERSION__ };

/**
 * Minimal browser-safe Streamable HTTP MCP JSON-RPC client (~200 lines).
 * Handles both plain JSON and `text/event-stream` responses (merged `data:` frames).
 * No OAuth, no GET SSE reconnect, no Node APIs.
 */
export class McpHttpClient {
	private nextId = 1;
	private sessionId: string | undefined;
	private readonly config: McpServerConfig;

	constructor(config: McpServerConfig) {
		this.config = config;
	}

	private get url(): string {
		return this.config.url;
	}

	private headers(): Record<string, string> {
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		};
		if (this.config.bearerToken) headers.Authorization = `Bearer ${this.config.bearerToken}`;
		if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
		return headers;
	}

	/** Parses either a single JSON body or an SSE stream into the JSON-RPC message matching `id`. */
	private async parseResponse(response: Response, expectedId: number | string): Promise<JsonRpcResponse> {
		const contentType = response.headers.get("content-type") ?? "";
		if (contentType.includes("text/event-stream")) {
			if (!response.body) throw new Error("MCP SSE response has no body stream");
			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let buffer = "";
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, { stream: true });
				// Frames are separated by a blank line.
				let separator = indexOfBlankLine(buffer);
				while (separator !== -1) {
					const rawFrame = buffer.slice(0, separator);
					buffer = buffer.slice(separator).replace(/^(\r?\n){2}/, "");
					const dataLines = rawFrame
						.split(/\r?\n/)
						.filter((line) => line.startsWith("data:"))
						.map((line) => line.slice(5).trimStart());
					if (dataLines.length > 0) {
						const payload = dataLines.join("\n");
						const message = JSON.parse(payload) as JsonRpcResponse;
						if (message.id === expectedId) {
							await reader.cancel().catch(() => {});
							return message;
						}
					}
					separator = indexOfBlankLine(buffer);
				}
			}
			throw new Error("MCP SSE stream ended without a matching JSON-RPC response");
		}
		const text = await response.text();
		if (!text) throw new Error("MCP server returned an empty response");
		return JSON.parse(text) as JsonRpcResponse;
	}

	private async request<T>(
		method: string,
		params: Record<string, unknown> | undefined,
		signal?: AbortSignal,
	): Promise<T> {
		const id = this.nextId++;
		const body = JSON.stringify({ jsonrpc: "2.0", id, method, params });
		const response = await fetch(this.url, { method: "POST", headers: this.headers(), body, signal });
		if (!response.ok) {
			const text = await response.text().catch(() => "");
			throw new McpHttpError(response.status, text);
		}
		const sessionHeader = response.headers.get("mcp-session-id");
		if (sessionHeader) this.sessionId = sessionHeader;
		const message = await this.parseResponse(response, id);
		if (message.error) throw new Error(message.error.message);
		return message.result as T;
	}

	private async notify(method: string, params?: Record<string, unknown>): Promise<void> {
		const response = await fetch(this.url, {
			method: "POST",
			headers: this.headers(),
			body: JSON.stringify({ jsonrpc: "2.0", method, params }),
		});
		if (!response.ok && response.status !== 202 && response.status !== 204) {
			throw new McpHttpError(response.status, await response.text().catch(() => ""));
		}
		// Drain any body so the connection is reusable.
		await response.text().catch(() => {});
	}

	async start(signal?: AbortSignal): Promise<InitializeResult> {
		const headers = this.headers();
		const id = this.nextId++;
		const response = await fetch(this.url, {
			method: "POST",
			headers,
			body: JSON.stringify({
				jsonrpc: "2.0",
				id,
				method: "initialize",
				params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
			}),
			signal,
		});
		if (!response.ok) throw new McpHttpError(response.status, await response.text().catch(() => ""));
		const sessionHeader = response.headers.get("mcp-session-id");
		if (sessionHeader) this.sessionId = sessionHeader;
		const message = await this.parseResponse(response, id);
		if (message.error) throw new Error(message.error.message);
		const result = message.result as InitializeResult;
		await this.notify("notifications/initialized");
		return result;
	}

	async listTools(signal?: AbortSignal): Promise<McpTool[]> {
		const tools: McpTool[] = [];
		let cursor: string | undefined;
		do {
			const result = await this.request<{ tools: McpTool[]; nextCursor?: string }>(
				"tools/list",
				cursor ? { cursor } : {},
				signal,
			);
			tools.push(...result.tools);
			cursor = result.nextCursor;
		} while (cursor);
		return tools;
	}

	async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallResult> {
		return this.request<McpCallResult>("tools/call", { name, arguments: args }, signal);
	}

	/** Best-effort session termination; never throws to callers. */
	async close(): Promise<void> {
		if (!this.sessionId) return;
		try {
			await fetch(this.url, { method: "DELETE", headers: { ...this.headers(), "Mcp-Session-Id": this.sessionId } });
		} catch {
			// server may not support DELETE; session expires server-side
		}
	}
}

function indexOfBlankLine(buffer: string): number {
	const lf = buffer.indexOf("\n\n");
	const crlf = buffer.indexOf("\r\n\r\n");
	if (lf === -1) return crlf;
	if (crlf === -1) return lf;
	return Math.min(lf, crlf);
}
