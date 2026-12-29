import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/platform/extension-api", async () => {
	const { mockBrowser } = await import("./browser-mock");
	return { browser: mockBrowser };
});

import { mockBrowser, resetMockBrowser } from "./browser-mock";

describe("platform capability detection and panel setup", () => {
	beforeEach(() => {
		vi.resetModules();
		resetMockBrowser();
	});

	it("detects a Chromium shape (debugger + sidePanel)", async () => {
		mockBrowser.debugger = {
			attach: vi.fn(),
			detach: vi.fn(),
			sendCommand: vi.fn(),
			onDetach: { addListener: vi.fn(), removeListener: vi.fn() },
		};
		mockBrowser.sidePanel = { setPanelBehavior: vi.fn(async () => {}), open: vi.fn(async () => {}) };
		const capabilities = await import("@/platform/capabilities");
		expect(capabilities.supportsCdp).toBe(true);
		expect(capabilities.supportsSidePanel).toBe(true);
		expect(capabilities.supportsSidebar).toBe(false);

		const panel = await import("@/platform/panel");
		await panel.setupPanelBehavior();
		expect(mockBrowser.sidePanel.setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true });
	});

	it("detects a Firefox shape (sidebarAction, no debugger/sidePanel) and wires action.onClicked", async () => {
		mockBrowser.sidebarAction = { open: vi.fn(async () => {}), close: vi.fn(async () => {}) };
		mockBrowser.runtime.getBrowserInfo = vi.fn(async () => ({ name: "Firefox", version: "128.0" }));
		const capabilities = await import("@/platform/capabilities");
		expect(capabilities.supportsCdp).toBe(false);
		expect(capabilities.supportsSidePanel).toBe(false);
		expect(capabilities.supportsSidebar).toBe(true);
		expect(capabilities.browserFamily).toBe("firefox");

		const panel = await import("@/platform/panel");
		await panel.setupPanelBehavior();
		expect(mockBrowser.action.onClicked.addListener).toHaveBeenCalledTimes(1);
		const listener = mockBrowser.action.onClicked.addListener.mock.calls[0]![0] as () => Promise<void>;
		await listener();
		expect(mockBrowser.sidebarAction.open).toHaveBeenCalledTimes(1);
	});

	it("openSidePanel falls back to sidebarAction and throws when neither exists", async () => {
		mockBrowser.sidebarAction = { open: vi.fn(async () => {}), close: vi.fn(async () => {}) };
		const panel = await import("@/platform/panel");
		await panel.openSidePanel();
		expect(mockBrowser.sidebarAction.open).toHaveBeenCalled();

		delete mockBrowser.sidebarAction;
		await expect(panel.openSidePanel()).rejects.toThrow("当前浏览器不支持侧边栏 API");
	});
});
