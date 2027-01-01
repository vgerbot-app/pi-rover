export interface RefEntry {
	tabId: number;
	backendNodeId?: number;
	role?: string;
	name?: string;
}

/**
 * Module-level ref registry for the CDP backend.
 * Refs are short-lived per page generation; navigation clears the tab's refs.
 */
class RefRegistry {
	private readonly refs = new Map<string, RefEntry>();
	private counter = 0;

	assign(tabId: number, entry: Omit<RefEntry, "tabId">): string {
		this.counter += 1;
		const ref = `r${this.counter}`;
		this.refs.set(ref, { tabId, ...entry });
		return ref;
	}

	get(ref: string, tabId: number): RefEntry {
		const entry = this.refs.get(ref);
		if (!entry || entry.tabId !== tabId) {
			throw new Error("未知或已过期的 ref，请先重新 snapshot");
		}
		return entry;
	}

	/** Clears every ref belonging to one tab (used after navigation). */
	clearTab(tabId: number): void {
		for (const [ref, entry] of this.refs) {
			if (entry.tabId === tabId) this.refs.delete(ref);
		}
	}
}

export const refRegistry = new RefRegistry();
