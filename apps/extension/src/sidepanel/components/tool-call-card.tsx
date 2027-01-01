import { AlertTriangle, CheckCircle2, Loader2, Wrench } from "lucide-react";
import { useI18n } from "@/i18n";
import type { ZhKey } from "@/i18n/zh-CN";
import { cn } from "@/lib/cn";

export type ToolCallStatus = "running" | "done" | "error";

export interface ToolCallCardProps {
	toolName: string;
	args?: unknown;
	status?: ToolCallStatus;
	resultText?: string;
	/** Fully formed data URLs (`data:<mime>;base64,...`). */
	imageDataUrls?: string[];
	isError?: boolean;
	className?: string;
}

const ARGS_LIMIT = 600;
const RESULT_LIMIT = 1_200;

/** Localized tool name with a stable fallback to the raw tool identifier. */
export function useToolDisplayName(toolName: string): string {
	const { t } = useI18n();
	const key = `tool.${toolName}` as ZhKey;
	const translated = t(key);
	return translated === key ? toolName : translated;
}

function formatArgs(args: unknown): string | null {
	if (args === undefined || args === null) return null;
	if (typeof args === "string") return args.length > 0 ? args : null;
	try {
		return JSON.stringify(args, null, 2);
	} catch {
		return String(args);
	}
}

function truncate(text: string, limit: number): string {
	return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

export function ToolCallCard({
	toolName,
	args,
	status,
	resultText,
	imageDataUrls,
	isError,
	className,
}: ToolCallCardProps) {
	const { t } = useI18n();
	const displayName = useToolDisplayName(toolName);
	const argsText = formatArgs(args);
	const effectiveStatus: ToolCallStatus | undefined =
		status ?? (isError ? "error" : resultText !== undefined || imageDataUrls?.length ? "done" : undefined);
	const hasImages = !!imageDataUrls && imageDataUrls.length > 0;
	const trimmedResult = resultText ? truncate(resultText, RESULT_LIMIT) : "";

	return (
		<div
			className={cn(
				"rounded-lg border bg-muted/30 px-2.5 py-2 text-sm",
				effectiveStatus === "error" && "border-destructive/40 bg-destructive/5",
				className,
			)}
		>
			<div className="flex items-center gap-2">
				<Wrench className="size-3.5 shrink-0 text-muted-foreground" />
				<span className="min-w-0 flex-1 truncate font-medium" title={toolName}>
					{displayName}
				</span>
				{effectiveStatus === "running" ? (
					<span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
						<Loader2 className="size-3.5 animate-spin" />
						{t("tool.running")}
					</span>
				) : effectiveStatus === "error" ? (
					<span className="flex shrink-0 items-center gap-1 text-[11px] text-destructive">
						<AlertTriangle className="size-3.5" />
						{t("tool.error")}
					</span>
				) : effectiveStatus === "done" ? (
					<span className="flex shrink-0 items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
						<CheckCircle2 className="size-3.5" />
						{t("tool.done")}
					</span>
				) : null}
			</div>

			{argsText ? (
				<pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-background/70 p-1.5 font-mono text-[11px] leading-relaxed text-muted-foreground">
					{truncate(argsText, ARGS_LIMIT)}
				</pre>
			) : null}

			{trimmedResult ? (
				<pre
					className={cn(
						"mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-background/70 p-1.5 font-mono text-[11px] leading-relaxed",
						effectiveStatus === "error" ? "text-destructive" : "text-foreground/80",
					)}
				>
					{trimmedResult}
				</pre>
			) : null}

			{hasImages ? (
				<div className="mt-1.5 flex flex-wrap gap-2">
					{imageDataUrls.map((src) => (
						<a
							key={src}
							href={src}
							target="_blank"
							rel="noreferrer"
							title={t("tool.screenshot")}
							className="block overflow-hidden rounded-md border bg-background transition-opacity hover:opacity-90"
						>
							<img src={src} alt={displayName} className="max-h-48 w-auto max-w-full object-contain" />
						</a>
					))}
				</div>
			) : null}
		</div>
	);
}
