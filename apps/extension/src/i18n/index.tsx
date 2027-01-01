import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { enUS } from "@/i18n/en-US";
import { type ZhKey, zhCN } from "@/i18n/zh-CN";
import { DEFAULT_SETTINGS, getSettings, STORAGE_KEYS, subscribeStorageKey, updateSettings } from "@/shared/storage";
import type { LocaleCode } from "@/shared/types";

const dictionaries: Record<LocaleCode, Record<ZhKey, string>> = {
	"zh-CN": zhCN,
	"en-US": enUS,
};

export type TranslateFn = (key: ZhKey, vars?: Record<string, string | number>) => string;

interface I18nContextValue {
	locale: LocaleCode;
	setLocale: (locale: LocaleCode) => void;
	t: TranslateFn;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
	const [locale, setLocaleState] = useState<LocaleCode>(DEFAULT_SETTINGS.locale);

	useEffect(() => {
		let active = true;
		void getSettings().then((settings) => {
			if (active) setLocaleState(settings.locale);
		});
		const unsubscribe = subscribeStorageKey<{ locale?: LocaleCode } | undefined>(STORAGE_KEYS.settings, (next) => {
			if (next?.locale) setLocaleState(next.locale);
		});
		return () => {
			active = false;
			unsubscribe();
		};
	}, []);

	const setLocale = useCallback((next: LocaleCode) => {
		setLocaleState(next);
		void updateSettings({ locale: next });
	}, []);

	const t = useCallback<TranslateFn>(
		(key, vars) => {
			let value = dictionaries[locale][key] ?? dictionaries["zh-CN"][key] ?? key;
			if (vars) {
				for (const [name, raw] of Object.entries(vars)) {
					value = value.replaceAll(`{${name}}`, String(raw));
				}
			}
			return value;
		},
		[locale],
	);

	const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t]);
	return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
	const ctx = useContext(I18nContext);
	if (!ctx) throw new Error("useI18n must be used within I18nProvider");
	return ctx;
}
