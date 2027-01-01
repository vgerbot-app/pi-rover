import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/platform/extension-api", async () => {
	const { mockBrowser } = await import("./browser-mock");
	return { browser: mockBrowser };
});

import type { BrowserBackend } from "@/background/browser-backend/types";
import { respondToPermission, setPermissionTransport } from "@/background/permission-broker";
import { RoutineEngine, type RoutineStorePort } from "@/background/routines/engine";
import type { PermissionRequestMessage, SwToUiMessage } from "@/shared/protocol";
import type { Routine, RoutineRun } from "@/shared/routines";
import { mockBrowser } from "./browser-mock";

type BroadcastMock = ReturnType<typeof vi.fn<(message: unknown) => void>>;
type PermissionRequestCall = [PermissionRequestMessage];

class MemoryStore implements RoutineStorePort {
	routines = new Map<string, Routine>();
	runs: RoutineRun[] = [];

	async listRoutines(): Promise<Routine[]> {
		return [...this.routines.values()].sort((a, b) => a.createdAt - b.createdAt);
	}
	async getRoutine(id: string): Promise<Routine | undefined> {
		return this.routines.get(id);
	}
	async putRoutine(routine: Routine): Promise<void> {
		this.routines.set(routine.id, routine);
	}
	async deleteRoutine(id: string): Promise<void> {
		this.routines.delete(id);
		this.runs = this.runs.filter((r) => r.routineId !== id);
	}
	async listRuns(routineId?: string, limit = 100): Promise<RoutineRun[]> {
		const filtered = routineId ? this.runs.filter((r) => r.routineId === routineId) : this.runs;
		return [...filtered].sort((a, b) => b.startedAt - a.startedAt).slice(0, limit);
	}
	async appendRun(run: RoutineRun): Promise<void> {
		this.runs.push(run);
	}
	async updateRun(id: string, patch: Partial<RoutineRun>): Promise<void> {
		const run = this.runs.find((r) => r.id === id);
		if (run) Object.assign(run, patch);
	}
}

function routine(overrides: Partial<Routine> = {}): Routine {
	return {
		id: "routine_1",
		name: "Test routine",
		enabled: true,
		origin: "http://localhost:8000",
		trigger: { kind: "page-load", urlGlobs: ["*://localhost:8000/*"] },
		action: { kind: "script", code: "document.querySelectorAll('.ad').forEach(e => e.remove())" },
		risk: "page-script",
		requireApproval: false,
		delivery: { onSuccess: "silent" },
		cooldownMs: 30_000,
		maxRunsPerDay: 20,
		sourceConversationId: "conv_1",
		createdAt: 1000,
		updatedAt: 1000,
		...overrides,
	};
}

function fakeBackend(overrides: Partial<BrowserBackend> = {}): BrowserBackend {
	const base = {
		kind: "dom" as const,
		evaluate: vi.fn(async () => ({ json: { removed: 3 } })),
		snapshot: vi.fn(async () => ({ text: "" })),
		clickRef: vi.fn(async () => ({})),
		fillRef: vi.fn(async () => ({})),
		selectOption: vi.fn(async () => ({})),
		pressKey: vi.fn(async () => ({})),
		scroll: vi.fn(async () => ({})),
		wait: vi.fn(async () => ({})),
	};
	return { ...base, ...overrides } as unknown as BrowserBackend;
}

