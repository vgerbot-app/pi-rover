export declare function mergeManifests(
	base: Record<string, unknown>,
	override: Record<string, unknown>,
): Record<string, unknown>;
export declare function buildManifest(mode: "chromium" | "firefox"): Record<string, unknown>;
