import type { Tabs } from "webextension-polyfill";
import { delay, withTimeout } from "@/background/async-util";
import { type CdpCommand, withDebugger } from "@/background/browser-backend/cdp-debugger-session";
import { refRegistry } from "@/background/browser-backend/ref-registry";
import { browser } from "@/platform/extension-api";
import type { BackendResult, BrowserBackend, NavigateArgs, ScrollArgs, WaitArgs } from "./types";

const SNAPSHOT_ROLES: Record<string, boolean> = {
	button: true,
	link: true,
	textField: true,
	searchBox: true,
	checkBox: true,
	radio: true,
	comboBox: true,
	listBox: true,
	option: true,
	switch: true,
	slider: true,
	tab: true,
	menuitem: true,
	menuitemcheckbox: true,
	menuitemradio: true,
};

const KEY_DEFS: Record<string, { code: string; key: string; vkc: number }> = {
	Enter: { code: "Enter", key: "Enter", vkc: 13 },
	Tab: { code: "Tab", key: "Tab", vkc: 9 },
	Escape: { code: "Escape", key: "Escape", vkc: 27 },
	Backspace: { code: "Backspace", key: "Backspace", vkc: 8 },
	Delete: { code: "Delete", key: "Delete", vkc: 46 },
	Space: { code: "Space", key: " ", vkc: 32 },
	ArrowUp: { code: "ArrowUp", key: "ArrowUp", vkc: 38 },
	ArrowDown: { code: "ArrowDown", key: "ArrowDown", vkc: 40 },
	ArrowLeft: { code: "ArrowLeft", key: "ArrowLeft", vkc: 37 },
	ArrowRight: { code: "ArrowRight", key: "ArrowRight", vkc: 39 },
	PageUp: { code: "PageUp", key: "PageUp", vkc: 33 },
	PageDown: { code: "PageDown", key: "PageDown", vkc: 34 },
	Home: { code: "Home", key: "Home", vkc: 36 },
	End: { code: "End", key: "End", vkc: 35 },
};

interface AxNode {
	nodeId: string;
	backendDOMNodeId?: number;
	role?: { value: string };
	name?: { value: string };
	ignored?: boolean;
}

