import type { PermissionAction } from "@/shared/types";

/**
 * Maps every model-facing tool name to the permission action it requires.
 * Tool names are the stable wire contract; UI maps them to localized labels separately.
 */
export const TOOL_ACTION: Record<string, PermissionAction> = {
	list_tabs: "read_page",
	read_page: "read_page",
	snapshot: "read_page",
	find_text: "read_page",
	screenshot: "read_page",
	wait: "read_page",
	scroll: "read_page",

	navigate: "navigate",
	activate_tab: "navigate",

	click: "interact",
	fill: "interact",
	press_key: "interact",
	hover: "interact",
	select_option: "interact",
	close_tab: "interact",

	evaluate: "execute_js",
};

export function actionForTool(toolName: string): PermissionAction | undefined {
	if (TOOL_ACTION[toolName]) return TOOL_ACTION[toolName];
	if (toolName.startsWith("mcp__")) return "mcp";
	return undefined;
}

/** Extracts the MCP server slug from `mcp__<slug>__<tool>`. */
export function mcpSlugFromToolName(toolName: string): string | null {
	if (!toolName.startsWith("mcp__")) return null;
	const parts = toolName.split("__");
	return parts[1] ?? null;
}

/** Stable target key for a browser tab: hostname when parsable, else `tabId:<id>`. */
export function tabTargetKey(tab: { id?: number; url?: string }): string {
	if (tab.url) {
		try {
			return new URL(tab.url).hostname;
		} catch {
			// fall through to id key
		}
	}
	return `tabId:${tab.id ?? "unknown"}`;
}

/** Target key for an MCP tool call. */
export function mcpTargetKey(serverSlug: string): string {
	return `mcp:${serverSlug}`;
}
