// Self-contained real-Chrome smoke template for the Pi Rover extension.
// Run: node /tmp/rover-smoke-template.mjs
//
// This is the zero-abstraction version (fixed sleeps for download settling).
// For a reusable library + scenario structure see:
//   /tmp/rover-e2e-harness.mjs
//   /tmp/rover-e2e-export-scenario.mjs
//
// Requirements:
//   - apps/extension/dist/chromium built:  pnpm build:chromium
//   - a Chrome build with --load-extension support (system Chrome 145 dropped it):
//       ~/.cache/puppeteer/chrome/linux-131.0.6778.204/chrome-linux64/chrome
//   - puppeteer-core (borrowed absolute path below, or `npm i puppeteer-core` in a temp dir)

import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// --- CONFIG (override via env) -----------------------------------------------
// scripts -> rover-browser-testing -> skills -> .agents -> rover (four parents).
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROVER_DIR = resolve(SCRIPT_DIR, "../../../..");
const CHROME =
	process.env.ROVER_CHROME ??
	join(homedir(), ".cache/puppeteer/chrome/linux-131.0.6778.204/chrome-linux64/chrome");
// `puppeteer-core` is not a dependency of this extension: install it in a scratch dir and set
// ROVER_PUPPETEER_CORE to its ESM entry absolute path (or run with NODE_PATH).
const PUPPETEER_CORE = process.env.ROVER_PUPPETEER_CORE ?? "puppeteer-core";
const EXT_DIR =
	process.env.ROVER_EXT_DIR ?? join(ROVER_DIR, "apps", "extension", "dist", "chromium");
// -----------------------------------------------------------------------------

let puppeteer;
try {
	puppeteer = (await import(PUPPETEER_CORE)).default;
} catch (error) {
	console.error(
		`Cannot import puppeteer-core (${PUPPETEER_CORE}). Install it and set ROVER_PUPPETEER_CORE.`,
		error?.message ?? error,
	);
	process.exit(2);
}
const userDataDir = await mkdtemp(join(tmpdir(), "rover-smoke-profile-"));
const downloadDir = join(userDataDir, "downloads");

const results = [];
const check = (name, ok, detail = "") => {
	results.push({ name, ok });
	console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
};

const browser = await puppeteer.launch({
	executablePath: CHROME,
	headless: false,
	userDataDir,
	args: [
		"--no-sandbox",
		`--disable-extensions-except=${EXT_DIR}`,
		`--load-extension=${EXT_DIR}`,
		"--no-first-run",
		"--no-default-browser-check",
	],
});

