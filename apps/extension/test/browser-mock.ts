import { vi } from "vitest";

/**
 * Shared in-memory `browser` double for tests. A globalThis singleton keeps
 * one object identity across vi.resetModules() + the async extension-api mock
 * factory, so module-level capability reads and live mutation stay in sync.
 */

export interface MockTab {
	id: number;
	title: string;
	url: string;
	active?: boolean;
	windowId?: number;
}

export interface MockDebuggerApi {
	attach: ReturnType<typeof vi.fn>;
	detach: ReturnType<typeof vi.fn>;
	sendCommand: ReturnType<typeof vi.fn>;
	onDetach: { addListener: ReturnType<typeof vi.fn>; removeListener: ReturnType<typeof vi.fn> };
}

export interface MockAlarm {
	name: string;
	periodInMinutes?: number;
}

export interface MockBrowser {
	storage: {
		local: {
			get: ReturnType<typeof vi.fn>;
			set: ReturnType<typeof vi.fn>;
			remove: ReturnType<typeof vi.fn>;
			clear: ReturnType<typeof vi.fn>;
		};
		onChanged: { addListener: ReturnType<typeof vi.fn>; removeListener: ReturnType<typeof vi.fn> };
	};
	runtime: {
		id: string;
		onConnect: { addListener: ReturnType<typeof vi.fn> };
		onMessage: { addListener: ReturnType<typeof vi.fn> };
		getURL: (path: string) => string;
		openOptionsPage: ReturnType<typeof vi.fn>;
		getBrowserInfo?: ReturnType<typeof vi.fn>;
	};
	action: {
		onClicked: { addListener: ReturnType<typeof vi.fn> };
		openPopup: ReturnType<typeof vi.fn>;
	};
	tabs: {
		query: ReturnType<typeof vi.fn>;
		get: ReturnType<typeof vi.fn>;
		update: ReturnType<typeof vi.fn>;
		create: ReturnType<typeof vi.fn>;
		remove: ReturnType<typeof vi.fn>;
		captureVisibleTab: ReturnType<typeof vi.fn>;
		onUpdated: { addListener: ReturnType<typeof vi.fn>; removeListener: ReturnType<typeof vi.fn> };
	};
	windows: { update: ReturnType<typeof vi.fn> };
	scripting: { executeScript: ReturnType<typeof vi.fn> };
	alarms: {
		create: ReturnType<typeof vi.fn>;
		getAll: ReturnType<typeof vi.fn>;
		clear: ReturnType<typeof vi.fn>;
		onAlarm: { addListener: ReturnType<typeof vi.fn> };
	};
	notifications: {
		create: ReturnType<typeof vi.fn>;
		onClicked: { addListener: ReturnType<typeof vi.fn> };
	};
	debugger?: MockDebuggerApi;
	sidePanel?: { setPanelBehavior: ReturnType<typeof vi.fn>; open: ReturnType<typeof vi.fn> };
	sidebarAction?: { open: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> };
}

const globalKey = "__PI_BROWSER_EXTENSION_MOCK__";

