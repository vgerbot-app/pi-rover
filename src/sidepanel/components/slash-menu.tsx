import { Sparkles, Terminal, Zap } from "lucide-react";
import { useI18n } from "@/i18n";
import type { ZhKey } from "@/i18n/zh-CN";
import { cn } from "@/lib/cn";
import type { Skill } from "@/shared/types";

export type SlashItemKind = "skill" | "command" | "action";
export type SlashGroupId = "skills" | "commands" | "actions";

export interface SlashViewItem {
	key: string;
	group: SlashGroupId;
	kind: SlashItemKind;
	/** Canonical token including leading slash, e.g. `/greet`. */
	slash: string;
	name: string;
	description?: string;
	skill?: Skill;
}

export interface SlashMenuGroup {
	id: SlashGroupId;
	items: SlashViewItem[];
}

interface SlashMenuProps {
	groups: SlashMenuGroup[];
	/** Flat index across all groups, matching keyboard navigation. */
	activeIndex: number;
	onSelect: (item: SlashViewItem) => void;
	onHover: (flatIndex: number) => void;
}

const GROUP_LABEL_KEY: Record<SlashGroupId, ZhKey> = {
	skills: "slash.groups.skills",
	commands: "slash.groups.commands",
	actions: "slash.groups.actions",
};

function GroupIcon({ group }: { group: SlashGroupId }) {
	if (group === "skills") return <Sparkles className="size-3.5 shrink-0 text-muted-foreground" />;
	if (group === "commands") return <Terminal className="size-3.5 shrink-0 text-muted-foreground" />;
	return <Zap className="size-3.5 shrink-0 text-muted-foreground" />;
}

export function SlashMenu({ groups, activeIndex, onSelect, onHover }: SlashMenuProps) {
	const { t } = useI18n();
	let flatIndex = -1;

	return (
		<div
			role="listbox"
			aria-label={t("slash.menu")}
			className="pi-sp-menu-enter absolute bottom-full left-0 right-0 z-50 mb-2 max-h-72 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
		>
			{groups.map((group) => (
				<div key={group.id} className="py-0.5">
					<div className="flex items-center gap-1.5 px-2 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
						<GroupIcon group={group.id} />
						<span>{t(GROUP_LABEL_KEY[group.id])}</span>
					</div>
					{group.items.map((item) => {
						flatIndex += 1;
						const index = flatIndex;
						const active = index === activeIndex;
						return (
							<button
								key={item.key}
								type="button"
								role="option"
								aria-selected={active}
								// Mouse press must not steal focus from the textarea before click handling.
								onMouseDown={(event) => event.preventDefault()}
								onClick={() => onSelect(item)}
								onMouseEnter={() => onHover(index)}
								className={cn(
									"flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm",
									active ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
								)}
							>
								<span className="min-w-0 flex-1">
									<span className="flex items-baseline gap-2">
										<span className="truncate font-medium">{item.name}</span>
										<span className="shrink-0 font-mono text-[11px] text-muted-foreground">{item.slash}</span>
									</span>
									{item.description ? (
										<span className="mt-0.5 block truncate text-xs text-muted-foreground">
											{item.description}
										</span>
									) : null}
								</span>
							</button>
						);
					})}
				</div>
			))}
		</div>
	);
}
