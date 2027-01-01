import { Layers, Paperclip, Send, ShieldAlert, ShieldCheck, Square, Terminal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import { browser } from "@/platform/extension-api";
import { createId } from "@/shared/ids";
import { parseMentionToken } from "@/shared/mention";
import type { ApprovalMode, AttachmentPayload, MentionedTab, PublicModelProfile, Skill } from "@/shared/types";
import { type ContextUsage, ContextUsageRing } from "@/sidepanel/components/context-usage-ring";
import { MentionMenu } from "@/sidepanel/components/mention-menu";
import { ModelSelect } from "@/sidepanel/components/model-select";
import { SlashMenu, type SlashMenuGroup, type SlashViewItem } from "@/sidepanel/components/slash-menu";
import {
	ACTION_TEMPLATES,
	filterSlashItems,
	parseSlashInput,
	renderSkillPrompt,
	resolveBuiltinCommand,
	type SlashToken,
} from "@/skills/slash";

export interface ComposerSendDraft {
	text: string;
	mentionedTabs: MentionedTab[];
	skillId?: string;
	attachments: AttachmentPayload[];
}

export interface ComposerSendResult {
	ok: boolean;
	errorCode?: string;
	error?: string;
}

interface ComposerProps {
	skills: Skill[];
	profiles: PublicModelProfile[];
	selectedModelId: string | null;
	onSelectModel: (modelProfileId: string) => void;
	approvalMode: ApprovalMode;
	onApprovalModeChange: (mode: ApprovalMode) => void;
	/** Context-window occupancy of the active conversation; null when no model/window is known. */
	contextUsage: ContextUsage | null;
	/** When false, plain Enter inserts a newline and Ctrl/Cmd+Enter sends. */
	sendOnEnter: boolean;
	/** The active conversation is currently running; shows Stop instead of Send. */
	running: boolean;
	onSend: (draft: ComposerSendDraft) => Promise<ComposerSendResult>;
	onRetry: () => Promise<ComposerSendResult>;
	onStop: () => void;
	onCreateConversation: () => Promise<unknown> | unknown;
}

/** Reads an image File as raw base64 (without the data: URL prefix). */
function fileToBase64(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});
}

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** Arguments typed after a slash token, e.g. `Pi` in `/greet Pi`. */
function extractSlashArgs(text: string, token: SlashToken): string {
	const afterSlash = text.slice(token.tokenStart + 1);
	const whitespace = /\s/.exec(afterSlash);
	return whitespace ? afterSlash.slice(whitespace.index).trim() : "";
}

interface TypedSlashInvocation {
	item: SlashViewItem;
	rawArgs: string;
}

/** Resolves a fully typed leading command (`/greet Pi`) after the menu has closed. */
function resolveTypedSlash(text: string, items: SlashViewItem[]): TypedSlashInvocation | null {
	const match = /^\s*\/([a-z0-9][a-z0-9-]*)(?:\s+([\s\S]*))?$/i.exec(text);
	if (!match) return null;
	const token = `/${match[1].toLowerCase()}`;
	const item = items.find((candidate) => candidate.slash.toLowerCase() === token);
	if (!item) return null;
	return { item, rawArgs: (match[2] ?? "").trim() };
}

