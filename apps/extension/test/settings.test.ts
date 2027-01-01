import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/platform/extension-api", async () => {
	const { mockBrowser } = await import("./browser-mock");
	return { browser: mockBrowser };
});

import { DEFAULT_SETTINGS, getSettings, STORAGE_KEYS, updateSettings } from "@/shared/storage";
import { mockBrowser } from "./browser-mock";

describe("settings merge and patch", () => {
	beforeEach(() => {
		mockBrowser.storage.local.get.mockClear();
		mockBrowser.storage.local.set.mockClear();
	});

	it("falls back to complete defaults when nothing is stored", async () => {
		mockBrowser.storage.local.get.mockImplementation(async () => ({}));
		const settings = await getSettings();
		expect(settings).toMatchObject({
			approvalMode: "approve_for_me",
			theme: "system",
			sendOnEnter: true,
		});
		expect(settings.locale).toBe(DEFAULT_SETTINGS.locale);
	});

	it("fills fields missing from older partial settings records", async () => {
		mockBrowser.storage.local.get.mockImplementation(async () => ({
			[STORAGE_KEYS.settings]: { approvalMode: "full_access", locale: "en-US" },
		}));
		const settings = await getSettings();
		expect(settings).toEqual({
			approvalMode: "full_access",
			locale: "en-US",
			theme: "system",
			sendOnEnter: true,
		});
	});

	it("patches one field while preserving the others", async () => {
		mockBrowser.storage.local.get.mockImplementation(async () => ({
			[STORAGE_KEYS.settings]: {
				approvalMode: "approve_for_me",
				locale: "zh-CN",
				theme: "light",
				sendOnEnter: true,
			},
		}));
		const next = await updateSettings({ theme: "dark", sendOnEnter: false });
		expect(next.theme).toBe("dark");
		expect(next.sendOnEnter).toBe(false);
		expect(next.approvalMode).toBe("approve_for_me");
		expect(next.locale).toBe("zh-CN");
		const written = mockBrowser.storage.local.set.mock.calls.at(-1)?.[0] as Record<string, unknown>;
		expect(written[STORAGE_KEYS.settings]).toMatchObject({ theme: "dark", sendOnEnter: false });
	});
});
