// RoutineEngine: matching, frequency control, approval, execution, run records and broadcast.
import { delay } from "@/background/async-util";
import { createBrowserBackend } from "@/background/browser-backend";
import type { BrowserBackend } from "@/background/browser-backend/types";
import { requestPermission } from "@/background/permission-broker";
import { executeRoutineAction } from "@/background/routines/executor";
import { notifyRoutineFailure, notifyRoutineResult } from "@/background/routines/notifications";
import { browser } from "@/platform/extension-api";
import { createId } from "@/shared/ids";
import type { SwToUiMessage } from "@/shared/protocol";
import { routineMatchesUrl, summarizeRoutine } from "@/shared/routine-match";
import type { DomWaitSpec, Routine, RoutineRun, RoutineRunStatus } from "@/shared/routines";

export interface RoutineStorePort {
	listRoutines(): Promise<Routine[]>;
	getRoutine(id: string): Promise<Routine | undefined>;
	putRoutine(routine: Routine): Promise<void>;
	deleteRoutine(id: string): Promise<void>;
	listRuns(routineId?: string, limit?: number): Promise<RoutineRun[]>;
	appendRun(run: RoutineRun): Promise<void>;
	updateRun(id: string, patch: Partial<RoutineRun>): Promise<void>;
}

export interface RoutineNotifier {
	result(routine: Routine, run: RoutineRun, body?: string): Promise<void> | void;
	failure(routine: Routine, run: RoutineRun): Promise<void> | void;
}

export interface RoutineEngineDeps {
	broadcast: (message: SwToUiMessage) => void;
	store: RoutineStorePort;
	backendFactory?: () => BrowserBackend;
	notifier?: RoutineNotifier;
	now?: () => number;
}

const DEFAULT_NOTIFIER: RoutineNotifier = {
	result: (routine, run, body) => notifyRoutineResult(routine, run, body),
	failure: (routine, run) => notifyRoutineFailure(routine, run),
};

function mapRiskToPermissionAction(risk: Routine["risk"]): "read_page" | "interact" {
	return risk === "read-only" || risk === "page-script" ? "read_page" : "interact";
}

