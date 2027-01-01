// System notifications for routine results and the click-to-open side panel route.
import { browser } from "@/platform/extension-api";
import type { Routine, RoutineRun } from "@/shared/routines";

const ID_PREFIX = "pi-routine:";
const ICON_URL = browser.runtime.getURL("icons/icon-192.png");

/** Extracts the run id from a notification id created by this module. */
export function runIdFromNotificationId(notificationId: string): string | null {
	return notificationId.startsWith(ID_PREFIX) ? notificationId.slice(ID_PREFIX.length) : null;
}

/** Registers the single click listener; onClick receives the routine run id. */
export function initNotifications(onClick: (runId: string) => void): void {
	browser.notifications.onClicked.addListener((notificationId: string) => {
		const runId = runIdFromNotificationId(notificationId);
		if (runId) onClick(runId);
	});
}

/** Opens the side panel from a user gesture (notification click), with action popup fallback. */
export async function openRoutineSurface(): Promise<void> {
	const sidePanel = (browser as unknown as { sidePanel?: { open?: (opts?: unknown) => Promise<void> } }).sidePanel;
	try {
		if (sidePanel?.open) {
			await sidePanel.open({});
			return;
		}
	} catch (error) {
		console.warn("[routines] sidePanel.open failed, falling back to action popup", error);
	}
	const sidebarAction = (browser as unknown as { sidebarAction?: { open?: () => Promise<void> } }).sidebarAction;
	if (sidebarAction?.open) {
		try {
			await sidebarAction.open();
			return;
		} catch (error) {
			console.warn("[routines] sidebarAction.open failed", error);
		}
	}
	try {
		await browser.action.openPopup?.();
	} catch (error) {
		console.warn("[routines] action.openPopup failed", error);
	}
}

async function createNotification(run: RoutineRun, title: string, message: string, priority: 0 | 1 | 2): Promise<void> {
	const options = {
		type: "basic" as const,
		iconUrl: ICON_URL,
		title,
		message: message.slice(0, 300),
		priority,
	};
	try {
		await browser.notifications.create(`${ID_PREFIX}${run.id}`, options);
	} catch (error) {
		// A missing/invalid icon must not swallow the notification body.
		console.warn("[routines] notification create with icon failed, retrying without icon", error);
		try {
			const { iconUrl: _icon, ...withoutIcon } = options;
			await browser.notifications.create(`${ID_PREFIX}${run.id}`, withoutIcon);
		} catch (retryError) {
			console.warn("[routines] notification create failed", retryError);
		}
	}
}

/** Success or informational notification (including timeout markers from the page monitor). */
export function notifyRoutineResult(routine: Routine, run: RoutineRun, body?: string): Promise<void> {
	return createNotification(run, routine.name, body ?? run.resultSummary ?? "", 1);
}

/** Failure/denial notification with high priority. */
export function notifyRoutineFailure(routine: Routine, run: RoutineRun): Promise<void> {
	return createNotification(run, `${routine.name} — failed`, run.error ?? run.resultSummary ?? "", 2);
}
