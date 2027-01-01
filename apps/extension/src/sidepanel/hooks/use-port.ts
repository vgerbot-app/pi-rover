import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { Runtime } from "webextension-polyfill";
import { browser } from "@/platform/extension-api";
import { createId } from "@/shared/ids";
import type { ResponseEnvelope, Snapshot, SwToUiMessage, UiToSwMessage } from "@/shared/protocol";
import { PI_PORT } from "@/shared/protocol";

export type PortStatus = "connecting" | "connected" | "reconnecting";

/** Unsolicited (non-response) SW message listener. */
export type PortEventListener = (message: SwToUiMessage) => void;

interface PendingRequest {
	resolve: (envelope: ResponseEnvelope) => void;
	reject: (error: Error) => void;
	timer: number;
}

/** Reconnect delays for attempt 0, 1, 2+; capped at 5s. */
const BACKOFF_MS = [1_000, 2_000, 5_000] as const;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

export interface UsePortResult {
	portRef: RefObject<Runtime.Port | null>;
	status: PortStatus;
	lastSnapshot: Snapshot | null;
	/**
	 * Correlates a request with its `response` envelope by `requestId`.
	 * Resolves with the full envelope (check `ok`/`errorCode`); rejects only
	 * on transport failure or timeout.
	 */
	sendRequest: <T = unknown>(message: UiToSwMessage, timeoutMs?: number) => Promise<ResponseEnvelope<T>>;
	/** Subscribes to unsolicited SW messages; returns an unsubscribe function. */
	subscribe: (listener: PortEventListener) => () => void;
}

/**
 * Owns the single long-lived `pi-browser-sidepanel` port.
 * Auto-reconnects with 1s/2s/5s backoff; the backoff resets once a fresh
 * snapshot arrives after (re)connect.
 */
export function usePort(): UsePortResult {
	const [status, setStatus] = useState<PortStatus>("connecting");
	const [lastSnapshot, setLastSnapshot] = useState<Snapshot | null>(null);

	const portRef = useRef<Runtime.Port | null>(null);
	const attemptsRef = useRef(0);
	const reconnectTimerRef = useRef<number | null>(null);
	const disposedRef = useRef(false);
	const pendingRef = useRef(new Map<string, PendingRequest>());
	const listenersRef = useRef(new Set<PortEventListener>());

	const subscribe = useCallback((listener: PortEventListener) => {
		listenersRef.current.add(listener);
		return () => {
			listenersRef.current.delete(listener);
		};
	}, []);

	const rejectAllPending = useCallback((error: Error) => {
		for (const pending of pendingRef.current.values()) {
			window.clearTimeout(pending.timer);
			pending.reject(error);
		}
		pendingRef.current.clear();
	}, []);

	const sendRequest = useCallback(
		<T = unknown>(
			message: UiToSwMessage,
			timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS,
		): Promise<ResponseEnvelope<T>> => {
			const requestId = createId("req");
			const deferred = Promise.withResolvers<ResponseEnvelope>();
			const timer = window.setTimeout(() => {
				if (pendingRef.current.delete(requestId)) {
					deferred.reject(new Error(`Request ${message.type} (${requestId}) timed out after ${timeoutMs}ms`));
				}
			}, timeoutMs);
			pendingRef.current.set(requestId, {
				resolve: deferred.resolve,
				reject: deferred.reject,
				timer,
			});

			const port = portRef.current;
			if (!port) {
				window.clearTimeout(timer);
				pendingRef.current.delete(requestId);
				deferred.reject(new Error("Background connection is not ready"));
				return deferred.promise as Promise<ResponseEnvelope<T>>;
			}
			try {
				port.postMessage({ ...message, requestId });
			} catch (error) {
				window.clearTimeout(timer);
				pendingRef.current.delete(requestId);
				deferred.reject(error instanceof Error ? error : new Error(String(error)));
			}
			return deferred.promise as Promise<ResponseEnvelope<T>>;
		},
		[],
	);

	useEffect(() => {
		disposedRef.current = false;

		const clearReconnectTimer = () => {
			if (reconnectTimerRef.current !== null) {
				window.clearTimeout(reconnectTimerRef.current);
				reconnectTimerRef.current = null;
			}
		};

		const handleMessage = (raw: unknown) => {
			const message = raw as SwToUiMessage | undefined;
			if (!message || typeof message !== "object" || !("type" in message)) return;

			if (message.type === "snapshot") {
				attemptsRef.current = 0;
				setStatus("connected");
				setLastSnapshot(message);
				return;
			}

			if (message.type === "response") {
				const pending = pendingRef.current.get(message.requestId);
				if (pending) {
					clearTimeout(pending.timer);
					pendingRef.current.delete(message.requestId);
					pending.resolve(message);
				}
				return;
			}

			for (const listener of listenersRef.current) {
				try {
					listener(message);
				} catch (error) {
					console.error("[pi-sidepanel] event listener failed", error);
				}
			}
		};

		const scheduleReconnect = () => {
			if (disposedRef.current) return;
			clearReconnectTimer();
			const attempt = attemptsRef.current;
			const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
			attemptsRef.current = attempt + 1;
			setStatus("reconnecting");
			reconnectTimerRef.current = window.setTimeout(() => {
				reconnectTimerRef.current = null;
				connect();
			}, delay);
		};

		const handleDisconnect = () => {
			const port = portRef.current;
			if (port) {
				port.onMessage.removeListener(handleMessage);
				port.onDisconnect.removeListener(handleDisconnect);
			}
			if (portRef.current === port) portRef.current = null;
			rejectAllPending(new Error("Background port disconnected"));
			scheduleReconnect();
		};

		const connect = () => {
			if (disposedRef.current) return;
			const attempt = attemptsRef.current;
			setStatus(attempt === 0 ? "connecting" : "reconnecting");
			try {
				const port = browser.runtime.connect({ name: PI_PORT });
				portRef.current = port;
				port.onMessage.addListener(handleMessage);
				port.onDisconnect.addListener(handleDisconnect);
				port.postMessage({ type: "hello" });
			} catch (error) {
				console.error("[pi-sidepanel] connect failed", error);
				portRef.current = null;
				scheduleReconnect();
			}
		};

		connect();

		return () => {
			disposedRef.current = true;
			clearReconnectTimer();
			rejectAllPending(new Error("Side panel unmounted"));
			const port = portRef.current;
			if (port) {
				port.onMessage.removeListener(handleMessage);
				port.onDisconnect.removeListener(handleDisconnect);
				try {
					port.disconnect();
				} catch {
					// already disconnected
				}
			}
			portRef.current = null;
		};
	}, [rejectAllPending]);

	return { portRef, status, lastSnapshot, sendRequest, subscribe };
}
