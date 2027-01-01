import { browser } from "@/platform/extension-api";

export const supportsCdp: boolean =
	typeof browser.debugger?.attach === "function" && typeof browser.debugger?.sendCommand === "function";

export const supportsSidePanel: boolean = typeof browser.sidePanel?.setPanelBehavior === "function";

export const supportsSidebar: boolean = typeof browser.sidebarAction?.open === "function";

export type BrowserFamily = "chromium" | "firefox" | "unknown";

function detectFamily(): BrowserFamily {
	// Firefox exposes browser.runtime.getBrowserInfo and a Firefox-flavored UA.
	if (typeof browser.runtime?.getBrowserInfo === "function") return "firefox";
	const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
	if (/Firefox\//.test(ua)) return "firefox";
	// Chromium-family browsers expose the side panel / debugger surfaces.
	if (supportsSidePanel || supportsCdp) return "chromium";
	return "unknown";
}

export const browserFamily: BrowserFamily = detectFamily();