function isLocalToday(timestamp: number, now: number): boolean {
	const a = new Date(timestamp);
	const b = new Date(now);
	return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Evaluates an optional condition spec in the target tab. */
async function evaluateCondition(backend: BrowserBackend, tabId: number, condition: DomWaitSpec): Promise<boolean> {
	let expression: string;
	switch (condition.kind) {
		case "js":
			expression = `(function(){ return (${condition.expression}); })()`;
			break;
		case "selector":
			expression = `Boolean(document.querySelector(${JSON.stringify(condition.selector)}))`;
			break;
		case "selector-enabled":
			expression = `(function(){var el=document.querySelector(${JSON.stringify(condition.selector)});return Boolean(el)&&!el.disabled&&el.getAttribute('aria-disabled')!=='true';})()`;
			break;
	}
	const result = await backend.evaluate(tabId, expression);
	const value = result.json;
	if (value === true) return true;
	if (value && typeof value === "object" && (value as { fire?: unknown }).fire === true) return true;
	return false;
}

export class RoutineEngine {
	private readonly broadcast: (message: SwToUiMessage) => void;
	private readonly store: RoutineStorePort;
	private readonly backendFactory: () => BrowserBackend;
	private readonly notifier: RoutineNotifier;
	private readonly now: () => number;
	private readonly running = new Set<string>();
	/** Run id of the most recent startRun invocation (runNow return channel). */
	private lastRunId: string | undefined;

	constructor(deps: RoutineEngineDeps) {
		this.broadcast = deps.broadcast;
		this.store = deps.store;
		this.backendFactory = deps.backendFactory ?? createBrowserBackend;
		this.notifier = deps.notifier ?? DEFAULT_NOTIFIER;
		this.now = deps.now ?? Date.now;
	}

	/** Entry from a content-script monitor (page-load or dom-state fired). */
	async triggerFromPage(input: {
		routineId: string;
		tabId: number;
		reason: "page-load" | "dom-state";
	}): Promise<void> {
		const routine = await this.store.getRoutine(input.routineId);
		if (!routine || !routine.enabled) return;
		if (input.reason === "page-load" && routine.trigger.kind !== "page-load") return;
		if (input.reason === "dom-state" && routine.trigger.kind !== "dom-state") return;
		await this.startRun(routine, "page", input.tabId);
	}

	/** Entry from an alarm or browser startup. */
	async triggerScheduled(routineId: string, source: "alarm" | "startup"): Promise<void> {
		const routine = await this.store.getRoutine(routineId);
		if (!routine || !routine.enabled) return;
		if (source === "alarm" && routine.trigger.kind !== "interval") return;
		if (source === "startup" && routine.trigger.kind !== "browser-start") return;
		await this.startRun(routine, source);
	}

	/** Manual "run now" from the options page or an agent tool. */
	async runNow(routineId: string, opts?: { tabId?: number }): Promise<{ runId: string }> {
		const routine = await this.store.getRoutine(routineId);
		if (!routine) throw new Error("Routine not found");
		await this.startRun(routine, "manual", opts?.tabId);
		if (!this.lastRunId) throw new Error("Routine did not start (condition not met or skipped)");
		return { runId: this.lastRunId };
	}

	/** Records a monitor timeout/error reported by the content script. */
	async recordMonitorFailure(
		routineId: string,
		tabId: number | undefined,
		error: string,
		status: Extract<RoutineRunStatus, "failed"> = "failed",
	): Promise<void> {
		const routine = await this.store.getRoutine(routineId);
		if (!routine) return;
		const now = this.now();
		const run: RoutineRun = {
			id: createId("run"),
			routineId: routine.id,
			routineName: routine.name,
			startedAt: now,
			finishedAt: now,
			status,
			triggerSource: "page",
			...(typeof tabId === "number" ? { tabId } : {}),
			error,
		};
		await this.store.appendRun(run);
		this.broadcast({ type: "routine.run", run });
		await this.notifier.failure(routine, run);
	}

	/** Terminal run written before the main run lifecycle starts (target resolution failure). */
	private async recordImmediateRun(
		routine: Routine,
		source: RoutineRun["triggerSource"],
		status: Extract<RoutineRunStatus, "failed">,
		error: string,
	): Promise<string> {
		const now = this.now();
		const run: RoutineRun = {
			id: createId("run"),
			routineId: routine.id,
			routineName: routine.name,
			startedAt: now,
			finishedAt: now,
			status,
			triggerSource: source,
			error,
		};
		await this.store.appendRun(run);
		this.broadcast({ type: "routine.run", run });
		await this.notifier.failure(routine, run);
		return run.id;
	}

	private async skip(
		routine: Routine,
		source: RoutineRun["triggerSource"],
		status: Extract<RoutineRunStatus, "skipped-cooldown" | "skipped-quota">,
		error: string,
		tabId?: number,
	): Promise<string> {
		const now = this.now();
		const run: RoutineRun = {
			id: createId("run"),
			routineId: routine.id,
			routineName: routine.name,
			startedAt: now,
			finishedAt: now,
			status,
			triggerSource: source,
			...(typeof tabId === "number" ? { tabId } : {}),
			error,
		};
		await this.store.appendRun(run);
		this.broadcast({ type: "routine.run", run });
		return run.id;
	}

	private async resolveTargetTab(
		routine: Routine,
		explicitTabId?: number,
		waitForStartup = false,
	): Promise<number | undefined> {
		if (typeof explicitTabId === "number") {
			const tab = await browser.tabs.get(explicitTabId).catch(() => null);
			if (tab?.url && routineMatchesUrl(routine, tab.url)) return explicitTabId;
			return undefined;
		}
		const needsTab = routine.action.kind !== "notify";
		if (!needsTab) return undefined;

		const find = async (): Promise<number | undefined> => {
			const active = await browser.tabs.query({ active: true, lastFocusedWindow: true });
			for (const tab of active) {
				if (typeof tab.id === "number" && tab.url && routineMatchesUrl(routine, tab.url)) return tab.id;
			}
			const all = await browser.tabs.query({});
			for (const tab of all) {
				if (typeof tab.id === "number" && tab.url && routineMatchesUrl(routine, tab.url)) return tab.id;
			}
			return undefined;
		};

		let tabId = await find();
		if (tabId === undefined && waitForStartup) {
			const deadline = this.now() + 10_000;
			while (tabId === undefined && this.now() < deadline) {
				await delay(1000);
				tabId = await find();
			}
		}
		return tabId;
	}

	private async startRun(
		routine: Routine,
		source: RoutineRun["triggerSource"],
		explicitTabId?: number,
	): Promise<string> {
		if (this.running.has(routine.id)) {
			return this.skip(routine, source, "skipped-cooldown", "routine already running", explicitTabId);
		}

		const recent = await this.store.listRuns(routine.id, 1);
		const last = recent[0];
		if (last?.finishedAt && this.now() - last.finishedAt < routine.cooldownMs) {
			return this.skip(routine, source, "skipped-cooldown", "cooldown active", explicitTabId);
		}

		const todayRuns = await this.store.listRuns(routine.id, 200);
		const counted: RoutineRunStatus[] = ["succeeded", "failed", "awaiting-approval", "denied", "running"];
		const usedToday = todayRuns.filter(
			(run) => isLocalToday(run.startedAt, this.now()) && counted.includes(run.status),
		).length;
		if (usedToday >= routine.maxRunsPerDay) {
			return this.skip(
				routine,
				source,
				"skipped-quota",
				`daily limit ${routine.maxRunsPerDay} reached`,
				explicitTabId,
			);
		}

		this.lastRunId = undefined;
		const waitForStartup = source === "startup";
		const tabId = await this.resolveTargetTab(routine, explicitTabId, waitForStartup);
		if (routine.action.kind !== "notify" && typeof tabId !== "number") {
			return this.recordImmediateRun(routine, source, "failed", "no matching open tab");
		}

		// Optional read-only condition (page-load/interval/browser-start; dom-state already waited in page).
		if (routine.condition && typeof tabId === "number") {
			const backend = this.backendFactory();
			const matches = await evaluateCondition(backend, tabId, routine.condition).catch((error: unknown) => {
				console.debug("[routines] condition evaluation failed", routine.id, error);
				return false;
			});
			if (!matches) {
				console.debug("[routines] condition false", routine.id);
				// No run record: negative probes on every page load must not flood history.
				return "";
			}
		}

		const now = this.now();
		const run: RoutineRun = {
			id: createId("run"),
			routineId: routine.id,
			routineName: routine.name,
			startedAt: now,
			status: "running",
			triggerSource: source,
			...(typeof tabId === "number" ? { tabId } : {}),
		};
		await this.store.appendRun(run);
		this.broadcast({ type: "routine.run", run });
		this.running.add(routine.id);
		this.lastRunId = run.id;

		try {
			if (routine.requireApproval) {
				await this.store.updateRun(run.id, { status: "awaiting-approval" });
				run.status = "awaiting-approval";
				this.broadcast({ type: "routine.run", run });
				const summary = summarizeRoutine(routine);
				const decision = await requestPermission(
					{
						toolName: routine.name,
						action: mapRiskToPermissionAction(routine.risk),
						target: routine.origin,
						preview: summary,
						source: "routine",
						routineId: routine.id,
						routineName: routine.name,
						routineSummary: summary,
						routineRisk: routine.risk,
					},
					`routine:${routine.id}`,
				);
				if (decision === "deny") {
					const finishedAt = this.now();
					const denied: RoutineRun = { ...run, status: "denied", finishedAt, error: "denied by user" };
					await this.store.updateRun(run.id, { status: "denied", finishedAt, error: "denied by user" });
					this.broadcast({ type: "routine.run", run: denied });
					await this.notifier.failure(routine, denied);
					return run.id;
				}
			}

			const { summary, parsed } = await executeRoutineAction({
				routine,
				tabId,
				triggerSource: source,
				backend: this.backendFactory(),
			});

			let finalRoutine = routine;
			let finalSummary = summary;
			let notify = routine.delivery.onSuccess === "notification";
			const scriptValue =
				routine.action.kind === "script" && parsed && typeof parsed === "object"
					? (parsed as Record<string, unknown>)
					: undefined;

			if (scriptValue) {
				if (scriptValue.fire === false) {
					finalSummary = "no change";
					notify = false;
				} else if (Object.hasOwn(scriptValue, "baseline")) {
					const baseline = scriptValue.baseline;
					const firstInit = routine.baseline === undefined;
					finalRoutine = { ...routine, baseline, updatedAt: this.now() };
					await this.store.putRoutine(finalRoutine);
					if (firstInit) {
						finalSummary = "baseline initialized";
						notify = false;
					} else {
						const changed =
							scriptValue.fire === true ||
							JSON.stringify(routine.baseline ?? null) !== JSON.stringify(baseline ?? null);
						if (!changed) {
							finalSummary = "no change";
							notify = false;
						} else if (typeof scriptValue.message === "string") {
							finalSummary = scriptValue.message.slice(0, 4000);
						}
					}
				} else if (typeof scriptValue.message === "string") {
					finalSummary = scriptValue.message.slice(0, 4000);
				}
			}

			const finishedAt = this.now();
			const succeeded: RoutineRun = { ...run, status: "succeeded", finishedAt, resultSummary: finalSummary };
			await this.store.updateRun(run.id, { status: "succeeded", finishedAt, resultSummary: finalSummary });
			this.broadcast({ type: "routine.run", run: succeeded });
			if (notify) await this.notifier.result(finalRoutine, succeeded, finalSummary);
			return run.id;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const finishedAt = this.now();
			const failed: RoutineRun = { ...run, status: "failed", finishedAt, error: message };
			await this.store.updateRun(run.id, { status: "failed", finishedAt, error: message });
			this.broadcast({ type: "routine.run", run: failed });
			await this.notifier.failure(routine, failed);
			return run.id;
		} finally {
			this.running.delete(routine.id);
		}
	}
}
