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

/** Extracts tab ids persisted inside a rendered `<mentioned_tabs>` block. */
export function extractMentionedTabIds(text: string): number[] {
	const ids: number[] = [];
	const re = /<tab\s+id="(\d+)"/g;
	for (const match of text.matchAll(re)) {
		const id = Number(match[1]);
		if (Number.isFinite(id) && !ids.includes(id)) ids.push(id);
	}
	return ids;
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
