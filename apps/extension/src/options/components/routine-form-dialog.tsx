import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n";
import { Field } from "@/options/components/field";
import type {
	DomWaitSpec,
	Routine,
	RoutineAction,
	RoutineRisk,
	RoutineSaveInput,
	RoutineStep,
	RoutineTrigger,
} from "@/shared/routines";

interface RoutineFormDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	editing: Routine | null;
	onSave: (input: RoutineSaveInput) => Promise<void>;
}

type TriggerKind = RoutineTrigger["kind"];
type ActionKind = RoutineAction["kind"];
type WaitKind = DomWaitSpec["kind"];

interface FormState {
	name: string;
	origin: string;
	triggerKind: TriggerKind;
	urlGlobsText: string;
	minutes: string;
	waitKind: WaitKind;
	waitSelector: string;
	waitExpression: string;
	stableMs: string;
	timeoutMs: string;
	conditionEnabled: boolean;
	conditionKind: WaitKind;
	conditionSelector: string;
	conditionExpression: string;
	actionKind: ActionKind;
	code: string;
	stepsJson: string;
	notifyTitle: string;
	notifyBody: string;
	risk: RoutineRisk;
	requireApproval: boolean;
	cooldownMs: string;
	maxRunsPerDay: string;
}

function waitToFields(wait: DomWaitSpec | undefined): { kind: WaitKind; selector: string; expression: string } {
	if (!wait) return { kind: "selector", selector: "", expression: "" };
	if (wait.kind === "js") return { kind: "js", selector: "", expression: wait.expression };
	return { kind: wait.kind, selector: wait.selector, expression: "" };
}

function toFormState(routine: Routine | null): FormState {
	const trigger = routine?.trigger;
	const waitFields = waitToFields(trigger?.kind === "dom-state" ? trigger.wait : undefined);
	const conditionFields = waitToFields(routine?.condition);
	const action = routine?.action;
	return {
		name: routine?.name ?? "",
		origin: routine?.origin ?? "",
		triggerKind: trigger?.kind ?? "page-load",
		urlGlobsText:
			trigger && (trigger.kind === "page-load" || trigger.kind === "dom-state") ? trigger.urlGlobs.join("\n") : "",
		minutes: trigger?.kind === "interval" ? String(trigger.minutes) : "5",
		waitKind: waitFields.kind,
		waitSelector: waitFields.selector,
		waitExpression: waitFields.expression,
		stableMs: trigger?.kind === "dom-state" && trigger.stableMs ? String(trigger.stableMs) : "",
		timeoutMs: trigger?.kind === "dom-state" && trigger.timeoutMs ? String(trigger.timeoutMs) : "",
		conditionEnabled: Boolean(routine?.condition),
		conditionKind: conditionFields.kind,
		conditionSelector: conditionFields.selector,
		conditionExpression: conditionFields.expression,
		actionKind: action?.kind ?? "script",
		code: action?.kind === "script" ? action.code : "",
		stepsJson: action?.kind === "steps" ? JSON.stringify(action.steps, null, 2) : "",
		notifyTitle: action?.kind === "notify" ? action.title : "",
		notifyBody: action?.kind === "notify" ? action.body : "",
		risk: routine?.risk ?? "page-script",
		requireApproval: routine?.requireApproval ?? false,
		cooldownMs: String(routine?.cooldownMs ?? 30_000),
		maxRunsPerDay: String(routine?.maxRunsPerDay ?? 20),
	};
}

function buildWait(kind: WaitKind, selector: string, expression: string): DomWaitSpec {
	if (kind === "js") return { kind: "js", expression };
	if (kind === "selector-enabled") return { kind: "selector-enabled", selector };
	return { kind: "selector", selector };
}

