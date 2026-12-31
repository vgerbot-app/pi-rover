import type {
	DomWaitSpec,
	Routine,
	RoutineSaveInput,
	RoutineStep,
	RoutineTrigger,
	StepLocator,
	UrlPattern,
} from "@/shared/routines";

/** Compiles a URL glob: every regex metacharacter except `*` is escaped, `*` -> `.*`. */
export function globToRegExp(glob: string): RegExp {
	const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
	return new RegExp(`^${escaped}$`, "i");
}

/** Empty patterns match every http(s) URL; otherwise any glob must match. */
export function matchUrlPattern(url: string, patterns: UrlPattern[]): boolean {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return false;
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
	if (patterns.length === 0) return true;
	return patterns.some((pattern) => globToRegExp(pattern).test(url));
}

/** URL globs carried by a trigger; interval/browser-start have none. */
export function routineUrlGlobs(routine: Routine): UrlPattern[] {
	switch (routine.trigger.kind) {
		case "page-load":
		case "dom-state":
			return routine.trigger.urlGlobs;
		case "interval":
		case "browser-start":
			return [];
	}
}

/** Origin equality plus trigger globs. */
export function routineMatchesUrl(routine: Routine, url: string): boolean {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return false;
	}
	if (parsed.origin !== routine.origin) return false;
	return matchUrlPattern(url, routineUrlGlobs(routine));
}

const ORIGIN_RE = /^https?:\/\/[^\s/]+$/;
const GLOB_PREFIX_RE = /^(\*|https?):\/\//;
const STEP_KINDS = ["click", "fill", "select", "press", "scroll", "wait-selector", "wait-ms", "evaluate"] as const;

type Raw = Record<string, unknown>;

function fail(error: string): { ok: false; error: string } {
	return { ok: false, error };
}

function asObject(value: unknown): Raw | null {
	if (typeof value === "object" && value !== null && !Array.isArray(value)) return value as Raw;
	return null;
}

function validateWaitSpec(
	value: unknown,
	path: string,
): { ok: true; value: DomWaitSpec } | { ok: false; error: string } {
	const obj = asObject(value);
	if (!obj) return fail(`${path}: expected object`);
	const { selector, selectorEnabled, expression } = obj;
	const present = [selector !== undefined, selectorEnabled !== undefined, expression !== undefined].filter(
		Boolean,
	).length;
	if (present !== 1) {
		return fail(`${path}: exactly one of selector/selectorEnabled/expression required`);
	}
	if (selector !== undefined) {
		if (typeof selector !== "string" || selector.trim().length < 1 || selector.length > 300) {
			return fail(`${path}.selector: must be a string of 1..300 chars`);
		}
		return { ok: true, value: { kind: "selector", selector } };
	}
	if (selectorEnabled !== undefined) {
		if (typeof selectorEnabled !== "string" || selectorEnabled.trim().length < 1 || selectorEnabled.length > 300) {
			return fail(`${path}.selectorEnabled: must be a string of 1..300 chars`);
		}
		return { ok: true, value: { kind: "selector-enabled", selector: selectorEnabled } };
	}
	if (typeof expression !== "string" || expression.trim().length < 1 || expression.length > 2000) {
		return fail(`${path}.expression: must be a string of 1..2000 chars`);
	}
	return { ok: true, value: { kind: "js", expression } };
}

function validateGlobs(globs: unknown, path: string): { ok: true; value: UrlPattern[] } | { ok: false; error: string } {
	if (!Array.isArray(globs) || !globs.every((g) => typeof g === "string")) {
		return fail(`${path}: must be a string array`);
	}
	for (const g of globs as string[]) {
		if (g.length > 500 || !GLOB_PREFIX_RE.test(g)) {
			return fail(`${path}: each glob must be <=500 chars and start with *:// or http(s)://`);
		}
	}
	return { ok: true, value: globs as string[] };
}

