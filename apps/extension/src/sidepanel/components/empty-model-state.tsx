import { Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import { browser } from "@/platform/extension-api";

interface EmptyModelStateProps {
	/** Compact inline rendering for the chat header; full card by default. */
	compact?: boolean;
	className?: string;
}

export function EmptyModelState({ compact = false, className }: EmptyModelStateProps) {
	const { t } = useI18n();
	return (
		<div
			className={cn(
				"flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-muted/30 text-center",
				compact ? "px-2 py-1.5" : "px-6 py-8",
				className,
			)}
		>
			<p className={cn("text-muted-foreground", compact ? "text-[11px] leading-tight" : "text-sm")}>
				{t("chat.modelMissing")}
			</p>
			<Button
				type="button"
				variant="outline"
				size={compact ? "sm" : "default"}
				onClick={() => void browser.runtime.openOptionsPage()}
			>
				<Settings className="size-3.5" />
				{t("chat.openSettings")}
			</Button>
		</div>
	);
}
