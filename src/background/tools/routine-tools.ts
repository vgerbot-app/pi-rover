// Agent tools for persisting and operating routines. Save goes through a user confirmation card.
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { arr, bool, num, obj, opt, str, union } from "@earendil-works/pi-schema";
import type { RoutineStorePort } from "@/background/routines/engine";
import { buildRoutineFromInput } from "@/background/routines/normalize";
import { requestRoutineSaveConfirmation } from "@/background/routines/save-confirmation";
import { textResult } from "@/background/tools/tool-result";
import type { SwToUiMessage } from "@/shared/protocol";
import { summarizeRoutine, validateRoutineInput } from "@/shared/routine-match";
import type { Routine, RoutineSaveInput } from "@/shared/routines";

export interface RoutineToolDeps {
	conversationId: string;
	broadcast: (message: SwToUiMessage) => void;
	store: RoutineStorePort;
	onRoutinesChanged: () => Promise<void>;
	runRoutineNow: (routineId: string) => Promise<{ runId: string }>;
}

const waitSpecSchema = union([
	obj({ kind: str({ description: '"selector"' }), selector: str() }),
	obj({ kind: str({ description: '"selector-enabled"' }), selector: str() }),
	obj({ kind: str({ description: '"js"' }), expression: str() }),
]);

const triggerSchema = union([
	obj({ kind: str({ description: '"page-load"' }), urlGlobs: arr(str()) }),
	obj({
		kind: str({ description: '"dom-state"' }),
		urlGlobs: arr(str()),
		wait: waitSpecSchema,
		stableMs: opt(num({ minimum: 0, maximum: 5000 })),
		timeoutMs: opt(num({ minimum: 5000, maximum: 1_800_000 })),
	}),
	obj({ kind: str({ description: '"interval"' }), minutes: num({ minimum: 1, maximum: 1440 }) }),
	obj({ kind: str({ description: '"browser-start"' }) }),
]);

const locatorSchema = union([
	obj({ by: str({ description: '"selector"' }), selector: str() }),
	obj({ by: str({ description: '"role-name"' }), role: str(), name: str() }),
]);

const stepSchema = union([
	obj({ kind: str({ description: '"click"' }), locator: locatorSchema }),
	obj({ kind: str({ description: '"fill"' }), locator: locatorSchema, value: str() }),
	obj({ kind: str({ description: '"select"' }), locator: locatorSchema, values: arr(str()) }),
	obj({ kind: str({ description: '"press"' }), key: str() }),
	obj({
		kind: str({ description: '"scroll"' }),
		direction: opt(str({ description: "up|down|top|bottom" })),
		amount: opt(num()),
	}),
	obj({
		kind: str({ description: '"wait-selector"' }),
		selector: str(),
		timeoutMs: opt(num({ maximum: 10_000 })),
	}),
	obj({ kind: str({ description: '"wait-ms"' }), ms: num({ maximum: 10_000 }) }),
	obj({ kind: str({ description: '"evaluate"' }), expression: str() }),
]);

const actionSchema = union([
	obj({ kind: str({ description: '"script"' }), code: str({ description: "Self-contained page function body" }) }),
	obj({ kind: str({ description: '"steps"' }), steps: arr(stepSchema, { minItems: 1, maxItems: 30 }) }),
	obj({ kind: str({ description: '"notify"' }), title: str(), body: str() }),
]);

const saveParameters = obj({
	id: opt(str({ description: "Existing routine id when updating" })),
	name: str({ maxLength: 80 }),
	origin: str({ description: "http(s) origin without path, e.g. https://item.jd.com" }),
	trigger: triggerSchema,
	condition: opt(waitSpecSchema),
	action: actionSchema,
	risk: opt(str({ description: "page-script|read-only|mutating|irreversible" })),
	requireApproval: opt(bool()),
	delivery: opt(obj({ onSuccess: opt(str({ description: "silent|notification" })) })),
	cooldownMs: opt(num({ minimum: 0, maximum: 3_600_000 })),
	maxRunsPerDay: opt(num({ minimum: 1, maximum: 200 })),
	// sourceConversationId is intentionally absent: it is stamped from the run
	// context before validation, never supplied by the model.
});

interface RoutineListItem {
	id: string;
	name: string;
	enabled: boolean;
	origin: string;
	triggerKind: string;
	risk: string;
	requireApproval: boolean;
	lastRunAt?: number;
}

function toListItem(routine: Routine, lastRunAt?: number): RoutineListItem {
	return {
		id: routine.id,
		name: routine.name,
		enabled: routine.enabled,
		origin: routine.origin,
		triggerKind: routine.trigger.kind,
		risk: routine.risk,
		requireApproval: routine.requireApproval,
		...(lastRunAt ? { lastRunAt } : {}),
	};
}

