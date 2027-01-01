import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/platform/extension-api", async () => {
	const { mockBrowser } = await import("./browser-mock");
	return { browser: mockBrowser };
});

import type { RoutineStorePort } from "@/background/routines/engine";
import { respondToRoutineSave, setRoutineSaveTransport } from "@/background/routines/save-confirmation";
import { createRoutineTools } from "@/background/tools/routine-tools";
import type { RoutineSaveRequestMessage, SwToUiMessage } from "@/shared/protocol";
import type { Routine, RoutineRun } from "@/shared/routines";

type SaveRequestCall = [RoutineSaveRequestMessage];

class MemoryStore implements RoutineStorePort {
	routines = new Map<string, Routine>();
	runs: RoutineRun[] = [];
	async listRoutines(): Promise<Routine[]> {
		return [...this.routines.values()];
	}
	async getRoutine(id: string): Promise<Routine | undefined> {
		return this.routines.get(id);
	}
	async putRoutine(routine: Routine): Promise<void> {
		this.routines.set(routine.id, routine);
	}
	async deleteRoutine(id: string): Promise<void> {
		this.routines.delete(id);
	}
	async listRuns(): Promise<RoutineRun[]> {
		return this.runs;
	}
	async appendRun(run: RoutineRun): Promise<void> {
		this.runs.push(run);
	}
	async updateRun(): Promise<void> {}
}

function saveArgs(): Record<string, unknown> {
	return {
		name: "Remove ads",
		origin: "http://localhost:8000",
		trigger: { kind: "page-load", urlGlobs: ["*://localhost:8000/*"] },
		action: { kind: "script", code: "document.querySelectorAll('.ad').forEach(e => e.remove())" },
		sourceConversationId: "conv_model_ignored",
	};
}

