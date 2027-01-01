import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";

export type TestStatus =
	| { state: "idle" }
	| { state: "testing" }
	| { state: "success"; message: string }
	| { state: "error"; message: string };

/** Inline connection-test feedback shared by the model and MCP forms. */
export function TestStatusBanner({ status, className }: { status: TestStatus; className?: string }) {
	const { t } = useI18n();
	if (status.state === "idle") return null;

	return (
		<output
			className={cn(
				"flex items-start gap-2 rounded-md border px-3 py-2 text-xs leading-relaxed",
				status.state === "testing" && "border-border bg-muted text-muted-foreground",
				status.state === "success" &&
					"border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
				status.state === "error" && "border-destructive/30 bg-destructive/10 text-destructive",
				className,
			)}
		>
			{status.state === "testing" ? (
				<Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin" />
			) : status.state === "success" ? (
				<CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
			) : (
				<XCircle className="mt-0.5 size-3.5 shrink-0" />
			)}
			<span className="min-w-0 break-words">
				{status.state === "testing" ? t("settings.testing") : status.message}
			</span>
		</output>
	);
}
