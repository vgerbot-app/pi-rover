import { browser } from "@/platform/extension-api";
import { detectLocale } from "@/shared/locale";
import type { BrowserSettings, McpServerConfig, ModelProfile, PermissionMap, Skill } from "@/shared/types";

export const STORAGE_KEYS = {
	modelProfiles: "pi_browser_model_profiles_v1",
	selectedModelId: "pi_browser_selected_model_id_v1",
	skills: "pi_browser_skills_v1",
	mcpServers: "pi_browser_mcp_servers_v1",
	settings: "pi_browser_settings_v1",
	permissions: "pi_browser_permissions_v1",
} as const;

export const DEFAULT_SETTINGS: BrowserSettings = {
	approvalMode: "approve_for_me",
	locale: detectLocale(),
	theme: "system",
	sendOnEnter: true,
};

export async function getStorageValue<T>(key: string, fallback: T): Promise<T> {
	try {
		const result = await browser.storage.local.get(key);
		const value = result[key];
		return value === undefined || value === null ? fallback : (value as T);
	} catch (error) {
		console.warn(`[pi-browser] storage read failed for ${key}`, error);
		return fallback;
	}
}

export async function setStorageValue<T>(key: string, value: T): Promise<void> {
	await browser.storage.local.set({ [key]: value });
}

export type StorageChangeCallback<T> = (newValue: T, oldValue: T | undefined) => void;

/** Subscribes to changes of one storage key; returns an unsubscribe function. */
export function subscribeStorageKey<T>(key: string, cb: StorageChangeCallback<T>): () => void {
	const listener: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, areaName) => {
		if (areaName !== "local") return;
		const change = changes[key];
		if (!change) return;
		cb(change.newValue as T, change.oldValue as T | undefined);
	};
	browser.storage.onChanged.addListener(listener);
	return () => browser.storage.onChanged.removeListener(listener);
}

export const getModelProfiles = () => getStorageValue<ModelProfile[]>(STORAGE_KEYS.modelProfiles, []);
export const setModelProfiles = (profiles: ModelProfile[]) => setStorageValue(STORAGE_KEYS.modelProfiles, profiles);

export const getSelectedModelId = () => getStorageValue<string | null>(STORAGE_KEYS.selectedModelId, null);
export const setSelectedModelId = (id: string | null) => setStorageValue(STORAGE_KEYS.selectedModelId, id);

export const getSkills = () => getStorageValue<Skill[]>(STORAGE_KEYS.skills, []);
export const setSkills = (skills: Skill[]) => setStorageValue(STORAGE_KEYS.skills, skills);

export const getMcpServers = () => getStorageValue<McpServerConfig[]>(STORAGE_KEYS.mcpServers, []);
export const setMcpServers = (servers: McpServerConfig[]) => setStorageValue(STORAGE_KEYS.mcpServers, servers);

/** Reads settings merged over defaults so records written by older versions stay complete. */
export async function getSettings(): Promise<BrowserSettings> {
	const stored = await getStorageValue<Partial<BrowserSettings>>(STORAGE_KEYS.settings, {});
	return { ...DEFAULT_SETTINGS, ...stored };
}

export const setSettings = (settings: BrowserSettings) => setStorageValue(STORAGE_KEYS.settings, settings);

/** Patches settings while preserving every other field; returns the merged value. */
export async function updateSettings(patch: Partial<BrowserSettings>): Promise<BrowserSettings> {
	const next = { ...(await getSettings()), ...patch };
	await setSettings(next);
	return next;
}

export const getPermissions = () => getStorageValue<PermissionMap>(STORAGE_KEYS.permissions, {});
export const setPermissions = (permissions: PermissionMap) => setStorageValue(STORAGE_KEYS.permissions, permissions);

/**
 * Parses an extra-headers JSON textarea. Returns an error string for the UI
 * instead of throwing, so a bad edit is never persisted.
 */
export function parseExtraHeaders(
	text: string,
): { ok: true; value: Record<string, string> } | { ok: false; error: string } {
	const trimmed = text.trim();
	if (!trimmed) return { ok: true, value: {} };
	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch (error) {
		return { ok: false, error: error instanceof Error ? error.message : String(error) };
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return { ok: false, error: "Extra headers must be a JSON object of string values" };
	}
	const entries = Object.entries(parsed as Record<string, unknown>);
	const result: Record<string, string> = {};
	for (const [key, value] of entries) {
		if (typeof value !== "string") {
			return { ok: false, error: `Header "${key}" must have a string value` };
		}
		result[key] = value;
	}
	return { ok: true, value: result };
}
