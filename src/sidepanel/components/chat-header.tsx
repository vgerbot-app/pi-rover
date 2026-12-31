import { Check, ChevronDown, Download, FileJson, Pencil, Plus, Settings, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { getConversation } from "@/background/conversation-store";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import { downloadTextFile } from "@/platform/download";
import { browser } from "@/platform/extension-api";
import {
	buildExportFilename,
	conversationToJson,
	conversationToMarkdown,
	EXPORT_FORMAT_JSON,
	EXPORT_FORMAT_MD,
	type MarkdownLabels,
} from "@/shared/conversation-export";
import type { ConversationRecord } from "@/shared/types";
import type { PortStatus } from "@/sidepanel/hooks/use-port";

interface ChatHeaderProps {
	conversation: ConversationRecord | null;
	connectionStatus: PortStatus;
	onCreate: () => void;
	onRename: (conversationId: string, title: string) => void;
	onDelete: (conversationId: string) => void;
}

export function ChatHeader({ conversation, connectionStatus, onCreate, onRename, onDelete }: ChatHeaderProps) {
	const { t } = useI18n();
	const [editing, setEditing] = useState(false);
	const [draftTitle, setDraftTitle] = useState("");
	const [exportError, setExportError] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);

	const title = conversation?.title?.trim() || t("chat.untitled");

	useEffect(() => {
		if (editing) {
			setDraftTitle(conversation?.title ?? "");
			const id = window.requestAnimationFrame(() => {
				inputRef.current?.focus();
				inputRef.current?.select();
			});
			return () => window.cancelAnimationFrame(id);
		}
	}, [editing, conversation?.title]);

	useEffect(() => {
		setExportError(false);
	}, [conversation?.id]);

	const buildLabels = useCallback(
		(): MarkdownLabels => ({
			exportedAt: t("export.label.exportedAt"),
			createdAt: t("export.label.createdAt"),
			updatedAt: t("export.label.updatedAt"),
			status: t("export.label.status"),
			conversationId: t("export.label.conversationId"),
			mentionedTabs: t("export.label.mentionedTabs"),
			toolInput: t("export.label.toolInput"),
			toolResult: t("export.label.toolResult"),
			thinking: t("export.label.thinking"),
			error: t("export.label.error"),
		}),
		[t],
	);

	const handleExport = useCallback(
		async (format: "md" | "json") => {
			if (!conversation) return;
			try {
				const record = await getConversation(conversation.id);
				if (!record) {
					setExportError(true);
					return;
				}
				const now = Date.now();
				if (format === "json") {
					downloadTextFile(
						buildExportFilename(record.title, "json", now),
						conversationToJson(record, now),
						EXPORT_FORMAT_JSON,
					);
				} else {
					downloadTextFile(
						buildExportFilename(record.title, "md", now),
						conversationToMarkdown(record, buildLabels(), now),
						EXPORT_FORMAT_MD,
					);
				}
				setExportError(false);
			} catch (error) {
				console.warn("[pi-rover] conversation export failed", error);
				setExportError(true);
			}
		},
		[conversation, buildLabels],
	);

	const commitRename = () => {
		const trimmed = draftTitle.trim();
		if (conversation && trimmed && trimmed !== conversation.title) {
			onRename(conversation.id, trimmed);
		}
		setEditing(false);
	};

	return (
		<header className="border-b bg-card/60 px-2 py-2 backdrop-blur">
			<div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
				<div className="flex min-w-0 flex-1 items-center gap-0.5">
					{editing && conversation ? (
						<div className="flex min-w-0 flex-1 items-center gap-1">
							<Input
								ref={inputRef}
								value={draftTitle}
								onChange={(event) => setDraftTitle(event.target.value)}
								onKeyDown={(event) => {
									if (event.key === "Enter") {
										event.preventDefault();
										commitRename();
									} else if (event.key === "Escape") {
										event.preventDefault();
										setEditing(false);
									}
								}}
								className="h-8 min-w-0 flex-1 text-sm"
								aria-label={t("chat.rename")}
							/>
							<Button
								type="button"
								variant="ghost"
								size="icon"
								className="size-7"
								onClick={commitRename}
								aria-label={t("settings.save")}
							>
								<Check className="size-4" />
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="icon"
								className="size-7"
								onClick={() => setEditing(false)}
								aria-label={t("settings.cancel")}
							>
								<X className="size-4" />
							</Button>
						</div>
					) : (
						<>
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<button
										type="button"
										className="flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-left text-sm font-semibold outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
										title={t("chat.rename")}
									>
										<span className="truncate">{title}</span>
										<ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
									</button>
								</DropdownMenuTrigger>
								<DropdownMenuContent align="start" className="min-w-44">
									<DropdownMenuItem disabled={!conversation} onSelect={() => setEditing(true)}>
										<Pencil className="size-3.5" />
										{t("chat.rename")}
									</DropdownMenuItem>
									<DropdownMenuItem disabled={!conversation} onSelect={() => void handleExport("md")}>
										<Download className="size-3.5" />
										{t("chat.exportMarkdown")}
									</DropdownMenuItem>
									<DropdownMenuItem disabled={!conversation} onSelect={() => void handleExport("json")}>
										<FileJson className="size-3.5" />
										{t("chat.exportJson")}
									</DropdownMenuItem>
									<DropdownMenuSeparator />
									<DropdownMenuItem
										disabled={!conversation}
										variant="destructive"
										onSelect={() => conversation && onDelete(conversation.id)}
									>
										<Trash2 className="size-3.5" />
										{t("chat.delete")}
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
							{connectionStatus !== "connected" ? (
								<span
									className={cn(
										"pi-sp-dot-pulse size-2 shrink-0 rounded-full",
										connectionStatus === "connecting" ? "bg-amber-500" : "bg-destructive",
									)}
									title={connectionStatus === "connecting" ? t("chat.connecting") : t("chat.reconnecting")}
								/>
							) : null}
						</>
					)}
				</div>

				<div className="flex shrink-0 items-center gap-1">
					<Button
						type="button"
						variant="ghost"
						size="icon"
						className="size-8"
						onClick={onCreate}
						aria-label={t("chat.new")}
						title={t("chat.new")}
					>
						<Plus className="size-4" />
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						className="size-8"
						onClick={() => void browser.runtime.openOptionsPage()}
						aria-label={t("app.settings")}
						title={t("app.settings")}
					>
						<Settings className="size-4" />
					</Button>
				</div>
			</div>
			{exportError ? (
				<p role="alert" className="px-1.5 pb-1 text-[11px] text-destructive">
					{t("chat.exportFailed")}
				</p>
			) : null}
		</header>
	);
}
