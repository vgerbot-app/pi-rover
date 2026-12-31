export type IdPrefix = "model" | "skill" | "mcp" | "conv" | "req" | "att" | "hdr" | "routine" | "run" | "opt";

/** Creates a prefixed UUID, e.g. `model_9f1c...`. */
export function createId(prefix: IdPrefix): string {
	const uuid = crypto.randomUUID();
	return `${prefix}_${uuid}`;
}
