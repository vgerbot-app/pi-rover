import { supportsSidebar, supportsSidePanel } from "@/platform/capabilities";
import { browser } from "@/platform/extension-api";

/**
 * Wires the toolbar action to the platform side panel/sidebar.
 * Call once from the background entry point.
 */
export async function setupPanelBehavior(): Promise<void> {
	if (supportsSidePanel) {
		await browser.sidePanel!.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
		return;
	}
	if (supportsSidebar) {
		browser.action.onClicked.addListener(async () => {
			try {
				await browser.sidebarAction!.open();
			} catch (error) {
				// "Sidebar already open" is not an error worth surfacing.
				const message = error instanceof Error ? error.message : String(error);
				if (!/already open/i.test(message)) console.warn("[pi-browser] sidebar open failed", error);
			}
		});
	}
}

/** Opens the panel programmatically, preferring the Chromium side panel API. */
export async function openSidePanel(windowId?: number): Promise<void> {
	// Feature-detect at call time: tests and rare runtime changes may mutate the surface.
	if (typeof browser.sidePanel?.open === "function") {
		await browser.sidePanel.open(windowId === undefined ? {} : { windowId });
		return;
	}
	if (typeof browser.sidebarAction?.open === "function") {
		await browser.sidebarAction.open();
		return;
	}
	throw new Error("当前浏览器不支持侧边栏 API");
}
