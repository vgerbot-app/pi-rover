import { browser } from "@/platform/extension-api";
import { DEFAULT_SETTINGS, getSettings, STORAGE_KEYS } from "@/shared/storage";
import type { ThemeMode } from "@/shared/types";

/** Resolves the effective light/dark scheme for a theme preference. */
export function resolveTheme(mode: ThemeMode): "light" | "dark" {
	if (mode !== "system") return mode;
	if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
		return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
	}
	return "light";
}

/** Applies the theme class/color-scheme to the current extension page document. */
export function applyTheme(mode: ThemeMode): void {
	if (typeof document === "undefined" || !document.documentElement) return;
	const dark = resolveTheme(mode) === "dark";
	document.documentElement.classList.toggle("dark", dark);
	document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

let initialized = false;

/**
 * Applies the persisted theme now, then keeps it in sync with storage changes
 * (options page writes propagate to the open side panel) and OS scheme changes.
 * Safe to call from every extension page entry; the service worker never calls it.
 */
export async function initTheme(): Promise<void> {
	if (initialized) return;
	initialized = true;

	const settings = await getSettings();
	applyTheme(settings.theme);

	const media =
		typeof window !== "undefined" && typeof window.matchMedia === "function"
			? window.matchMedia("(prefers-color-scheme: dark)")
			: null;
	media?.addEventListener?.("change", () => {
		void getSettings().then((current) => {
			if (current.theme === "system") applyTheme("system");
		});
	});

	browser.storage.onChanged.addListener((changes, areaName) => {
		if (areaName !== "local") return;
		const change = changes[STORAGE_KEYS.settings];
		if (!change) return;
		const theme = (change.newValue as Partial<{ theme?: ThemeMode }> | undefined)?.theme ?? DEFAULT_SETTINGS.theme;
		applyTheme(theme);
	});
}
