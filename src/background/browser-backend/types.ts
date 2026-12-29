export interface BackendResult {
	/** Plain-text result for the model. */
	text?: string;
	/** Structured result (also JSON-serialized into text by the tool layer when useful). */
	json?: unknown;
	/** Raw PNG base64 without the data: URL prefix. */
	imageBase64?: string;
	details?: Record<string, unknown>;
}

export interface ListTabsQuery {
	query?: string;
}

export interface NavigateArgs {
	url: string;
	tabId?: number;
	newTab?: boolean;
}

export interface ScrollArgs {
	direction?: "up" | "down" | "top" | "bottom";
	amount?: number;
	ref?: string;
}

export interface WaitArgs {
	ms?: number;
	selector?: string;
}

/**
 * The one browser-operation surface used by tools.
 * Two implementations exist: CDP (Chromium/Edge) and a scripting/DOM fallback (Firefox).
 */
export interface BrowserBackend {
	readonly kind: "cdp" | "dom";
	listTabs(query?: ListTabsQuery): Promise<BackendResult>;
	activateTab(tabId: number): Promise<BackendResult>;
	navigate(args: NavigateArgs): Promise<BackendResult>;
	readPage(tabId: number, maxChars: number): Promise<BackendResult>;
	snapshot(tabId: number, maxChars: number): Promise<BackendResult>;
	findText(tabId: number, query: string, maxMatches: number): Promise<BackendResult>;
	clickRef(tabId: number, ref: string): Promise<BackendResult>;
	fillRef(tabId: number, ref: string, value: string): Promise<BackendResult>;
	pressKey(tabId: number, key: string): Promise<BackendResult>;
	scroll(tabId: number, args: ScrollArgs): Promise<BackendResult>;
	hoverRef(tabId: number, ref: string): Promise<BackendResult>;
	selectOption(tabId: number, ref: string, values: string[]): Promise<BackendResult>;
	screenshot(tabId: number, ref?: string): Promise<BackendResult>;
	evaluate(tabId: number, expression: string): Promise<BackendResult>;
	wait(tabId: number, args: WaitArgs): Promise<BackendResult>;
	closeTab(tabId: number): Promise<BackendResult>;
	clearTab(tabId: number): Promise<void>;
}