function validateTrigger(value: unknown): { ok: true; value: RoutineTrigger } | { ok: false; error: string } {
	const obj = asObject(value);
	if (!obj || typeof obj.kind !== "string") return fail("trigger.kind: required");
	switch (obj.kind) {
		case "page-load": {
			const globs = validateGlobs(obj.urlGlobs, "trigger.urlGlobs");
			if (!globs.ok) return globs;
			return { ok: true, value: { kind: "page-load", urlGlobs: globs.value } };
		}
		case "dom-state": {
			const globs = validateGlobs(obj.urlGlobs, "trigger.urlGlobs");
			if (!globs.ok) return globs;
			const waitResult = validateWaitSpec(obj.wait, "trigger.wait");
			if (!waitResult.ok) return waitResult;
			const trigger: Extract<RoutineTrigger, { kind: "dom-state" }> = {
				kind: "dom-state",
				urlGlobs: globs.value,
				wait: waitResult.value,
			};
			if (obj.stableMs !== undefined) {
				if (
					typeof obj.stableMs !== "number" ||
					!Number.isFinite(obj.stableMs) ||
					obj.stableMs < 0 ||
					obj.stableMs > 5000
				) {
					return fail("trigger.stableMs: must be a number in 0..5000");
				}
				trigger.stableMs = obj.stableMs;
			}
			if (obj.timeoutMs !== undefined) {
				if (
					typeof obj.timeoutMs !== "number" ||
					!Number.isFinite(obj.timeoutMs) ||
					obj.timeoutMs < 5000 ||
					obj.timeoutMs > 1_800_000
				) {
					return fail("trigger.timeoutMs: must be a number in 5000..1800000");
				}
				trigger.timeoutMs = obj.timeoutMs;
			}
			return { ok: true, value: trigger };
		}
		case "interval": {
			const { minutes } = obj;
			if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
				return fail("trigger.minutes: must be an integer in 1..1440");
			}
			return { ok: true, value: { kind: "interval", minutes } };
		}
		case "browser-start":
			return { ok: true, value: { kind: "browser-start" } };
		default:
			return fail(`trigger.kind: unsupported value "${obj.kind}"`);
	}
}

function validateLocator(
	value: unknown,
	path: string,
): { ok: true; value: StepLocator } | { ok: false; error: string } {
	const locator = asObject(value);
	if (!locator || typeof locator.by !== "string") return fail(`${path}.by: required`);
	if (locator.by === "selector") {
		const { selector } = locator;
		if (typeof selector !== "string" || selector.trim().length < 1 || selector.length > 300) {
			return fail(`${path}.selector: must be a string of 1..300 chars`);
		}
		return { ok: true, value: { by: "selector", selector } };
	}
	if (locator.by === "role-name") {
		const { role, name } = locator;
		if (typeof role !== "string" || role.length < 1 || role.length > 300) {
			return fail(`${path}.role: must be a string of 1..300 chars`);
		}
		if (typeof name !== "string" || name.length < 1 || name.length > 300) {
			return fail(`${path}.name: must be a string of 1..300 chars`);
		}
		return { ok: true, value: { by: "role-name", role, name } };
	}
	return fail(`${path}.by: must be "selector" or "role-name"`);
}

function validateSteps(steps: unknown): { ok: true; value: RoutineStep[] } | { ok: false; error: string } {
	if (!Array.isArray(steps) || steps.length < 1 || steps.length > 30) {
		return fail("action.steps: must contain 1..30 steps");
	}
	const parsed: RoutineStep[] = [];
	for (let i = 0; i < steps.length; i++) {
		const step = asObject(steps[i]);
		const path = `action.steps[${i}]`;
		if (!step || typeof step.kind !== "string" || !(STEP_KINDS as readonly string[]).includes(step.kind)) {
			return fail(`${path}.kind: unsupported step`);
		}
		const kind = step.kind as (typeof STEP_KINDS)[number];
		if (kind === "click" || kind === "fill" || kind === "select") {
			const loc = validateLocator(step.locator, `${path}.locator`);
			if (!loc.ok) return loc;
			if (kind === "click") parsed.push({ kind, locator: loc.value });
			if (kind === "fill") {
				if (typeof step.value !== "string" || step.value.length > 2000) {
					return fail(`${path}.value: must be a string <=2000 chars`);
				}
				parsed.push({ kind, locator: loc.value, value: step.value });
			}
			if (kind === "select") {
				if (
					!Array.isArray(step.values) ||
					step.values.some((v) => typeof v !== "string" || (v as string).length > 200)
				) {
					return fail(`${path}.values: must be a string array, each <=200 chars`);
				}
				parsed.push({ kind, locator: loc.value, values: step.values as string[] });
			}
		} else if (kind === "press") {
			if (typeof step.key !== "string" || step.key.length < 1 || step.key.length > 100) {
				return fail(`${path}.key: required string`);
			}
			parsed.push({ kind, key: step.key });
		} else if (kind === "scroll") {
			const direction = step.direction;
			if (direction !== undefined && !["up", "down", "top", "bottom"].includes(direction as string)) {
				return fail(`${path}.direction: invalid`);
			}
			if (step.amount !== undefined && (typeof step.amount !== "number" || step.amount < 0)) {
				return fail(`${path}.amount: must be a non-negative number`);
			}
			parsed.push({
				kind,
				...(direction ? { direction: direction as "up" | "down" | "top" | "bottom" } : {}),
				...(step.amount !== undefined ? { amount: step.amount as number } : {}),
			});
		} else if (kind === "wait-selector") {
			if (typeof step.selector !== "string" || step.selector.length < 1 || step.selector.length > 300) {
				return fail(`${path}.selector: required string <=300`);
			}
			if (
				step.timeoutMs !== undefined &&
				(typeof step.timeoutMs !== "number" || step.timeoutMs < 0 || step.timeoutMs > 10_000)
			) {
				return fail(`${path}.timeoutMs: must be in 0..10000`);
			}
			parsed.push({
				kind,
				selector: step.selector,
				...(step.timeoutMs !== undefined ? { timeoutMs: step.timeoutMs as number } : {}),
			});
		} else if (kind === "wait-ms") {
			if (typeof step.ms !== "number" || step.ms < 0 || step.ms > 10_000) {
				return fail(`${path}.ms: must be in 0..10000`);
			}
			parsed.push({ kind, ms: step.ms });
		} else {
			if (
				typeof step.expression !== "string" ||
				step.expression.trim().length < 1 ||
				step.expression.length > 2000
			) {
				return fail(`${path}.expression: required string 1..2000`);
			}
			parsed.push({ kind, expression: step.expression });
		}
	}
	return { ok: true, value: parsed };
}

