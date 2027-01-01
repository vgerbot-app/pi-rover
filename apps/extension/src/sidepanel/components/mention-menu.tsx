import { Globe } from "lucide-react";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import type { MentionedTab } from "@/shared/types";

export type MentionViewTab = MentionedTab;

interface MentionMenuProps {
	tabs: MentionViewTab[];
	activeIndex: number;
	onSelect: (tab: MentionViewTab) => void;
	onHover: (index: number) => void;
}

export function MentionMenu({ tabs, activeIndex, onSelect, onHover }: MentionMenuProps) {
	const { t } = useI18n();

	return (
		<div
			role="listbox"
			aria-label={t("mention.placeholder")}
			className="pi-sp-menu-enter absolute bottom-full left-0 right-0 z-50 mb-2 max-h-64 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
		>
			<div className="px-2 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">@</div>
			{tabs.length === 0 ? (
				<div className="px-2 py-3 text-center text-xs text-muted-foreground">{t("mention.empty")}</div>
			) : (
				tabs.map((tab, index) => {
					const active = index === activeIndex;
					return (
						<button
							key={tab.tabId}
							type="button"
							role="option"
							aria-selected={active}
							title={tab.url}
							onMouseDown={(event) => event.preventDefault()}
							onClick={() => onSelect(tab)}
							onMouseEnter={() => onHover(index)}
							className={cn(
								"flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
								active ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
							)}
						>
							<Globe className="size-3.5 shrink-0 text-muted-foreground" />
							<span className="min-w-0 flex-1">
								<span className="block truncate font-medium">{tab.title || tab.url}</span>
								<span className="block truncate text-[11px] text-muted-foreground">{tab.url}</span>
							</span>
						</button>
					);
				})
			)}
		</div>
	);
}
