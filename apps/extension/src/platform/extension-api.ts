import type { Browser } from "webextension-polyfill";
import webextensionPolyfill from "webextension-polyfill";

/**
 * Narrow surface for the Chromium-only `chrome.debugger` CDP API.
 * Accessed through the polyfilled global on Chromium builds; absent on Firefox.
 */
export interface CdpDebuggerApi {
	attach(target: { tabId: number }, requiredVersion: string): Promise<void>;
	detach(target: { tabId: number }): Promise<void>;
	sendCommand<T = unknown>(target: { tabId: number }, method: string, params?: Record<string, unknown>): Promise<T>;
	onDetach: {
		addListener(cb: (source: { tabId: number }, reason: string) => void): void;
		removeListener(cb: (source: { tabId: number }, reason: string) => void): void;
	};
}

/** Chromium MV3 side panel API. */
export interface ChromiumSidePanelApi {
	setPanelBehavior(options: { openPanelOnActionClick: boolean }): Promise<void>;
	open(options: { windowId?: number; tabId?: number }): Promise<void>;
}

/** Firefox sidebar_action API (available in Firefox 128+ as `browser.sidebarAction`). */
export interface FirefoxSidebarActionApi {
	open(): Promise<void>;
	close(): Promise<void>;
}

export type ExtensionApi = Browser & {
	debugger?: CdpDebuggerApi;
	sidePanel?: ChromiumSidePanelApi;
	sidebarAction?: FirefoxSidebarActionApi;
};

/**
 * The single entry point to every extension API in the app.
 * Business code MUST import `browser` from this module; never touch global `chrome`
 * or import `webextension-polyfill` anywhere else.
 */
export const browser: ExtensionApi = webextensionPolyfill as ExtensionApi;
