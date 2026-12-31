// RPC for the options Automations page. The SW answers routine.* only on the
// long-lived side-panel port hub, so reuse the port request helper instead of
// runtime.sendMessage (which has no routine.* listener in the SW).
import { requestViaPort } from "@/options/request";
import { browser } from "@/platform/extension-api";
import type { SwToUiMessage, UiToSwMessage } from "@/shared/protocol";

/** Sends a routine.* message and returns the response data; throws on ok:false or transport error. */
export async function rpc<T>(message: UiToSwMessage): Promise<T> {
	return requestViaPort<T>(message);
}

function isRoutineEvent(
	message: unknown,
): message is Extract<SwToUiMessage, { type: "routine.changed" | "routine.deleted" | "routine.run" }> {
	return (
		typeof message === "object" &&
		message !== null &&
		"type" in message &&
		(message.type === "routine.changed" || message.type === "routine.deleted" || message.type === "routine.run")
	);
}

/**
 * Subscribes to routine change events. The SW fans routine.* events out on
 * runtime.onMessage in addition to panel-port broadcast, which is the channel
 * the Options page uses (it owns no long-lived panel port).
 */
export function subscribeRoutineEvents(listener: (message: SwToUiMessage) => void): () => void {
	const wrapped = (message: unknown) => {
		if (isRoutineEvent(message)) listener(message);
	};
	browser.runtime.onMessage.addListener(wrapped);
	return () => browser.runtime.onMessage.removeListener(wrapped);
}
