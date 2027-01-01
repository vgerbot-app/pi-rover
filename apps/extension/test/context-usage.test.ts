import { describe, expect, it, vi } from "vitest";

vi.mock("@/platform/extension-api", async () => {
	const { mockBrowser } = await import("./browser-mock");
	return { browser: mockBrowser };
});

import type { ConversationRecord, PublicModelProfile } from "@/shared/types";
import { getContextUsage } from "@/sidepanel/components/context-usage-ring";

const profile = {
	id: "mp_1",
	contextWindow: 1000,
} as unknown as PublicModelProfile;

function conversation(messages: unknown[]): ConversationRecord {
	return { id: "conv_1", modelProfileId: "mp_1", messages } as unknown as ConversationRecord;
}

describe("getContextUsage", () => {
	it("returns null without a matching profile", () => {
		expect(getContextUsage(conversation([]), [], null)).toBeNull();
		expect(getContextUsage(null, [profile], null)?.contextWindow).toBe(1000);
	});

	it("prefers provider usage from the latest assistant message", () => {
		const record = conversation([
			{ role: "user", content: "hello" },
			{
				role: "assistant",
				content: [{ type: "text", text: "hi" }],
				usage: { input: 400, output: 20, cacheRead: 30, cacheWrite: 10, totalTokens: 460 },
			},
		]);
		const usage = getContextUsage(record, [profile], "mp_1");
		expect(usage?.estimated).toBe(false);
		expect(usage?.usedTokens).toBe(460);
		expect(usage?.percent).toBe(46);
	});

	it("falls back to a local estimate when usage is zero", () => {
		const record = conversation([
			{ role: "user", content: "你好世界" }, // 4 CJK ≈ 4 tokens
			{ role: "user", content: "abcd".repeat(40) }, // 160 chars ≈ 40 tokens
			{
				role: "assistant",
				content: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
			},
		]);
		const usage = getContextUsage(record, [profile], "mp_1");
		expect(usage?.estimated).toBe(true);
		// 4 CJK + ceil(160/4)=40 + one image ≈1000 → clamped to the 1000-token window.
		expect(usage?.usedTokens).toBe(1044);
		expect(usage?.percent).toBe(100);
	});

	it("ignores base64 payload text inside data URLs", () => {
		const huge = `data:image/png;base64,${"A".repeat(50_000)}`;
		const record = conversation([{ role: "user", content: huge }]);
		const usage = getContextUsage(record, [profile], "mp_1");
		expect(usage?.usedTokens).toBeLessThan(100);
	});

	it("clamps percentages to 100", () => {
		const smallWindow = { id: "mp_2", contextWindow: 10 } as unknown as PublicModelProfile;
		const record = conversation([{ role: "user", content: "x".repeat(500) }]);
		expect(getContextUsage(record, [smallWindow], "mp_2")?.percent).toBe(100);
	});
});
