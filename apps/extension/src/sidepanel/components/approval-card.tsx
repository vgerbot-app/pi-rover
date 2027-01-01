import { AlertTriangle, CheckCircle2, ShieldQuestion } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import type { PermissionRequestMessage, PermissionRespondParams } from "@/shared/protocol";
import { useToolDisplayName } from "@/sidepanel/components/tool-call-card";

type Decision = PermissionRespondParams["decision"];

interface ApprovalCardProps {
	request: PermissionRequestMessage;
	onRespond: (requestId: string, decision: Decision) => void;
	/** Called after the decided state has been shown briefly, so the queue can advance. */
	onDismiss: (requestId: string) => void;
}

const PREVIEW_LIMIT = 300;
const DISMISS_DELAY_MS = 1_600;

function truncatePreview(text: string | undefined): string {
	if (!text) return "";
	return text.length > PREVIEW_LIMIT ? `${text.slice(0, PREVIEW_LIMIT)}…` : text;
}

export function ApprovalCard({ request, onRespond, onDismiss }: ApprovalCardProps) {
	const { t } = useI18n();
	const preview = request.request;
	const displayName = useToolDisplayName(preview.toolName);
	const [decision, setDecision] = useState<Decision | null>(null);

	useEffect(() => {
		if (!decision) return;
		const timer = window.setTimeout(() => onDismiss(request.requestId), DISMISS_DELAY_MS);
		return () => window.clearTimeout(timer);
	}, [decision, onDismiss, request.requestId]);

	const handleClick = (next: Decision) => {
		if (decision) return;
		setDecision(next);
		onRespond(request.requestId, next);
	};

	const isRoutine = preview.source === "routine";
	const routineTitle = preview.routineName ?? preview.toolName;

	const decidedLabel =
		decision === "allow_once"
			? t("approval.allowedOnce")
			: decision === "allow_domain"
				? t("approval.allowedDomain")
				: decision === "deny"
					? t("approval.denied")
					: "";

	return (
		<div
			role="alertdialog"
			aria-label={t("approval.title")}
			className="rounded-lg border border-amber-500/40 bg-amber-50 p-2.5 text-sm dark:bg-amber-950/30"
		>
			<div className="flex items-center gap-2 font-medium text-amber-900 dark:text-amber-200">
				{isRoutine ? <AlertTriangle className="size-4 shrink-0" /> : <ShieldQuestion className="size-4 shrink-0" />}
				<span className="flex-1">{isRoutine ? routineTitle : t("approval.title")}</span>
				{decision ? (
					<span className="flex items-center gap-1 text-xs font-normal text-amber-700 dark:text-amber-300">
						<CheckCircle2 className="size-3.5" />
						{decidedLabel}
					</span>
				) : null}
			</div>

			{isRoutine && preview.routineRisk === "irreversible" ? (
				<p className="mt-1.5 flex items-center gap-1 rounded-md bg-red-500/15 p-1.5 text-xs font-medium text-red-700 dark:text-red-300">
					<AlertTriangle className="size-3.5 shrink-0" />
					{t("routineApproval.irreversibleWarning")}
				</p>
			) : null}

			<dl className="mt-1.5 space-y-1 text-xs">
				{!isRoutine ? (
					<div className="flex gap-1.5">
						<dt className="shrink-0 text-muted-foreground">{t("approval.tool")}:</dt>
						<dd className="min-w-0 break-words font-mono">{displayName}</dd>
					</div>
				) : null}
				<div className="flex gap-1.5">
					<dt className="shrink-0 text-muted-foreground">{t("approval.target")}:</dt>
					<dd className="min-w-0 break-all">{preview.target}</dd>
				</div>
				{preview.url ? (
					<div className="flex gap-1.5">
						<dt className="shrink-0 text-muted-foreground">{t("approval.url")}:</dt>
						<dd className="min-w-0 break-all text-muted-foreground">{preview.url}</dd>
					</div>
				) : null}
				{preview.ref ? (
					<div className="flex gap-1.5">
						<dt className="shrink-0 text-muted-foreground">{t("approval.ref")}:</dt>
						<dd className="min-w-0 break-all font-mono text-muted-foreground">{preview.ref}</dd>
					</div>
				) : null}
				{preview.preview ? (
					<div className="pt-0.5">
						<dt className="text-muted-foreground">
							{isRoutine ? t("routineApproval.summary") : t("approval.preview")}:
						</dt>
						<dd className="mt-0.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-background/70 p-1.5 font-mono text-[11px]">
							{truncatePreview(preview.preview)}
						</dd>
					</div>
				) : null}
			</dl>

			<div className={cn("mt-2 flex flex-wrap gap-1.5", decision && "pointer-events-none opacity-60")}>
				<Button size="sm" onClick={() => handleClick("allow_once")} disabled={decision !== null}>
					{t("approval.allowOnce")}
				</Button>
				{!isRoutine ? (
					<Button
						size="sm"
						variant="secondary"
						onClick={() => handleClick("allow_domain")}
						disabled={decision !== null}
					>
						{t("approval.allowDomain")}
					</Button>
				) : null}
				<Button size="sm" variant="destructive" onClick={() => handleClick("deny")} disabled={decision !== null}>
					{t("approval.deny")}
				</Button>
			</div>
		</div>
	);
}
