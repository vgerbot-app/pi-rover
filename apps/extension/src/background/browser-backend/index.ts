import { supportsCdp } from "@/platform/capabilities";
import { browser } from "@/platform/extension-api";
import { CdpBrowserBackend } from "./cdp-backend";
import { DomBrowserBackend } from "./dom-backend";
import type { BrowserBackend } from "./types";

export type { BrowserBackend } from "./types";

/**
 * The single backend selection point.
 * Chromium/Edge with a working debugger use CDP; Firefox or locked-down
 * environments fall back to scripting + captureVisibleTab.
 */
export function createBrowserBackend(): BrowserBackend {
	if (supportsCdp) return new CdpBrowserBackend();
	if (
		typeof browser.scripting?.executeScript === "function" &&
		typeof browser.tabs?.captureVisibleTab === "function"
	) {
		return new DomBrowserBackend();
	}
	throw new Error("当前浏览器不支持 debugger 或 scripting，无法操作标签页");
}