describe("RoutineEngine page-load script", () => {
	let store: MemoryStore;
	let broadcast: BroadcastMock;
	let backend: BrowserBackend;
	let nowValue: number;

	beforeEach(() => {
		vi.clearAllMocks();
		store = new MemoryStore();
		broadcast = vi.fn();
		backend = fakeBackend();
		nowValue = 1_000_000;
		setPermissionTransport({ broadcast, connectionCount: () => 1 });
		mockBrowser.tabs.query.mockImplementation(async () => [
			{ id: 11, url: "http://localhost:8000/ad-test.html", active: true },
		]);
		mockBrowser.tabs.get.mockImplementation(async (tabId: number) => ({
			id: tabId,
			url: "http://localhost:8000/ad-test.html",
		}));
	});

	function engine(): RoutineEngine {
		return new RoutineEngine({
			broadcast,
			store,
			backendFactory: () => backend,
			now: () => nowValue,
		});
	}

	it("runs a no-approval page script and records succeeded", async () => {
		const r = routine();
		store.routines.set(r.id, r);
		await engine().triggerFromPage({ routineId: r.id, tabId: 11, reason: "page-load" });

		const runs = await store.listRuns(r.id);
		expect(runs).toHaveLength(1);
		expect(runs[0].status).toBe("succeeded");
		expect(runs[0].triggerSource).toBe("page");
		expect(runs[0].tabId).toBe(11);
		expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: "routine.run" }));
		expect(backend.evaluate).toHaveBeenCalledTimes(1);
	});

	it("second trigger inside cooldown is skipped", async () => {
		const r = routine();
		store.routines.set(r.id, r);
		const e = engine();
		await e.triggerFromPage({ routineId: r.id, tabId: 11, reason: "page-load" });
		nowValue += 1000;
		await e.triggerFromPage({ routineId: r.id, tabId: 11, reason: "page-load" });

		const runs = await store.listRuns(r.id);
		expect(runs.map((x) => x.status).sort()).toEqual(["skipped-cooldown", "succeeded"]);
	});

	it("cooldown zero allows every trigger", async () => {
		const r = routine({ cooldownMs: 0 });
		store.routines.set(r.id, r);
		const e = engine();
		await e.triggerFromPage({ routineId: r.id, tabId: 11, reason: "page-load" });
		nowValue += 1000;
		await e.triggerFromPage({ routineId: r.id, tabId: 11, reason: "page-load" });
		expect((await store.listRuns(r.id)).every((x) => x.status === "succeeded")).toBe(true);
	});
});

describe("RoutineEngine approval", () => {
	let store: MemoryStore;
	let broadcast: BroadcastMock;
	let backend: BrowserBackend;

	beforeEach(() => {
		vi.clearAllMocks();
		store = new MemoryStore();
		broadcast = vi.fn();
		backend = fakeBackend();
		setPermissionTransport({ broadcast, connectionCount: () => 1 });
		mockBrowser.tabs.query.mockImplementation(async () => [
			{ id: 12, url: "http://localhost:8000/sale.html", active: true },
		]);
		mockBrowser.tabs.get.mockImplementation(async (tabId: number) => ({
			id: tabId,
			url: "http://localhost:8000/sale.html",
		}));
		(backend.evaluate as ReturnType<typeof vi.fn>).mockImplementation(async () => ({ json: "r1" }));
	});

	function domRoutine(): Routine {
		return routine({
			id: "routine_dom",
			trigger: {
				kind: "dom-state",
				urlGlobs: ["*://localhost:8000/*"],
				wait: { kind: "selector-enabled", selector: "#buy" },
			},
			action: { kind: "steps", steps: [{ kind: "click", locator: { by: "selector", selector: "#buy" } }] },
			risk: "mutating",
			requireApproval: true,
			delivery: { onSuccess: "notification" },
			cooldownMs: 0,
		});
	}

	it("waits for approval; allow_once runs steps", async () => {
		const r = domRoutine();
		store.routines.set(r.id, r);
		const e = new RoutineEngine({ broadcast, store, backendFactory: () => backend, now: () => 2_000_000 });

		const pending = e.triggerFromPage({ routineId: r.id, tabId: 12, reason: "dom-state" });
		// Let the run reach the broker wait.
		await vi.waitFor(() => {
			const calls = broadcast.mock.calls.filter(
				(c: unknown[]) => (c[0] as SwToUiMessage).type === "permission.request",
			);
			expect(calls.length).toBe(1);
		});

		let runs = await store.listRuns(r.id);
		expect(runs[0].status).toBe("awaiting-approval");
		const request = broadcast.mock.calls.find(
			(c: unknown[]) => (c[0] as SwToUiMessage).type === "permission.request",
		) as unknown as PermissionRequestCall | undefined;
		expect(request).toBeDefined();
		const permissionMessage = request![0];
		expect(permissionMessage.request.source).toBe("routine");
		expect(permissionMessage.request.routineId).toBe(r.id);
		expect(permissionMessage.request.routineSummary).toContain("dom-state");

		respondToPermission(permissionMessage.requestId, "allow_once");
		await pending;

		runs = await store.listRuns(r.id);
		expect(runs[0].status).toBe("succeeded");
		expect(backend.clickRef).toHaveBeenCalled();
	});

	it("deny records denied and never clicks", async () => {
		const r = domRoutine();
		store.routines.set(r.id, r);
		const e = new RoutineEngine({ broadcast, store, backendFactory: () => backend, now: () => 2_000_000 });

		const pending = e.triggerFromPage({ routineId: r.id, tabId: 12, reason: "dom-state" });
		await vi.waitFor(() => {
			expect(
				broadcast.mock.calls.some((c: unknown[]) => (c[0] as SwToUiMessage).type === "permission.request"),
			).toBe(true);
		});
		const request = broadcast.mock.calls.find(
			(c: unknown[]) => (c[0] as SwToUiMessage).type === "permission.request",
		) as unknown as PermissionRequestCall | undefined;
		respondToPermission(request![0].requestId, "deny");
		await pending;

		const runs = await store.listRuns(r.id);
		expect(runs[0].status).toBe("denied");
		expect(backend.clickRef).not.toHaveBeenCalled();
	});

	it("no connected panel denies without backend work", async () => {
		setPermissionTransport({ broadcast, connectionCount: () => 0 });
		const r = domRoutine();
		store.routines.set(r.id, r);
		const e = new RoutineEngine({ broadcast, store, backendFactory: () => backend, now: () => 2_000_000 });
		await e.triggerFromPage({ routineId: r.id, tabId: 12, reason: "dom-state" });
		const runs = await store.listRuns(r.id);
		expect(runs[0].status).toBe("denied");
		expect(backend.evaluate).not.toHaveBeenCalled();
	});
});

