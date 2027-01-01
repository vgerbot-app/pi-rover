// Save-confirmation gate for agent-driven routine_save. Structurally mirrors permission-broker,
// but uses its own pending map and wire messages because decisions are save/cancel.
import { createId } from "@/shared/ids";
import type { RoutineSaveRequestMessage } from "@/shared/protocol";
import type { Routine } from "@/shared/routines";

type SaveDecision = "save" | "cancel";

interface PendingSave {
	resolve: (decision: SaveDecision) => void;
	timer: ReturnType<typeof setTimeout>;
}

interface SaveTransport {
	broadcast: (message: RoutineSaveRequestMessage) => void;
	connectionCount: () => number;
}

let transport: SaveTransport | null = null;
const pending = new Map<string, PendingSave>();

/** Wires the PortHub broadcast + connection count into the save gate. */
export function setRoutineSaveTransport(next: SaveTransport): void {
	transport = next;
}

/** Resolves a pending save card from `routine.save-respond`. */
export function respondToRoutineSave(requestId: string, decision: SaveDecision): boolean {
	const entry = pending.get(requestId);
	if (!entry) return false;
	clearTimeout(entry.timer);
	pending.delete(requestId);
	entry.resolve(decision);
	return true;
}

/** Broadcasts the draft card and waits for the user; no panel or 5-minute timeout means cancel. */
export function requestRoutineSaveConfirmation(
	routine: Routine,
	summary: string,
	isUpdate: boolean,
): Promise<SaveDecision> {
	const requestId = createId("req");
	return new Promise<SaveDecision>((resolve) => {
		if (!transport || transport.connectionCount() === 0) {
			console.warn("[routines] save cancelled: no side panel connected");
			resolve("cancel");
			return;
		}
		const timer = setTimeout(() => {
			if (pending.has(requestId)) {
				pending.delete(requestId);
				resolve("cancel");
			}
		}, 5 * 60_000);
		pending.set(requestId, { resolve, timer });
		transport.broadcast({ type: "routine.save-request", requestId, routine, summary, isUpdate });
	});
}
