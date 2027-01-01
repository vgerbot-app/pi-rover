// Executes a routine action: self-contained script, deterministic steps, or notify.
// The engine owns approval, run records and notifications; this module only acts.
import { delay } from "@/background/async-util";
import { createBrowserBackend } from "@/background/browser-backend";
import type { BrowserBackend } from "@/background/browser-backend/types";
import type { Routine, RoutineStep, StepLocator } from "@/shared/routines";

export interface ExecuteActionArgs {
	routine: Routine;
	tabId?: number;
	triggerSource: RoutineRunTriggerSource;
	signal?: AbortSignal;
	backend?: BrowserBackend;
}

type RoutineRunTriggerSource = "page" | "alarm" | "startup" | "manual";

export interface ExecuteActionResult {
	summary: string;
	/** Parsed script return value when the action is a script and JSON parsing succeeded. */
	parsed?: unknown;
}

/** Injected into the page; resolves a step locator to a current data-pi-ref. Self-contained. */
function resolveStepRefPage(locatorJson: string): string {
	const locator = JSON.parse(locatorJson) as
		| { by: "selector"; selector: string }
		| { by: "role-name"; role: string; name: string };

	function nextRef(): string {
		let maxRef = 0;
		document.querySelectorAll("[data-pi-ref]").forEach((el) => {
			const n = Number.parseInt(el.getAttribute("data-pi-ref")?.slice(1) ?? "0", 10);
			if (Number.isFinite(n) && n > maxRef) maxRef = n;
		});
		const ref = `r${maxRef + 1}`;
		return ref;
	}

	function ensureRef(el: Element): string {
		const existing = el.getAttribute("data-pi-ref");
		if (existing) return existing;
		const ref = nextRef();
		el.setAttribute("data-pi-ref", ref);
		return ref;
	}

	if (locator.by === "selector") {
		const el = document.querySelector(locator.selector);
		if (!el) throw new Error(`step locator not found: selector=${locator.selector}`);
		return ensureRef(el);
	}

	const wantedName = locator.name.trim().replace(/\s+/g, " ").toLowerCase();
	const candidates = Array.from(
		document.querySelectorAll('button,a,input,select,textarea,[role="button"],[role="checkbox"],[role="tab"]'),
	);
	const matches: Element[] = [];
	for (const el of candidates) {
		const htmlEl = el as HTMLElement;
		const explicit = el.getAttribute("role");
		let role = htmlEl.tagName.toLowerCase();
		if (explicit) role = explicit;
		else if (role === "a") role = "link";
		else if (role === "input") {
			const type = (htmlEl as HTMLInputElement).type;
			role = type === "checkbox" ? "checkBox" : type === "radio" ? "radio" : "textField";
		}
		const name = (
			el.getAttribute("aria-label") ||
			(htmlEl as HTMLElement).innerText ||
			(htmlEl as HTMLInputElement).value ||
			(htmlEl as HTMLInputElement).placeholder ||
			el.getAttribute("title") ||
			""
		)
			.replace(/\s+/g, " ")
			.trim();
		if (role.toLowerCase() === locator.role.toLowerCase() && name.toLowerCase() === wantedName) {
			matches.push(el);
		}
	}
	if (matches.length === 0) {
		throw new Error(`step locator not found: role=${locator.role} name=${locator.name}`);
	}
	const visible = matches.filter((el) => {
		const rect = (el as HTMLElement).getBoundingClientRect();
		return rect.width > 0 && rect.height > 0;
	});
	const chosen = visible[0] ?? matches[0];
	return ensureRef(chosen);
}

async function resolveRef(backend: BrowserBackend, tabId: number, locator: StepLocator): Promise<string> {
	const expression = `(${resolveStepRefPage.toString()})(${JSON.stringify(JSON.stringify(locator))})`;
	const result = await backend.evaluate(tabId, expression);
	const ref = result.json;
	if (typeof ref !== "string" || ref.length === 0) {
		throw new Error(`step locator resolution returned no ref: ${result.text ?? "unknown"}`);
	}
	return ref;
}

async function runSteps(backend: BrowserBackend, tabId: number, steps: RoutineStep[]): Promise<string> {
	// Number interactive elements before resolving locators.
	await backend.snapshot(tabId, 60_000);
	const summaries: string[] = [];
	for (let i = 0; i < steps.length; i++) {
		const step = steps[i];
		const label = `step ${i + 1} (${step.kind})`;
		try {
			switch (step.kind) {
				case "click": {
					const ref = await resolveRef(backend, tabId, step.locator);
					await backend.clickRef(tabId, ref);
					summaries.push(`${label} ok`);
					await backend.snapshot(tabId, 20_000);
					break;
				}
				case "fill": {
					const ref = await resolveRef(backend, tabId, step.locator);
					await backend.fillRef(tabId, ref, step.value);
					summaries.push(`${label} ok`);
					await backend.snapshot(tabId, 20_000);
					break;
				}
				case "select": {
					const ref = await resolveRef(backend, tabId, step.locator);
					await backend.selectOption(tabId, ref, step.values);
					summaries.push(`${label} ok`);
					await backend.snapshot(tabId, 20_000);
					break;
				}
				case "press":
					await backend.pressKey(tabId, step.key);
					summaries.push(`${label} ok`);
					await backend.snapshot(tabId, 20_000);
					break;
				case "scroll":
					await backend.scroll(tabId, { direction: step.direction ?? "down", amount: step.amount });
					summaries.push(`${label} ok`);
					break;
				case "wait-selector":
					await backend.wait(tabId, {
						selector: step.selector,
						ms: Math.min(step.timeoutMs ?? 10_000, 10_000),
					});
					summaries.push(`${label} ok`);
					break;
				case "wait-ms":
					await delay(Math.min(step.ms, 10_000));
					summaries.push(`${label} ok`);
					break;
				case "evaluate": {
					const result = await backend.evaluate(tabId, step.expression);
					summaries.push(`${label}: ${(result.text ?? "").slice(0, 200)}`);
					break;
				}
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			throw new Error(`${label}: ${message}`);
		}
	}
	return `${steps.length} step(s) completed: ${summaries.join("; ")}`.slice(0, 4000);
}

function parseScriptResult(result: { json?: unknown; text?: string }): { summary: string; parsed?: unknown } {
	if (result.json !== undefined) {
		return { summary: JSON.stringify(result.json)?.slice(0, 4000) ?? "undefined", parsed: result.json };
	}
	const text = result.text ?? "";
	try {
		return { summary: text.slice(0, 4000), parsed: JSON.parse(text) as unknown };
	} catch {
		return { summary: text.slice(0, 4000) };
	}
}

/** Runs the action and returns a short summary plus optional parsed script value. */
export async function executeRoutineAction(args: ExecuteActionArgs): Promise<ExecuteActionResult> {
	const { routine } = args;
	if (routine.action.kind === "notify") {
		return { summary: routine.action.body.slice(0, 4000) };
	}
	const tabId = args.tabId;
	if (typeof tabId !== "number") {
		throw new Error("routine action requires a live tab");
	}
	const backend = args.backend ?? createBrowserBackend();
	if (routine.action.kind === "script") {
		// Double JSON encoding makes the baseline safe to inline as a JS literal argument.
		const encodedBaseline = JSON.stringify(JSON.stringify(routine.baseline ?? null));
		const expression = `(function(baseline){\n${routine.action.code}\n})(JSON.parse(${encodedBaseline}))`;
		const result = await backend.evaluate(tabId, expression);
		return parseScriptResult(result);
	}
	const summary = await runSteps(backend, tabId, routine.action.steps);
	return { summary };
}
