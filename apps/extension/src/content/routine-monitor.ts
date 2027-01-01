// Content script: asks the SW for matching routines, then monitors page state locally.
// This bundle MUST stay dependency-free and be emitted as a classic script (the MV3
// content_scripts entry is not a module): no runtime imports, only `import type`,
// so Vite emits a single file with no ESM `import` statements.
import type { ContentToSwMessage, MonitorHelloResponse } from "@/shared/protocol";

/**
 * Promise wrapper over the callback channel. Uses the global `chrome` provided
 * to content scripts (Chromium and Firefox MV3 both expose it); do NOT import
 * the webextension polyfill here, or this entry becomes an ESM chunk the
 * classic content-script loader cannot execute.
 */
function sendRuntimeMessage(message: ContentToSwMessage): Promise<unknown> {
	const { promise, resolve, reject } = Promise.withResolvers<unknown>();
	chrome.runtime.sendMessage(message, (response: unknown) => {
		if (chrome.runtime.lastError) {
			reject(new Error(chrome.runtime.lastError.message ?? "runtime.sendMessage failed"));
			return;
		}
		resolve(response);
	});
	return promise;
}

// Local copy of glob matching (kept tiny so the content bundle stays dependency-free).
function globToRegExp(glob: string): RegExp {
	const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
	return new RegExp(`^${escaped}$`, "i");
}

function matchGlobs(url: string, patterns: string[]): boolean {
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

interface HelloRoutine {
	id: string;
	trigger:
		| { kind: "page-load"; urlGlobs: string[] }
		| {
				kind: "dom-state";
				urlGlobs: string[];
				wait:
					| { kind: "selector"; selector: string }
					| { kind: "selector-enabled"; selector: string }
					| { kind: "js"; expression: string };
				stableMs?: number;
				timeoutMs?: number;
		  }
		| { kind: "interval"; minutes: number }
		| { kind: "browser-start" };
}

function send(message: ContentToSwMessage): void {
	void sendRuntimeMessage(message).catch((error: unknown) => {
		console.warn("[rover-monitor] message failed", message.type, error);
	});
}

async function hello(url: string): Promise<MonitorHelloResponse | null> {
	try {
		const response = (await sendRuntimeMessage({
			type: "monitor.hello",
			url,
			title: document.title,
		})) as MonitorHelloResponse | undefined;
		return response ?? null;
	} catch (error) {
		console.warn("[rover-monitor] hello failed", error);
		return null;
	}
}

type DomWait = Extract<HelloRoutine["trigger"], { kind: "dom-state" }>["wait"];

function evalWait(wait: DomWait): boolean {
	if (wait.kind === "selector") return Boolean(document.querySelector(wait.selector));
	if (wait.kind === "selector-enabled") {
		const el = document.querySelector(wait.selector) as HTMLElement | null;
		return Boolean(el) && !(el as HTMLButtonElement).disabled && el?.getAttribute("aria-disabled") !== "true";
	}
	try {
		// Indirect eval runs the expression in global scope, matching the evaluate tool.
		// biome-ignore lint/security/noGlobalEval: routine wait conditions are user-authored page expressions
		// biome-ignore lint/complexity/noCommaOperator: comma expression is the standard indirect-eval form
		return Boolean((0, eval)(wait.expression));
	} catch (error) {
		throw error instanceof Error ? error : new Error(String(error));
	}
}

const activeMonitors = new Set<string>();

function startDomMonitor(routine: Extract<HelloRoutine["trigger"], { kind: "dom-state" }> & { id: string }): void {
	if (activeMonitors.has(routine.id)) return;
	activeMonitors.add(routine.id);

	const stableNeeded = Math.max(1, Math.round((routine.stableMs ?? 0) / 250));
	const timeoutMs = routine.timeoutMs ?? 600_000;
	let consecutiveTrue = 0;
	let deadline = Date.now() + timeoutMs;
	let hiddenAt: number | null = null;

	const timer = setInterval(() => {
		if (document.hidden) {
			if (hiddenAt === null) hiddenAt = Date.now();
			return;
		}
		if (hiddenAt !== null) {
			// Pause the deadline while the tab was hidden.
			deadline += Date.now() - hiddenAt;
			hiddenAt = null;
		}
		if (Date.now() > deadline) {
			clearInterval(timer);
			send({ type: "monitor.timeout", routineId: routine.id, url: location.href });
			return;
		}
		let value = false;
		try {
			value = evalWait(routine.wait);
		} catch (error) {
			clearInterval(timer);
			send({
				type: "monitor.error",
				routineId: routine.id,
				url: location.href,
				error: error instanceof Error ? error.message : String(error),
			});
			return;
		}
		if (value) {
			consecutiveTrue += 1;
			if (consecutiveTrue >= stableNeeded) {
				clearInterval(timer);
				send({ type: "monitor.dom-state", routineId: routine.id, url: location.href, title: document.title });
			}
		} else {
			consecutiveTrue = 0;
		}
	}, 250);
}

async function rebuild(): Promise<void> {
	activeMonitors.clear();
	const response = await hello(location.href);
	if (!response) return;
	const routines = response.routines as HelloRoutine[];
	for (const entry of routines) {
		const trigger = entry.trigger;
		if (trigger.kind === "page-load") {
			if (!matchGlobs(location.href, trigger.urlGlobs)) continue;
			send({ type: "monitor.page-load", routineId: entry.id, url: location.href, title: document.title });
		} else if (trigger.kind === "dom-state") {
			if (!matchGlobs(location.href, trigger.urlGlobs)) continue;
			startDomMonitor({ ...trigger, id: entry.id });
		}
	}
}

let rebuildScheduled = false;
function scheduleRebuild(): void {
	if (rebuildScheduled) return;
	rebuildScheduled = true;
	setTimeout(() => {
		rebuildScheduled = false;
		void rebuild();
	}, 50);
}

function installNavigationHook(): void {
	const history = window.history;
	const wrap = (name: "pushState" | "replaceState"): void => {
		const original = history[name];
		history[name] = function patched(...args: unknown[]) {
			const result = original.apply(this, args as [data: unknown, unused: string, url?: string | URL | null]);
			window.dispatchEvent(new Event("pi:locationchange"));
			return result;
		};
	};
	wrap("pushState");
	wrap("replaceState");
	window.addEventListener("popstate", scheduleRebuild);
	window.addEventListener("hashchange", scheduleRebuild);
	window.addEventListener("pi:locationchange", scheduleRebuild);
}

installNavigationHook();
void rebuild();
