// Scenario-agnostic real-Chrome harness for the Pi Rover MV3 extension.
// No test framework: import the helpers from a scenario script and run with node.
//
// This file is a durable copy of the harness shipped with the rover-browser-testing skill.
// Defaults resolve paths relative to this file so the skill works in any checkout:
//   <repo>/.agents/skills/rover-browser-testing/scripts/e2e-harness.mjs
//   -> extension dir <repo>/apps/extension/dist/chromium
// Override with env vars or launchExtension({ chromePath, puppeteerPath, extDir }).
//
// Verified environment: puppeteer-core 22 + Chrome for Testing 131 (system Chrome 145
// cannot --load-extension). See ../references/browser-e2e-guide.md.

import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
// scripts -> rover-browser-testing -> skills -> .agents -> rover (four parents).
const ROVER_DIR = resolve(SCRIPT_DIR, "../../../..");
const DEFAULT_EXT_DIR = join(ROVER_DIR, "apps", "extension", "dist", "chromium");
const DEFAULT_CFT_CHROME = join(
	process.env.HOME ?? "",
	".cache/puppeteer/chrome/linux-131.0.6778.204/chrome-linux64/chrome",
);

export const DEFAULTS = {
	chromePath: process.env.ROVER_CHROME ?? DEFAULT_CFT_CHROME,
	// Resolved lazily in launchExtension so an explicit option wins and the error is actionable.
	puppeteerPath: process.env.ROVER_PUPPETEER_CORE ?? "puppeteer-core",
	extDir: process.env.ROVER_EXT_DIR ?? DEFAULT_EXT_DIR,
	dbName: "pi_browser_extension",
};

/** Tiny pass/fail collector. */
export function makeReporter() {
	const results = [];
	return {
		results,
		get failures() {
			return results.filter((r) => !r.ok);
		},
		check(name, ok, detail = "") {
			results.push({ name, ok: !!ok, detail });
			console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
		},
		print() {
			const failed = this.failures.length;
			console.log(`\n${results.length - failed}/${results.length} checks passed`);
		},
	};
}

async function loadPuppeteer(puppeteerPath) {
	try {
		const mod = await import(puppeteerPath);
		return mod.default ?? mod;
	} catch (error) {
		throw new Error(
			`Cannot import puppeteer-core from "${puppeteerPath}". Install it in a temp dir ` +
				"(`npm i puppeteer-core@22`) and set ROVER_PUPPETEER_CORE to its absolute entry path, " +
				`or pass launchExtension({ puppeteerPath }). Cause: ${error?.message ?? error}`,
		);
	}
}

/**
 * Launches an isolated Chrome with the unpacked extension.
 * Returns the puppeteer browser, resolved extension id, root CDP session, and temp paths.
 */
export async function launchExtension(options = {}) {
	const config = { ...DEFAULTS, ...options };
	const puppeteer = await loadPuppeteer(config.puppeteerPath);
	const userDataDir = await mkdtemp(join(tmpdir(), "rover-e2e-profile-"));
	const downloadDir = join(userDataDir, "downloads");

	const browser = await puppeteer.launch({
		executablePath: config.chromePath,
		headless: options.headless ?? false,
		userDataDir,
		args: [
			"--no-sandbox",
			`--disable-extensions-except=${config.extDir}`,
			`--load-extension=${config.extDir}`,
			"--no-first-run",
			"--no-default-browser-check",
			...(options.extraArgs ?? []),
		],
	});

	if (options.dumpConsole) {
		browser.on("targetcreated", async (target) => {
			if (target.type() !== "page") return;
			const page = await target.page();
			attachConsole(page);
		});
	}

	const rootSession = await browser.target().createCDPSession();
	const extId = await resolveExtensionId(rootSession, options.swTimeoutMs ?? 15_000);
	if (!extId) {
		await browser.close();
		await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
		throw new Error(
			"extension service worker not found; build apps/extension/dist/chromium first and use a Chrome build that " +
				"supports --load-extension (system Chrome 145 dropped it; CfT 131 works)",
		);
	}

	const ctx = { browser, rootSession, extId, userDataDir, downloadDir, config };
	await allowDownloads(rootSession, downloadDir);
	return ctx;
}

