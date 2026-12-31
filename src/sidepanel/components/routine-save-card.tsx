import { CheckCircle2, Workflow } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { browser } from "@/platform/extension-api";
import type { RoutineSaveRequestMessage } from "@/shared/protocol";

type SaveDecision = "save" | "cancel";

interface RoutineSaveCardProps {
	request: RoutineSaveRequestMessage;
	onRespond: (requestId: string, decision: SaveDecision) => void;
	onDismiss: (requestId: string) => void;
}

const DISMISS_DELAY_MS = 1_200;

/** Confirmation card for an agent-proposed routine, with collapsible full code/steps. */
export function RoutineSaveCard({ request, onRespond, onDismiss }: RoutineSaveCardProps) {
	const { t } = useI18n();
	const [decision, setDecision] = useState<SaveDecision | null>(null);
	const routine = request.routine;

	useEffect(() => {
		if (!decision) return;
		const timer = window.setTimeout(() => onDismiss(request.requestId), DISMISS_DELAY_MS);
		return () => window.clearTimeout(timer);
	}, [decision, onDismiss, request.requestId]);

	const handleClick = (next: SaveDecision) => {
		if (decision) return;
		setDecision(next);
		onRespond(request.requestId, next);
	};

	const openSettingsEditor = () => {
		// Hash is read once by OptionsApp on mount; opening the URL directly targets the Automations tab.
		void browser.tabs.create({ url: browser.runtime.getURL("options.html#routines") });
	};

	return (
		<div
			role="dialog"
			aria-label={t("routineSave.title")}
			className="rounded-lg border border-amber-500/40 bg-amber-50 p-2.5 text-sm dark:bg-amber-950/30"
		>
			<div className="flex items-center gap-2 font-medium text-amber-900 dark:text-amber-200">
				<Workflow className="size-4 shrink-0" />
				<span className="flex-1">
					{request.isUpdate ? t("routineSave.updateTitle") : t("routineSave.createTitle")}
				</span>
				{decision === "save" ? (
					<span className="flex items-center gap-1 text-xs font-normal text-amber-700 dark:text-amber-300">
						<CheckCircle2 className="size-3.5" />
						{t("routineSave.saved")}
					</span>
				) : null}
			</div>

			<div className="mt-1.5 whitespace-pre-wrap break-words rounded-md bg-background/70 p-1.5 font-mono text-[11px]">
				{request.summary}
			</div>

			<details className="mt-1.5 text-xs">
				<summary className="cursor-pointer select-none text-muted-foreground">{t("routineSave.details")}</summary>
				<pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-background/70 p-1.5 font-mono text-[11px]">
					{JSON.stringify(routine.action, null, 2)}
				</pre>
			</details>

			<div className="mt-2 flex flex-wrap gap-1.5">
				<Button size="sm" onClick={() => handleClick("save")} disabled={decision !== null}>
					{t("routineSave.save")}
				</Button>
				<Button size="sm" variant="secondary" onClick={() => handleClick("cancel")} disabled={decision !== null}>
					{t("routineSave.cancel")}
				</Button>
				<Button size="sm" variant="ghost" onClick={openSettingsEditor} disabled={decision !== null}>
					{t("routineSave.editInSettings")}
				</Button>
			</div>
		</div>
	);
}
