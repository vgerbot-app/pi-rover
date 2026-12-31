import { ChevronDown, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { type TranslateFn, useI18n } from "@/i18n";
import { RoutineFormDialog } from "@/options/components/routine-form-dialog";
import { rpc, subscribeRoutineEvents } from "@/options/routines-client";
import type { Routine, RoutineRun, RoutineRunStatus, RoutineSaveInput } from "@/shared/routines";

function triggerLabel(routine: Routine, t: TranslateFn): string {
	switch (routine.trigger.kind) {
		case "page-load":
			return t("routines.trigger.page-load");
		case "dom-state":
			return t("routines.trigger.dom-state");
		case "interval":
			return `${t("routines.trigger.interval")} · ${routine.trigger.minutes}m`;
		case "browser-start":
			return t("routines.trigger.browser-start");
	}
}

const ACTIVE_RUN_STATUSES: RoutineRunStatus[] = ["running", "awaiting-approval"];

export function RoutinesSection() {
	const { t } = useI18n();
	const [routines, setRoutines] = useState<Routine[]>([]);
	const [runsByRoutine, setRunsByRoutine] = useState<Record<string, RoutineRun[]>>({});
	const [loaded, setLoaded] = useState(false);
	const [dialogOpen, setDialogOpen] = useState(false);
	const [editing, setEditing] = useState<Routine | null>(null);
	const [expandedId, setExpandedId] = useState<string | null>(null);
	const [hint, setHint] = useState<string | null>(null);
	const timerRef = useRef<number | null>(null);

	const refresh = useCallback(async () => {
		const items = await rpc<Routine[]>({ type: "routine.list" });
		setRoutines(items);
		setLoaded(true);
	}, []);

	const refreshRuns = useCallback(async (routineId?: string) => {
		const runs = await rpc<RoutineRun[]>({ type: "routine.runs", routineId, limit: 20 });
		setRunsByRoutine((previous) => {
			if (routineId) return { ...previous, [routineId]: runs };
			const grouped: Record<string, RoutineRun[]> = {};
			for (const run of runs) {
				const bucket = grouped[run.routineId];
				if (bucket) bucket.push(run);
				else grouped[run.routineId] = [run];
			}
			return grouped;
		});
	}, []);

	useEffect(() => {
		void refresh().catch((error) => console.warn("[options] routine list failed", error));
		const unsubscribe = subscribeRoutineEvents((message) => {
			if (message.type === "routine.changed" || message.type === "routine.deleted") void refresh();
			if (message.type === "routine.run" && expandedId === message.run.routineId) {
				void refreshRuns(message.run.routineId);
			}
		});
		return unsubscribe;
	}, [refresh, refreshRuns, expandedId]);

	// Slow fallback polling only while an expanded history has active runs.
	useEffect(() => {
		if (timerRef.current) window.clearInterval(timerRef.current);
		const hasActive = Object.values(runsByRoutine).some((runs) =>
			runs.some((run) => ACTIVE_RUN_STATUSES.includes(run.status)),
		);
		if (!hasActive) return;
		timerRef.current = window.setInterval(() => {
			if (expandedId) void refreshRuns(expandedId);
		}, 5000);
		return () => {
			if (timerRef.current) window.clearInterval(timerRef.current);
		};
	}, [runsByRoutine, expandedId, refreshRuns]);

	const handleToggleEnabled = useCallback(
		async (routine: Routine, enabled: boolean) => {
			await rpc({ type: "routine.set-enabled", routineId: routine.id, enabled });
			await refresh();
		},
		[refresh],
	);

	const handleDelete = useCallback(
		async (routine: Routine) => {
			if (!window.confirm(t("routines.deleteConfirm"))) return;
			await rpc({ type: "routine.delete", routineId: routine.id });
			if (expandedId === routine.id) setExpandedId(null);
			await refresh();
		},
		[expandedId, refresh, t],
	);

	const handleRunNow = useCallback(
		async (routine: Routine) => {
			const data = await rpc<{ runId: string }>({ type: "routine.run-now", routineId: routine.id });
			setHint(t("routines.runNowApprovalHint"));
			setExpandedId(routine.id);
			await refreshRuns(routine.id);
			window.setTimeout(
				() => setHint((current) => (current === t("routines.runNowApprovalHint") ? null : current)),
				6000,
			);
			return data;
		},
		[refreshRuns, t],
	);

	const handleSave = useCallback(
		async (input: RoutineSaveInput) => {
			await rpc<Routine>({ type: "routine.save", input });
			await refresh();
		},
		[refresh],
	);

	const toggleExpanded = useCallback(
		async (routineId: string) => {
			if (expandedId === routineId) {
				setExpandedId(null);
				return;
			}
			setExpandedId(routineId);
			await refreshRuns(routineId);
		},
		[expandedId, refreshRuns],
	);

	return (
		<Card>
			<CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div className="grid gap-1.5">
					<CardTitle>{t("routines.title")}</CardTitle>
					<CardDescription>{t("routines.description")}</CardDescription>
				</div>
				<Button
					size="sm"
					className="shrink-0"
					onClick={() => {
						setEditing(null);
						setDialogOpen(true);
					}}
				>
					<Plus />
					{t("routines.add")}
				</Button>
			</CardHeader>
			<CardContent className="grid gap-3">
				{hint ? (
					<p className="rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">{hint}</p>
				) : null}
				{loaded && routines.length === 0 ? (
					<div className="border-dashed border-input flex flex-col items-center gap-3 rounded-lg border px-6 py-10 text-center">
						<p className="text-muted-foreground text-sm">{t("routines.empty")}</p>
					</div>
				) : null}

				{routines.map((routine) => {
					const expanded = expandedId === routine.id;
					const runs = runsByRoutine[routine.id] ?? [];
					return (
						<div key={routine.id} className="rounded-lg border p-3">
							<div className="flex flex-wrap items-center gap-2">
								<Switch
									checked={routine.enabled}
									onCheckedChange={(checked) => void handleToggleEnabled(routine, checked)}
									aria-label={routine.name}
								/>
								<div className="min-w-0 flex-1">
									<div className="flex items-center gap-2">
										<span className="truncate text-sm font-medium">{routine.name}</span>
										<Badge variant="secondary" className="shrink-0 text-[10px]">
											{triggerLabel(routine, t)}
										</Badge>
										{routine.requireApproval ? (
											<Badge variant="outline" className="shrink-0 text-[10px]">
												{t("routines.approvalBadge")}
											</Badge>
										) : null}
									</div>
									<p className="text-muted-foreground truncate text-xs">{routine.origin}</p>
								</div>
								<Button size="sm" variant="ghost" onClick={() => void handleRunNow(routine)}>
									<Play />
									{t("routines.runNow")}
								</Button>
								<Button
									size="sm"
									variant="ghost"
									onClick={() => {
										setEditing(routine);
										setDialogOpen(true);
									}}
								>
									<Pencil />
									{t("routines.edit")}
								</Button>
								<Button size="sm" variant="ghost" onClick={() => void handleDelete(routine)}>
									<Trash2 />
								</Button>
								<Button
									size="sm"
									variant="ghost"
									onClick={() => void toggleExpanded(routine.id)}
									aria-label={t("runs.title")}
								>
									<ChevronDown
										className={expanded ? "rotate-180 transition-transform" : "transition-transform"}
									/>
								</Button>
							</div>

							{expanded ? (
								<div className="mt-3 grid gap-1.5">
									<h4 className="text-xs font-medium">{t("runs.title")}</h4>
									{runs.length === 0 ? (
										<p className="text-muted-foreground text-xs">{t("runs.empty")}</p>
									) : (
										runs.map((run) => (
											<div key={run.id} className="rounded-md bg-muted/50 p-2 text-xs">
												<div className="flex flex-wrap items-center gap-2">
													<Badge
														variant={
															run.status === "failed" || run.status === "denied"
																? "destructive"
																: "secondary"
														}
														className="text-[10px]"
													>
														{t(`runs.status.${run.status}`)}
													</Badge>
													<span className="text-muted-foreground">{run.triggerSource}</span>
													<span className="text-muted-foreground">
														{new Date(run.startedAt).toLocaleString()}
													</span>
												</div>
												{run.resultSummary ? (
													<p className="mt-1 whitespace-pre-wrap break-words font-mono text-[11px]">
														{run.resultSummary}
													</p>
												) : null}
												{run.error ? (
													<p className="mt-1 break-words text-destructive">{run.error}</p>
												) : null}
											</div>
										))
									)}
								</div>
							) : null}
						</div>
					);
				})}
			</CardContent>

			<RoutineFormDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} onSave={handleSave} />
		</Card>
	);
}
