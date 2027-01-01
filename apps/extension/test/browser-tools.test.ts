import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/platform/extension-api", async () => {
	const { mockBrowser } = await import("./browser-mock");
	return { browser: mockBrowser };
});

import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";
import { createBrowserBackend } from "@/background/browser-backend";
import { CdpBrowserBackend } from "@/background/browser-backend/cdp-backend";
import { DomBrowserBackend } from "@/background/browser-backend/dom-backend";
import { createBrowserTools } from "@/background/tools/browser-tools";
import { installCdpDebugger, mockBrowser } from "./browser-mock";

async function runTool(tool: AgentTool, args: Record<string, unknown>): Promise<AgentToolResult> {
	return tool.execute("tool-call-1", args as never, undefined, undefined);
}

function toolByName(name: string): AgentTool {
	const tools = createBrowserTools({ conversationId: "conv_1", mentionedTabs: [], backend: new CdpBrowserBackend() });
	const tool = tools.find((candidate) => candidate.name === name);
	if (!tool) throw new Error(`missing tool ${name}`);
	return tool;
}

describe("CDP browser backend + tools", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("clicks the box-model center via Input.dispatchMouseEvent and always detaches", async () => {
		const cdp = installCdpDebugger({
			sendCommand: vi.fn(async (_target: unknown, method: string) => {
				if (method === "Accessibility.getFullAXTree") {
					return {
						nodes: [
							{ nodeId: "1", backendDOMNodeId: 10, role: { value: "button" }, name: { value: "Submit" } },
							{ nodeId: "2", backendDOMNodeId: 11, role: { value: "link" }, name: { value: "Cancel" } },
						],
					};
				}
				if (method === "DOM.getBoxModel") {
					return { model: { content: [10, 10, 20, 10, 20, 20, 10, 20], width: 10, height: 10 } };
				}
				return {};
			}),
		});

		const backend = new CdpBrowserBackend();
		const tools = createBrowserTools({ conversationId: "conv_1", mentionedTabs: [], backend });
		const snapshot = tools.find((t) => t.name === "snapshot")!;
		const snapResult = await runTool(snapshot, { tabId: 42 });
		const snapText = snapResult.content.map((block) => ("text" in block ? block.text : "")).join("\n");
		const refMatch = /\[(r\d+)\] button "Submit"/.exec(snapText);
		expect(refMatch).not.toBeNull();
		const ref = refMatch![1]!;

		const click = tools.find((t) => t.name === "click")!;
		const clickResult = await runTool(click, { ref, tabId: 42 });
		expect(clickResult.details).toMatchObject({ backend: "cdp", ref });
		expect(cdp.attach).toHaveBeenCalledWith({ tabId: 42 }, "1.3");
		expect(cdp.sendCommand).toHaveBeenCalledWith(
			{ tabId: 42 },
			"Input.dispatchMouseEvent",
			expect.objectContaining({ type: "mousePressed", x: 15, y: 15, button: "left" }),
		);
		expect(cdp.sendCommand).toHaveBeenCalledWith(
			{ tabId: 42 },
			"Input.dispatchMouseEvent",
			expect.objectContaining({ type: "mouseReleased", x: 15, y: 15 }),
		);
		expect(cdp.detach).toHaveBeenCalledWith({ tabId: 42 });
	});

	it("read_page uses Runtime.evaluate and bounds the returned text", async () => {
		const longText = "a".repeat(60_000);
		const cdp = installCdpDebugger({
			sendCommand: vi.fn(async (_target: unknown, method: string, params?: Record<string, unknown>) => {
				if (
					method === "Runtime.evaluate" &&
					typeof params?.expression === "string" &&
					params.expression.includes("innerText")
				) {
					return { result: { value: { title: "Example", url: "https://example.com", text: longText } } };
				}
				return {};
			}),
		});
		const readPage = toolByName("read_page");
		const result = await runTool(readPage, { tabId: 7, maxChars: 20_000 });
		const text = result.content.map((block) => ("text" in block ? block.text : "")).join("\n");
		expect(text).toContain("URL: https://example.com");
		expect(text).toContain("Title: Example");
		expect(text.length).toBeLessThan(21_000);
		expect(cdp.sendCommand).toHaveBeenCalledWith(
			{ tabId: 7 },
			"Runtime.evaluate",
			expect.objectContaining({ returnByValue: true }),
		);
	});

	it("rejects an unknown or expired ref", async () => {
		installCdpDebugger();
		const click = toolByName("click");
		await expect(runTool(click, { ref: "r-does-not-exist", tabId: 7 })).rejects.toThrow(
			"未知或已过期的 ref，请先重新 snapshot",
		);
	});
});

