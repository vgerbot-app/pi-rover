// chrome.alarms wiring for interval routines. Alarm names encode the routine id.
import { browser } from "@/platform/extension-api";
import type { Routine } from "@/shared/routines";

const ALARM_PREFIX = "pi-routine:";

export function alarmName(routineId: string): string {
	return `${ALARM_PREFIX}${routineId}`;
}

function routineIdFromAlarmName(name: string): string | null {
	return name.startsWith(ALARM_PREFIX) ? name.slice(ALARM_PREFIX.length) : null;
}

export interface RoutineAlarmTarget {
	triggerScheduled(routineId: string, source: "alarm" | "startup"): Promise<void>;
	syncFromStore(): Promise<void>;
}

/** Reconciles browser alarms with enabled interval routines. */
export async function syncAlarms(routines: Routine[]): Promise<void> {
	const alarms = await browser.alarms.getAll();
	const wanted = new Set(
		routines.filter((r) => r.enabled && r.trigger.kind === "interval").map((r) => alarmName(r.id)),
	);
	await Promise.all(
		alarms
			.filter((alarm) => alarm.name.startsWith(ALARM_PREFIX) && !wanted.has(alarm.name))
			.map((alarm) => browser.alarms.clear(alarm.name)),
	);
	for (const routine of routines) {
		if (routine.enabled && routine.trigger.kind === "interval") {
			await browser.alarms.create(alarmName(routine.id), { periodInMinutes: routine.trigger.minutes });
		}
	}
}

/** Registers the single alarm listener; deleted routines trigger a reconciliation. */
export function initAlarmListener(target: RoutineAlarmTarget): void {
	browser.alarms.onAlarm.addListener((alarm: { name: string }) => {
		const routineId = routineIdFromAlarmName(alarm.name);
		if (!routineId) return;
		void target.triggerScheduled(routineId, "alarm").catch(async (error: unknown) => {
			console.warn("[routines] alarm trigger failed, resyncing alarms", error);
			await target.syncFromStore();
		});
	});
}

/** Fires browser-start routines; called from a runtime.onStartup listener. */
export async function triggerStartupRoutines(routines: Routine[], target: RoutineAlarmTarget): Promise<void> {
	await Promise.all(
		routines
			.filter((r) => r.enabled && r.trigger.kind === "browser-start")
			.map((r) => target.triggerScheduled(r.id, "startup")),
	);
}
