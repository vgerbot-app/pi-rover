import type { Skill } from "@/shared/types";

export interface SlashToken {
	/** Text after the slash, used for filtering. */
	query: string;
	/** Index of the `/` character. */
	tokenStart: number;
	/** Cursor position (end of the token). */
	tokenEnd: number;
}

export type BuiltinCommandName = "new" | "retry" | "settings" | "stop" | "read-page" | "screenshot" | "list-tabs";

export interface BuiltinCommand {
	name: BuiltinCommandName;
	kind: "command" | "action";
	/** Canonical token including leading slash. */
	slash: `/${BuiltinCommandName}`;
}

export const BUILTIN_COMMANDS: BuiltinCommand[] = [
	{ name: "new", kind: "command", slash: "/new" },
	{ name: "retry", kind: "command", slash: "/retry" },
	{ name: "settings", kind: "command", slash: "/settings" },
	{ name: "stop", kind: "command", slash: "/stop" },
	{ name: "read-page", kind: "action", slash: "/read-page" },
	{ name: "screenshot", kind: "action", slash: "/screenshot" },
	{ name: "list-tabs", kind: "action", slash: "/list-tabs" },
];

const COMMAND_SET = new Map(BUILTIN_COMMANDS.map((command) => [command.slash.slice(1), command]));

/**
 * Recognizes an active `/command` token immediately before the cursor.
 * Only triggers when the text starts with `/` after trimming leading whitespace
 * and the token before the cursor contains no whitespace.
 */
export function parseSlashInput(text: string, cursorPosition?: number): SlashToken | null {
	const cursor = cursorPosition ?? text.length;
	const before = text.slice(0, cursor);
	// The slash must be the first non-whitespace character of the whole input.
	const leading = /^\s*/.exec(before);
	const firstNonSpace = leading ? leading[0].length : 0;
	if (before[firstNonSpace] !== "/") return null;
	const token = before.slice(firstNonSpace);
	// Token is `/query` with no whitespace inside.
	if (/\s/.test(token)) return null;
	return {
		query: token.slice(1),
		tokenStart: firstNonSpace,
		tokenEnd: cursor,
	};
}

interface SlashFilterable {
	slash?: string;
	name?: string;
	description?: string;
}

/** Case-insensitive substring matching over slash, name and description. */
export function filterSlashItems<T extends SlashFilterable>(items: T[], query: string): T[] {
	const q = query.trim().toLowerCase();
	if (!q) return items;
	return items.filter((item) => {
		const slash = item.slash?.toLowerCase() ?? "";
		// Match both with and without the leading slash.
		const slashBare = slash.replace(/^\//, "");
		return (
			slash.includes(q) ||
			slashBare.includes(q) ||
			(item.name?.toLowerCase().includes(q) ?? false) ||
			(item.description?.toLowerCase().includes(q) ?? false)
		);
	});
}

/**
 * Renders a skill prompt template with the user's raw arguments.
 * Replaces `{{input}}` and `{{args}}`; when the template has no placeholder
 * and args are non-empty, appends a <user_input> block. Empty args never yield "undefined".
 */
export function renderSkillPrompt(skill: Pick<Skill, "prompt">, rawArgs: string): string {
	const args = rawArgs ?? "";
	const hasPlaceholder = /\{\{(?:input|args)\}\}/.test(skill.prompt);
	let rendered = skill.prompt.replaceAll("{{input}}", args).replaceAll("{{args}}", args);
	if (!hasPlaceholder && args.trim().length > 0) {
		rendered = `${rendered}\n\n<user_input>\n${args}\n</user_input>`;
	}
	return rendered;
}

/** Resolves a token (with or without leading `/`) to a built-in command/action. */
export function resolveBuiltinCommand(token: string): BuiltinCommand | null {
	const normalized = token.trim().toLowerCase().replace(/^\//, "");
	return COMMAND_SET.get(normalized) ?? null;
}

/** Strips the slash token from the input and returns the remaining raw arguments. */
export function extractRawArgs(text: string, token: SlashToken): string {
	return text.slice(token.tokenEnd).trim();
}

/** Fixed action templates from the plan. */
export const ACTION_TEMPLATES: Record<"read-page" | "screenshot" | "list-tabs", string> = {
	"read-page": "请读取并总结我当前活动标签页的内容。",
	screenshot: "请对我当前活动标签页截图，并描述截图中的可见内容。",
	"list-tabs": "请列出当前所有打开的标签页。",
};