describe("routine_save tool", () => {
	let store: MemoryStore;
	let broadcast: ReturnType<typeof vi.fn<(message: unknown) => void>>;
	let onRoutinesChanged: () => Promise<void>;

	beforeEach(() => {
		vi.clearAllMocks();
		store = new MemoryStore();
		broadcast = vi.fn();
		onRoutinesChanged = vi.fn(async () => undefined);
		setRoutineSaveTransport({ broadcast, connectionCount: () => 1 });
	});

	function tools() {
		return createRoutineTools({
			conversationId: "conv_real",
			broadcast,
			store,
			onRoutinesChanged,
			runRoutineNow: vi.fn(async () => ({ runId: "run_1" })),
		});
	}

	async function execute(name: string, args: unknown) {
		const tool = tools().find((t) => t.name === name)!;
		return tool.execute("call_1", args);
	}

	it("pops a save card and persists on save", async () => {
		const resultPromise = execute("routine_save", saveArgs());
		await vi.waitFor(() => {
			expect(
				broadcast.mock.calls.some((c: unknown[]) => (c[0] as SwToUiMessage).type === "routine.save-request"),
			).toBe(true);
		});
		const requestCall = broadcast.mock.calls.find(
			(c: unknown[]) => (c[0] as SwToUiMessage).type === "routine.save-request",
		) as unknown as SaveRequestCall | undefined;
		expect(requestCall).toBeDefined();
		const request = requestCall![0];
		expect(request.summary).toContain("Remove ads");
		expect(request.routine.sourceConversationId).toBe("conv_real");
		expect(request.routine.requireApproval).toBe(false);

		const handled = respondToRoutineSave(request.requestId, "save");
		expect(handled).toBe(true);
		const result = await resultPromise;
		const text = result.content[0];
		expect(text.type).toBe("text");
		if (text.type === "text") expect(text.text).toContain("routine_");
		expect(store.routines.size).toBe(1);
		expect(onRoutinesChanged).toHaveBeenCalled();
		expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: "routine.changed" }));
	});

	it("resolves when the side-panel response travels inside params despite transport requestId overwrite", async () => {
		// Mirrors use-port.ts sendRequest: the transport stamps a fresh top-level
		// requestId via { ...message, requestId }, so the business id must live in params.
		const resultPromise = execute("routine_save", saveArgs());
		await vi.waitFor(() => {
			expect(
				broadcast.mock.calls.some((c: unknown[]) => (c[0] as SwToUiMessage).type === "routine.save-request"),
			).toBe(true);
		});
		const request = broadcast.mock.calls.find(
			(c: unknown[]) => (c[0] as SwToUiMessage).type === "routine.save-request",
		)?.[0] as RoutineSaveRequestMessage;

		// Simulate the wire message App.tsx sends and use-port.ts serializes.
		const outgoing = {
			type: "routine.save-respond" as const,
			params: { requestId: request.requestId, decision: "save" as const },
		};
		const wire = { ...outgoing, requestId: "req_transport_envelope_id" };
		// PortHub reads message.params.requestId, not the overwritten top-level id.
		const handled = respondToRoutineSave(wire.params.requestId, wire.params.decision);
		expect(handled).toBe(true);

		const result = await resultPromise;
		const text = result.content[0];
		if (text.type === "text") expect(text.text).toContain("Routine saved");
		expect(store.routines.size).toBe(1);
	});

	it("stamps sourceConversationId itself when the model omits the internal field", async () => {
		const { sourceConversationId: _omitted, ...modelArgs } = saveArgs();
		const resultPromise = execute("routine_save", modelArgs);
		await vi.waitFor(() => {
			expect(
				broadcast.mock.calls.some((c: unknown[]) => (c[0] as SwToUiMessage).type === "routine.save-request"),
			).toBe(true);
		});
		const request = broadcast.mock.calls.find(
			(c: unknown[]) => (c[0] as SwToUiMessage).type === "routine.save-request",
		)?.[0] as RoutineSaveRequestMessage;
		expect(request.routine.sourceConversationId).toBe("conv_real");
		respondToRoutineSave(request.requestId, "save");
		const result = await resultPromise;
		const text = result.content[0];
		if (text.type === "text") expect(text.text).toContain("Routine saved");
		expect(store.routines.size).toBe(1);
	});

	it("returns cancellation text without writing", async () => {
		const resultPromise = execute("routine_save", saveArgs());
		await vi.waitFor(() => {
			expect(
				broadcast.mock.calls.some((c: unknown[]) => (c[0] as SwToUiMessage).type === "routine.save-request"),
			).toBe(true);
		});
		const cancelCall = broadcast.mock.calls.find(
			(c: unknown[]) => (c[0] as SwToUiMessage).type === "routine.save-request",
		) as unknown as SaveRequestCall | undefined;
		respondToRoutineSave(cancelCall![0].requestId, "cancel");
		const result = await resultPromise;
		const text = result.content[0];
		if (text.type === "text") expect(text.text).toContain("cancelled");
		expect(store.routines.size).toBe(0);
	});

	it("returns validation ERROR without a card for bad input", async () => {
		const result = await execute("routine_save", { ...saveArgs(), name: "" });
		const text = result.content[0];
		if (text.type === "text") expect(text.text).toContain("ERROR");
		expect(broadcast).not.toHaveBeenCalled();
	});

	it("routine_list returns saved routines", async () => {
		const r: Routine = {
			id: "routine_x",
			name: "X",
			enabled: true,
			origin: "http://localhost:8000",
			trigger: { kind: "interval", minutes: 5 },
			action: { kind: "notify", title: "t", body: "b" },
			risk: "read-only",
			requireApproval: true,
			delivery: { onSuccess: "notification" },
			cooldownMs: 30000,
			maxRunsPerDay: 20,
			sourceConversationId: "conv_real",
			createdAt: 1,
			updatedAt: 1,
		};
		store.routines.set(r.id, r);
		const result = await execute("routine_list", {});
		const text = result.content[0];
		if (text.type === "text") {
			const items = JSON.parse(text.text);
			expect(items[0].id).toBe("routine_x");
			expect(items[0].triggerKind).toBe("interval");
		}
	});

	it("routine_set_enabled toggles and syncs", async () => {
		const r: Routine = {
			id: "routine_y",
			name: "Y",
			enabled: true,
			origin: "http://localhost:8000",
			trigger: { kind: "browser-start" },
			action: { kind: "notify", title: "t", body: "b" },
			risk: "read-only",
			requireApproval: true,
			delivery: { onSuccess: "notification" },
			cooldownMs: 0,
			maxRunsPerDay: 20,
			sourceConversationId: "c",
			createdAt: 1,
			updatedAt: 1,
		};
		store.routines.set(r.id, r);
		await execute("routine_set_enabled", { routineId: "routine_y", enabled: false });
		expect(store.routines.get("routine_y")?.enabled).toBe(false);
		expect(onRoutinesChanged).toHaveBeenCalled();
	});

	it("routine_run_now delegates to hook", async () => {
		const runRoutineNow = vi.fn(async () => ({ runId: "run_9" }));
		const r: Routine = {
			id: "routine_z",
			name: "Z",
			enabled: true,
			origin: "http://localhost:8000",
			trigger: { kind: "browser-start" },
			action: { kind: "notify", title: "t", body: "b" },
			risk: "read-only",
			requireApproval: true,
			delivery: { onSuccess: "notification" },
			cooldownMs: 0,
			maxRunsPerDay: 20,
			sourceConversationId: "c",
			createdAt: 1,
			updatedAt: 1,
		};
		store.routines.set(r.id, r);
		const toolDeps = createRoutineTools({
			conversationId: "conv_real",
			broadcast,
			store,
			onRoutinesChanged,
			runRoutineNow,
		});
		const tool = toolDeps.find((t) => t.name === "routine_run_now")!;
		const result = await tool.execute("c", { routineId: "routine_z" });
		const text = result.content[0];
		if (text.type === "text") expect(text.text).toContain("run_9");
		expect(runRoutineNow).toHaveBeenCalledWith("routine_z");
	});
});
