import {
	Check,
	Download,
	Eraser,
	Languages,
	Monitor,
	Moon,
	RotateCcw,
	ShieldAlert,
	ShieldCheck,
	Sun,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { clearAllConversations, listConversations } from "@/background/conversation-store";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import { downloadTextFile } from "@/platform/download";
import { buildExportFilename, conversationsToJson, EXPORT_FORMAT_JSON } from "@/shared/conversation-export";
import { DEFAULT_SETTINGS, getSettings, STORAGE_KEYS, subscribeStorageKey, updateSettings } from "@/shared/storage";
import type { ApprovalMode, BrowserSettings, LocaleCode, ThemeMode } from "@/shared/types";

const THEME_OPTIONS: ReadonlyArray<{
	value: ThemeMode;
	icon: typeof Sun;
	labelKey: "general.themeLight" | "general.themeDark" | "general.themeSystem";
}> = [
	{ value: "light", icon: Sun, labelKey: "general.themeLight" },
	{ value: "dark", icon: Moon, labelKey: "general.themeDark" },
	{ value: "system", icon: Monitor, labelKey: "general.themeSystem" },
];

const LANGUAGE_OPTIONS: ReadonlyArray<{ value: LocaleCode; label: string }> = [
	{ value: "zh-CN", label: "简体中文" },
	{ value: "en-US", label: "English" },
];

const APPROVAL_OPTIONS: ReadonlyArray<{
	value: ApprovalMode;
	icon: typeof ShieldCheck;
	labelKey: "settings.approval.approveForMe" | "settings.approval.fullAccess";
}> = [
	{ value: "approve_for_me", icon: ShieldCheck, labelKey: "settings.approval.approveForMe" },
	{ value: "full_access", icon: ShieldAlert, labelKey: "settings.approval.fullAccess" },
];

const SEND_OPTIONS: ReadonlyArray<{
	value: boolean;
	titleKey: "general.sendEnter" | "general.sendCtrlEnter";
	descKey: "general.sendEnterDesc" | "general.sendCtrlEnterDesc";
}> = [
	{ value: true, titleKey: "general.sendEnter", descKey: "general.sendEnterDesc" },
	{ value: false, titleKey: "general.sendCtrlEnter", descKey: "general.sendCtrlEnterDesc" },
];

type PendingAction = "clear" | "reset" | null;

interface RadioOptionCardProps {
	name: string;
	checked: boolean;
	onSelect: () => void;
	title: string;
	description?: string;
	icon?: typeof ShieldCheck;
}

/** Shared selectable card with a visually-hidden native radio and a custom indicator. */
function RadioOptionCard({ name, checked, onSelect, title, description, icon: Icon }: RadioOptionCardProps) {
	return (
		<label
			className={cn(
				"flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-left outline-none transition-colors focus-within:ring-2 focus-within:ring-ring/60",
				checked ? "border-primary/60 bg-primary/5" : "hover:bg-muted/50",
			)}
		>
			<input type="radio" name={name} className="sr-only" checked={checked} onChange={onSelect} />
			{Icon ? (
				<Icon className={cn("mt-0.5 size-4 shrink-0", checked ? "text-primary" : "text-muted-foreground")} />
			) : null}
			<span className="min-w-0 flex-1">
				<span className={cn("block text-xs leading-relaxed", description ? "font-medium" : null)}>{title}</span>
				{description ? (
					<span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">{description}</span>
				) : null}
			</span>
			<span
				className={cn(
					"mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
					checked ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40",
				)}
			>
				{checked ? <Check className="size-3" /> : null}
			</span>
		</label>
	);
}

export function GeneralSection() {
	const { t, locale, setLocale } = useI18n();
	const [settings, setSettings] = useState<BrowserSettings | null>(null);
	const [conversationCount, setConversationCount] = useState<number | null>(null);
	const [pendingAction, setPendingAction] = useState<PendingAction>(null);
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		void getSettings().then((value) => {
			if (active) setSettings(value);
		});
		void listConversations().then((records) => {
			if (active) setConversationCount(records.length);
		});
		const unsubscribe = subscribeStorageKey<BrowserSettings>(STORAGE_KEYS.settings, (next) => {
			if (next) setSettings({ ...DEFAULT_SETTINGS, ...next });
		});
		return () => {
			active = false;
			unsubscribe();
		};
	}, []);

	useEffect(() => {
		if (!notice) return;
		const timer = window.setTimeout(() => setNotice(null), 3_000);
		return () => window.clearTimeout(timer);
	}, [notice]);

	const patch = useCallback(async (partial: Partial<BrowserSettings>) => {
		setSettings((previous) => (previous ? { ...previous, ...partial } : previous));
		await updateSettings(partial);
	}, []);

	const handleSelectLanguage = useCallback(
		(next: LocaleCode) => {
			setLocale(next);
		},
		[setLocale],
	);

	const handleClearConversations = useCallback(async () => {
		setBusy(true);
		try {
			const removed = await clearAllConversations();
			setConversationCount(0);
			setPendingAction(null);
			setNotice(t("general.clearedToast", { count: removed }));
		} finally {
			setBusy(false);
		}
	}, [t]);

	const handleExportAll = useCallback(async () => {
		setBusy(true);
		try {
			const records = await listConversations();
			if (records.length === 0) {
				setNotice(t("general.exportEmpty"));
				return;
			}
			const now = Date.now();
			downloadTextFile(
				buildExportFilename("pi-rover-conversations", "json", now),
				conversationsToJson(records, now),
				EXPORT_FORMAT_JSON,
			);
			setNotice(t("general.exportAllToast", { count: records.length }));
		} finally {
			setBusy(false);
		}
	}, [t]);

	const handleResetSettings = useCallback(async () => {
		setBusy(true);
		try {
			const reset = await updateSettings({ ...DEFAULT_SETTINGS });
			setSettings(reset);
			setLocale(reset.locale);
			setPendingAction(null);
			setNotice(t("general.resetDone"));
		} finally {
			setBusy(false);
		}
	}, [setLocale, t]);

	return (
		<div className="flex min-w-0 flex-col gap-4">
			{/* Appearance & language */}
			<Card>
				<CardHeader>
					<CardTitle>{t("general.appearance")}</CardTitle>
				</CardHeader>
				<CardContent className="grid gap-5">
					<div className="grid gap-2">
						<span className="text-sm font-medium">{t("general.theme")}</span>
						<fieldset className="m-0 inline-flex w-fit max-w-full min-w-0 rounded-lg border bg-muted/50 p-0.5">
							<legend className="sr-only">{t("general.theme")}</legend>
							{THEME_OPTIONS.map((option) => {
								const Icon = option.icon;
								const active = settings?.theme === option.value;
								return (
									<button
										key={option.value}
										type="button"
										aria-pressed={active}
										onClick={() => void patch({ theme: option.value })}
										className={cn(
											"flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
											active
												? "bg-background text-foreground shadow-sm"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										<Icon className="size-3.5" />
										<span>{t(option.labelKey)}</span>
									</button>
								);
							})}
						</fieldset>
						<p className="text-xs text-muted-foreground">{t("general.themeHint")}</p>
					</div>

					<Separator />

					<div className="grid gap-2">
						<span className="flex items-center gap-1.5 text-sm font-medium">
							<Languages className="size-4 text-muted-foreground" />
							{t("general.language")}
						</span>
						<fieldset className="m-0 inline-flex w-fit min-w-0 rounded-lg border bg-muted/50 p-0.5">
							<legend className="sr-only">{t("general.language")}</legend>
							{LANGUAGE_OPTIONS.map((option) => {
								const active = locale === option.value;
								return (
									<button
										key={option.value}
										type="button"
										aria-pressed={active}
										onClick={() => handleSelectLanguage(option.value)}
										className={cn(
											"h-8 rounded-md px-3 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
											active
												? "bg-background text-foreground shadow-sm"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										{option.label}
									</button>
								);
							})}
						</fieldset>
					</div>
				</CardContent>
			</Card>

			{/* Chat & approval */}
			<Card>
				<CardHeader>
					<CardTitle>{t("general.chat")}</CardTitle>
				</CardHeader>
				<CardContent className="grid gap-5">
					<div className="grid gap-2">
						<span className="text-sm font-medium">{t("settings.approvalMode")}</span>
						{APPROVAL_OPTIONS.map((option) => (
							<RadioOptionCard
								key={option.value}
								name="pi-approval-mode"
								icon={option.icon}
								checked={settings?.approvalMode === option.value}
								onSelect={() => void patch({ approvalMode: option.value })}
								title={t(option.labelKey)}
							/>
						))}
					</div>

					<Separator />

					<div className="grid gap-2">
						<span className="text-sm font-medium">{t("general.sendShortcut")}</span>
						{SEND_OPTIONS.map((option) => (
							<RadioOptionCard
								key={String(option.value)}
								name="pi-send-on-enter"
								checked={(settings?.sendOnEnter ?? true) === option.value}
								onSelect={() => void patch({ sendOnEnter: option.value })}
								title={t(option.titleKey)}
								description={t(option.descKey)}
							/>
						))}
					</div>
				</CardContent>
			</Card>

			{/* Data & reset */}
			<Card>
				<CardHeader>
					<CardTitle>{t("general.data")}</CardTitle>
				</CardHeader>
				<CardContent className="grid gap-4">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div className="grid min-w-0 gap-0.5">
							<span className="text-sm font-medium">{t("general.conversations")}</span>
							<span className="text-xs text-muted-foreground">
								{conversationCount === null
									? "—"
									: t("general.conversationCount", { count: conversationCount })}
							</span>
						</div>
						{pendingAction === "clear" ? (
							<div className="flex items-center gap-2">
								<span className="max-w-[220px] text-xs text-destructive">
									{t("general.clearConversationsConfirm")}
								</span>
								<Button
									type="button"
									size="sm"
									variant="destructive"
									disabled={busy}
									onClick={() => void handleClearConversations()}
								>
									<Eraser className="size-3.5" />
									{t("general.confirmClear")}
								</Button>
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={busy}
									onClick={() => setPendingAction(null)}
								>
									{t("settings.cancel")}
								</Button>
							</div>
						) : (
							<div className="flex items-center gap-2">
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={busy || conversationCount === 0}
									onClick={() => void handleExportAll()}
								>
									<Download className="size-3.5" />
									{t("general.exportAll")}
								</Button>
								<Button
									type="button"
									size="sm"
									variant="outline"
									className="text-destructive hover:text-destructive"
									onClick={() => setPendingAction("clear")}
								>
									<Eraser className="size-3.5" />
									{t("general.clearConversations")}
								</Button>
							</div>
						)}
					</div>

					<Separator />

					<div className="flex flex-wrap items-center justify-between gap-3">
						<div className="grid min-w-0 gap-0.5">
							<span className="text-sm font-medium">{t("general.resetSettings")}</span>
							<span className="text-xs text-muted-foreground">{t("general.resetConfirm")}</span>
						</div>
						{pendingAction === "reset" ? (
							<div className="flex items-center gap-2">
								<Button
									type="button"
									size="sm"
									variant="destructive"
									disabled={busy}
									onClick={() => void handleResetSettings()}
								>
									<RotateCcw className="size-3.5" />
									{t("general.confirmReset")}
								</Button>
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={busy}
									onClick={() => setPendingAction(null)}
								>
									{t("settings.cancel")}
								</Button>
							</div>
						) : (
							<Button type="button" size="sm" variant="outline" onClick={() => setPendingAction("reset")}>
								<RotateCcw className="size-3.5" />
								{t("general.resetSettings")}
							</Button>
						)}
					</div>

					{notice ? (
						<output className="block rounded-md bg-primary/10 px-3 py-2 text-xs text-primary">{notice}</output>
					) : null}
				</CardContent>
			</Card>
		</div>
	);
}