describe("RoutineEngine quotas and conditions", () => {
	let store: MemoryStore;
	let broadcast: BroadcastMock;
	let backend: BrowserBackend;
	let nowValue: number;

	beforeEach(() => {
		vi.clearAllMocks();
		store = new MemoryStore();
		broadcast = vi.fn();
		backend = fakeBackend();
		nowValue = 3_000_000;
		setPermissionTransport({ broadcast, connectionCount: () => 1 });
		mockBrowser.tabs.query.mockImplementation(async () => [
			{ id: 21, url: "http://localhost:8000/video.html", active: true },
		]);
		mockBrowser.tabs.get.mockImplementation(async (tabId: number) => ({
			id: tabId,
			url: "http://localhost:8000/video.html",
		}));
	});

	it("daily quota produces skipped-quota", async () => {
		const r = routine({ cooldownMs: 0, maxRunsPerDay: 1 });
		store.routines.set(r.id, r);
		const e = new RoutineEngine({ broadcast, store, backendFactory: () => backend, now: () => nowValue });
		await e.triggerFromPage({ routineId: r.id, tabId: 21, reason: "page-load" });
		nowValue += 1000;
		await e.triggerFromPage({ routineId: r.id, tabId: 21, reason: "page-load" });
		const statuses = (await store.listRuns(r.id)).map((x) => x.status);
		expect(statuses).toContain("skipped-quota");
		expect(statuses.filter((s) => s === "succeeded")).toHaveLength(1);
	});

	it("false condition writes no run", async () => {
		const r = routine({
			trigger: { kind: "interval", minutes: 5 },
			condition: { kind: "js", expression: "false" },
			requireApproval: false,
			cooldownMs: 0,
		});
		(backend.evaluate as ReturnType<typeof vi.fn>).mockResolvedValue({ json: false });
		store.routines.set(r.id, r);
		const e = new RoutineEngine({ broadcast, store, backendFactory: () => backend, now: () => nowValue });
		await e.triggerScheduled(r.id, "alarm");
		expect(store.runs).toHaveLength(0);
	});

	it("runNow executes page script directly", async () => {
		const r = routine({ cooldownMs: 0 });
		store.routines.set(r.id, r);
		const e = new RoutineEngine({ broadcast, store, backendFactory: () => backend, now: () => nowValue });
		const { runId } = await e.runNow(r.id, { tabId: 21 });
		expect(runId).toBeTruthy();
		expect((await store.listRuns(r.id))[0].status).toBe("succeeded");
	});

	it("script baseline first init does not notify", async () => {
		const notifier = { result: vi.fn(), failure: vi.fn() };
		const r = routine({
			trigger: { kind: "interval", minutes: 5 },
			action: { kind: "script", code: "return { baseline: 'v1' }" },
			requireApproval: false,
			cooldownMs: 0,
			delivery: { onSuccess: "notification" },
		});
		(backend.evaluate as ReturnType<typeof vi.fn>).mockResolvedValue({ json: { baseline: "v1" } });
		store.routines.set(r.id, r);
		const e = new RoutineEngine({ broadcast, store, backendFactory: () => backend, notifier, now: () => nowValue });
		await e.runNow(r.id, { tabId: 21 });
		const saved = await store.getRoutine(r.id);
		expect(saved?.baseline).toBe("v1");
		const run = (await store.listRuns(r.id))[0];
		expect(run.resultSummary).toBe("baseline initialized");
		expect(notifier.result).not.toHaveBeenCalled();
	});
});
