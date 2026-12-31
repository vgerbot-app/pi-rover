// Reference scenario for the rover-browser-testing skill.
// Verifies the conversation export feature end to end in a real Chrome.
// This is a copy of the validated scenario; adapt it as a starting point for new features.
//
//   node apps/rover/.agents/skills/rover-browser-testing/scripts/example-export-scenario.mjs
//
// Prerequisites:
//   cd apps/rover && npm run build:chromium
//   npm i puppeteer-core@22   # in any temp dir, or set ROVER_PUPPETEER_CORE to its entry path
//   a Chrome build with --load-extension support (CfT 131 default path, or set ROVER_CHROME)

import { readdir } from "node:fs/promises";
import {
	cleanup,
	clearDownloads,
	clickByRoleText,
	clickByText,
	launchExtension,
	makeReporter,
	openPage,
	readDownload,
	seedIdb,
} from "./e2e-harness.mjs";

const r = makeReporter();
const ctx = await launchExtension({});

try {
	const now = Date.now();
	const optionsPage = await openPage(ctx, { path: "options.html" });
	await seedIdb(optionsPage, {
		store: "conversations",
		records: [
			{
				id: "conv_e2e_1",
				title: "E2E 导出",
				modelProfileId: null,
				status: "idle",
				createdAt: now,
				updatedAt: now,
				messages: [
					{ role: "user", content: "导出测试", timestamp: now },
					{
						role: "assistant",
						content: [
							{ type: "thinking", thinking: "推理" },
							{ type: "text", text: "答案" },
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
			},
		],
	});

	await optionsPage.reload({ waitUntil: "domcontentloaded" });
	await new Promise((res) => setTimeout(res, 800));
	await clickByText(optionsPage, /^(通用|General)$/);
	await new Promise((res) => setTimeout(res, 600));
	await clearDownloads(ctx);
	r.check("export-all button clicked", await clickByText(optionsPage, /导出全部|Export all/, "button"));
	await new Promise((res) => setTimeout(res, 1200));
	const allFiles = await readdir(ctx.downloadDir).catch(() => []);
	const bundle = allFiles.find((f) => f.endsWith(".json"));
	r.check("bundle downloaded", !!bundle, bundle ?? allFiles.join(","));
	if (bundle) {
		const parsed = JSON.parse(await readDownload(ctx, bundle));
		r.check(
			"bundle envelope",
			parsed.format === "pi-rover-conversations" && parsed.conversations.some((c) => c.id === "conv_e2e_1"),
			`count=${parsed.count}`,
		);
	}

	const side = await openPage(ctx, { path: "sidepanel.html", width: 420, height: 800, settleMs: 1500 });
	r.check("sidepanel renders seeded data", (await side.evaluate(() => document.body.innerText)).includes("答案"));

	const openMenu = async () => {
		const trigger = await side.evaluateHandle(() =>
			[...document.querySelectorAll("header button")].find((b) => b.querySelector("svg.lucide-chevron-down")),
		);
		const el = trigger.asElement();
		if (!el) return false;
		await el.click();
		await new Promise((res) => setTimeout(res, 400));
		return true;
	};

	await clearDownloads(ctx);
	if (await openMenu()) {
		await clickByRoleText(side, { role: "menuitem", pattern: /导出为 JSON|Export as JSON/ });
		await new Promise((res) => setTimeout(res, 1200));
		const files = await readdir(ctx.downloadDir).catch(() => []);
		r.check("single JSON downloaded", files.some((f) => f.endsWith(".json") && f.startsWith("E2E")), files.join(","));
	} else r.check("header menu (JSON)", false);

	await clearDownloads(ctx);
	await side.keyboard.press("Escape");
	await new Promise((res) => setTimeout(res, 300));
	if (await openMenu()) {
		await clickByRoleText(side, { role: "menuitem", pattern: /导出为 Markdown|Export as Markdown/ });
		await new Promise((res) => setTimeout(res, 1200));
		const files = await readdir(ctx.downloadDir).catch(() => []);
		const md = files.find((f) => f.endsWith(".md"));
		r.check("markdown downloaded", !!md, files.join(","));
		if (md) {
			const content = await readDownload(ctx, md);
			r.check(
				"markdown complete",
				["# E2E 导出", "conv_e2e_1", "## User", "推理", "答案", "browser.navigate", "OK", "<details>"].every((s) =>
					content.includes(s),
				),
				`${content.length} chars`,
			);
		}
	} else r.check("header menu (Markdown)", false);
} catch (error) {
	r.check("scenario run", false, error?.stack ?? String(error));
} finally {
	r.print();
	await cleanup(ctx);
	process.exit(r.failures.length ? 1 : 0);
}
