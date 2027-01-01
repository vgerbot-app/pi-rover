import type { MentionedTab } from "@/shared/types";

export interface MentionToken {
	/** Start index of the `@` token. */
	tokenStart: number;
	/** End index of the token query (cursor position). */
	tokenEnd: number;
	/** Text after `@` used for filtering. */
	query: string;
}

/**
 * Finds an active `@mention` token immediately before the cursor.
 * `@` only starts a mention at line start or after whitespace, so emails do not trigger it.
 */
export function parseMentionToken(text: string, cursorPosition: number): MentionToken | null {
	const before = text.slice(0, cursorPosition);
	const match = /(?:^|\s)(@)([^\s@]*)$/.exec(before);
	if (!match) return null;
	const atIndex = before.length - match[2].length - 1;
	return { tokenStart: atIndex, tokenEnd: cursorPosition, query: match[2] };
}

/** Restores the tab metadata persisted in a rendered `<mentioned_tabs>` block. */
export function parseMentionedTabs(text: string): MentionedTab[] {
	const block = /<mentioned_tabs>([\s\S]*?)<\/mentioned_tabs>/i.exec(text)?.[1] ?? "";
	const tabs: MentionedTab[] = [];
	for (const match of block.matchAll(/<tab\s+([^>]*?)>\s*<\/tab>/g)) {
		const attributes = match[1] ?? "";
		const read = (name: string): string => {
			const raw = new RegExp(`${name}="([^"]*)"`, "i").exec(attributes)?.[1] ?? "";
			return raw
				.replaceAll("&quot;", '"')
				.replaceAll("&apos;", "'")
				.replaceAll("&lt;", "<")
				.replaceAll("&gt;", ">")
				.replaceAll("&amp;", "&");
		};
		const tabId = Number(read("id"));
		if (!Number.isFinite(tabId) || tabs.some((tab) => tab.tabId === tabId)) continue;
		tabs.push({ tabId, title: read("title"), url: read("url") });
	}
	return tabs;
}

/** XML-escapes text inserted into the user-message mention block. */
export function escapeXml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&apos;");
}

/** Renders the mention context block prepended to the persisted user message. */
export function renderMentionedTabsBlock(tabs: { tabId: number; title: string; url: string }[]): string {
	if (tabs.length === 0) return "";
	const lines = tabs.map(
		(tab) => `<tab id="${tab.tabId}" title="${escapeXml(tab.title)}" url="${escapeXml(tab.url)}"></tab>`,
	);
	return `<mentioned_tabs>\n${lines.join("\n")}\n</mentioned_tabs>`;
}

/** Wraps the raw user text in the stable <user_request> envelope. */
export function renderUserMessage(text: string, tabs: { tabId: number; title: string; url: string }[]): string {
	const block = renderMentionedTabsBlock(tabs);
	const body = `<user_request>\n${text}\n</user_request>`;
	return block ? `${block}\n\n${body}` : body;
}
