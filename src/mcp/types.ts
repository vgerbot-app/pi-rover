export interface JsonRpcRequest {
	jsonrpc: "2.0";
	id?: number | string;
	method: string;
	params?: Record<string, unknown>;
}

export interface JsonRpcError {
	code: number;
	message: string;
	data?: unknown;
}

export interface JsonRpcResponse {
	jsonrpc: "2.0";
	id: number | string | null;
	result?: unknown;
	error?: JsonRpcError;
}

export interface McpTool {
	name: string;
	description?: string;
	inputSchema: Record<string, unknown>;
}

export type McpContentBlock =
	| { type: "text"; text: string }
	| { type: "image"; data: string; mimeType: string }
	| { type: "resource"; resource: unknown };

export interface McpCallResult {
	content: McpContentBlock[];
	isError?: boolean;
	structuredContent?: unknown;
}

export interface McpServerInfo {
	name: string;
	version?: string;
}

export interface InitializeResult {
	protocolVersion?: string;
	serverInfo?: McpServerInfo;
	capabilities?: Record<string, unknown>;
}
