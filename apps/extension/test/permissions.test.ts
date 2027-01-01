import type { BeforeToolCallContext } from "@earendil-works/pi-agent-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/platform/extension-api", async () => {
	const { mockBrowser } = await import("./browser-mock");
	return { browser: mockBrowser };
});

import {
	createPermissionBeforeToolCall,
	respondToPermission,
	setPermissionTransport,
} from "@/background/permission-broker";
import { getPermissions, setPermissions, updateSettings } from "@/shared/storage";
import { mockBrowser } from "./browser-mock";

function hookContext(toolName: string, args: Record<string, unknown>): BeforeToolCallContext {
	return { toolCall: { name: toolName }, args } as unknown as BeforeToolCallContext;
}

describe("permission beforeToolCall gate", () => {
	const broadcast = vi.fn();

	beforeEach(async () => {
		broadcast.mockReset();
		mockBrowser.tabs.get.mockReset();
		mockBrowser.tabs.get.mockImplementation(async (tabId: number) => ({
			id: tabId,
			title: `Tab ${tabId}`,
			url: `https://example.com/path/${tabId}`,
			windowId: 1,
		}));
		await setPermissions({});
		await updateSettings({ approvalMode: "approve_for_me" });
		setPermissionTransport({ broadcast, connectionCount: () => 1 });
	});

	it("auto-allows read-only list_tabs without a request", async () => {
		const gate = createPermissionBeforeToolCall({ conversationId: "c1", mentionedTabs: [] });
		const result = await gate(hookContext("list_tabs", {}));
		expect(result).toBeUndefined();
		expect(broadcast).not.toHaveBeenCalled();
	});

	it("requests approval for click and remembers an interact grant per domain", async () => {
		const gate = createPermissionBeforeToolCall({ conversationId: "c1", mentionedTabs: [] });
		const pending = gate(hookContext("click", { ref: "r1", tabId: 7 }));

		await vi.waitFor(() => expect(broadcast).toHaveBeenCalledTimes(1));
		const message = broadcast.mock.calls[0]![0] as {
			requestId: string;
			request: { target: string; toolName: string };
		};
		expect(message.request.toolName).toBe("click");
		expect(message.request.target).toBe("example.com");

		respondToPermission(message.requestId, "allow_domain");
		expect(await pending).toBeUndefined();

		const permissions = await getPermissions();
		expect(permissions["example.com"]).toEqual(["interact"]);

		// A second click on the same domain is allowed without prompting.
		broadcast.mockClear();
		expect(await gate(hookContext("click", { ref: "r2", tabId: 7 }))).toBeUndefined();
		expect(broadcast).not.toHaveBeenCalled();
	});

	it("blocks with the stable English reason on deny", async () => {
		const gate = createPermissionBeforeToolCall({ conversationId: "c1", mentionedTabs: [] });
		mockBrowser.tabs.get.mockImplementationOnce(async () => ({
			id: 9,
			title: "Other",
			url: "https://other.org/form",
			windowId: 1,
		}));
		const pending = gate(hookContext("fill", { ref: "r3", value: "x", tabId: 9 }));
		await vi.waitFor(() => expect(broadcast).toHaveBeenCalledTimes(1));
		const message = broadcast.mock.calls[0]![0] as { requestId: string };
		respondToPermission(message.requestId, "deny");
		await expect(pending).resolves.toEqual({ block: true, reason: "Permission denied by user." });
	});

	it("allows every gated action in full_access mode", async () => {
		await updateSettings({ approvalMode: "full_access" });
		const gate = createPermissionBeforeToolCall({ conversationId: "c1", mentionedTabs: [] });
		expect(await gate(hookContext("evaluate", { expression: "1+1", tabId: 7 }))).toBeUndefined();
		expect(broadcast).not.toHaveBeenCalled();
	});

	it("denies when no side panel is connected", async () => {
		setPermissionTransport({ broadcast, connectionCount: () => 0 });
		const gate = createPermissionBeforeToolCall({ conversationId: "c1", mentionedTabs: [] });
		const result = await gate(hookContext("click", { ref: "r9", tabId: 7 }));
		expect(result).toEqual({ block: true, reason: "Permission denied by user." });
	});
});
