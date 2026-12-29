// Manual acceptance fixture for the Pi browser extension.
//   node apps/pi-browser-extension/test/fixtures/mock-servers.mjs
// - 127.0.0.1:8787/v1/chat/completions: scripted OpenAI-compatible SSE.
//   First turn asks for the list_tabs tool; after the tool result is posted
//   back, the final answer reports the real tab count from the tool payload.
// - 127.0.0.1:8788/mcp: minimal Streamable HTTP MCP server with an `echo` tool.

import { createServer } from "node:http";

const CHAT_PORT = Number(process.env.CHAT_PORT ?? 8787);
const MCP_PORT = Number(process.env.MCP_PORT ?? 8788);
const lastChatRequests = [];

function cors(res) {
	res.setHeader("Access-Control-Allow-Origin", "*");
	res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
	res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization,Mcp-Session-Id");
	res.setHeader("Access-Control-Expose-Headers", "mcp-session-id");
}

function readJson(req) {
	return new Promise((resolve, reject) => {
		let body = "";
		req.on("data", (chunk) => {
			body += chunk;
		});
		req.on("end", () => {
			if (!body) return resolve({});
			try {
				resolve(JSON.parse(body));
			} catch (error) {
				reject(error);
			}
		});
		req.on("error", reject);
	});
}

function sseWrite(res, payload) {
	res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function chatCompletionId() {
	return `chatcmpl-mock-${Date.now()}`;
}

function sendToolCall(res) {
	res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
	const id = chatCompletionId();
	sseWrite(res, {
		id,
		object: "chat.completion.chunk",
		created: Math.floor(Date.now() / 1000),
		model: "mock-model",
		choices: [
			{
				index: 0,
				delta: {
					role: "assistant",
					content: null,
					tool_calls: [
						{
							index: 0,
							id: "call_list_tabs_1",
							type: "function",
							function: { name: "list_tabs", arguments: "{}" },
						},
					],
				},
				finish_reason: null,
			},
		],
	});
	sseWrite(res, {
		id,
		object: "chat.completion.chunk",
		created: Math.floor(Date.now() / 1000),
		model: "mock-model",
		choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
	});
	res.write("data: [DONE]\n\n");
	res.end();
}

function sendFinalText(res, text) {
	res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
	const id = chatCompletionId();
	sseWrite(res, {
		id,
		object: "chat.completion.chunk",
		created: Math.floor(Date.now() / 1000),
		model: "mock-model",
		choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
	});
	sseWrite(res, {
		id,
		object: "chat.completion.chunk",
		created: Math.floor(Date.now() / 1000),
		model: "mock-model",
		choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
	});
	res.write("data: [DONE]\n\n");
	res.end();
}

function countTabsFromMessages(messages) {
	const toolMessage = [...messages].reverse().find((message) => message.role === "tool");
	if (!toolMessage) return null;
	try {
		const parsed = JSON.parse(toolMessage.content);
		if (Array.isArray(parsed)) return parsed.length;
		if (parsed && Array.isArray(parsed.tabs)) return parsed.tabs.length;
	} catch {
		// content may be plain text JSON array
		const match = /\[\s*\{[\s\S]*\}\s*\]/.exec(String(toolMessage.content));
		if (match) {
			try {
				return JSON.parse(match[0]).length;
			} catch {
				return null;
			}
		}
	}
	return null;
}

const chatServer = createServer(async (req, res) => {
	cors(res);
	if (req.method === "OPTIONS") {
		res.writeHead(204);
		return res.end();
	}
	const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
	if (req.method === "GET" && url.pathname === "/__requests") {
		res.writeHead(200, { "Content-Type": "application/json" });
		return res.end(JSON.stringify(lastChatRequests, null, 2));
	}
	if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
		const body = await readJson(req);
		lastChatRequests.push({ at: new Date().toISOString(), body });
		if (lastChatRequests.length > 20) lastChatRequests.shift();
		console.log(
			`[mock-chat] request #${lastChatRequests.length}:`,
			JSON.stringify(body.messages?.at(-1)?.content ?? "").slice(0, 160),
		);
		const tabCount = countTabsFromMessages(body.messages ?? []);
		if (tabCount !== null) {
			return sendFinalText(res, `当前共有 ${tabCount} 个标签页。`);
		}
		return sendToolCall(res);
	}
	res.writeHead(404, { "Content-Type": "application/json" });
	res.end(JSON.stringify({ error: "not found" }));
});

const MCP_TOOLS = [
	{
		name: "echo",
		description: "Echoes the provided text back",
		inputSchema: {
			type: "object",
			properties: { text: { type: "string", description: "Text to echo" } },
			required: ["text"],
		},
	},
];

const mcpServer = createServer(async (req, res) => {
	cors(res);
	if (req.method === "OPTIONS") {
		res.writeHead(204);
		return res.end();
	}
	if (req.method === "DELETE") {
		res.writeHead(204);
		return res.end();
	}
	if (req.method !== "POST" || req.url !== "/mcp") {
		res.writeHead(404, { "Content-Type": "application/json" });
		return res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32601, message: "Not found" }, id: null }));
	}
	const body = await readJson(req);
	res.setHeader("Content-Type", "application/json");
	if (body.method === "initialize") {
		res.setHeader("mcp-session-id", "mock-mcp-session");
		return res.end(
			JSON.stringify({
				jsonrpc: "2.0",
				id: body.id,
				result: {
					protocolVersion: "2025-11-25",
					capabilities: { tools: {} },
					serverInfo: { name: "mock-mcp", version: "1.0.0" },
				},
			}),
		);
	}
	if (body.method === "notifications/initialized") {
		res.writeHead(202);
		return res.end();
	}
	if (body.method === "tools/list") {
		return res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: MCP_TOOLS } }));
	}
	if (body.method === "tools/call") {
		const text = String(body.params?.arguments?.text ?? "");
		return res.end(
			JSON.stringify({
				jsonrpc: "2.0",
				id: body.id,
				result: { content: [{ type: "text", text: `echo: ${text}` }], isError: false },
			}),
		);
	}
	res.writeHead(400);
	res.end(
		JSON.stringify({
			jsonrpc: "2.0",
			id: body.id ?? null,
			error: { code: -32601, message: `Unknown method ${body.method}` },
		}),
	);
});

chatServer.listen(CHAT_PORT, "127.0.0.1", () => {
	console.log(`[mock-chat] OpenAI-compatible SSE on http://127.0.0.1:${CHAT_PORT}/v1/chat/completions`);
});
mcpServer.listen(MCP_PORT, "127.0.0.1", () => {
	console.log(`[mock-mcp] Streamable HTTP MCP on http://127.0.0.1:${MCP_PORT}/mcp (tools: echo)`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
	process.on(signal, () => {
		chatServer.close();
		mcpServer.close();
		process.exit(0);
	});
}
