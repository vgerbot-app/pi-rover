import { delay } from "@/background/async-util";
import { browser } from "@/platform/extension-api";
import { activateTabById, listAllTabs, navigateToUrl } from "./tab-ops";
import type { BackendResult, BrowserBackend, NavigateArgs, ScrollArgs, WaitArgs } from "./types";

/** Injects a self-contained function into the tab and returns its single result. */
async function inject<A extends unknown[], R>(
	tabId: number,
	func: (...args: A) => R,
	args?: A,
	world: "ISOLATED" | "MAIN" = "ISOLATED",
): Promise<R> {
	const results = await browser.scripting.executeScript({
		target: { tabId },
		world,
		func: func as (...args: unknown[]) => unknown,
		args: (args ?? []) as unknown[],
	});
	return results[0]?.result as R;
}

// ---------------------------------------------------------------------------
// Self-contained injected page functions (no references to outer scope).
// ---------------------------------------------------------------------------

function pageSnapshot(maxChars: number): string {
	const SELECTOR = 'a[href],button,input,select,textarea,[role="button"],[tabindex]';
	let maxRef = 0;
	document.querySelectorAll("[data-pi-ref]").forEach((el) => {
		const n = Number.parseInt(el.getAttribute("data-pi-ref")?.slice(1) ?? "0", 10);
		if (Number.isFinite(n) && n > maxRef) maxRef = n;
	});
	const lines: string[] = [];
	for (const el of Array.from(document.querySelectorAll(SELECTOR))) {
		const htmlEl = el as HTMLElement;
		if (htmlEl.hasAttribute("disabled") || htmlEl.getAttribute("aria-hidden") === "true") continue;
		const rect = htmlEl.getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) continue;
		if (!htmlEl.getAttribute("data-pi-ref")) {
			maxRef += 1;
			htmlEl.setAttribute("data-pi-ref", `r${maxRef}`);
		}
		const ref = htmlEl.getAttribute("data-pi-ref")!;
		let role = htmlEl.tagName.toLowerCase();
		const explicit = htmlEl.getAttribute("role");
		if (explicit) role = explicit;
		else if (role === "a") role = "link";
		else if (role === "input") {
			const type = (htmlEl as HTMLInputElement).type;
			role = type === "checkbox" ? "checkBox" : type === "radio" ? "radio" : "textField";
		}
		const name = (
			htmlEl.getAttribute("aria-label") ||
			htmlEl.innerText ||
			(htmlEl as HTMLInputElement).value ||
			(htmlEl as HTMLInputElement).placeholder ||
			htmlEl.getAttribute("title") ||
			""
		)
			.replace(/\s+/g, " ")
			.trim()
			.slice(0, 120);
		lines.push(`- [${ref}] ${role}${name ? ` "${name}"` : ""}`);
		if (lines.join("\n").length > maxChars) break;
	}
	return lines.join("\n").slice(0, maxChars);
}

function pageRead() {
	return {
		title: document.title,
		url: location.href,
		text: document.body ? document.body.innerText : "",
	};
}

function pageFindText(query: string, maxMatches: number) {
	const q = query.toLowerCase();
	const out: Array<{ text: string; path: string }> = [];
	const describe = (node: Node): string => {
		let el: HTMLElement | null = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
		const parts: string[] = [];
		while (el && el !== document.body && parts.length < 4) {
			let seg = el.tagName.toLowerCase();
			if (el.id) seg += `#${el.id}`;
			else {
				const testid = el.getAttribute("data-testid");
				if (testid) seg += `[data-testid=${testid}]`;
			}
			parts.unshift(seg);
			el = el.parentElement;
		}
		return parts.join(" > ");
	};
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	let node: Node | null = walker.nextNode();
	while (node && out.length < maxMatches) {
		const text = (node.nodeValue ?? "").replace(/\s+/g, " ").trim();
		if (text.length > 0 && text.toLowerCase().includes(q)) {
			out.push({ text: text.slice(0, 300), path: describe(node) });
		}
		node = walker.nextNode();
	}
	return out;
}