/** Builds the five routine_* agent tools for one run. */
export function createRoutineTools(deps: RoutineToolDeps): AgentTool[] {
	const tools: AgentTool[] = [
		{
			name: "routine_save",
			label: "Save routine",
			description:
				"Persist a successful browser workflow as a triggerable automation (page-load, dom-state, interval, browser-start). " +
				"A confirmation card is shown to the user before anything is saved; do not call this more than once per request. " +
				"Page-load ad-removal style automations should use kind script with self-contained concrete-selector code. " +
				"dom-state and scheduled routines always require user approval before their action runs.",
			parameters: saveParameters,
			executionMode: "sequential",
			async execute(_id, raw) {
				// Stamp the trusted conversation id before the shared validator runs;
				// the model never sees or supplies this internal field.
				const rawWithConversation: unknown =
					raw && typeof raw === "object"
						? { ...(raw as Record<string, unknown>), sourceConversationId: deps.conversationId }
						: raw;
				const validation = validateRoutineInput(rawWithConversation);
				if (!validation.ok) return textResult(`ERROR: ${validation.error}`);
				const input: RoutineSaveInput = validation.value;

				const existing = input.id ? await deps.store.getRoutine(input.id) : undefined;
				const built = buildRoutineFromInput(input, { existing });
				if (!built.ok) return textResult(`ERROR: ${built.error}`);
				const draft = built.routine;
				const summary = summarizeRoutine(draft);

				const decision = await requestRoutineSaveConfirmation(draft, summary, Boolean(existing));
				if (decision !== "save") return textResult("Routine save cancelled by user.");

				await deps.store.putRoutine(draft);
				deps.broadcast({ type: "routine.changed", routine: draft });
				await deps.onRoutinesChanged();
				return textResult(
					`Routine saved: ${draft.id} "${draft.name}". Trigger: ${draft.trigger.kind}. It is now enabled. Manage in Settings → Automations.`,
				);
			},
		},
		{
			name: "routine_list",
			label: "List routines",
			description: "List saved automations with id, name, enabled state, trigger kind, risk and last run time.",
			parameters: obj({ enabledOnly: opt(bool({ description: "Only return enabled routines" })) }),
			executionMode: "sequential",
			async execute(_id, raw) {
				const args = raw as { enabledOnly?: boolean };
				const routines = await deps.store.listRoutines();
				const items: RoutineListItem[] = [];
				for (const routine of routines) {
					if (args.enabledOnly && !routine.enabled) continue;
					const lastRuns = await deps.store.listRuns(routine.id, 1);
					items.push(toListItem(routine, lastRuns[0]?.startedAt));
				}
				return textResult(JSON.stringify(items, null, 2));
			},
		},
		{
			name: "routine_set_enabled",
			label: "Enable/disable routine",
			description: "Enable or disable a saved routine by id. Alarm schedules are reconciled automatically.",
			parameters: obj({ routineId: str(), enabled: bool() }),
			executionMode: "sequential",
			async execute(_id, raw) {
				const args = raw as { routineId: string; enabled: boolean };
				const routine = await deps.store.getRoutine(args.routineId);
				if (!routine) return textResult(`ERROR: Routine not found: ${args.routineId}`);
				const updated = { ...routine, enabled: args.enabled, updatedAt: Date.now() };
				await deps.store.putRoutine(updated);
				deps.broadcast({ type: "routine.changed", routine: updated });
				await deps.onRoutinesChanged();
				return textResult(
					`Routine ${routine.id} "${routine.name}" is now ${args.enabled ? "enabled" : "disabled"}.`,
				);
			},
		},
		{
			name: "routine_run_now",
			label: "Run routine now",
			description:
				"Trigger a routine immediately by id. Approval-required routines produce an approval card in the side panel and a run id.",
			parameters: obj({ routineId: str() }),
			executionMode: "sequential",
			async execute(_id, raw) {
				const args = raw as { routineId: string };
				const routine = await deps.store.getRoutine(args.routineId);
				if (!routine) return textResult(`ERROR: Routine not found: ${args.routineId}`);
				const { runId } = await deps.runRoutineNow(args.routineId);
				return textResult(`Triggered run ${runId}; approval may be required in the side panel.`);
			},
		},
		{
			name: "routine_runs",
			label: "List routine runs",
			description: "List recent run history (newest first), optionally filtered by routine id.",
			parameters: obj({ routineId: opt(str()), limit: opt(num({ minimum: 1, maximum: 200 })) }),
			executionMode: "sequential",
			async execute(_id, raw) {
				const args = raw as { routineId?: string; limit?: number };
				const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
				const runs = await deps.store.listRuns(args.routineId, limit);
				return textResult(JSON.stringify(runs, null, 2));
			},
		},
	];
	return tools;
}
