// IndexedDB persistence for routines and their run history.
// Separate DB from conversations so routine writes do not trigger snapshot broadcasts.
import { type IDBPDatabase, openDB } from "idb";
import type { Routine, RoutineRun } from "@/shared/routines";

const DB_NAME = "pi_browser_routines";
const DB_VERSION = 1;
const ROUTINES_STORE = "routines";
const RUNS_STORE = "routine_runs";

let dbPromise: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
	if (!dbPromise) {
		dbPromise = openDB(DB_NAME, DB_VERSION, {
			upgrade(database) {
				if (!database.objectStoreNames.contains(ROUTINES_STORE)) {
					database.createObjectStore(ROUTINES_STORE, { keyPath: "id" });
				}
				if (!database.objectStoreNames.contains(RUNS_STORE)) {
					const runs = database.createObjectStore(RUNS_STORE, { keyPath: "id" });
					runs.createIndex("byRoutine", "routineId");
					runs.createIndex("startedAt", "startedAt");
				}
			},
		});
	}
	return dbPromise;
}

export async function listRoutines(): Promise<Routine[]> {
	const database = await db();
	const records = (await database.getAll(ROUTINES_STORE)) as Routine[];
	return records.sort((a, b) => a.createdAt - b.createdAt);
}

export async function getRoutine(id: string): Promise<Routine | undefined> {
	const database = await db();
	return (await database.get(ROUTINES_STORE, id)) as Routine | undefined;
}

export async function putRoutine(routine: Routine): Promise<void> {
	const database = await db();
	await database.put(ROUTINES_STORE, routine);
}

export async function deleteRoutine(id: string): Promise<void> {
	const database = await db();
	const tx = database.transaction([ROUTINES_STORE, RUNS_STORE], "readwrite");
	await tx.objectStore(ROUTINES_STORE).delete(id);
	const runsIndex = tx.objectStore(RUNS_STORE).index("byRoutine");
	let cursor = await runsIndex.openCursor(id);
	while (cursor) {
		await cursor.delete();
		cursor = await cursor.continue();
	}
	await tx.done;
}

export async function listRuns(routineId?: string, limit = 100): Promise<RoutineRun[]> {
	const database = await db();
	let records: RoutineRun[];
	if (routineId) {
		records = (await database.getAllFromIndex(RUNS_STORE, "byRoutine", routineId)) as RoutineRun[];
	} else {
		records = (await database.getAll(RUNS_STORE)) as RoutineRun[];
	}
	records.sort((a, b) => b.startedAt - a.startedAt);
	return records.slice(0, limit);
}

export async function appendRun(run: RoutineRun): Promise<void> {
	const database = await db();
	await database.put(RUNS_STORE, run);
}

export async function updateRun(id: string, patch: Partial<RoutineRun>): Promise<void> {
	const database = await db();
	const existing = (await database.get(RUNS_STORE, id)) as RoutineRun | undefined;
	if (!existing) return;
	await database.put(RUNS_STORE, { ...existing, ...patch, id });
}
