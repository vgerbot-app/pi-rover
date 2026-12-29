/** Cancellable-free sleep shared by backend polling and broker timeouts. */
export function delay(ms: number): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
}

/** A promise that rejects with `message` after `ms` unless `work` settles first. */
export async function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
	const timeout = Promise.withResolvers<never>();
	const handle = setTimeout(() => timeout.reject(new Error(message)), ms);
	try {
		return await Promise.race([work, timeout.promise]);
	} finally {
		clearTimeout(handle);
	}
}
