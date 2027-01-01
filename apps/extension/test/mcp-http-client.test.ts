import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { McpHttpClient } from "@/mcp/http-client";
import type { McpServerConfig } from "@/shared/types";

function config(overrides: Partial<McpServerConfig> = {}): McpServerConfig {
	return {
		id: "mcp_1",
		name: "Mock MCP",
		slug: "mock",
		url: "http://127.0.0.1:8788/mcp",
		bearerToken: "secret-token",
		enabled: true,
		createdAt: 0,
		updatedAt: 0,
		...overrides,
	};
}

function sseResponse(message: unknown, sessionId = "sess-abc"): Response {
	const frame = `event: message\ndata: ${JSON.stringify(message)}\n\n`;
	return new Response(frame, {
		status: 200,
		headers: { "Content-Type": "text/event-stream", "mcp-session-id": sessionId },
	});
}

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
	return new Response(JSON.stringify(body), {
		status: 200,
		headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
		...init,
	});
}

describe("McpHttpClient Streamable HTTP", () => {
	let fetchMock: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("initializes over an SSE frame, lists tools and calls a tool with the session header", async () => {
		const client = new McpHttpClient(config());
		fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
			const body = JSON.parse(String(init.body)) as { id?: number; method: string; params?: unknown };
			if (body.method === "initialize") {
				expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret-token");
				return sseResponse({
					jsonrpc: "2.0",
					id: body.id,
					result: { protocolVersion: "2025-11-25", serverInfo: { name: "mock-mcp", version: "9.9" } },
				});
			}
			if (body.method === "notifications/initialized") return new Response("", { status: 202 });
			if (body.method === "tools/list") {
				expect((init.headers as Record<string, string>)["Mcp-Session-Id"]).toBe("sess-abc");
				return jsonResponse({
					jsonrpc: "2.0",
					id: body.id,
					result: {
						tools: [
							{ name: "echo", description: "Echo", inputSchema: { type: "object" } },
							{ name: "add", description: "Add", inputSchema: { type: "object" } },
						],
					},
				});
			}
			if (body.method === "tools/call") {
				expect(body.id).toBe(3);
				expect(body.params).toEqual({ name: "echo", arguments: { text: "hi" } });
				return jsonResponse({
					jsonrpc: "2.0",
					id: body.id,
					result: { content: [{ type: "text", text: "echo: hi" }], isError: false },
				});
			}
			throw new Error(`Unexpected method ${body.method}`);
		});

		const init = await client.start();
		expect(init.serverInfo?.name).toBe("mock-mcp");
		const tools = await client.listTools();
		expect(tools.map((tool) => tool.name)).toEqual(["echo", "add"]);
		const result = await client.callTool("echo", { text: "hi" });
		expect(result.content[0]).toEqual({ type: "text", text: "echo: hi" });

		// initialize (1) + initialized notification + tools/list (2) + tools/call (3)
		expect(fetchMock).toHaveBeenCalledTimes(4);
	});

	it("follows nextCursor pagination for tools/list", async () => {
		const client = new McpHttpClient(config());
		fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
			const body = JSON.parse(String(init.body)) as { id?: number; method: string; params?: { cursor?: string } };
			if (body.method === "initialize")
				return jsonResponse({ jsonrpc: "2.0", id: body.id, result: {} }, { headers: { "mcp-session-id": "s1" } });
			if (body.method === "notifications/initialized") return new Response(null, { status: 204 });
			if (body.method === "tools/list") {
				if (!body.params?.cursor) {
					return jsonResponse({
						jsonrpc: "2.0",
						id: body.id,
						result: { tools: [{ name: "a", inputSchema: {} }], nextCursor: "c2" },
					});
				}
				return jsonResponse({ jsonrpc: "2.0", id: body.id, result: { tools: [{ name: "b", inputSchema: {} }] } });
			}
			throw new Error("unexpected");
		});
		await client.start();
		const tools = await client.listTools();
		expect(tools.map((t) => t.name)).toEqual(["a", "b"]);
	});

	it("turns a JSON-RPC error response into a rejected Error", async () => {
		const client = new McpHttpClient(config());
		fetchMock.mockResolvedValue(
			jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: -32600, message: "bad initialize" } }),
		);
		await expect(client.start()).rejects.toThrow("bad initialize");
	});

	it("throws McpHttpError on non-2xx HTTP status", async () => {
		const client = new McpHttpClient(config());
		fetchMock.mockResolvedValue(new Response("forbidden", { status: 403 }));
		await expect(client.start()).rejects.toMatchObject({ name: "McpHttpError", status: 403 });
	});
});
