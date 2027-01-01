import { browser } from "@/platform/extension-api";
import { createId } from "@/shared/ids";
import { PI_PORT, type ResponseEnvelope, type UiToSwMessage } from "@/shared/protocol";

/**
 * Opens a short-lived side-panel port, sends one request-envelope message and
 * resolves with the correlated response payload. Used by the options page for
 * model/MCP connection tests; all persistent CRUD goes through storage.
 */
export function requestViaPort<T>(message: UiToSwMessage, timeoutMs = 30_000): Promise<T> {
	const { promise, resolve, reject } = Promise.withResolvers<T>();
	const requestId = createId("req");
	const port = browser.runtime.connect({ name: PI_PORT });
	let settled = false;

	const cleanup = () => {
		clearTimeout(timer);
		port.onMessage.removeListener(onMessage);
		try {
			port.disconnect();
		} catch {
			// Port may already be closed by the background side.
		}
	};

	const finish = (error: Error | null, data?: T) => {
		if (settled) return;
		settled = true;
		cleanup();
		if (error) reject(error);
		else resolve(data as T);
	};

	const timer = setTimeout(() => {
		finish(new Error(`Request "${message.type}" timed out`));
	}, timeoutMs);

	const onMessage = (raw: unknown) => {
		const envelope = raw as ResponseEnvelope<T> | undefined;
		if (!envelope || envelope.type !== "response" || envelope.requestId !== requestId) return;
		if (envelope.ok) {
			finish(null, envelope.data as T);
		} else {
			finish(new Error(envelope.error ?? "Background request failed"));
		}
	};

	port.onMessage.addListener(onMessage);
	port.postMessage({ ...message, requestId });
	return promise;
}
