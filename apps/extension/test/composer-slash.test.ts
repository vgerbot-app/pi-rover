// @vitest-environment jsdom
//
// Regression coverage for the slash-command palette in the Composer.
// The palette must close on Enter even when the chosen built-in command reports
// a handled failure (e.g. /retry with no active conversation).

import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n";
import { Composer } from "@/sidepanel/components/composer";

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
	url: "http://localhost/",
	pretendToBeVisual: true,
});

let root: Root | null = null;

afterEach(() => {
	act(() => root?.unmount());
	root = null;
});

function setupDom() {
	for (const key of [
		"window",
		"document",
		"HTMLElement",
		"Element",
		"Node",
		"Event",
		"KeyboardEvent",
		"MouseEvent",
		"getComputedStyle",
		"DOMRect",
		"SVGElement",
	] as const) {
		try {
			(globalThis as Record<string, unknown>)[key] = dom.window[key];
		} catch {
			// Read-only globals (e.g. navigator) keep the Node-provided value.
		}
	}
	globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
		setTimeout(() => cb(performance.now()), 0) as unknown as number) as typeof requestAnimationFrame;
	globalThis.cancelAnimationFrame = ((id: number) => clearTimeout(id)) as typeof cancelAnimationFrame;
	(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

	class ResizeObserverMock {
		observe(): void {}
		unobserve(): void {}
		disconnect(): void {}
	}
	(globalThis as Record<string, unknown>).ResizeObserver = ResizeObserverMock;
	(dom.window as unknown as Record<string, unknown>).ResizeObserver = ResizeObserverMock;
	Element.prototype.hasPointerCapture = () => false;
	Element.prototype.releasePointerCapture = () => {};
	Element.prototype.scrollIntoView = () => {};
}

vi.mock("@/platform/extension-api", () => ({
	browser: {
		tabs: { query: vi.fn(async () => []) },
		runtime: { openOptionsPage: vi.fn(async () => {}) },
		storage: {
			local: {
				get: vi.fn(async () => ({})),
				set: vi.fn(async () => {}),
			},
			onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
		},
	},
}));

async function renderComposer(
	overrides: { onRetry?: () => Promise<{ ok: boolean; errorCode?: string; error?: string }> } = {},
) {
	const onSend = vi.fn(async () => ({ ok: true as const }));
	const onRetry = overrides.onRetry ?? vi.fn(async () => ({ ok: true as const }));
	const onCreateConversation = vi.fn(async () => {});
	const onStop = vi.fn(() => {});

	setupDom();
	const renderedRoot = createRoot(document.getElementById("root")!);
	root = renderedRoot;
	// Initial render resolves i18n settings from the (mocked) extension storage in an effect.
	await act(async () => {
		renderedRoot.render(
			createElement(
				I18nProvider,
				null,
				createElement(Composer, {
					skills: [],
					profiles: [],
					selectedModelId: null,
					onSelectModel: vi.fn(),
					approvalMode: "approve_for_me" as const,
					onApprovalModeChange: vi.fn(),
					contextUsage: null,
					sendOnEnter: true,
					running: false,
					onSend,
					onRetry,
					onStop,
					onCreateConversation,
				}),
			),
		);
	});

	const textarea = document.querySelector("textarea")!;
	const type = async (value: string) => {
		const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!;
		await act(async () => {
			setter.call(textarea, value);
			textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
		});
	};
	const pressEnter = async () => {
		await act(async () => {
			textarea.dispatchEvent(
				new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
			);
		});
	};
	const pressArrowDown = async () => {
		await act(async () => {
			textarea.dispatchEvent(
				new dom.window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
			);
		});
	};
	const optionCount = () => document.querySelectorAll('[role="option"]').length;
	const textareaValue = () => (textarea as HTMLTextAreaElement).value;
	const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? null;
	const dismissHint = async () => {
		const closeButton = document.querySelector('[role="alert"] button')!;
		await act(async () => {
			closeButton.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
		});
	};

	return {
		type,
		pressEnter,
		pressArrowDown,
		optionCount,
		textareaValue,
		alertText,
		dismissHint,
		onRetry,
		onSend,
	};
}

describe("Composer slash menu", () => {
	it("closes and clears the token when Enter selects a succeeding command", async () => {
		const view = await renderComposer();
		await view.type("/");
		expect(view.optionCount()).toBeGreaterThan(0);

		await view.pressArrowDown(); // /new -> /retry; default onRetry succeeds
		await view.pressEnter();

		expect(view.optionCount()).toBe(0);
		expect(view.textareaValue()).toBe("");
		expect(view.onRetry).toHaveBeenCalledOnce();
	});

	it("closes and clears the token when Enter selects a command that fails with a handled error", async () => {
		// /retry with no active conversation returns a failure envelope and shows a hint.
		const onRetry = vi.fn(async () => ({
			ok: false as const,
			errorCode: "nothing_to_retry",
			error: "Nothing to retry",
		}));
		const view = await renderComposer({ onRetry });
		await view.type("/");
		await view.pressArrowDown(); // select /retry
		await view.pressEnter();

		expect(onRetry).toHaveBeenCalledOnce();
		// The slash token must not remain: otherwise parseSlashInput keeps the menu open.
		expect(view.textareaValue()).toBe("");
		expect(view.optionCount()).toBe(0);
		expect(view.alertText()).toContain("retry");

		// The error bar is dismissible via its close button.
		await view.dismissHint();
		expect(view.alertText()).toBeNull();
	});

	it("clears a stale error hint when a later built-in command (/new) runs", async () => {
		const onRetry = vi.fn(async () => ({
			ok: false as const,
			errorCode: "nothing_to_retry",
			error: "Nothing to retry",
		}));
		const view = await renderComposer({ onRetry });
		await view.type("/");
		await view.pressArrowDown(); // /retry
		await view.pressEnter();
		expect(view.alertText()).toContain("retry");

		await view.type("/");
		await view.pressEnter(); // first item is /new
		expect(view.alertText()).toBeNull();
	});

	it("closes when Enter selects /new even before the create promise resolves", async () => {
		const view = await renderComposer();
		await view.type("/");
		await view.pressEnter(); // first item is /new

		expect(view.textareaValue()).toBe("");
		expect(view.optionCount()).toBe(0);
	});
});
