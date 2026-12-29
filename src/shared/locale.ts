import { browser } from "@/platform/extension-api";
import type { LocaleCode } from "@/shared/types";

/** Derives the UI locale from the browser/UI language; defaults to Chinese for this build. */
export function detectLocale(): LocaleCode {
	let raw: string | undefined;
	try {
		raw = browser.i18n?.getUILanguage();
	} catch {
		raw = undefined;
	}
	if (!raw && typeof navigator !== "undefined") raw = navigator.language;
	if (raw?.toLowerCase().startsWith("en")) return "en-US";
	return "zh-CN";
}
