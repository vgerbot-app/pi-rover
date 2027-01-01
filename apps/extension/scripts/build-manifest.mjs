// Pure manifest merge shared by the Vite plugin and manual reproduction.
// Merge rules: arrays are concatenated then de-duplicated; objects are shallow-merged;
// primitives from the mode-specific manifest override the common ones.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const manifestDir = join(here, "..", "manifest");

/** @param {unknown} value */
function isPlainObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {Record<string, unknown>} base
 * @param {Record<string, unknown>} override
 * @returns {Record<string, unknown>}
 */
export function mergeManifests(base, override) {
	/** @type {Record<string, unknown>} */
	const out = { ...base };
	for (const [key, value] of Object.entries(override)) {
		const existing = out[key];
		if (Array.isArray(existing) && Array.isArray(value)) {
			out[key] = [...new Set([...existing, ...value])];
		} else if (isPlainObject(existing) && isPlainObject(value)) {
			out[key] = { ...existing, ...value };
		} else {
			out[key] = value;
		}
	}
	return out;
}

/**
 * @param {"chromium" | "firefox"} mode
 * @returns {Record<string, unknown>}
 */
export function buildManifest(mode) {
	if (mode !== "chromium" && mode !== "firefox") {
		throw new Error(`Unsupported manifest mode: ${String(mode)}`);
	}
	const common = JSON.parse(readFileSync(join(manifestDir, "manifest.common.json"), "utf8"));
	const specific = JSON.parse(readFileSync(join(manifestDir, `manifest.${mode}.json`), "utf8"));
	const merged = mergeManifests(common, specific);
	const required = ["manifest_version", "name", "version", "description"];
	for (const key of required) {
		if (merged[key] === undefined || merged[key] === "") {
			throw new Error(`Manifest missing required field: ${key}`);
		}
	}
	if (merged.manifest_version !== 3) throw new Error("Manifest must be MV3");
	return merged;
}