function createBrowserMock(): MockBrowser {
	const storageData: Record<string, unknown> = {};
	const storageListeners = new Set<(changes: Record<string, unknown>, area: string) => void>();
	const alarmStore = new Map<string, MockAlarm>();

	const mock: MockBrowser = {
		storage: {
			local: {
				get: vi.fn(async (keys?: string | string[] | Record<string, unknown> | null) => {
					if (keys === undefined || keys === null) return { ...storageData };
					if (typeof keys === "string") {
						return keys in storageData ? { [keys]: storageData[keys] } : {};
					}
					if (Array.isArray(keys)) {
						const out: Record<string, unknown> = {};
						for (const key of keys) if (key in storageData) out[key] = storageData[key];
						return out;
					}
					const out: Record<string, unknown> = {};
					for (const [key, fallback] of Object.entries(keys)) {
						out[key] = key in storageData ? storageData[key] : fallback;
					}
					return out;
				}),
				set: vi.fn(async (values: Record<string, unknown>) => {
					const changes: Record<string, unknown> = {};
					for (const [key, value] of Object.entries(values)) {
						changes[key] = { newValue: value, oldValue: storageData[key] };
						storageData[key] = value;
					}
					for (const listener of storageListeners) listener(changes, "local");
				}),
				remove: vi.fn(async (keys: string | string[]) => {
					for (const key of Array.isArray(keys) ? keys : [keys]) delete storageData[key];
				}),
				clear: vi.fn(async () => {
					for (const key of Object.keys(storageData)) delete storageData[key];
				}),
			},
			onChanged: {
				addListener: vi.fn((cb: (changes: Record<string, unknown>, area: string) => void) => {
					storageListeners.add(cb);
				}),
				removeListener: vi.fn((cb: (changes: Record<string, unknown>, area: string) => void) => {
					storageListeners.delete(cb);
				}),
			},
		},
		runtime: {
			id: "test-extension-id",
			onConnect: { addListener: vi.fn() },
			onMessage: { addListener: vi.fn() },
			getURL: (path: string) => `chrome-extension://test/${path}`,
			openOptionsPage: vi.fn(async () => {}),
		},
		action: { onClicked: { addListener: vi.fn() }, openPopup: vi.fn(async () => {}) },
		tabs: {
			query: vi.fn(async () => []),
			get: vi.fn(async (tabId: number) => ({
				id: tabId,
				title: `Tab ${tabId}`,
				url: `https://example.com/${tabId}`,
				windowId: 1,
			})),
			update: vi.fn(async (tabId: number, updateProperties?: Record<string, unknown>) => ({
				id: tabId,
				windowId: 1,
				active: Boolean(updateProperties?.active),
				title: `Tab ${tabId}`,
				url: (updateProperties?.url as string) ?? `https://example.com/${tabId}`,
			})),
			create: vi.fn(async (createProperties?: Record<string, unknown>) => ({
				id: 100,
				windowId: 1,
				active: true,
				title: "New",
				url: (createProperties?.url as string) ?? "",
			})),
			remove: vi.fn(async () => {}),
			captureVisibleTab: vi.fn(async () => "data:image/png;base64,QUJD"),
			onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
		},
		windows: { update: vi.fn(async () => {}) },
		scripting: { executeScript: vi.fn(async () => [{ result: undefined }]) },
		alarms: {
			create: vi.fn(async (name: string, info?: { periodInMinutes?: number }) => {
				alarmStore.set(name, { name, periodInMinutes: info?.periodInMinutes });
			}),
			getAll: vi.fn(async () => Array.from(alarmStore.values())),
			clear: vi.fn(async (name: string) => alarmStore.delete(name)),
			onAlarm: { addListener: vi.fn() },
		},
		notifications: {
			create: vi.fn(async () => {}),
			onClicked: { addListener: vi.fn() },
		},
	};
	return mock;
}

/** Stable mock across module resets within one test worker. */
export const mockBrowser: MockBrowser =
	((globalThis as unknown as Record<string, unknown>)[globalKey] as MockBrowser) ?? createBrowserMock();
(globalThis as unknown as Record<string, unknown>)[globalKey] = mockBrowser;

export function installCdpDebugger(overrides: Partial<MockDebuggerApi> = {}): MockDebuggerApi {
	const api: MockDebuggerApi = {
		attach: vi.fn(async () => {}),
		detach: vi.fn(async () => {}),
		sendCommand: vi.fn(async () => ({})),
		onDetach: { addListener: vi.fn(), removeListener: vi.fn() },
		...overrides,
	};
	mockBrowser.debugger = api;
	return api;
}

export function resetMockBrowser(): void {
	const fresh = createBrowserMock();
	for (const key of Object.keys(mockBrowser)) delete (mockBrowser as unknown as Record<string, unknown>)[key];
	Object.assign(mockBrowser, fresh);
}