async function resolveExtensionId(rootSession, timeoutMs) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const { targetInfos } = await rootSession.send("Target.getTargets");
		const sw = targetInfos.find((t) => t.url.includes("service-worker.js"));
		if (sw) return new URL(sw.url).host;
		await new Promise((r) => setTimeout(r, 500));
	}
	return null;
}

/** Routes downloads from a CDP session to a directory. Safe to call per page target. */
export async function allowDownloads(session, downloadDir) {
	await session.send("Browser.setDownloadBehavior", {
		behavior: "allow",
		downloadPath: downloadDir,
		eventsEnabled: true,
	});
}

/**
 * Opens an extension page (path like "sidepanel.html") or an arbitrary url.
 * Returns the Puppeteer Page with downloads enabled and optional console logging.
 */
export async function openPage(ctx, options = {}) {
	const page = options.page ?? (await ctx.browser.newPage());
	if (options.width || options.height) {
		await page.setViewport({ width: options.width ?? 1280, height: options.height ?? 900 });
	}
	const session = await page.createCDPSession();
	await allowDownloads(session, ctx.downloadDir);
	if (options.dumpConsole) attachConsole(page);

	if (options.url) await page.goto(options.url, { waitUntil: options.waitUntil ?? "domcontentloaded" });
	else if (options.path) await page.goto(extensionUrl(ctx, options.path), { waitUntil: "domcontentloaded" });
	await page.waitForSelector("body", { timeout: 10_000 }).catch(() => {});
	if (options.settleMs) await new Promise((r) => setTimeout(r, options.settleMs));
	return page;
}

export function extensionUrl(ctx, path) {
	return `chrome-extension://${ctx.extId}/${path.replace(/^\//, "")}`;
}

export function attachConsole(page) {
	page.on("console", (m) => console.log(`[page:${m.type()}]`, m.text()));
	page.on("pageerror", (e) => console.log("[pageerror]", e.message));
}

/** Runs a function in the page's extension origin. The page must be on a chrome-extension:// URL. */
export async function evaluateExtension(page, fn, arg) {
	return page.evaluate(fn, arg);
}

/**
 * Upserts records into an IndexedDB object store via the page origin.
 * @param {import("puppeteer-core").Page} page
 * @param {{db?: string, store: string, records: object[]}} spec
 */
export async function seedIdb(page, spec) {
	const dbName = spec.db ?? DEFAULTS.dbName;
	await page.evaluate(
		async ({ dbName, store, records }) => {
			const db = await new Promise((resolve, reject) => {
				const req = indexedDB.open(dbName);
				req.onsuccess = () => resolve(req.result);
				req.onerror = () => reject(req.error);
			});
			await new Promise((resolve, reject) => {
				const tx = db.transaction(store, "readwrite");
				const os = tx.objectStore(store);
				for (const record of records) os.put(record);
				tx.oncomplete = () => resolve();
				tx.onerror = () => reject(tx.error);
			});
			db.close();
		},
		{ dbName, store: spec.store, records: spec.records },
	);
}

/** Reads every record from one object store. */
export async function readIdbAll(page, spec) {
	const dbName = spec.db ?? DEFAULTS.dbName;
	return page.evaluate(
		async ({ dbName, store }) => {
			const db = await new Promise((resolve, reject) => {
				const req = indexedDB.open(dbName);
				req.onsuccess = () => resolve(req.result);
				req.onerror = () => reject(req.error);
			});
			const records = await new Promise((resolve, reject) => {
				const tx = db.transaction(store, "readonly");
				const req = tx.objectStore(store).getAll();
				req.onsuccess = () => resolve(req.result);
				req.onerror = () => reject(req.error);
			});
			db.close();
			return records;
		},
		{ dbName, store: spec.store },
	);
}