function pageClick(ref: string): string {
	const el = document.querySelector(`[data-pi-ref="${ref}"]`) as HTMLElement | null;
	if (!el) throw new Error("未知或已过期的 ref，请先重新 snapshot");
	el.scrollIntoView({ block: "center" });
	const base = { bubbles: true, cancelable: true, view: window, button: 0 };
	el.dispatchEvent(new PointerEvent("pointerover", { ...base, pointerId: 1 }));
	el.dispatchEvent(new PointerEvent("pointerenter", { ...base, pointerId: 1 }));
	el.dispatchEvent(new PointerEvent("pointerdown", { ...base, pointerId: 1 }));
	el.dispatchEvent(new MouseEvent("mousedown", base));
	el.dispatchEvent(new PointerEvent("pointerup", { ...base, pointerId: 1 }));
	el.dispatchEvent(new MouseEvent("mouseup", base));
	el.dispatchEvent(new MouseEvent("click", base));
	return `clicked ${ref}`;
}

function pageFill(ref: string, value: string): string {
	const el = document.querySelector(`[data-pi-ref="${ref}"]`) as HTMLElement | null;
	if (!el) throw new Error("未知或已过期的 ref，请先重新 snapshot");
	(el as HTMLInputElement).focus?.();
	if (el.isContentEditable) {
		el.textContent = value;
		el.dispatchEvent(new InputEvent("input", { bubbles: true }));
		return `filled ${ref}`;
	}
	const input = el as HTMLInputElement;
	const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
	if (setter) setter.call(input, value);
	else input.value = value;
	el.dispatchEvent(new Event("input", { bubbles: true }));
	el.dispatchEvent(new Event("change", { bubbles: true }));
	return `filled ${ref}`;
}

function pagePressKey(key: string): string {
	const target = document.activeElement ?? document.body;
	const init: KeyboardEventInit = { key, code: key, bubbles: true, cancelable: true };
	target.dispatchEvent(new KeyboardEvent("keydown", init));
	if (key.length === 1) target.dispatchEvent(new KeyboardEvent("keypress", init));
	target.dispatchEvent(new KeyboardEvent("keyup", init));
	return `pressed ${key}`;
}

function pageScroll(args: { direction?: string; amount?: number; ref?: string }): number {
	if (args.ref) {
		const el = document.querySelector(`[data-pi-ref="${args.ref}"]`) as HTMLElement | null;
		el?.scrollIntoView({ block: "center" });
	}
	const amount = args.amount ?? 600;
	const delta =
		args.direction === "up"
			? -amount
			: args.direction === "top"
				? -10_000_000
				: args.direction === "bottom"
					? 10_000_000
					: amount;
	window.scrollBy(0, delta);
	return window.scrollY;
}

function pageHover(ref: string): string {
	const el = document.querySelector(`[data-pi-ref="${ref}"]`) as HTMLElement | null;
	if (!el) throw new Error("未知或已过期的 ref，请先重新 snapshot");
	const rect = el.getBoundingClientRect();
	const x = rect.left + rect.width / 2;
	const y = rect.top + rect.height / 2;
	const base = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y };
	el.dispatchEvent(new PointerEvent("pointerover", { ...base, pointerId: 1 }));
	el.dispatchEvent(new MouseEvent("mouseover", base));
	el.dispatchEvent(new MouseEvent("mousemove", base));
	return `hovered ${ref}`;
}

function pageSelect(ref: string, values: string[]): string[] {
	const el = document.querySelector(`[data-pi-ref="${ref}"]`) as HTMLSelectElement | null;
	if (!el) throw new Error("未知或已过期的 ref，请先重新 snapshot");
	const wanted = new Set(values);
	let matched = 0;
	for (const option of Array.from(el.options)) {
		const hit = wanted.has(option.value) || wanted.has(option.textContent?.trim() ?? "");
		option.selected = hit;
		if (hit) matched += 1;
	}
	if (matched === 0) {
		throw new Error(
			`No option matched. Available: ${Array.from(el.options)
				.map((o) => o.textContent?.trim())
				.join(" | ")}`,
		);
	}
	el.dispatchEvent(new Event("input", { bubbles: true }));
	el.dispatchEvent(new Event("change", { bubbles: true }));
	return Array.from(el.selectedOptions).map((o) => o.value);
}

function pageWaitSelector(selector: string): boolean {
	return Boolean(document.querySelector(selector));
}

// ---------------------------------------------------------------------------
// DOM backend
// ---------------------------------------------------------------------------

export class DomBrowserBackend implements BrowserBackend {
	readonly kind = "dom" as const;

	listTabs(query?: { query?: string }): Promise<BackendResult> {
		return listAllTabs(query?.query);
	}

	activateTab(tabId: number): Promise<BackendResult> {
		return activateTabById(tabId);
	}

	async navigate(args: NavigateArgs): Promise<BackendResult> {
		const row = await navigateToUrl(args);
		return { json: row, text: JSON.stringify(row), details: { backend: "dom" } };
	}