describe("DOM fallback backend + tools", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockBrowser.debugger = undefined;
	});

	it("createBrowserBackend selects DomBrowserBackend without debugger surface", () => {
		expect(createBrowserBackend()).toBeInstanceOf(DomBrowserBackend);
		expect(createBrowserBackend().kind).toBe("dom");
	});

	it("snapshot/click/fill go through scripting.executeScript with data-pi-ref refs", async () => {
		const executeScript = mockBrowser.scripting.executeScript as ReturnType<typeof vi.fn>;
		executeScript.mockImplementation(
			async (details: { target: { tabId: number }; func: (...args: unknown[]) => unknown; args?: unknown[] }) => {
				const fnName = details.func.name;
				if (fnName === "pageSnapshot") return [{ result: '- [d1] button "Go"' }];
				if (fnName === "pageClick") return [{ result: "clicked d1" }];
				if (fnName === "pageFill") return [{ result: "filled d1" }];
				return [{ result: null }];
			},
		);

		const backend = new DomBrowserBackend();
		const tools = createBrowserTools({ conversationId: "conv_2", mentionedTabs: [], backend });

		const snapshot = tools.find((t) => t.name === "snapshot")!;
		const snap = await runTool(snapshot, { tabId: 3 });
		expect(snap.content[0]).toMatchObject({ type: "text", text: '- [d1] button "Go"' });
		expect(executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 3 }, world: "ISOLATED" }));

		const click = tools.find((t) => t.name === "click")!;
		const clickResult = await runTool(click, { ref: "d1", tabId: 3 });
		expect(clickResult.details).toMatchObject({ backend: "dom", ref: "d1" });
		const clickCall = executeScript.mock.calls.find(([details]) => details.func.name === "pageClick");
		expect(clickCall?.[0].args).toEqual(["d1"]);

		const fill = tools.find((t) => t.name === "fill")!;
		const fillResult = await runTool(fill, { ref: "d1", value: "hello", tabId: 3 });
		expect(fillResult.content[0]).toMatchObject({ type: "text", text: "filled d1" });
		const fillCall = executeScript.mock.calls.find(([details]) => details.func.name === "pageFill");
		expect(fillCall?.[0].args).toEqual(["d1", "hello"]);
	});

	it("screenshot uses captureVisibleTab, strips the data URL prefix and reports clipped:false", async () => {
		(mockBrowser.tabs.get as ReturnType<typeof vi.fn>).mockResolvedValue({
			id: 5,
			windowId: 2,
			url: "https://example.com",
		});
		(mockBrowser.tabs.captureVisibleTab as ReturnType<typeof vi.fn>).mockResolvedValue(
			"data:image/png;base64,QUJDREVGRw==",
		);
		const backend = new DomBrowserBackend();
		const result = await backend.screenshot(5);
		expect(result.imageBase64).toBe("QUJDREVGRw==");
		expect(result.details).toMatchObject({ backend: "dom", clipped: false });
		expect(mockBrowser.tabs.captureVisibleTab).toHaveBeenCalledWith(2, { format: "png" });

		const tools = createBrowserTools({ conversationId: "conv_3", mentionedTabs: [], backend });
		const screenshot = tools.find((t) => t.name === "screenshot")!;
		const toolResult = await runTool(screenshot, { tabId: 5 });
		const image = toolResult.content.find((block) => "type" in block && block.type === "image");
		expect(image).toMatchObject({ type: "image", mimeType: "image/png", data: "QUJDREVGRw==" });
	});
});

describe("backend factory selection with CDP present", () => {
	it("prefers CdpBrowserBackend when debugger methods exist", async () => {
		vi.resetModules();
		installCdpDebugger();
		const index = await import("@/background/browser-backend");
		expect(index.createBrowserBackend().kind).toBe("cdp");
	});
});