function validateAction(
	value: unknown,
): { ok: true; value: RoutineSaveInput["action"] } | { ok: false; error: string } {
	const action = asObject(value);
	if (!action || typeof action.kind !== "string") return fail("action.kind: required");
	switch (action.kind) {
		case "script": {
			const { code } = action;
			if (typeof code !== "string" || code.trim().length < 1 || code.length > 20_000) {
				return fail("action.code: must be a string of 1..20000 chars");
			}
			return { ok: true, value: { kind: "script", code } };
		}
		case "notify": {
			const { title, body } = action;
			if (typeof title !== "string" || title.trim().length < 1 || title.length > 120) {
				return fail("action.title: must be a string of 1..120 chars");
			}
			if (typeof body !== "string" || body.length < 1 || body.length > 1000) {
				return fail("action.body: must be a string of 1..1000 chars");
			}
			return { ok: true, value: { kind: "notify", title, body } };
		}
		case "steps": {
			const steps = validateSteps(action.steps);
			if (!steps.ok) return steps;
			return { ok: true, value: { kind: "steps", steps: steps.value } };
		}
		default:
			return fail(`action.kind: unsupported value "${action.kind}"`);
	}
}

/** Validates untrusted routine input from model arguments and UI messages. */
export function validateRoutineInput(
	input: unknown,
): { ok: true; value: RoutineSaveInput } | { ok: false; error: string } {
	const raw = asObject(input);
	if (!raw) return fail("input: expected object");
	if (typeof raw.name !== "string" || raw.name.trim().length < 1 || raw.name.trim().length > 80) {
		return fail("name: must be a string of 1..80 chars");
	}
	if (typeof raw.origin !== "string" || !ORIGIN_RE.test(raw.origin)) {
		return fail("origin: must be an http(s) origin without path, e.g. https://example.com");
	}
	let originUrl: URL;
	try {
		originUrl = new URL(raw.origin);
	} catch {
		return fail("origin: invalid URL");
	}
	if (originUrl.origin !== raw.origin.replace(/\/$/, "")) {
		return fail("origin: must not contain path, query or hash");
	}
	const trigger = validateTrigger(raw.trigger);
	if (!trigger.ok) return trigger;
	const action = validateAction(raw.action);
	if (!action.ok) return action;

	let condition: DomWaitSpec | undefined;
	if (raw.condition !== undefined) {
		const conditionResult = validateWaitSpec(raw.condition, "condition");
		if (!conditionResult.ok) return conditionResult;
		condition = conditionResult.value;
	}

	if (
		raw.risk !== undefined &&
		!["page-script", "read-only", "mutating", "irreversible"].includes(raw.risk as string)
	) {
		return fail("risk: invalid value");
	}
	if (raw.requireApproval !== undefined && typeof raw.requireApproval !== "boolean") {
		return fail("requireApproval: must be boolean");
	}
	if (raw.delivery !== undefined) {
		const delivery = asObject(raw.delivery);
		if (!delivery) return fail("delivery: expected object");
		if (delivery.onSuccess !== undefined && !["silent", "notification"].includes(delivery.onSuccess as string)) {
			return fail("delivery.onSuccess: must be silent or notification");
		}
	}
	if (raw.cooldownMs !== undefined) {
		if (
			typeof raw.cooldownMs !== "number" ||
			!Number.isFinite(raw.cooldownMs) ||
			raw.cooldownMs < 0 ||
			raw.cooldownMs > 3_600_000
		) {
			return fail("cooldownMs: must be a number in 0..3600000");
		}
	}
	if (raw.maxRunsPerDay !== undefined) {
		if (
			typeof raw.maxRunsPerDay !== "number" ||
			!Number.isInteger(raw.maxRunsPerDay) ||
			raw.maxRunsPerDay < 1 ||
			raw.maxRunsPerDay > 200
		) {
			return fail("maxRunsPerDay: must be an integer in 1..200");
		}
	}
	if (typeof raw.sourceConversationId !== "string" || raw.sourceConversationId.length < 1) {
		return fail("sourceConversationId: required string");
	}

	return {
		ok: true,
		value: {
			...(typeof raw.id === "string" && raw.id.length > 0 ? { id: raw.id } : {}),
			name: raw.name.trim(),
			origin: originUrl.origin,
			trigger: trigger.value,
			...(condition ? { condition } : {}),
			action: action.value,
			...(raw.risk !== undefined ? { risk: raw.risk as RoutineSaveInput["risk"] } : {}),
			...(raw.requireApproval !== undefined ? { requireApproval: raw.requireApproval as boolean } : {}),
			...(raw.delivery !== undefined ? { delivery: raw.delivery as RoutineSaveInput["delivery"] } : {}),
			...(raw.cooldownMs !== undefined ? { cooldownMs: raw.cooldownMs as number } : {}),
			...(raw.maxRunsPerDay !== undefined ? { maxRunsPerDay: raw.maxRunsPerDay as number } : {}),
			sourceConversationId: raw.sourceConversationId,
		},
	};
}

