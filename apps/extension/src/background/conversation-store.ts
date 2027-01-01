import { type IDBPDatabase, openDB } from "idb";
import { createId } from "@/shared/ids";
import type { ConversationRecord } from "@/shared/types";

const DB_NAME = "pi_browser_extension";
const DB_VERSION = 1;
const STORE = "conversations";

let dbPromise: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
	if (!dbPromise) {
		dbPromise = openDB(DB_NAME, DB_VERSION, {
			upgrade(database) {
				if (!database.objectStoreNames.contains(STORE)) {
					const store = database.createObjectStore(STORE, { keyPath: "id" });
					store.createIndex("updatedAt", "updatedAt");
				}
			},
		});
	}
	return dbPromise;
}

export async function listConversations(): Promise<ConversationRecord[]> {
	const database = await db();
	const records = (await database.getAll(STORE)) as ConversationRecord[];
	return records.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getConversation(id: string): Promise<ConversationRecord | undefined> {
	const database = await db();
	return (await database.get(STORE, id)) as ConversationRecord | undefined;
}

export function createConversation(modelProfileId: string | null, title: string): ConversationRecord {
	const now = Date.now();
	return {
		id: createId("conv"),
		title,
		modelProfileId,
		status: "idle",
		createdAt: now,
		updatedAt: now,
		messages: [],
	};
}

/** Persists a record, stamping updatedAt unless the caller manages it. */
export async function saveConversation(record: ConversationRecord): Promise<ConversationRecord> {
	const next: ConversationRecord = { ...record, updatedAt: Date.now() };
	const database = await db();
	await database.put(STORE, next);
	return next;
}

export async function deleteConversation(id: string): Promise<void> {
	const database = await db();
	await database.delete(STORE, id);
}

/** Deletes every persisted conversation; returns how many records were removed. */
export async function clearAllConversations(): Promise<number> {
	const database = await db();
	const count = await database.count(STORE);
	await database.clear(STORE);
	return count;
}

/** SW startup recovery: runs interrupted by SW shutdown become resumable-but-marked. */
export async function markInterruptedOnStartup(): Promise<void> {
	const database = await db();
	const records = (await database.getAll(STORE)) as ConversationRecord[];
	const stale = records.filter((record) => record.status === "running" || record.status === "waiting_approval");
	await Promise.all(
		stale.map((record) => database.put(STORE, { ...record, status: "interrupted" as const, updatedAt: Date.now() })),
	);
}