	async readPage(tabId: number, maxChars: number): Promise<BackendResult> {
		const value = await inject(tabId, pageRead);
		const text = `URL: ${value.url}\nTitle: ${value.title}\n\n${value.text.slice(0, maxChars)}`;
		return { text, json: value, details: { backend: "dom", url: value.url, title: value.title } };
	}

	async snapshot(tabId: number, maxChars: number): Promise<BackendResult> {
		const text = await inject(tabId, pageSnapshot, [maxChars]);
		return { text, details: { backend: "dom" } };
	}

	async findText(tabId: number, query: string, maxMatches: number): Promise<BackendResult> {
		const matches = await inject(tabId, pageFindText, [query, maxMatches]);
		return {
			json: matches,
			text: JSON.stringify(matches, null, 2),
			details: { backend: "dom", count: matches.length },
		};
	}

	async clickRef(tabId: number, ref: string): Promise<BackendResult> {
		const text = await inject(tabId, pageClick, [ref]);
		return { text: `${text}。请重新 snapshot 验证结果，不要重复提交。`, details: { backend: "dom", ref } };
	}

	fillRef(tabId: number, ref: string, value: string): Promise<BackendResult> {
		return inject(tabId, pageFill, [ref, value]).then((text) => ({
			text,
			details: { backend: "dom", ref },
		}));
	}

	pressKey(tabId: number, key: string): Promise<BackendResult> {
		return inject(tabId, pagePressKey, [key]).then((text) => ({ text, details: { backend: "dom", key } }));
	}

	async scroll(tabId: number, args: ScrollArgs): Promise<BackendResult> {
		const scrollY = await inject(tabId, pageScroll, [args]);
		return { text: `scrollY=${scrollY}`, json: { scrollY }, details: { backend: "dom", scrollY } };
	}

	hoverRef(tabId: number, ref: string): Promise<BackendResult> {
		return inject(tabId, pageHover, [ref]).then((text) => ({ text, details: { backend: "dom", ref } }));
	}

	async selectOption(tabId: number, ref: string, values: string[]): Promise<BackendResult> {
		const selected = await inject(tabId, pageSelect, [ref, values]);
		return { text: `selected ${JSON.stringify(selected)}`, json: { selected }, details: { backend: "dom", ref } };
	}

	async screenshot(tabId: number): Promise<BackendResult> {
		const tab = await browser.tabs.get(tabId);
		const dataUrl = await browser.tabs.captureVisibleTab(tab.windowId, { format: "png" });
		const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
		return { imageBase64: base64, details: { backend: "dom", clipped: false } };
	}

	async evaluate(tabId: number, expression: string): Promise<BackendResult> {
		let value: unknown;
		try {
			// biome-ignore lint/security/noGlobalEval: the evaluate tool intentionally runs the page expression in the MAIN world
			// biome-ignore lint/complexity/noCommaOperator: the comma expression performs the required indirect eval
			value = await inject(tabId, (expr: string) => (0, eval)(expr) as unknown, [expression], "MAIN");
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (/EvalError|Content Security Policy|unsafe-eval/i.test(message)) {
				throw new Error("Firefox DOM 后端的 evaluate 被页面 CSP 阻止；请使用 Chrome/Edge CDP");
			}
			throw error;
		}
		const serialized = JSON.stringify(value ?? null, null, 2);
		return { text: serialized, json: value, details: { backend: "dom" } };
	}

	async wait(tabId: number, args: WaitArgs): Promise<BackendResult> {
		const ms = Math.min(10_000, Math.max(0, args.ms ?? 1000));
		if (!args.selector) {
			await delay(ms);
			return { text: `waited ${ms}ms`, details: { backend: "dom", ms } };
		}
		const deadline = Date.now() + Math.max(ms, 10_000);
		for (;;) {
			const found = await inject(tabId, pageWaitSelector, [args.selector]);
			if (found)
				return { text: `selector found: ${args.selector}`, details: { backend: "dom", selector: args.selector } };
			if (Date.now() >= deadline) throw new Error(`等待选择器超时: ${args.selector}`);
			await delay(200);
		}
	}

	async closeTab(tabId: number): Promise<BackendResult> {
		await browser.tabs.remove(tabId);
		return { text: `closed tab ${tabId}`, details: { backend: "dom", tabId } };
	}

	async clearTab(): Promise<void> {
		// DOM refs live on the page as data-pi-ref attributes and disappear on navigation.
	}
}