function truncate(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max)}…` : text;
}

function formatWait(wait: DomWaitSpec): string {
	switch (wait.kind) {
		case "selector":
			return `selector ${wait.selector}`;
		case "selector-enabled":
			return `selector-enabled ${wait.selector}`;
		case "js":
			return `js ${truncate(wait.expression, 120)}`;
	}
}

/** Multi-line English summary shared by the confirmation card and tool results. */
export function summarizeRoutine(routine: Routine): string {
	const lines: string[] = [];
	lines.push(`Name: ${routine.name}`);
	lines.push(`Origin: ${routine.origin}`);
	const t = routine.trigger;
	if (t.kind === "page-load") {
		lines.push(`Trigger: page-load (${t.urlGlobs.length === 0 ? "all paths" : t.urlGlobs.join(", ")})`);
	} else if (t.kind === "dom-state") {
		lines.push(
			`Trigger: dom-state (${t.urlGlobs.length === 0 ? "all paths" : t.urlGlobs.join(", ")}; wait ${formatWait(t.wait)}` +
				`${t.stableMs ? `; stable ${t.stableMs}ms` : ""}; timeout ${t.timeoutMs ?? 600_000}ms)`,
		);
	} else if (t.kind === "interval") {
		lines.push(`Trigger: interval every ${t.minutes} minute(s)`);
	} else {
		lines.push("Trigger: browser-start");
	}
	if (routine.condition) lines.push(`Condition: ${formatWait(routine.condition)}`);
	if (routine.action.kind === "script") {
		lines.push(`Action: script (${routine.action.code.length} chars)`);
		lines.push(truncate(routine.action.code, 300));
	} else if (routine.action.kind === "steps") {
		lines.push(`Action: ${routine.action.steps.length} step(s)`);
	} else {
		lines.push(`Action: notify "${truncate(routine.action.title, 80)}" — ${truncate(routine.action.body, 200)}`);
	}
	lines.push(`Risk: ${routine.risk}`);
	lines.push(`Requires approval: ${routine.requireApproval ? "yes" : "no"}`);
	lines.push(`Cooldown: ${routine.cooldownMs}ms; daily cap: ${routine.maxRunsPerDay}`);
	return lines.join("\n");
}
