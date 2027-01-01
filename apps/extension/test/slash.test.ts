import { describe, expect, it } from "vitest";
import { parseMentionedTabs, parseMentionToken, renderUserMessage } from "@/shared/mention";
import type { Skill } from "@/shared/types";
import {
	ACTION_TEMPLATES,
	BUILTIN_COMMANDS,
	extractRawArgs,
	filterSlashItems,
	parseSlashInput,
	renderSkillPrompt,
	resolveBuiltinCommand,
} from "@/skills/slash";

const skill: Skill = {
	id: "skill_1",
	name: "Greet",
	slash: "/greet",
	description: "Say hello",
	prompt: "Say hello to {{input}}",
	createdAt: 0,
	updatedAt: 0,
};

describe("parseSlashInput", () => {
	it("recognizes a leading slash token", () => {
		const token = parseSlashInput("/gre");
		expect(token).not.toBeNull();
		expect(token?.query).toBe("gre");
		expect(token?.tokenStart).toBe(0);
		expect(token?.tokenEnd).toBe(4);
	});

	it("allows leading whitespace", () => {
		const token = parseSlashInput("   /new");
		expect(token?.query).toBe("new");
		expect(token?.tokenStart).toBe(3);
	});

	it("rejects a slash after other text", () => {
		expect(parseSlashInput("hello /gre")).toBeNull();
	});

	it("rejects a token containing whitespace", () => {
		expect(parseSlashInput("/greet Pi")).toBeNull();
	});

	it("respects the cursor position", () => {
		const token = parseSlashInput("/greet extra", 6);
		expect(token?.query).toBe("greet");
		expect(token?.tokenEnd).toBe(6);
	});
});

describe("filterSlashItems", () => {
	const items = [
		{ slash: "/greet", name: "Greet", description: "Say hello" },
		{ slash: "/search-page", name: "Search", description: "Find text on page" },
		{ slash: "/zoom", name: "Zoom", description: "放大页面" },
	];

	it("returns everything for an empty query", () => {
		expect(filterSlashItems(items, "")).toHaveLength(3);
	});

	it("matches slash without leading slash", () => {
		expect(filterSlashItems(items, "gre").map((i) => i.slash)).toEqual(["/greet"]);
	});

	it("matches description case-insensitively", () => {
		expect(filterSlashItems(items, "FIND TEXT").map((i) => i.slash)).toEqual(["/search-page"]);
	});

	it("matches localized descriptions", () => {
		expect(filterSlashItems(items, "放大").map((i) => i.slash)).toEqual(["/zoom"]);
	});
});

describe("renderSkillPrompt", () => {
	it("replaces {{input}} and {{args}}", () => {
		expect(renderSkillPrompt(skill, "Pi")).toBe("Say hello to Pi");
		const both: Skill = { ...skill, prompt: "A={{input}} B={{args}}" };
		expect(renderSkillPrompt(both, "X")).toBe("A=X B=X");
	});

	it("appends a user_input block when no placeholder exists and args are non-empty", () => {
		const noPlaceholder: Skill = { ...skill, prompt: "You are a greeting bot." };
		const rendered = renderSkillPrompt(noPlaceholder, "Pi");
		expect(rendered).toContain("You are a greeting bot.");
		expect(rendered).toContain("<user_input>\nPi\n</user_input>");
	});

	it("does not append anything when args are empty", () => {
		const noPlaceholder: Skill = { ...skill, prompt: "Static prompt" };
		expect(renderSkillPrompt(noPlaceholder, "")).toBe("Static prompt");
		expect(renderSkillPrompt(noPlaceholder, "   ")).toBe("Static prompt");
	});

	it("never renders the literal undefined for missing args", () => {
		expect(renderSkillPrompt(skill, undefined as unknown as string)).not.toContain("undefined");
	});
});

describe("resolveBuiltinCommand", () => {
	it("resolves commands with or without leading slash", () => {
		expect(resolveBuiltinCommand("/new")?.name).toBe("new");
		expect(resolveBuiltinCommand("/retry")?.name).toBe("retry");
		expect(BUILTIN_COMMANDS.some((command) => command.name === "retry")).toBe(true);
		expect(resolveBuiltinCommand("settings")?.kind).toBe("command");
		expect(resolveBuiltinCommand("/read-page")?.kind).toBe("action");
		expect(resolveBuiltinCommand("/nope")).toBeNull();
	});

	it("exposes stable action templates", () => {
		expect(ACTION_TEMPLATES["list-tabs"]).toContain("标签页");
		expect(ACTION_TEMPLATES.screenshot).toContain("截图");
	});

	it("extracts raw arguments after the token", () => {
		const token = parseSlashInput("/greet")!;
		expect(extractRawArgs("/greet hello world", token)).toBe("hello world");
	});
});

describe("persisted mention metadata", () => {
	it("round-trips tab metadata for retry", () => {
		const text = renderUserMessage("retry this", [{ tabId: 7, title: "Example", url: "https://example.com" }]);
		expect(parseMentionedTabs(text)).toEqual([{ tabId: 7, title: "Example", url: "https://example.com" }]);
	});
});

describe("parseMentionToken", () => {
	it("triggers at line start", () => {
		const token = parseMentionToken("@ex", 3);
		expect(token?.query).toBe("ex");
		expect(token?.tokenStart).toBe(0);
	});

	it("triggers after whitespace", () => {
		const token = parseMentionToken("hi @ex", 6);
		expect(token?.query).toBe("ex");
	});

	it("does not trigger for the @ in an email", () => {
		expect(parseMentionToken("foo@example.com", 15)).toBeNull();
	});

	it("returns null without an active token", () => {
		expect(parseMentionToken("hello", 5)).toBeNull();
	});
});
