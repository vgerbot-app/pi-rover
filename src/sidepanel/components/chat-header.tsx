import { Check, ChevronDown, Pencil, Plus, Settings, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
import { browser } from "@/platform/extension-api";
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
		</header>
	);
}
