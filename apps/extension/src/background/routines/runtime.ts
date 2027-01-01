// RoutineRuntime: owns the engine, alarm/content-script wiring, save transport and SW recovery.

import * as routineStore from "@/background/routine-store";
import { RoutineEngine, type RoutineStorePort } from "@/background/routines/engine";
import { initNotifications, openRoutineSurface } from "@/background/routines/notifications";
import { setRoutineSaveTransport } from "@/background/routines/save-confirmation";
import { initAlarmListener, syncAlarms, triggerStartupRoutines } from "@/background/routines/scheduler";
import { browser } from "@/platform/extension-api";
import type { ContentToSwMessage, MonitorHelloResponse, SwToUiMessage } from "@/shared/protocol";
import { routineMatchesUrl } from "@/shared/routine-match";
import type { RoutineTrigger } from "@/shared/routines";

export interface RoutineRuntimeDeps {
	broadcast: (message: SwToUiMessage) => void;
	connectionCount: () => number;
	store?: RoutineStorePort;
}

function isMonitorMessage(value: unknown): value is ContentToSwMessage {
	if (typeof value !== "object" || value === null) return false;
	const type = (value as { type?: unknown }).type;
	return (
		type === "monitor.hello" ||
		type === "monitor.page-load" ||
		type === "monitor.dom-state" ||
		type === "monitor.timeout" ||
		type === "monitor.error"
	);
}

export class RoutineRuntime {
	readonly engine: RoutineEngine;
	private readonly store: RoutineStorePort;
	private readonly deps: RoutineRuntimeDeps;

	constructor(deps: RoutineRuntimeDeps) {
		this.deps = deps;
		this.store = deps.store ?? routineStore;
		this.engine = new RoutineEngine({ broadcast: deps.broadcast, store: this.store });
	}

	/** Reconciles alarms with the IDB routine list. */
	async syncFromStore(): Promise<void> {
		const routines = await this.store.listRoutines();
		await syncAlarms(routines);
	}

	async init(): Promise<void> {
		await this.recoverInterruptedRuns();
		await this.syncFromStore();

		setRoutineSaveTransport({
			broadcast: (message) => this.deps.broadcast(message),
			connectionCount: this.deps.connectionCount,
		});
		initNotifications(() => {
			void openRoutineSurface();
		});
		initAlarmListener({
			triggerScheduled: (id, source) => this.engine.triggerScheduled(id, source),
			syncFromStore: () => this.syncFromStore(),
		});

		browser.runtime.onStartup.addListener(() => {
			void this.store.listRoutines().then((routines) => triggerStartupRoutines(routines, this.engineAdapter()));
		});

		browser.runtime.onMessage.addListener(((
			message: unknown,
			sender: { tab?: { id?: number } },
			sendResponse: (response?: unknown) => void,
		) => {
			if (!isMonitorMessage(message)) return undefined;
			void this.handleMonitorMessage(message, sender.tab?.id)
				.then((response) => sendResponse(response ?? {}))
				.catch((error: unknown) => {
					console.warn("[routines] monitor message failed", error);
					sendResponse({});
				});
			return true;
		}) as Parameters<typeof browser.runtime.onMessage.addListener>[0]);
	}

	private engineAdapter() {
		return {
			triggerScheduled: (id: string, source: "alarm" | "startup") => this.engine.triggerScheduled(id, source),
			syncFromStore: () => this.syncFromStore(),
		};
	}

	/** Runs left in running/awaiting-approval after SW shutdown are marked failed. */
	private async recoverInterruptedRuns(): Promise<void> {
		const recent = await this.store.listRuns(undefined, 50);
		await Promise.all(
			recent
				.filter((run) => run.status === "running" || run.status === "awaiting-approval")
				.map((run) =>
					this.store.updateRun(run.id, {
						status: "failed",
						finishedAt: Date.now(),
						error: "interrupted by service worker restart",
					}),
				),
		);
	}

	private async handleMonitorMessage(
		message: ContentToSwMessage,
		tabId: number | undefined,
	): Promise<MonitorHelloResponse | Record<string, never>> {
		switch (message.type) {
			case "monitor.hello": {
				const routines = await this.store.listRoutines();
				const matches: Array<{ id: string; trigger: RoutineTrigger }> = routines
					.filter(
						(routine) =>
							routine.enabled &&
							(routine.trigger.kind === "page-load" || routine.trigger.kind === "dom-state") &&
							routineMatchesUrl(routine, message.url),
					)
					.map((routine) => ({ id: routine.id, trigger: routine.trigger }));
				return { routines: matches };
			}
			case "monitor.page-load":
				if (typeof tabId === "number") {
					await this.engine.triggerFromPage({ routineId: message.routineId, tabId, reason: "page-load" });
				}
				return {};
			case "monitor.dom-state":
				if (typeof tabId === "number") {
					await this.engine.triggerFromPage({ routineId: message.routineId, tabId, reason: "dom-state" });
				}
				return {};
			case "monitor.timeout":
				await this.engine.recordMonitorFailure(message.routineId, tabId, "dom-state wait timeout");
				return {};
			case "monitor.error":
				await this.engine.recordMonitorFailure(message.routineId, tabId, message.error);
				return {};
		}
	}
}
