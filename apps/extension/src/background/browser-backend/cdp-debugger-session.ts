import { browser, type CdpDebuggerApi } from "@/platform/extension-api";

export type CdpCommand = <T = Record<string, unknown>>(method: string, params?: Record<string, unknown>) => Promise<T>;

function debuggerApi(): CdpDebuggerApi {
	if (!browser.debugger) throw new Error("当前浏览器不支持 browser.debugger（CDP）");
	return browser.debugger;
}

/**
 * Opens a short-lived CDP session for one tool call: attach, enable the
 * domains the backend needs, run `fn`, then always detach.
 * A DevTools window or another automation client holding the tab produces a
 * specific attach error that we turn into an actionable Chinese message.
 */
export async function withDebugger<T>(tabId: number, fn: (cmd: CdpCommand) => Promise<T>): Promise<T> {
	const api = debuggerApi();
	const target = { tabId };
	try {
		await api.attach(target, "1.3");
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (/Another debugger is already attached/i.test(message)) {
			throw new Error("标签页已被 DevTools 或其他调试客户端占用，请关闭 DevTools 后重试");
		}
		throw error;
	}
	const cmd: CdpCommand = (method, params = {}) => api.sendCommand(target, method, params);
	try {
		await cmd("DOM.enable");
		await cmd("Runtime.enable");
		await cmd("Page.enable");
		await cmd("Accessibility.enable");
		return await fn(cmd);
	} finally {
		await api.detach(target).catch(() => {});
	}
}
