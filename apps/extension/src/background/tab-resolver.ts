import { browser } from "@/platform/extension-api";
import type { MentionedTab } from "@/shared/types";

/**
 * Resolves the target tab for a tool call:
 * explicit tabId wins and is validated; otherwise a single @-mentioned tab;
 * otherwise the active tab of the last focused window, then any active tab.
 */
export async function resolveTabId(argsTabId: number | undefined, mentionedTabs: MentionedTab[]): Promise<number> {
	if (typeof argsTabId === "number" && Number.isFinite(argsTabId)) {
		await browser.tabs.get(argsTabId);
		return argsTabId;
	}
	if (mentionedTabs.length === 1) {
		const tabId = mentionedTabs[0]!.tabId;
		await browser.tabs.get(tabId).catch(() => {
			throw new Error(`提及的标签页 ${tabId} 已不存在，请重新 @ 标签页`);
		});
		return tabId;
	}
	const focused = await browser.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
	if (focused[0]?.id !== undefined) return focused[0].id;
	const active = await browser.tabs.query({ active: true }).catch(() => []);
	if (active[0]?.id !== undefined) return active[0].id;
	throw new Error("没有可用标签页");
}