try {
	// 1) Resolve the extension id from its service-worker target.
	const rootSession = await browser.target().createCDPSession();
	let extId = null;
	for (let i = 0; i < 30 && !extId; i++) {
		const { targetInfos } = await rootSession.send("Target.getTargets");
		const sw = targetInfos.find((t) => t.url.includes("service-worker.js"));
		if (sw) extId = new URL(sw.url).host;
		if (!extId) await new Promise((r) => setTimeout(r, 500));
	}
	check("extension SW loaded", !!extId, extId ?? "no service worker");
	if (!extId) throw new Error("extension did not load — check Chrome version supports --load-extension");

	// 2) Open an extension page to get the origin, then seed IndexedDB.
	const optionsUrl = `chrome-extension://${extId}/options.html`;
	const page = await browser.newPage();
	await page.goto(optionsUrl, { waitUntil: "domcontentloaded" });
	await page.waitForSelector("body", { timeout: 10_000 });

	await page.evaluate(async () => {
		const db = await new Promise((resolve, reject) => {
			const req = indexedDB.open("pi_browser_extension");
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => reject(req.error);
		});
		const now = Date.now();
		const record = {
			id: "conv_smoke_1",
			title: "Smoke 导出/测试",
			modelProfileId: null,
			status: "idle",
			createdAt: now,
			updatedAt: now,
			messages: [
				{ role: "user", content: "你好，导出测试", timestamp: now },
				{
					role: "assistant",
					content: [
						{ type: "thinking", thinking: "推理过程" },
						{ type: "text", text: "助手答案" },
						{ type: "toolCall", id: "c1", name: "browser.navigate", arguments: { url: "https://example.com" } },
					],
					api: "openai",
					provider: "p",
					model: "m",
					usage: {},
					stopReason: "stop",
				},
				{
					role: "toolResult",
					toolCallId: "c1",
					toolName: "browser.navigate",
					isError: false,
					content: [{ type: "text", text: "OK" }],
					timestamp: now,
				},
			],
		};
		await new Promise((resolve, reject) => {
			const tx = db.transaction("conversations", "readwrite");
			tx.objectStore("conversations").put(record);
			tx.oncomplete = resolve;
			tx.onerror = () => reject(tx.error);
		});
	});
	check("seed conversation into IDB", true);

	// 3) Options: navigate to General, allow downloads, export all JSON.
	const client = await page.createCDPSession();
	await client.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir, eventsEnabled: true });
	await page.reload({ waitUntil: "domcontentloaded" });
	await page.waitForSelector("body", { timeout: 10_000 });
	await page.evaluate(() => {
		const general = [...document.querySelectorAll("button, a, [role='tab']")].find((b) =>
			/^(通用|General)$/.test((b.textContent ?? "").trim()),
		);
		general?.click();
	});
	await new Promise((r) => setTimeout(r, 1000));

	const exportAllHandle = await page.evaluateHandle(() =>
		[...document.querySelectorAll("button")].find((b) => /导出全部|Export all/.test(b.textContent ?? "")),
	);
	check("options export-all button present", exportAllHandle.asElement() !== null);
	if (exportAllHandle.asElement()) {
		await exportAllHandle.asElement().click();
		await new Promise((r) => setTimeout(r, 1200));
		const files = await readdir(downloadDir).catch(() => []);
		const jsonFile = files.find((f) => f.endsWith(".json"));
		check("export-all JSON downloaded", !!jsonFile, jsonFile ?? files.join(","));
		if (jsonFile) {
			const parsed = JSON.parse(await readFile(join(downloadDir, jsonFile), "utf8"));
			check(
				"bundle envelope correct",
				parsed.format === "pi-rover-conversations" &&
					parsed.count >= 1 &&
					parsed.conversations.some((c) => c.id === "conv_smoke_1"),
				`count=${parsed.count}`,
			);
		}
	}

	// 4) Sidepanel as a normal tab: verify render + single-conversation exports.
	const side = await browser.newPage();
	await side.setViewport({ width: 420, height: 800 });
	const sideClient = await side.createCDPSession();
	await sideClient.send("Browser.setDownloadBehavior", {
		behavior: "allow",
		downloadPath: downloadDir,
		eventsEnabled: true,
	});
	await side.goto(`chrome-extension://${extId}/sidepanel.html`, { waitUntil: "domcontentloaded" });
	await new Promise((r) => setTimeout(r, 1500));
	const bodyText = await side.evaluate(() => document.body.innerText);
	check("sidepanel renders seeded conversation", bodyText.includes("助手答案"), bodyText.slice(0, 60).replaceAll("\n", " "));

	const openHeaderMenu = async () => {
		const triggerHandle = await side.evaluateHandle(() =>
			[...document.querySelectorAll("header button")].find((b) => b.querySelector("svg.lucide-chevron-down")),
		);
		const trigger = triggerHandle.asElement();
		if (!trigger) return false;
		await trigger.click();
		await new Promise((r) => setTimeout(r, 400));
		return true;
	};
	const clickMenuItem = async (pattern) => {
		const itemHandle = await side.evaluateHandle((reSource) => {
			const re = new RegExp(reSource);
			return [...document.querySelectorAll('[role="menuitem"]')].find((el) => re.test(el.textContent ?? ""));
		}, pattern.source);
		const item = itemHandle.asElement();
		if (!item) return false;
		await item.click();
		await new Promise((r) => setTimeout(r, 1200));
		return true;
	};

	// JSON export.
	await rm(downloadDir, { recursive: true, force: true }).catch(() => {});
	if (await openHeaderMenu()) {
		const clicked = await clickMenuItem(/导出为 JSON|Export as JSON/);
		const files = clicked ? await readdir(downloadDir).catch(() => []) : [];
		check("single-conversation JSON downloaded", files.some((f) => f.endsWith(".json") && f.startsWith("Smoke")), files.join(","));
	} else {
		check("header menu opens (JSON)", false);
	}

	// Markdown export (reopen menu after Escape, clean dir).
	await rm(downloadDir, { recursive: true, force: true }).catch(() => {});
	await side.keyboard.press("Escape");
	await new Promise((r) => setTimeout(r, 300));
	if (await openHeaderMenu()) {
		const clicked = await clickMenuItem(/导出为 Markdown|Export as Markdown/);
		const files = clicked ? await readdir(downloadDir).catch(() => []) : [];
		const mdFile = files.find((f) => f.endsWith(".md"));
		check("single-conversation Markdown downloaded", !!mdFile, files.join(","));
		if (mdFile) {
			const text = await readFile(join(downloadDir, mdFile), "utf8");
			check(
				"markdown content complete",
				[
					"# Smoke 导出/测试",
					"conv_smoke_1",
					"## User",
					"推理过程",
					"助手答案",
					"browser.navigate",
					"OK",
					"<details>",
				].every((s) => text.includes(s)),
				`${text.length} chars`,
			);
		}
	} else {
		check("header menu opens (Markdown)", false);
	}
} catch (error) {
	check("smoke run", false, error?.stack ?? String(error));
} finally {
	await browser.close();
	await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
