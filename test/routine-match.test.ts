import { describe, expect, it } from "vitest";
import { globToRegExp, matchUrlPattern, routineMatchesUrl, validateRoutineInput } from "@/shared/routine-match";
import type { Routine } from "@/shared/routines";

function baseInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		name: "Remove ads",
		origin: "http://localhost:8000",
		trigger: { kind: "page-load", urlGlobs: ["*://localhost:8000/*"] },
		action: { kind: "script", code: "document.querySelectorAll('.ad').forEach(e => e.remove())" },
		sourceConversationId: "conv_1",
		...overrides,
	};
}

describe("globToRegExp", () => {
	it("treats dot as literal", () => {
		const re = globToRegExp("*://item.jd.com/*");
		expect(re.test("https://item.jd.com/x")).toBe(true);
		expect(re.test("https://itemXjd.com/x")).toBe(false);
	});

	it("does not match suffix lookalike domains", () => {
		const re = globToRegExp("*://item.jd.com/*");
		expect(re.test("https://item.jd.com.evil.com/x")).toBe(false);
	});
});

describe("matchUrlPattern", () => {
	it("empty globs match any path on http(s)", () => {
		expect(matchUrlPattern("https://example.com/a/b?c=1", [])).toBe(true);
		expect(matchUrlPattern("ftp://example.com/", [])).toBe(false);
		expect(matchUrlPattern("not-a-url", [])).toBe(false);
	});

	it("matches glob lists", () => {
		const patterns = ["*://item.jd.com/*", "*://*.jd.hk/*"];
		expect(matchUrlPattern("https://item.jd.com/123", patterns)).toBe(true);
		expect(matchUrlPattern("https://www.jd.hk/x", patterns)).toBe(true);
		expect(matchUrlPattern("https://other.com/x", patterns)).toBe(false);
	});
});

describe("routineMatchesUrl", () => {
	const routine = {
		origin: "https://item.jd.com",
		trigger: { kind: "page-load", urlGlobs: ["*://item.jd.com/*"] },
	} as Routine;

	it("rejects different origin even when glob text overlaps", () => {
		expect(routineMatchesUrl(routine, "https://item.jd.com.evil.com/x")).toBe(false);
		expect(routineMatchesUrl(routine, "http://item.jd.com/x")).toBe(false);
	});

	it("accepts same origin and matching path", () => {
		expect(routineMatchesUrl(routine, "https://item.jd.com/10001.html")).toBe(true);
	});

	it("empty globs match same origin any path", () => {
		const open = { ...routine, trigger: { kind: "page-load", urlGlobs: [] } } as Routine;
		expect(routineMatchesUrl(open, "https://item.jd.com/any/deep/path")).toBe(true);
		expect(routineMatchesUrl(open, "https://other.jd.com/")).toBe(false);
	});
});

describe("validateRoutineInput", () => {
	it("accepts a valid page-load script", () => {
		const result = validateRoutineInput(baseInput());
		expect(result.ok).toBe(true);
	});

	it("rejects out-of-range trigger numeric fields", () => {
		const result = validateRoutineInput(
			baseInput({
				trigger: { kind: "dom-state", urlGlobs: [], wait: { kind: "selector", selector: "#buy" }, stableMs: 99999 },
			}),
		);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error).toContain("stableMs");
	});

	it("rejects wait spec with zero or multiple fields", () => {
		const zero = validateRoutineInput(
			baseInput({ trigger: { kind: "dom-state", urlGlobs: [], wait: { kind: "selector" } } }),
		);
		expect(zero.ok).toBe(false);
		if (!zero.ok) expect(zero.error).toContain("exactly one");

		const multiple = validateRoutineInput(
			baseInput({
				trigger: {
					kind: "dom-state",
					urlGlobs: [],
					wait: { kind: "selector", selector: "#a", selectorEnabled: "#b" },
				},
			}),
		);
		expect(multiple.ok).toBe(false);
		if (!multiple.ok) expect(multiple.error).toContain("exactly one");
	});

	it("rejects interval minutes outside 1..1440", () => {
		const result = validateRoutineInput(baseInput({ trigger: { kind: "interval", minutes: 0 } }));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error).toContain("minutes");
	});

	it("rejects origin with path", () => {
		const result = validateRoutineInput(baseInput({ origin: "https://example.com/path" }));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error).toContain("origin");
	});
});