export function Composer({
	skills,
	profiles,
	selectedModelId,
	onSelectModel,
	approvalMode,
	onApprovalModeChange,
	contextUsage,
	sendOnEnter,
	running,
	onSend,
	onRetry,
	onStop,
	onCreateConversation,
}: ComposerProps) {
	const { t } = useI18n();
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);

	const [text, setText] = useState("");
	const [caret, setCaret] = useState(0);
	const [mentionedTabs, setMentionedTabs] = useState<MentionedTab[]>([]);
	const [mentionTabs, setMentionTabs] = useState<MentionedTab[]>([]);
	const [pickerTabs, setPickerTabs] = useState<MentionedTab[]>([]);
	const [attachments, setAttachments] = useState<AttachmentPayload[]>([]);
	const [activeIndex, setActiveIndex] = useState(0);
	const [menuDismissed, setMenuDismissed] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [hint, setHint] = useState<string | null>(null);

	// ------------------------------------------------------------------ menus
	const slashItems = useMemo<SlashViewItem[]>(() => {
		const skillItems: SlashViewItem[] = skills.map((skill) => ({
			key: `skill-${skill.id}`,
			group: "skills",
			kind: "skill",
			slash: skill.slash,
			name: skill.name,
			description: skill.description,
			skill,
		}));
		const builtins: SlashViewItem[] = [
			{ key: "cmd-new", group: "commands", kind: "command", slash: "/new", name: t("chat.new") },
			{
				key: "cmd-retry",
				group: "commands",
				kind: "command",
				slash: "/retry",
				name: t("slash.commands.retry"),
			},
			{
				key: "cmd-settings",
				group: "commands",
				kind: "command",
				slash: "/settings",
				name: t("app.settings"),
			},
			{ key: "cmd-stop", group: "commands", kind: "command", slash: "/stop", name: t("chat.stop") },
			{
				key: "act-read-page",
				group: "actions",
				kind: "action",
				slash: "/read-page",
				name: t("slash.actions.readPage"),
			},
			{
				key: "act-screenshot",
				group: "actions",
				kind: "action",
				slash: "/screenshot",
				name: t("slash.actions.screenshot"),
			},
			{
				key: "act-list-tabs",
				group: "actions",
				kind: "action",
				slash: "/list-tabs",
				name: t("slash.actions.listTabs"),
			},
		];
		return [...skillItems, ...builtins];
	}, [skills, t]);

	const slashToken = useMemo(() => parseSlashInput(text, caret), [text, caret]);
	const mentionToken = useMemo(() => (slashToken ? null : parseMentionToken(text, caret)), [text, caret, slashToken]);

	const slashGroups = useMemo<SlashMenuGroup[]>(() => {
		if (!slashToken) return [];
		const filtered = filterSlashItems(slashItems, slashToken.query);
		return (["skills", "commands", "actions"] as const)
			.map((id) => ({ id, items: filtered.filter((item) => item.group === id) }))
			.filter((group) => group.items.length > 0);
	}, [slashToken, slashItems]);
	/** Ungrouped-by-token full list for the toolbar skill/command picker. */
	const allSlashGroups = useMemo<SlashMenuGroup[]>(
		() =>
			(["skills", "commands", "actions"] as const)
				.map((id) => ({ id, items: slashItems.filter((item) => item.group === id) }))
				.filter((group) => group.items.length > 0),
		[slashItems],
	);
	const flatSlash = useMemo(() => slashGroups.flatMap((group) => group.items), [slashGroups]);
	const activeSlashIndex = Math.min(activeIndex, Math.max(0, flatSlash.length - 1));

	const mentionActive = mentionToken !== null;
	useEffect(() => {
		if (!mentionActive) return;
		let cancelled = false;
		void browser.tabs
			.query({})
			.then((tabs) => {
				if (cancelled) return;
				setMentionTabs(
					tabs.flatMap((tab) =>
						tab.id === undefined ? [] : [{ tabId: tab.id, title: tab.title ?? "", url: tab.url ?? "" }],
					),
				);
			})
			.catch(() => {
				if (!cancelled) setMentionTabs([]);
			});
		return () => {
			cancelled = true;
		};
	}, [mentionActive]);

	const mentionItems = useMemo(() => {
		if (!mentionToken) return [];
		const query = mentionToken.query.toLowerCase();
		return mentionTabs
			.filter((tab) => !query || tab.title.toLowerCase().includes(query) || tab.url.toLowerCase().includes(query))
			.slice(0, 20);
	}, [mentionTabs, mentionToken]);
	const activeMentionIndex = Math.min(activeIndex, Math.max(0, mentionItems.length - 1));

	useEffect(() => {
		setActiveIndex(0);
	}, [slashToken?.query, mentionToken?.query]);

	const slashOpen = !menuDismissed && slashToken !== null && flatSlash.length > 0;
	const mentionOpen = !menuDismissed && slashToken === null && mentionToken !== null;

	// Auto-grow the textarea up to ~160px.
	useEffect(() => {
		const textarea = textareaRef.current;
		if (!textarea) return;
		textarea.style.height = "auto";
		textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
		textarea.style.overflowY = textarea.scrollHeight > 160 ? "auto" : "hidden";
	}, [text]);

	// ------------------------------------------------------------------ actions
	const submitDraft = async (draftText: string, skillId?: string) => {
		const finalText = draftText.trim();
		if (!finalText || submitting) return;
		setHint(null);
		setSubmitting(true);
		const result = await onSend({ text: finalText, mentionedTabs, skillId, attachments });
		setSubmitting(false);
		if (result.ok) {
			setText("");
			setCaret(0);
			setMentionedTabs([]);
			setAttachments([]);
			setMenuDismissed(false);
			window.requestAnimationFrame(() => textareaRef.current?.focus());
		} else if (result.errorCode === "conversation_busy") {
			setHint(t("chat.busy"));
		} else {
			setHint(result.error || t("chat.error"));
		}
	};

	const executeSlash = async (item: SlashViewItem, rawArgs: string) => {
		if (item.kind === "command") {
			const command = resolveBuiltinCommand(item.slash);
			setHint(null);
			let result: ComposerSendResult | null = null;
			if (command?.name === "new") await onCreateConversation();
			else if (command?.name === "retry") result = await onRetry();
			else if (command?.name === "settings") await browser.runtime.openOptionsPage();
			else if (command?.name === "stop") onStop();

			// Consume the typed token regardless of the command outcome: a handled failure
			// is shown via the hint, and leaving `/retry` in the box keeps the menu open on Enter.
			setText("");
			setCaret(0);
			setMentionedTabs([]);
			if (result && !result.ok) {
				setHint(result.errorCode === "conversation_busy" ? t("chat.busy") : result.error || t("chat.error"));
			}
			return;
		}

		let draftText: string;
		let skillId: string | undefined;
		if (item.kind === "skill" && item.skill) {
			draftText = renderSkillPrompt(item.skill, rawArgs);
			skillId = item.skill.id;
		} else {
			const command = resolveBuiltinCommand(item.slash);
			const template =
				command && command.name in ACTION_TEMPLATES
					? ACTION_TEMPLATES[command.name as keyof typeof ACTION_TEMPLATES]
					: "";
			draftText = `${template}${rawArgs}`;
		}
		await submitDraft(draftText, skillId);
	};

	const applyMention = (tab: MentionedTab) => {
		if (!mentionToken) return;
		const insert = `@${tab.title} `;
		const nextCaret = mentionToken.tokenStart + insert.length;
		const next = text.slice(0, mentionToken.tokenStart) + insert + text.slice(mentionToken.tokenEnd);
		setText(next);
		setCaret(nextCaret);
		setMentionedTabs((prev) => (prev.some((existing) => existing.tabId === tab.tabId) ? prev : [...prev, tab]));
		window.requestAnimationFrame(() => {
			const textarea = textareaRef.current;
			textarea?.focus();
			textarea?.setSelectionRange(nextCaret, nextCaret);
		});
	};

	const handleSend = async () => {
		const trimmed = text.trim();
		if (!trimmed || submitting) return;
		const invocation = resolveTypedSlash(trimmed, slashItems);
		if (invocation) {
			await executeSlash(invocation.item, invocation.rawArgs);
			return;
		}
		if (running) return;
		await submitDraft(trimmed);
	};

	const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
		if (slashOpen && flatSlash.length > 0) {
			if (event.key === "ArrowDown") {
				event.preventDefault();
				setActiveIndex((activeSlashIndex + 1) % flatSlash.length);
				return;
			}
			if (event.key === "ArrowUp") {
				event.preventDefault();
				setActiveIndex((activeSlashIndex - 1 + flatSlash.length) % flatSlash.length);
				return;
			}
			if (event.key === "Enter" || event.key === "Tab") {
				event.preventDefault();
				const args = slashToken ? extractSlashArgs(text, slashToken) : "";
				void executeSlash(flatSlash[activeSlashIndex], args);
				return;
			}
			if (event.key === "Escape") {
				event.preventDefault();
				setMenuDismissed(true);
				return;
			}
		}

		if (mentionOpen && mentionItems.length > 0) {
			if (event.key === "ArrowDown") {
				event.preventDefault();
				setActiveIndex((activeMentionIndex + 1) % mentionItems.length);
				return;
			}
			if (event.key === "ArrowUp") {
				event.preventDefault();
				setActiveIndex((activeMentionIndex - 1 + mentionItems.length) % mentionItems.length);
				return;
			}
			if (event.key === "Enter" || event.key === "Tab") {
				event.preventDefault();
				applyMention(mentionItems[activeMentionIndex]);
				return;
			}
			if (event.key === "Escape") {
				event.preventDefault();
				setMenuDismissed(true);
				return;
			}
		}

		if (event.key === "Enter" && !event.shiftKey) {
			const modifierEnter = event.ctrlKey || event.metaKey;
			if (sendOnEnter || modifierEnter) {
				event.preventDefault();
				void handleSend();
			}
		}
	};

	const updateCaretFromElement = (element: HTMLTextAreaElement) => {
		setCaret(element.selectionStart ?? element.value.length);
	};

	const canSend = text.trim().length > 0 && !submitting && !running;

	// ------------------------------------------------------------- toolbar actions
	const loadPickerTabs = (open: boolean) => {
		if (!open) return;
		void browser.tabs
			.query({})
			.then((tabs) => {
				setPickerTabs(
					tabs.flatMap((tab) =>
						tab.id === undefined ? [] : [{ tabId: tab.id, title: tab.title ?? "", url: tab.url ?? "" }],
					),
				);
			})
			.catch(() => setPickerTabs([]));
	};

	const togglePickerTab = (tab: MentionedTab) => {
		setMentionedTabs((previous) =>
			previous.some((item) => item.tabId === tab.tabId)
				? previous.filter((item) => item.tabId !== tab.tabId)
				: [...previous, tab],
		);
	};

	const handleFilesSelected = async (files: FileList | null) => {
		if (!files || files.length === 0) return;
		const accepted: AttachmentPayload[] = [];
		for (const file of Array.from(files)) {
			if (!file.type.startsWith("image/")) {
				setHint(t("composer.attachUnsupported"));
				continue;
			}
			if (file.size > MAX_IMAGE_BYTES) {
				setHint(t("composer.attachTooLarge"));
				continue;
			}
			try {
				const dataBase64 = await fileToBase64(file);
				accepted.push({ id: createId("att"), name: file.name, mimeType: file.type, dataBase64 });
			} catch {
				setHint(t("composer.attachUnsupported"));
			}
		}
		if (accepted.length > 0) {
			setAttachments((previous) => [...previous, ...accepted]);
			setHint(null);
		}
		if (fileInputRef.current) fileInputRef.current.value = "";
	};

	return (
		<div className="shrink-0 border-t bg-background px-2 pb-2 pt-1.5">
			{hint ? (
				<div role="alert" className="flex items-start justify-between gap-2 px-1 pb-1 text-xs text-destructive">
					<span className="min-w-0">{hint}</span>
					<button
						type="button"
						aria-label={t("common.close")}
						className="shrink-0 rounded-sm opacity-70 outline-none transition-opacity hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50"
						onClick={() => setHint(null)}
					>
						<X className="size-3.5" />
					</button>
				</div>
			) : null}
			<div className="relative">
				{slashOpen ? (
					<SlashMenu
						groups={slashGroups}
						activeIndex={activeSlashIndex}
						onSelect={(item) => void executeSlash(item, slashToken ? extractSlashArgs(text, slashToken) : "")}
						onHover={setActiveIndex}
					/>
				) : null}
				{mentionOpen ? (
					<MentionMenu
						tabs={mentionItems}
						activeIndex={activeMentionIndex}
						onSelect={applyMention}
						onHover={setActiveIndex}
					/>
				) : null}

				<div className="rounded-2xl border bg-card px-2 py-1.5 shadow-sm transition-shadow focus-within:ring-2 focus-within:ring-ring/40">
					{mentionedTabs.length > 0 ? (
						<div className="flex flex-wrap gap-1 px-0.5 pb-1 pt-0.5">
							{mentionedTabs.map((tab) => (
								<span
									key={tab.tabId}
									title={tab.url}
									className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted py-0.5 pl-2 pr-1 text-[11px] text-muted-foreground"
								>
									<span className="truncate">@{tab.title || tab.url}</span>
									<button
										type="button"
										className="rounded-full p-0.5 outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
										aria-label={t("chat.removeMention")}
										onClick={() =>
											setMentionedTabs((prev) => prev.filter((item) => item.tabId !== tab.tabId))
										}
									>
										<X className="size-3" />
									</button>
								</span>
							))}
						</div>
					) : null}

					{attachments.length > 0 ? (
						<div className="flex flex-wrap gap-1.5 px-0.5 pb-1 pt-0.5">
							{attachments.map((attachment) => (
								<span key={attachment.id} className="relative inline-block">
									<img
										src={`data:${attachment.mimeType};base64,${attachment.dataBase64}`}
										alt={attachment.name}
										title={attachment.name}
										className="size-14 rounded-md object-cover ring-1 ring-border"
									/>
									<button
										type="button"
										className="absolute -right-1.5 -top-1.5 rounded-full bg-foreground p-0.5 text-background shadow-sm outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
										aria-label={t("composer.removeImage")}
										onClick={() =>
											setAttachments((previous) => previous.filter((item) => item.id !== attachment.id))
										}
									>
										<X className="size-3" />
									</button>
								</span>
							))}
						</div>
					) : null}

					<Textarea
						ref={textareaRef}
						value={text}
						onChange={(event) => {
							setText(event.target.value);
							updateCaretFromElement(event.target);
							setMenuDismissed(false);
						}}
						onKeyDown={handleKeyDown}
						onKeyUp={(event) => updateCaretFromElement(event.currentTarget)}
						onClick={(event) => updateCaretFromElement(event.currentTarget)}
						onSelect={(event) => updateCaretFromElement(event.currentTarget)}
						rows={1}
						placeholder={t("chat.placeholder")}
						aria-label={t("chat.placeholder")}
						className="max-h-40 min-h-[40px] resize-none border-0 bg-transparent px-1 py-1 text-sm shadow-none focus-visible:ring-0"
					/>

					<div className="flex items-center gap-0.5 px-0.5 pt-1">
						{/* Left cluster, left-to-right: tabs, skill/command, attachment, approval mode. */}
						<DropdownMenu onOpenChange={loadPickerTabs}>
							<DropdownMenuTrigger asChild>
								<Button
									type="button"
									variant="ghost"
									size="icon"
									className="size-8 shrink-0 rounded-full text-muted-foreground"
									aria-label={t("composer.pickTabs")}
									title={t("composer.pickTabs")}
								>
									<Layers className="size-4" />
								</Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent align="start" className="max-h-72 w-64 overflow-y-auto">
								<DropdownMenuLabel>{t("composer.pickTabs")}</DropdownMenuLabel>
								<DropdownMenuSeparator />
								{pickerTabs.length === 0 ? (
									<div className="px-2 py-1.5 text-xs text-muted-foreground">{t("common.loading")}</div>
								) : (
									pickerTabs.map((tab) => (
										<DropdownMenuCheckboxItem
											key={tab.tabId}
											checked={mentionedTabs.some((item) => item.tabId === tab.tabId)}
											onSelect={(event) => {
												event.preventDefault();
												togglePickerTab(tab);
											}}
										>
											<span className="truncate">{tab.title || tab.url}</span>
										</DropdownMenuCheckboxItem>
									))
								)}
							</DropdownMenuContent>
						</DropdownMenu>

						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<Button
									type="button"
									variant="ghost"
									size="icon"
									className="size-8 shrink-0 rounded-full text-muted-foreground"
									aria-label={t("composer.pickSkill")}
									title={t("composer.pickSkill")}
								>
									<Terminal className="size-4" />
								</Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent align="start" className="max-h-80 w-64 overflow-y-auto">
								{allSlashGroups.length === 0 ? (
									<DropdownMenuLabel>{t("slash.menu")}</DropdownMenuLabel>
								) : (
									allSlashGroups.map((group) => (
										<div key={group.id}>
											<DropdownMenuLabel>
												{t(
													group.id === "skills"
														? "slash.groups.skills"
														: group.id === "commands"
															? "slash.groups.commands"
															: "slash.groups.actions",
												)}
											</DropdownMenuLabel>
											{group.items.map((item) => (
												<DropdownMenuItem
													key={item.key}
													onSelect={() => void executeSlash(item, "")}
													className="flex-col items-start gap-0"
												>
													<span className="flex w-full min-w-0 items-center gap-1.5 text-xs">
														<span className="shrink-0 font-medium">{item.slash}</span>
														<span className="truncate text-muted-foreground">{item.name}</span>
													</span>
													{item.description ? (
														<span className="w-full truncate text-[10px] text-muted-foreground">
															{item.description}
														</span>
													) : null}
												</DropdownMenuItem>
											))}
										</div>
									))
								)}
							</DropdownMenuContent>
						</DropdownMenu>

						<Button
							type="button"
							variant="ghost"
							size="icon"
							className="size-8 shrink-0 rounded-full text-muted-foreground"
							aria-label={t("composer.attach")}
							title={t("composer.attach")}
							onClick={() => fileInputRef.current?.click()}
						>
							<Paperclip className="size-4" />
						</Button>
						<input
							ref={fileInputRef}
							type="file"
							accept="image/*"
							multiple
							className="hidden"
							onChange={(event) => void handleFilesSelected(event.target.files)}
						/>

						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<Button
									type="button"
									variant="ghost"
									size="icon"
									className={cn(
										"size-8 shrink-0 rounded-full",
										approvalMode === "full_access"
											? "text-amber-600 hover:text-amber-600"
											: "text-muted-foreground",
									)}
									aria-label={t("composer.approvalMode")}
									title={`${t("composer.approvalMode")}: ${
										approvalMode === "full_access"
											? t("settings.approval.fullAccess")
											: t("settings.approval.approveForMe")
									}`}
								>
									{approvalMode === "full_access" ? (
										<ShieldAlert className="size-4" />
									) : (
										<ShieldCheck className="size-4" />
									)}
								</Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent align="start">
								<DropdownMenuLabel>{t("composer.approvalMode")}</DropdownMenuLabel>
								<DropdownMenuSeparator />
								<DropdownMenuRadioGroup
									value={approvalMode}
									onValueChange={(value) => onApprovalModeChange(value as ApprovalMode)}
								>
									<DropdownMenuRadioItem value="approve_for_me" className="text-xs">
										{t("settings.approval.approveForMe")}
									</DropdownMenuRadioItem>
									<DropdownMenuRadioItem value="full_access" className="text-xs">
										{t("settings.approval.fullAccess")}
									</DropdownMenuRadioItem>
								</DropdownMenuRadioGroup>
							</DropdownMenuContent>
						</DropdownMenu>

						{/* Right cluster: context ring, compact model selector, then send/stop. */}
						<div className="ml-auto flex min-w-0 items-center gap-1">
							{contextUsage ? <ContextUsageRing usage={contextUsage} /> : null}
							<div className="min-w-0 shrink">
								<ModelSelect
									profiles={profiles}
									value={selectedModelId ?? ""}
									onChange={onSelectModel}
									className="h-7 max-w-[128px] gap-1 rounded-full px-2.5 text-[11px]"
								/>
							</div>
							{running ? (
								<Button
									type="button"
									size="icon"
									variant="destructive"
									className="size-9 shrink-0 rounded-full"
									onClick={onStop}
									aria-label={t("chat.stop")}
									title={t("chat.stop")}
								>
									<Square className="size-4 fill-current" />
								</Button>
							) : (
								<Button
									type="button"
									size="icon"
									className="size-9 shrink-0 rounded-full"
									onClick={() => void handleSend()}
									disabled={!canSend}
									aria-label={t("chat.send")}
									title={t("chat.send")}
								>
									<Send className="size-4" />
								</Button>
							)}
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
