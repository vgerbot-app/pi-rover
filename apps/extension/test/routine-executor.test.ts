import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/platform/extension-api", async () => {
	const { mockBrowser } = await import("./browser-mock");
	return { browser: mockBrowser };
});

import { executeRoutineAction } from "@/background/routines/executor";
import type { Routine } from "@/shared/routines";

function routine(action: Routine["action"]): Routine {
	return {
		id: "routine_1",
		name: "R",
		enabled: true,
		origin: "http://localhost:8000",
		trigger: { kind: "page-load", urlGlobs: [] },
		action,
		risk: "mutating",
		requireApproval: true,
		delivery: { onSuccess: "notification" },
		cooldownMs: 0,
		maxRunsPerDay: 20,
		sourceConversationId: "conv_1",
		createdAt: 1,
		updatedAt: 1,
	};
}

describe("executeRoutineAction script", () => {
	it("passes code and double-encoded baseline to backend.evaluate", async () => {
		const evaluate = vi.fn<(tabId: number, expression: string) => Promise<{ json: unknown }>>(async () => ({
			json: { fire: false },
		}));
		const backend = { evaluate } as unknown as Parameters<typeof executeRoutineAction>[0]["backend"];
		const r = routine({ kind: "script", code: "return baseline" });
		r.baseline = { v: 1 };
		const result = await executeRoutineAction({ routine: r, tabId: 7, triggerSource: "page", backend });
		expect(evaluate).toHaveBeenCalledTimes(1);
		const expression = String(evaluate.mock.calls[0]?.[1] ?? "");
		expect(expression).toContain("(function(baseline){");
		expect(expression).toContain("return baseline");
		expect(expression).toContain('JSON.parse("{\\"v\\":1}")');
		expect(result.parsed).toEqual({ fire: false });
	});

	it("requires a tab for scripts", async () => {
		await expect(
			executeRoutineAction({ routine: routine({ kind: "script", code: "1" }), triggerSource: "page" }),
		).rejects.toThrow("live tab");
	});
});

describe("executeRoutineAction notify", () => {
	it("returns body without a tab or backend", async () => {
		const result = await executeRoutineAction({
			routine: routine({ kind: "notify", title: "T", body: "hello body" }),
			triggerSource: "alarm",
		});
		expect(result.summary).toBe("hello body");
	});
});

describe("executeRoutineAction steps", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("resolves selectors and calls backend actions in order", async () => {
		const calls: string[] = [];
		const evaluate = vi.fn(async (_tabId: number, expression: string) => {
			calls.push(`eval:${expression.slice(0, 40)}`);
			return { json: "r1" };
		});
		const clickRef = vi.fn(async () => {
			calls.push("click");
			return {};
		});
		const fillRef = vi.fn(async () => {
			calls.push("fill");
			return {};
		});
		const snapshot = vi.fn(async () => ({ text: "" }));
		const backend = { evaluate, clickRef, fillRef, snapshot } as unknown as Parameters<
			typeof executeRoutineAction
		>[0]["backend"];

		const r = routine({
			kind: "steps",
			steps: [
				{ kind: "click", locator: { by: "selector", selector: "#buy" } },
				{ kind: "fill", locator: { by: "selector", selector: "#qty" }, value: "2" },
			],
		});
		const result = await executeRoutineAction({ routine: r, tabId: 3, triggerSource: "page", backend });
		expect(clickRef).toHaveBeenCalledWith(3, "r1");
		expect(fillRef).toHaveBeenCalledWith(3, "r1", "2");
		expect(result.summary).toContain("2 step(s) completed");
		// Initial snapshot plus one after each mutation.
		expect(snapshot.mock.calls.length).toBeGreaterThanOrEqual(3);
	});

	it("aborts with step index when an action fails", async () => {
		const backend = {
			snapshot: vi.fn(async () => ({ text: "" })),
			evaluate: vi.fn(async () => ({ json: "r9" })),
			clickRef: vi.fn(async () => ({})),
			fillRef: vi.fn(async () => {
				throw new Error("element not found");
			}),
		} as unknown as Parameters<typeof executeRoutineAction>[0]["backend"];
		const r = routine({
			kind: "steps",
			steps: [
				{ kind: "click", locator: { by: "selector", selector: "#a" } },
				{ kind: "fill", locator: { by: "selector", selector: "#b" }, value: "x" },
			],
		});
		await expect(executeRoutineAction({ routine: r, tabId: 1, triggerSource: "manual", backend })).rejects.toThrow(
			"step 2 (fill): element not found",
		);
	});
});