/** Writes chrome.storage.local keys (settings etc.). Pass the full key/value patch. */
export async function setStorage(page, patch) {
	await page.evaluate(async (values) => {
		await chrome.storage.local.set(values);
	}, patch);
}

/**
 * Clicks the first element matching an ARIA role and a text regex.
 * Works for Radix menus/dialogs whose items render in a body-level portal.
 * @returns {Promise<boolean>} whether a target was found and clicked.
 */
export async function clickByRoleText(page, options) {
	const role = options.role ?? "menuitem";
	const source = options.pattern instanceof RegExp ? options.pattern.source : String(options.pattern);
	const handle = await page.evaluateHandle(
		({ role, source }) => {
			const re = new RegExp(source);
			const selector = `[role="${role}"]`;
			return [...document.querySelectorAll(selector)].find((el) => re.test(el.textContent ?? "")) ?? null;
		},
		{ role, source },
	);
	const element = handle.asElement();
	if (!element) return false;
	await element.click();
	if (options.settleMs) await new Promise((r) => setTimeout(r, options.settleMs));
	return true;
}

/** Clicks a generic element by text across an optional CSS selector scope. */
export async function clickByText(page, pattern, scope = "button,a,[role='tab'],[role='button']") {
	const source = pattern instanceof RegExp ? pattern.source : pattern;
	const handle = await page.evaluateHandle(
		({ scope, source }) => {
			const re = new RegExp(source);
			return [...document.querySelectorAll(scope)].find((el) => re.test((el.textContent ?? "").trim())) ?? null;
		},
		{ scope, source },
	);
	const element = handle.asElement();
	if (!element) return false;
	await element.click();
	return true;
}

/** Lists files currently in the download directory. */
export async function listDownloads(ctx) {
	return readdir(ctx.downloadDir).catch(() => []);
}

/** Reads a downloaded file as utf8. */
export async function readDownload(ctx, filename) {
	return readFile(join(ctx.downloadDir, filename), "utf8");
}

/** Removes all files from the download directory between export rounds. */
export async function clearDownloads(ctx) {
	await rm(ctx.downloadDir, { recursive: true, force: true }).catch(() => {});
}

/**
 * Waits for the next download to complete via CDP events, with a directory poll fallback.
 * Resolves with the suggested filename when available, else the newest file in the dir.
 */
export async function waitForDownload(page, ctx, options = {}) {
	const timeoutMs = options.timeoutMs ?? 15_000;
	const session = await page.createCDPSession();
	await allowDownloads(session, ctx.downloadDir);

	let suggested = null;
	session.on("Browser.downloadWillBegin", (e) => {
		suggested = e.suggestedFilename;
	});

	const completed = new Promise((resolve) => {
		let done = false;
		const finish = (value) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			session.off("Browser.downloadProgress", onProgress);
			resolve(value);
		};
		const onProgress = (event) => {
			if (event.state === "completed") finish(true);
			else if (event.state === "canceled") finish(false);
		};
		const timer = setTimeout(() => finish(null), timeoutMs);
		session.on("Browser.downloadProgress", onProgress);
	});

	await completed;
	if (suggested) return suggested;

	const deadline = Date.now() + (options.pollFallbackMs ?? 4_000);
	while (Date.now() < deadline) {
		const files = await listDownloads(ctx);
		if (files.length > 0) return files.sort()[files.length - 1];
		await new Promise((r) => setTimeout(r, 150));
	}
	throw new Error("download did not produce a file within timeout");
}

/** Closes the browser and removes the temporary profile/downloads. */
export async function cleanup(ctx) {
	await ctx.browser.close().catch(() => {});
	await rm(ctx.userDataDir, { recursive: true, force: true }).catch(() => {});
}