export function RoutineFormDialog({ open, onOpenChange, editing, onSave }: RoutineFormDialogProps) {
	const { t } = useI18n();
	const [form, setForm] = useState<FormState>(() => toFormState(editing));
	const [formError, setFormError] = useState<string | null>(null);
	const [stepsError, setStepsError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		if (open) {
			setForm(toFormState(editing));
			setFormError(null);
			setStepsError(null);
			setSaving(false);
		}
	}, [open, editing]);

	const update = <K extends keyof FormState>(key: K, value: FormState[K]) =>
		setForm((previous) => ({ ...previous, [key]: value }));

	const pageScriptCombo = form.triggerKind === "page-load" && form.actionKind === "script";
	const approvalForced = !pageScriptCombo;

	const handleSave = async () => {
		setFormError(null);
		setStepsError(null);

		let steps: RoutineStep[] | null = null;
		if (form.actionKind === "steps") {
			try {
				const parsed = JSON.parse(form.stepsJson) as unknown;
				if (!Array.isArray(parsed)) throw new Error("steps must be a JSON array");
				steps = parsed as RoutineStep[];
			} catch (error) {
				setStepsError(error instanceof Error ? error.message : String(error));
				return;
			}
		}

		const globs = form.urlGlobsText
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line.length > 0);

		let trigger: RoutineTrigger;
		if (form.triggerKind === "page-load") {
			trigger = { kind: "page-load", urlGlobs: globs };
		} else if (form.triggerKind === "dom-state") {
			trigger = {
				kind: "dom-state",
				urlGlobs: globs,
				wait: buildWait(form.waitKind, form.waitSelector.trim(), form.waitExpression.trim()),
				...(form.stableMs ? { stableMs: Number(form.stableMs) } : {}),
				...(form.timeoutMs ? { timeoutMs: Number(form.timeoutMs) } : {}),
			};
		} else if (form.triggerKind === "interval") {
			trigger = { kind: "interval", minutes: Number(form.minutes) };
		} else {
			trigger = { kind: "browser-start" };
		}

		let action: RoutineAction;
		if (form.actionKind === "script") action = { kind: "script", code: form.code };
		else if (form.actionKind === "steps") action = { kind: "steps", steps: steps as RoutineStep[] };
		else action = { kind: "notify", title: form.notifyTitle, body: form.notifyBody };

		const input: RoutineSaveInput = {
			...(editing ? { id: editing.id } : {}),
			name: form.name,
			origin: form.origin,
			trigger,
			...(form.conditionEnabled && form.triggerKind === "page-load"
				? {
						condition: buildWait(
							form.conditionKind,
							form.conditionSelector.trim(),
							form.conditionExpression.trim(),
						),
					}
				: {}),
			action,
			risk: form.risk,
			requireApproval: approvalForced ? true : form.requireApproval,
			cooldownMs: Number(form.cooldownMs),
			maxRunsPerDay: Number(form.maxRunsPerDay),
			sourceConversationId: editing?.sourceConversationId ?? "options",
		};

		setSaving(true);
		try {
			await onSave(input);
			onOpenChange(false);
		} catch (error) {
			setFormError(error instanceof Error ? error.message : String(error));
			setSaving(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
				<DialogHeader>
					<DialogTitle>{editing ? t("routines.edit") : t("routines.add")}</DialogTitle>
					<DialogDescription>{t("routines.description")}</DialogDescription>
				</DialogHeader>

				<div className="grid gap-3">
					<Field label={t("routines.field.name")} required>
						<Input value={form.name} onChange={(e) => update("name", e.target.value)} maxLength={80} />
					</Field>

					<Field label={t("routines.field.origin")} required hint={t("routines.field.originHint")}>
						<Input
							value={form.origin}
							onChange={(e) => update("origin", e.target.value)}
							placeholder="https://example.com"
						/>
					</Field>

					<div className="grid grid-cols-2 gap-3">
						<Field label={t("routines.field.trigger")}>
							<Select
								value={form.triggerKind}
								onValueChange={(value) => update("triggerKind", value as TriggerKind)}
							>
								<SelectTrigger className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="page-load">{t("routines.trigger.page-load")}</SelectItem>
									<SelectItem value="dom-state">{t("routines.trigger.dom-state")}</SelectItem>
									<SelectItem value="interval">{t("routines.trigger.interval")}</SelectItem>
									<SelectItem value="browser-start">{t("routines.trigger.browser-start")}</SelectItem>
								</SelectContent>
							</Select>
						</Field>
						{form.triggerKind === "interval" ? (
							<Field label={t("routines.field.minutes")}>
								<Input
									type="number"
									min={1}
									max={1440}
									value={form.minutes}
									onChange={(e) => update("minutes", e.target.value)}
								/>
							</Field>
						) : null}
					</div>

					{form.triggerKind === "page-load" || form.triggerKind === "dom-state" ? (
						<Field label={t("routines.field.globs")} hint={t("routines.field.globsHint")}>
							<Textarea
								rows={2}
								className="font-mono text-xs"
								value={form.urlGlobsText}
								onChange={(e) => update("urlGlobsText", e.target.value)}
								placeholder="*://example.com/*"
							/>
						</Field>
					) : null}

					{form.triggerKind === "dom-state" ? (
						<div className="grid gap-3 rounded-md border p-3">
							<Field label={t("routines.field.waitKind")}>
								<Select value={form.waitKind} onValueChange={(value) => update("waitKind", value as WaitKind)}>
									<SelectTrigger className="w-full">
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="selector">{t("routines.wait.selector")}</SelectItem>
										<SelectItem value="selector-enabled">{t("routines.wait.selectorEnabled")}</SelectItem>
										<SelectItem value="js">{t("routines.wait.js")}</SelectItem>
									</SelectContent>
								</Select>
							</Field>
							{form.waitKind === "js" ? (
								<Field label={t("routines.field.expression")}>
									<Textarea
										rows={3}
										className="font-mono text-xs"
										value={form.waitExpression}
										onChange={(e) => update("waitExpression", e.target.value)}
									/>
								</Field>
							) : (
								<Field label={t("routines.field.selector")}>
									<Input
										className="font-mono text-xs"
										value={form.waitSelector}
										onChange={(e) => update("waitSelector", e.target.value)}
									/>
								</Field>
							)}
							<div className="grid grid-cols-2 gap-3">
								<Field label={t("routines.field.stableMs")}>
									<Input
										type="number"
										min={0}
										max={5000}
										value={form.stableMs}
										onChange={(e) => update("stableMs", e.target.value)}
									/>
								</Field>
								<Field label={t("routines.field.timeoutMs")}>
									<Input
										type="number"
										min={5000}
										max={1_800_000}
										value={form.timeoutMs}
										onChange={(e) => update("timeoutMs", e.target.value)}
									/>
								</Field>
							</div>
						</div>
					) : null}

					{form.triggerKind === "page-load" ? (
						<div className="grid gap-2 rounded-md border p-3">
							<div className="flex items-center justify-between">
								<Label>{t("routines.field.condition")}</Label>
								<Switch
									checked={form.conditionEnabled}
									onCheckedChange={(checked) => update("conditionEnabled", checked)}
								/>
							</div>
							{form.conditionEnabled ? (
								<>
									<Select
										value={form.conditionKind}
										onValueChange={(value) => update("conditionKind", value as WaitKind)}
									>
										<SelectTrigger className="w-full">
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value="selector">{t("routines.wait.selector")}</SelectItem>
											<SelectItem value="selector-enabled">{t("routines.wait.selectorEnabled")}</SelectItem>
											<SelectItem value="js">{t("routines.wait.js")}</SelectItem>
										</SelectContent>
									</Select>
									{form.conditionKind === "js" ? (
										<Textarea
											rows={2}
											className="font-mono text-xs"
											value={form.conditionExpression}
											onChange={(e) => update("conditionExpression", e.target.value)}
										/>
									) : (
										<Input
											className="font-mono text-xs"
											value={form.conditionSelector}
											onChange={(e) => update("conditionSelector", e.target.value)}
										/>
									)}
								</>
							) : null}
						</div>
					) : null}

					<Field label={t("routines.field.action")}>
						<Select value={form.actionKind} onValueChange={(value) => update("actionKind", value as ActionKind)}>
							<SelectTrigger className="w-full">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="script">{t("routines.action.script")}</SelectItem>
								<SelectItem value="steps">{t("routines.action.steps")}</SelectItem>
								<SelectItem value="notify">{t("routines.action.notify")}</SelectItem>
							</SelectContent>
						</Select>
					</Field>

					{form.actionKind === "script" ? (
						<Field label={t("routines.field.code")}>
							<Textarea
								rows={8}
								className="font-mono text-xs"
								value={form.code}
								onChange={(e) => update("code", e.target.value)}
							/>
						</Field>
					) : null}
					{form.actionKind === "steps" ? (
						<Field label={t("routines.field.stepsJson")} error={stepsError}>
							<Textarea
								rows={8}
								className="font-mono text-xs"
								value={form.stepsJson}
								onChange={(e) => update("stepsJson", e.target.value)}
								placeholder='[{"kind":"click","locator":{"by":"selector","selector":"#buy"}}]'
							/>
						</Field>
					) : null}
					{form.actionKind === "notify" ? (
						<div className="grid gap-3">
							<Field label={t("routines.field.notifyTitle")}>
								<Input
									value={form.notifyTitle}
									onChange={(e) => update("notifyTitle", e.target.value)}
									maxLength={120}
								/>
							</Field>
							<Field label={t("routines.field.notifyBody")}>
								<Textarea
									rows={2}
									value={form.notifyBody}
									onChange={(e) => update("notifyBody", e.target.value)}
								/>
							</Field>
						</div>
					) : null}

					<div className="grid grid-cols-2 gap-3">
						<Field label={t("routines.field.risk")}>
							<Select value={form.risk} onValueChange={(value) => update("risk", value as RoutineRisk)}>
								<SelectTrigger className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="page-script">page-script</SelectItem>
									<SelectItem value="read-only">read-only</SelectItem>
									<SelectItem value="mutating">mutating</SelectItem>
									<SelectItem value="irreversible">irreversible</SelectItem>
								</SelectContent>
							</Select>
						</Field>
						<Field
							label={t("routines.field.requireApproval")}
							hint={approvalForced ? t("routines.field.approvalForced") : undefined}
						>
							<div className="flex h-9 items-center">
								<Switch
									checked={approvalForced || form.requireApproval}
									disabled={approvalForced}
									onCheckedChange={(checked) => update("requireApproval", checked)}
								/>
							</div>
						</Field>
					</div>

					<div className="grid grid-cols-2 gap-3">
						<Field label={t("routines.field.cooldown")}>
							<Input
								type="number"
								min={0}
								max={3_600_000}
								value={form.cooldownMs}
								onChange={(e) => update("cooldownMs", e.target.value)}
							/>
						</Field>
						<Field label={t("routines.field.maxRuns")}>
							<Input
								type="number"
								min={1}
								max={200}
								value={form.maxRunsPerDay}
								onChange={(e) => update("maxRunsPerDay", e.target.value)}
							/>
						</Field>
					</div>

					{formError ? <p className="text-destructive text-xs">{formError}</p> : null}
				</div>

				<DialogFooter>
					<Button variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>
						{t("routineSave.cancel")}
					</Button>
					<Button onClick={() => void handleSave()} disabled={saving}>
						{saving ? t("common.loading") : t("common.confirm")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
