// One-shot request/response RPC for options pages, which do not own the sidepanel Port.
// Wakes a dormant SW via sendMessage; retries once after 200ms on a transport failure.
import { browser } from "@/platform/extension-api";
import { createId } from "@/shared/ids";
import type { ResponseEnvelope, SwToUiMessage, UiToSwMessage } from "@/shared/protocol";

const RPC_TIMEOUT_MS = 30_000;

type RpcMessage = UiToSwMessage & { requestId: string };

function sendOnce<T>(message: RpcMessage): Promise<ResponseEnvelope<T>> {
	return new Promise((resolve, reject) => {
		const timer = window.setTimeout(() => {
			browser.runtime.onMessage.removeListener(listener);
			reject(new Error("Routine RPC timeout"));
		}, RPC_TIMEOUT_MS);

		const listener = (response: unknown) => {
			const envelope = response as ResponseEnvelope<T> | undefined;
			if (!envelope || envelope.type !== "response" || envelope.requestId !== message.requestId) return;
			window.clearTimeout(timer);
			browser.runtime.onMessage.removeListener(listener);
			resolve(envelope);
		};
		browser.runtime.onMessage.addListener(listener);

		void browser.runtime.sendMessage(message).catch((error: unknown) => {
			window.clearTimeout(timer);
			browser.runtime.onMessage.removeListener(listener);
			reject(error instanceof Error ? error : new Error(String(error)));
		});
	});
}

/** Sends a routine.* message and returns the response data; throws on ok:false or transport error. */
export async function rpc<T>(message: UiToSwMessage): Promise<T> {
	const withId: RpcMessage = { ...message, requestId: createId("opt") };
	try {
		const envelope = await sendOnce<T>(withId);
		if (!envelope.ok) throw new Error(envelope.error ?? "Routine RPC failed");
		return envelope.data as T;
	} catch {
		// SW cold start can drop the first message while bootstrap registers listeners.
		await new Promise((resolve) => setTimeout(resolve, 200));
		const envelope = await sendOnce<T>(withId);
		if (!envelope.ok) throw new Error(envelope.error ?? "Routine RPC failed");
		return envelope.data as T;
	}
}

/** Subscribes to routine change events; returns an unsubscribe function. */
export function subscribeRoutineEvents(listener: (message: SwToUiMessage) => void): () => void {
	const wrapped = (message: unknown) => {
		if (typeof message === "object" && message !== null && "type" in message) {
			const type = (message as { type?: unknown }).type;
			if (type === "routine.changed" || type === "routine.deleted" || type === "routine.run") {
				listener(message as SwToUiMessage);
			}
		}
	};
	browser.runtime.onMessage.addListener(wrapped);
	return () => browser.runtime.onMessage.removeListener(wrapped);
}