function centerOfBoxModel(model: { content?: number[] }): { x: number; y: number } {
	const quad = model.content;
	if (!quad || quad.length < 8) throw new Error("元素没有可见的布局盒子，可能已隐藏");
	const xs = [quad[0]!, quad[2]!, quad[4]!, quad[6]!];
	const ys = [quad[1]!, quad[3]!, quad[5]!, quad[7]!];
	return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

async function centerForRef(cmd: CdpCommand, tabId: number, ref: string) {
	const entry = refRegistry.get(ref, tabId);
	if (entry.backendNodeId === undefined) throw new Error(`ref ${ref} 缺少 DOM 节点，请重新 snapshot`);
	const model = await cmd<{ model: { content: number[] } }>("DOM.getBoxModel", {
		backendNodeId: entry.backendNodeId,
	});
	return { ...centerOfBoxModel(model.model), backendNodeId: entry.backendNodeId };
}

/** Resolves a ref to a Runtime objectId and calls a function on the element. */
async function callOnRef<T>(
	cmd: CdpCommand,
	tabId: number,
	ref: string,
	functionDeclaration: string,
	args: unknown[] = [],
): Promise<T> {
	const entry = refRegistry.get(ref, tabId);
	if (entry.backendNodeId === undefined) throw new Error(`ref ${ref} 缺少 DOM 节点，请重新 snapshot`);
	const resolved = await cmd<{ object: { objectId: string } }>("DOM.resolveNode", {
		backendNodeId: entry.backendNodeId,
	});
	const result = await cmd<{
		result: { value?: T };
		exceptionDetails?: { text?: string; exception?: { description?: string } };
	}>("Runtime.callFunctionOn", {
		objectId: resolved.object.objectId,
		functionDeclaration,
		arguments: args.map((value) => ({ value })),
		returnByValue: true,
		awaitPromise: true,
	});
	if (result.exceptionDetails) {
		throw new Error(
			result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? "页面脚本执行失败",
		);
	}
	return result.result.value as T;
}

export class CdpBrowserBackend implements BrowserBackend {
	readonly kind = "cdp" as const;

	async listTabs(query?: { query?: string }): Promise<BackendResult> {
		const tabs = await browser.tabs.query({});
		let rows = tabs.map((tab) => ({
			id: tab.id,
			title: tab.title ?? "",
			url: tab.url ?? "",
			active: tab.active,
			windowId: tab.windowId,
		}));
		const q = query?.query?.trim().toLowerCase();
		if (q) {
			rows = rows.filter((tab) => tab.title.toLowerCase().includes(q) || tab.url.toLowerCase().includes(q));
		}
		return { json: rows, text: JSON.stringify(rows, null, 2), details: { backend: "cdp", count: rows.length } };
	}

	async activateTab(tabId: number): Promise<BackendResult> {
		const tab = await browser.tabs.update(tabId, { active: true });
		if (tab.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true }).catch(() => {});
		const row = { id: tab.id, title: tab.title, url: tab.url, active: tab.active, windowId: tab.windowId };
		return { json: row, text: JSON.stringify(row, null, 2), details: { backend: "cdp" } };
	}

	async navigate(args: NavigateArgs): Promise<BackendResult> {
		let tabId: number;
		if (args.newTab) {
			const created = await browser.tabs.create({ url: args.url, active: true });
			if (created.id === undefined) throw new Error("创建标签页失败");
			tabId = created.id;
		} else {
			const activeId =
				args.tabId ?? (await browser.tabs.query({ active: true, currentWindow: true }).then((tabs) => tabs[0]?.id));
			if (activeId === undefined) throw new Error("没有可用标签页");
			tabId = activeId;
			await browser.tabs.update(tabId, { url: args.url });
		}
		const navigation = Promise.withResolvers<void>();
		const listener = (updatedId: number, info: Tabs.OnUpdatedChangeInfoType) => {
			if (updatedId === tabId && info.status === "complete") {
				browser.tabs.onUpdated.removeListener(listener);
				navigation.resolve();
			}
		};
		browser.tabs.onUpdated.addListener(listener);
		try {
			await withTimeout(navigation.promise, 30_000, "导航超时（30s），页面可能仍在加载");
		} finally {
			browser.tabs.onUpdated.removeListener(listener);
		}
		refRegistry.clearTab(tabId);
		const tab = await browser.tabs.get(tabId);
		const row = { tabId, url: tab.url ?? args.url, title: tab.title ?? "" };
		return { json: row, text: JSON.stringify(row), details: { backend: "cdp" } };
	}

	async readPage(tabId: number, maxChars: number): Promise<BackendResult> {
		const value = await withDebugger(tabId, async (cmd) => {
			const result = await cmd<{ result: { value: { title: string; url: string; text: string } } }>(
				"Runtime.evaluate",
				{
					expression:
						"(() => ({ title: document.title, url: location.href, text: document.body ? document.body.innerText : '' }))()",
					returnByValue: true,
				},
			);
			return result.result.value;
		});
		const text = `URL: ${value.url}\nTitle: ${value.title}\n\n${value.text.slice(0, maxChars)}`;
		return { text, json: value, details: { backend: "cdp", url: value.url, title: value.title } };
	}

	async snapshot(tabId: number, maxChars: number): Promise<BackendResult> {
		const lines = await withDebugger(tabId, async (cmd) => {
			const tree = await cmd<{ nodes: AxNode[] }>("Accessibility.getFullAXTree", {});
			const out: string[] = [];
			for (const node of tree.nodes) {
				if (node.ignored || node.backendDOMNodeId === undefined) continue;
				const role = node.role?.value ?? "";
				const name = (node.name?.value ?? "").replace(/\s+/g, " ").trim();
				if (!SNAPSHOT_ROLES[role]) continue;
				if (!name && !["textField", "searchBox", "checkBox", "radio", "switch"].includes(role)) continue;
				const ref = refRegistry.assign(tabId, { backendNodeId: node.backendDOMNodeId, role, name });
				out.push(`- [${ref}] ${role}${name ? ` "${name.slice(0, 120)}"` : ""}`);
			}
			return out;
		});
		const text = lines.join("\n").slice(0, maxChars);
		return { text, details: { backend: "cdp", refs: lines.length } };
	}

	async findText(tabId: number, query: string, maxMatches: number): Promise<BackendResult> {
		const matches = await withDebugger(tabId, (cmd) => callOnRefFallbackEvaluate(cmd, query, maxMatches));
		return {
			json: matches,
			text: JSON.stringify(matches, null, 2),
			details: { backend: "cdp", count: matches.length },
		};
	}

	async clickRef(tabId: number, ref: string): Promise<BackendResult> {
		await withDebugger(tabId, async (cmd) => {
			try {
				const { x, y } = await centerForRef(cmd, tabId, ref);
				await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
				await cmd("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
				await cmd("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
			} catch {
				// Coordinate click can fail for detached/occluded nodes; DOM click is the fallback.
				await callOnRef(cmd, tabId, ref, "function() { this.scrollIntoView({block:'center'}); this.click(); }");
			}
		});
		return {
			text: `clicked ${ref}. 请重新 snapshot 验证结果，不要重复提交。`,
			details: { backend: "cdp", ref },
		};
	}

	async fillRef(tabId: number, ref: string, value: string): Promise<BackendResult> {
		await withDebugger(tabId, (cmd) =>
			callOnRef(
				cmd,
				tabId,
				ref,
				`function(value) {
					this.focus();
					if (this.isContentEditable) {
						this.textContent = value;
						this.dispatchEvent(new InputEvent('input', { bubbles: true }));
						return;
					}
					const proto = this.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
					const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
					if (setter) setter.call(this, value); else this.value = value;
					this.dispatchEvent(new Event('input', { bubbles: true }));
					this.dispatchEvent(new Event('change', { bubbles: true }));
				}`,
				[value],
			),
		);
		return { text: `filled ${ref}`, details: { backend: "cdp", ref } };
	}

	async pressKey(tabId: number, key: string): Promise<BackendResult> {
		await withDebugger(tabId, async (cmd) => {
			const def = KEY_DEFS[key];
			if (def) {
				await cmd("Input.dispatchKeyEvent", {
					type: "keyDown",
					key: def.key,
					code: def.code,
					windowsVirtualKeyCode: def.vkc,
					nativeVirtualKeyCode: def.vkc,
				});
				await cmd("Input.dispatchKeyEvent", {
					type: "keyUp",
					key: def.key,
					code: def.code,
					windowsVirtualKeyCode: def.vkc,
					nativeVirtualKeyCode: def.vkc,
				});
			} else if (key.length === 1) {
				await cmd("Input.dispatchKeyEvent", { type: "keyDown", key, text: key });
				await cmd("Input.dispatchKeyEvent", { type: "char", key, text: key });
				await cmd("Input.dispatchKeyEvent", { type: "keyUp", key });
			} else {
				throw new Error(`不支持的按键: ${key}`);
			}
		});
		return { text: `pressed ${key}`, details: { backend: "cdp", key } };
	}

	async scroll(tabId: number, args: ScrollArgs): Promise<BackendResult> {
		const scrollY = await withDebugger(tabId, async (cmd) => {
			if (args.ref) {
				await callOnRef(
					cmd,
					tabId,
					args.ref,
					"function() { this.scrollIntoView({ block: 'center', behavior: 'instant' }); }",
				);
			}
			const amount = args.amount ?? 600;
			const delta =
				args.direction === "up"
					? -amount
					: args.direction === "top"
						? -1e7
						: args.direction === "bottom"
							? 1e7
							: amount;
			const result = await cmd<{ result: { value: number } }>("Runtime.evaluate", {
				expression: `window.scrollBy(0, ${delta}); window.scrollY`,
				returnByValue: true,
			});
			return result.result.value;
		});
		return { text: `scrollY=${scrollY}`, json: { scrollY }, details: { backend: "cdp", scrollY } };
	}

	async hoverRef(tabId: number, ref: string): Promise<BackendResult> {
		await withDebugger(tabId, async (cmd) => {
			const { x, y } = await centerForRef(cmd, tabId, ref);
			await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
		});
		return { text: `hovered ${ref}`, details: { backend: "cdp", ref } };
	}

	async selectOption(tabId: number, ref: string, values: string[]): Promise<BackendResult> {
		const selected = await withDebugger(tabId, (cmd) =>
			callOnRef<string[]>(
				cmd,
				tabId,
				ref,
				`function(values) {
					const options = Array.from(this.options || []);
					const wanted = new Set(values);
					let matched = 0;
					for (const option of options) {
						const hit = wanted.has(option.value) || wanted.has(option.textContent?.trim() ?? '');
						option.selected = hit;
						if (hit) matched += 1;
					}
					if (matched === 0) {
						throw new Error('No option matched. Available: ' + options.map(o => o.textContent?.trim()).join(' | '));
					}
					this.dispatchEvent(new Event('input', { bubbles: true }));
					this.dispatchEvent(new Event('change', { bubbles: true }));
					return Array.from(this.selectedOptions || []).map(o => o.value);
				}`,
				[values],
			),
		);
		return { text: `selected ${JSON.stringify(selected)}`, json: { selected }, details: { backend: "cdp", ref } };
	}

	async screenshot(tabId: number, ref?: string): Promise<BackendResult> {
		const data = await withDebugger(tabId, async (cmd) => {
			const params: Record<string, unknown> = { format: "png" };
			if (ref) {
				const { x, y } = await centerForRef(cmd, tabId, ref);
				const model = await cmd<{ model: { width: number; height: number } }>("DOM.getBoxModel", {
					backendNodeId: refRegistry.get(ref, tabId).backendNodeId,
				});
				params.clip = {
					x: x - model.model.width / 2,
					y: y - model.model.height / 2,
					width: model.model.width,
					height: model.model.height,
					scale: 1,
				};
			}
			const shot = await cmd<{ data: string }>("Page.captureScreenshot", params);
			return shot.data;
		});
		return { imageBase64: data, details: { backend: "cdp", clipped: Boolean(ref) } };
	}

	async evaluate(tabId: number, expression: string): Promise<BackendResult> {
		const value = await withDebugger(tabId, async (cmd) => {
			const result = await cmd<{
				result: { value?: unknown };
				exceptionDetails?: { text?: string; exception?: { description?: string } };
			}>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
			if (result.exceptionDetails) {
				throw new Error(
					result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? "evaluate failed",
				);
			}
			return result.result.value;
		});
		const serialized = JSON.stringify(value ?? null, null, 2);
		return { text: serialized, json: value, details: { backend: "cdp" } };
	}

	async wait(tabId: number, args: WaitArgs): Promise<BackendResult> {
		const ms = Math.min(10_000, Math.max(0, args.ms ?? 1000));
		if (!args.selector) {
			await delay(ms);
			return { text: `waited ${ms}ms`, details: { backend: "cdp", ms } };
		}
		const deadline = Date.now() + Math.max(ms, 10_000);
		for (;;) {
			const found = await withDebugger(tabId, async (cmd) => {
				const result = await cmd<{ result: { value: boolean } }>("Runtime.evaluate", {
					expression: `!!document.querySelector(${JSON.stringify(args.selector)})`,
					returnByValue: true,
				});
				return result.result.value;
			});
			if (found)
				return { text: `selector found: ${args.selector}`, details: { backend: "cdp", selector: args.selector } };
			if (Date.now() >= deadline) throw new Error(`等待选择器超时: ${args.selector}`);
			await delay(200);
		}
	}

	async closeTab(tabId: number): Promise<BackendResult> {
		await browser.tabs.remove(tabId);
		refRegistry.clearTab(tabId);
		return { text: `closed tab ${tabId}`, details: { backend: "cdp", tabId } };
	}

	async clearTab(tabId: number): Promise<void> {
		refRegistry.clearTab(tabId);
	}
}

/** TreeWalker text search shared via Runtime.evaluate. */
async function callOnRefFallbackEvaluate(cmd: CdpCommand, query: string, maxMatches: number) {
	const result = await cmd<{ result: { value: Array<{ text: string; path: string }> } }>("Runtime.evaluate", {
		expression: `(() => {
			const q = ${JSON.stringify(query)}.toLowerCase();
			const max = ${maxMatches};
			const out = [];
			const describe = (node) => {
				let el = node.nodeType === 1 ? node : node.parentElement;
				const parts = [];
				while (el && el !== document.body && parts.length < 4) {
					let seg = el.tagName.toLowerCase();
					if (el.id) seg += '#' + el.id;
					else if (el.getAttribute && el.getAttribute('data-testid')) seg += '[data-testid=' + el.getAttribute('data-testid') + ']';
					parts.unshift(seg);
					el = el.parentElement;
				}
				return parts.join(' > ');
			};
			const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
			let node;
			while ((node = walker.nextNode()) && out.length < max) {
				const text = node.nodeValue.replace(/\\s+/g, ' ').trim();
				if (text && text.toLowerCase().includes(q)) out.push({ text: text.slice(0, 300), path: describe(node) });
			}
			return out;
		})()`,
		returnByValue: true,
	});
	return result.result.value;
}
