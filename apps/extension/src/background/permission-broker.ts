import type { BeforeToolCallContext, BeforeToolCallResult } from "@earendil-works/pi-agent-core";
import { actionForTool, mcpSlugFromToolName, mcpTargetKey, tabTargetKey } from "@/background/permissions";
import { resolveTabId } from "@/background/tab-resolver";
import { browser } from "@/platform/extension-api";
import { createId } from "@/shared/ids";
import type { PermissionRequestPreview } from "@/shared/protocol";
import { getPermissions, getSettings, STORAGE_KEYS, setPermissions, subscribeStorageKey } from "@/shared/storage";
import type { MentionedTab, PermissionAction, PermissionMap } from "@/shared/types";

type Decision = "allow_once" | "allow_domain" | "deny";

interface PendingRequest {
	resolve: (decision: Decision) => void;
	timer: NodeJS.Timeout;
}

interface PermissionTransport {
	broadcast: (message: unknown) => void;
	connectionCount: () => number;
}

let transport: PermissionTransport | null = null;

/** Wires the PortHub broadcast + connection count into the broker. */
export function setPermissionTransport(next: PermissionTransport): void {
	transport = next;
}

const pending = new Map<string, PendingRequest>();

/** Resolves a pending approval from a UI `permission.respond` message. */
export function respondToPermission(requestId: string, decision: Decision): boolean {
	const entry = pending.get(requestId);
	if (!entry) return false;
	clearTimeout(entry.timer);
	pending.delete(requestId);
	entry.resolve(decision);
	return true;
}

/** Test/teardown helper: reject every pending request (used on SW shutdown). */
export function cancelAllPermissionRequests(): void {
	for (const [id, entry] of pending) {
		clearTimeout(entry.timer);
		entry.resolve("deny");
		pending.delete(id);
	}
}

/**
 * Broadcasts a permission request and waits for the user's decision.
 * Unconnected side panels and a 5-minute timeout both resolve to deny.
 */
export function requestPermission(preview: PermissionRequestPreview, conversationId?: string): Promise<Decision> {
	const requestId = createId("req");
	return new Promise<Decision>((resolve) => {
		if (!transport || transport.connectionCount() === 0) {
			console.warn("[pi-browser] permission denied: no side panel connected", preview.toolName);
			resolve("deny");
			return;
		}
		const timer = setTimeout(() => {
			if (pending.has(requestId)) {
				pending.delete(requestId);
				resolve("deny");
			}
		}, 5 * 60_000);
		pending.set(requestId, { resolve, timer });
		transport.broadcast({ type: "permission.request", requestId, conversationId, request: preview });
	});
}

function summarizeArgs(args: unknown): { url?: string; ref?: string; preview?: string } {
	if (!args || typeof args !== "object") return {};
	const record = args as Record<string, unknown>;
	const out: { url?: string; ref?: string; preview?: string } = {};
	if (typeof record.url === "string") out.url = record.url;
	if (typeof record.ref === "string") out.ref = record.ref;
	const candidate =
		typeof record.expression === "string"
			? record.expression
			: typeof record.text === "string"
				? record.text
				: typeof record.query === "string"
					? record.query
					: undefined;
	if (candidate) out.preview = candidate.length > 120 ? `${candidate.slice(0, 120)}…` : candidate;
	return out;
}

async function resolveTarget(
	toolName: string,
	args: Record<string, unknown>,
	mentionedTabs: MentionedTab[],
): Promise<string> {
	const mcpSlug = mcpSlugFromToolName(toolName);
	if (mcpSlug) return mcpTargetKey(mcpSlug);
	try {
		const explicit = typeof args.tabId === "number" ? args.tabId : undefined;
		const tabId = await resolveTabId(explicit, mentionedTabs);
		const tab = await browser.tabs.get(tabId);
		return tabTargetKey(tab);
	} catch {
		return "tabId:unknown";
	}
}

export interface PermissionGateDeps {
	conversationId: string;
	mentionedTabs: MentionedTab[];
	/** Called when a blocking approval request opens / settles. */
	onWaitingChange?: (waiting: boolean) => void;
}

/**
 * Builds the agent `beforeToolCall` hook implementing the approval policy.
 * Reads live settings/permissions from storage so changes apply to the next call.
 */
export function createPermissionBeforeToolCall(deps: PermissionGateDeps) {
	return async function permissionBeforeToolCall(
		ctx: BeforeToolCallContext,
	): Promise<BeforeToolCallResult | undefined> {
		const toolName = ctx.toolCall.name;
		const action: PermissionAction | undefined = actionForTool(toolName);
		// Unknown tools are not gated by this policy.
		if (!action) return undefined;

		const settings = await getSettings();
		if (settings.approvalMode === "full_access") return undefined;
		// Read-only observation tools never prompt.
		if (action === "read_page") return undefined;

		const args = (ctx.args ?? {}) as Record<string, unknown>;
		const target = await resolveTarget(toolName, args, deps.mentionedTabs);
		const permissions = await getPermissions();
		if (permissions[target]?.includes(action)) return undefined;

		const summary = summarizeArgs(args);
		const preview: PermissionRequestPreview = {
			toolName,
			action,
			target,
			url: summary.url,
			ref: summary.ref,
			preview: summary.preview,
		};
		deps.onWaitingChange?.(true);
		let decision: Decision;
		try {
			decision = await requestPermission(preview, deps.conversationId);
		} finally {
			deps.onWaitingChange?.(false);
		}
		if (decision === "allow_once") return undefined;
		if (decision === "allow_domain") {
			const next: PermissionMap = { ...permissions };
			const actions = new Set(next[target] ?? []);
			actions.add(action);
			next[target] = [...actions];
			await setPermissions(next);
			return undefined;
		}
		return { block: true, reason: "Permission denied by user." };
	};
}

/** Keeps an in-memory permission cache warm for synchronous-ish checks if needed later. */
export function watchPermissions(onChange: (permissions: PermissionMap) => void): () => void {
	return subscribeStorageKey<PermissionMap>(STORAGE_KEYS.permissions, (value) => onChange(value ?? {}));
}
