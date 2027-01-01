// Routines: persisted browser automations triggered by page events or alarms.
// This is the single type source shared by wire messages, IDB records and tools.

export type RoutineTriggerKind = "page-load" | "dom-state" | "interval" | "browser-start";

/** URL match pattern; only http(s); `*` matches any characters. Example: *://item.jd.com/* */
export type UrlPattern = string;

export interface PageLoadTrigger {
	kind: "page-load";
	/** Empty array means no path restriction (routine.origin still applies). */
	urlGlobs: UrlPattern[];
}

export interface DomStateTrigger {
	kind: "dom-state";
	urlGlobs: UrlPattern[];
	/** In-page boolean condition; exactly one wait field is set. */
	wait: DomWaitSpec;
	/** Consecutive-true debounce before fire; default 0; max 5000. */
	stableMs?: number;
	/** Monitor lifetime from page load; default 600_000; range 5_000..1_800_000. */
	timeoutMs?: number;
}

export type DomWaitSpec =
	| { kind: "selector"; selector: string }
	| { kind: "selector-enabled"; selector: string }
	| { kind: "js"; expression: string };

export interface IntervalTrigger {
	kind: "interval";
	/** chrome.alarms period in minutes; >= 1 (MV3 granularity, Chrome may clamp). */
	minutes: number;
}

export interface BrowserStartTrigger {
	kind: "browser-start";
}

export type RoutineTrigger = PageLoadTrigger | DomStateTrigger | IntervalTrigger | BrowserStartTrigger;

/** Locator for step replay: resolved to a fresh ref on every run via snapshot. */
export type StepLocator = { by: "role-name"; role: string; name: string } | { by: "selector"; selector: string };

export type RoutineStep =
	| { kind: "click"; locator: StepLocator }
	| { kind: "fill"; locator: StepLocator; value: string }
	| { kind: "select"; locator: StepLocator; values: string[] }
	| { kind: "press"; key: string }
	| { kind: "scroll"; direction?: "up" | "down" | "top" | "bottom"; amount?: number }
	| { kind: "wait-selector"; selector: string; timeoutMs?: number }
	| { kind: "wait-ms"; ms: number }
	| { kind: "evaluate"; expression: string };

export type RoutineAction =
	| { kind: "script"; code: string }
	| { kind: "steps"; steps: RoutineStep[] }
	| { kind: "notify"; title: string; body: string };

/** Risk level decides the execution policy. */
export type RoutineRisk = "page-script" | "read-only" | "mutating" | "irreversible";

export interface RoutineDelivery {
	/** page-load script defaults to silent; others default to notification.
	 *  routine.run events are always broadcast to connected side panels. */
	onSuccess: "silent" | "notification";
}

export interface Routine {
	id: string; // routine_<uuid>
	name: string; // 1..80
	enabled: boolean;
	/** Origin of the tab where the routine was created; it can never cross origins. */
	origin: string;
	trigger: RoutineTrigger;
	/** Optional read-only condition for interval/browser-start/page-load.
	 *  dom-state uses trigger.wait instead. */
	condition?: DomWaitSpec;
	action: RoutineAction;
	risk: RoutineRisk;
	/** dom-state/interval/browser-start must be true (approval after fire);
	 *  page-load script is false (save confirmation is the authorization). */
	requireApproval: boolean;
	delivery: RoutineDelivery;
	/** Same-origin cooldown; default 30_000; range 0..3_600_000. */
	cooldownMs: number;
	/** Daily execution cap by local date; default 20; range 1..200. */
	maxRunsPerDay: number;
	/** Persistent baseline for condition scripts (e.g. last video id); executor may rewrite. */
	baseline?: unknown;
	sourceConversationId: string;
	createdAt: number;
	updatedAt: number;
}

export type RoutineRunStatus =
	| "running"
	| "awaiting-approval"
	| "succeeded"
	| "failed"
	| "skipped-cooldown"
	| "skipped-quota"
	| "denied";

export interface RoutineRun {
	id: string; // run_<uuid>
	routineId: string;
	/** Redundant name so history stays readable after routine deletion. */
	routineName: string;
	startedAt: number;
	finishedAt?: number;
	status: RoutineRunStatus;
	triggerSource: "page" | "alarm" | "startup" | "manual";
	tabId?: number;
	/** Stringified script return value (truncated 4000 chars) or step summary. */
	resultSummary?: string;
	error?: string;
}

/** routine_save tool input; existing id means update (origin immutable). */
export interface RoutineSaveInput {
	id?: string;
	name: string;
	origin: string;
	trigger: RoutineTrigger;
	condition?: DomWaitSpec;
	action: RoutineAction;
	risk?: RoutineRisk;
	requireApproval?: boolean;
	delivery?: Partial<RoutineDelivery>;
	cooldownMs?: number;
	maxRunsPerDay?: number;
	sourceConversationId: string;
}
