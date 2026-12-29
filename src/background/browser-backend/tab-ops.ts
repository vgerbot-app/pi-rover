import type { Tabs } from "webextension-polyfill";
import { withTimeout } from "@/background/async-util";
import { browser } from "@/platform/extension-api";
import type { BackendResult, NavigateArgs } from "./types";

export function tabRow(tab: Tabs.Tab) {
	return {
		id: tab.id,
		title: tab.title ?? "",
		url: tab.url ?? "",
		active: tab.active,
		windowId: tab.windowId,
	};
}

export async function listAllTabs(query?: string): Promise<BackendResult> {
	const tabs = await browser.tabs.query({});
	let rows = tabs.map(tabRow);
	const q = query?.trim().toLowerCase();
	if (q) rows = rows.filter((tab) => tab.title.toLowerCase().includes(q) || tab.url.toLowerCase().includes(q));
	return { json: rows, text: JSON.stringify(rows, null, 2), details: { count: rows.length } };
}

export async function activateTabById(tabId: number): Promise<BackendResult> {
	const tab = await browser.tabs.update(tabId, { active: true });
	if (tab.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true }).catch(() => {});
	const row = tabRow(tab);
	return { json: row, text: JSON.stringify(row, null, 2) };
}

/** Shared navigate implementation: create/select tab, update URL, wait for complete. */
export async function navigateToUrl(args: NavigateArgs): Promise<{ tabId: number; url: string; title: string }> {
	let tabId: number;
	if (args.newTab) {
		const created = await browser.tabs.create({ url: args.url, active: true });
		if (created.id === undefined) throw new Error("创建标签页失败");
		tabId = created.id;
	} else {
		const activeId =
			args.tabId ?? (await browser.tabs.query({ active: true, currentWindow: true }).then((tabs) => tabs[0]?.id));
		if (activeId === undefined) throw new Error("没有可用标签页");
		tabId = activeId;
		await browser.tabs.update(tabId, { url: args.url });
	}
	const navigation = Promise.withResolvers<void>();
	const listener = (updatedId: number, info: Tabs.OnUpdatedChangeInfoType) => {
		if (updatedId === tabId && info.status === "complete") {
			browser.tabs.onUpdated.removeListener(listener);
			navigation.resolve();
		}
	};
	browser.tabs.onUpdated.addListener(listener);
	try {
		await withTimeout(navigation.promise, 30_000, "导航超时（30s），页面可能仍在加载");
	} finally {
		browser.tabs.onUpdated.removeListener(listener);
	}
	const tab = await browser.tabs.get(tabId);
	return { tabId, url: tab.url ?? args.url, title: tab.title ?? "" };
}
