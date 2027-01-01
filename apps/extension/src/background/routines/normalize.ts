// Single authoritative mapping from validated RoutineSaveInput to a stored Routine.
// Both the agent tool and PortHub routine.save go through this file.
import { createId } from "@/shared/ids";
import { validateRoutineInput } from "@/shared/routine-match";
import type { Routine, RoutineSaveInput } from "@/shared/routines";

export interface BuildRoutineOptions {
	existing?: Routine;
	now?: number;
}

export type BuildRoutineResult = { ok: true; routine: Routine } | { ok: false; error: string };

/** Applies defaults, update invariants and the sole no-approval combination. */
export function buildRoutineFromInput(input: unknown, opts: BuildRoutineOptions = {}): BuildRoutineResult {
	const validation = validateRoutineInput(input);
	if (!validation.ok) return { ok: false, error: validation.error };
	const data: RoutineSaveInput = validation.value;
	const now = opts.now ?? Date.now();

	if (opts.existing) {
		if (opts.existing.origin !== data.origin) {
			return { ok: false, error: "origin is immutable" };
		}
	}

	const pageScriptCombo = data.trigger.kind === "page-load" && data.action.kind === "script";

	let requireApproval: boolean;
	if (data.requireApproval === false) {
		if (!pageScriptCombo) {
			return { ok: false, error: "only page-load script routines may run without approval" };
		}
		requireApproval = false;
	} else if (data.requireApproval === true) {
		requireApproval = true;
	} else {
		requireApproval = !pageScriptCombo;
	}

	let risk: Routine["risk"];
	if (data.risk) {
		risk = data.risk;
	} else if (!requireApproval) {
		risk = "page-script";
	} else if (data.action.kind === "steps") {
		risk = "mutating";
	} else {
		// script/notify routines that require approval start read-only;
		// the script return contract (fire/baseline) governs side effects.
		risk = "read-only";
	}
	if (!requireApproval && risk === "irreversible") {
		return { ok: false, error: "irreversible routines require approval" };
	}

	const onSuccess = data.delivery?.onSuccess ?? (data.trigger.kind === "page-load" ? "silent" : "notification");

	if (opts.existing) {
		const existing = opts.existing;
		const routine: Routine = {
			...existing,
			name: data.name,
			origin: existing.origin,
			trigger: data.trigger,
			...(data.condition !== undefined ? { condition: data.condition } : { condition: undefined }),
			action: data.action,
			risk,
			requireApproval,
			delivery: { onSuccess },
			cooldownMs: data.cooldownMs ?? existing.cooldownMs,
			maxRunsPerDay: data.maxRunsPerDay ?? existing.maxRunsPerDay,
			sourceConversationId: data.sourceConversationId || existing.sourceConversationId,
			updatedAt: now,
		};
		return { ok: true, routine };
	}

	const routine: Routine = {
		id: createId("routine"),
		name: data.name,
		enabled: true,
		origin: data.origin,
		trigger: data.trigger,
		...(data.condition ? { condition: data.condition } : {}),
		action: data.action,
		risk,
		requireApproval,
		delivery: { onSuccess },
		cooldownMs: data.cooldownMs ?? 30_000,
		maxRunsPerDay: data.maxRunsPerDay ?? 20,
		sourceConversationId: data.sourceConversationId,
		createdAt: now,
		updatedAt: now,
	};
	return { ok: true, routine };
}
