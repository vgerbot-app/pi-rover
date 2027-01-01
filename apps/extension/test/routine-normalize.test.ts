import { describe, expect, it } from "vitest";
import { buildRoutineFromInput } from "@/background/routines/normalize";
import type { Routine } from "@/shared/routines";

function input(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		name: "Remove ads",
		origin: "http://localhost:8000",
		trigger: { kind: "page-load", urlGlobs: ["*://localhost:8000/*"] },
		action: { kind: "script", code: "document.querySelectorAll('.ad').forEach(e => e.remove())" },
		sourceConversationId: "conv_1",
		...overrides,
	};
}

describe("buildRoutineFromInput create", () => {
	it("page-load script defaults to page-script, no approval, silent", () => {
		const result = buildRoutineFromInput(input(), { now: 1000 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const r = result.routine;
		expect(r.id.startsWith("routine_")).toBe(true);
		expect(r.risk).toBe("page-script");
		expect(r.requireApproval).toBe(false);
		expect(r.delivery.onSuccess).toBe("silent");
		expect(r.cooldownMs).toBe(30_000);
		expect(r.maxRunsPerDay).toBe(20);
		expect(r.enabled).toBe(true);
		expect(r.createdAt).toBe(1000);
	});

	it("dom-state steps require approval and mutating risk", () => {
		const result = buildRoutineFromInput(
			input({
				trigger: {
					kind: "dom-state",
					urlGlobs: ["*://localhost:8000/*"],
					wait: { kind: "selector-enabled", selector: "#buy" },
				},
				action: { kind: "steps", steps: [{ kind: "click", locator: { by: "selector", selector: "#buy" } }] },
			}),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.routine.requireApproval).toBe(true);
		expect(result.routine.risk).toBe("mutating");
		expect(result.routine.delivery.onSuccess).toBe("notification");
	});

	it("interval script defaults to approval required", () => {
		const result = buildRoutineFromInput(
			input({
				trigger: { kind: "interval", minutes: 5 },
				action: { kind: "script", code: "return { fire: false }" },
			}),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.routine.requireApproval).toBe(true);
	});

	it("rejects no-approval for non page-load script", () => {
		const result = buildRoutineFromInput(
			input({
				trigger: { kind: "interval", minutes: 5 },
				requireApproval: false,
			}),
		);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error).toContain("only page-load script");
	});

	it("rejects no-approval for page-load steps", () => {
		const result = buildRoutineFromInput(
			input({
				requireApproval: false,
				action: { kind: "steps", steps: [{ kind: "press", key: "Enter" }] },
			}),
		);
		expect(result.ok).toBe(false);
	});
});

describe("buildRoutineFromInput update", () => {
	const existing: Routine = {
		id: "routine_existing",
		name: "Old",
		enabled: true,
		origin: "http://localhost:8000",
		trigger: { kind: "page-load", urlGlobs: [] },
		action: { kind: "script", code: "1" },
		risk: "page-script",
		requireApproval: false,
		delivery: { onSuccess: "silent" },
		cooldownMs: 1000,
		maxRunsPerDay: 5,
		baseline: { kept: true },
		sourceConversationId: "conv_old",
		createdAt: 123,
		updatedAt: 123,
	};

	it("rejects origin change", () => {
		const result = buildRoutineFromInput(input({ origin: "https://example.com" }), { existing });
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error).toBe("origin is immutable");
	});

	it("preserves id, createdAt and baseline; refreshes updatedAt", () => {
		const result = buildRoutineFromInput(input({ name: "New name" }), { existing, now: 999 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.routine.id).toBe("routine_existing");
		expect(result.routine.createdAt).toBe(123);
		expect(result.routine.updatedAt).toBe(999);
		expect(result.routine.baseline).toEqual({ kept: true });
		expect(result.routine.name).toBe("New name");
		expect(result.routine.cooldownMs).toBe(1000);
	});
});
