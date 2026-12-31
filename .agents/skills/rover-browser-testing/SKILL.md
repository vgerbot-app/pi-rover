---
name: rover-browser-testing
description: Run, debug, and functionally test the Pi Rover browser extension (apps/rover) in a real Chromium/Firefox. Use when asked to load/run the plugin in a browser, verify sidepanel/options/content-script behavior manually, reproduce an extension-only bug, test IndexedDB or downloads end to end, or write/run browser E2E smoke tests with Puppeteer. Covers loading dist/chromium unpacked, the watch rebuild/reload loop, extension DevTools/service-worker logs, and the bundled scenario-agnostic Puppeteer harness.
---

# Rover browser run & functional testing

This skill is for **`apps/rover`**, the MV3 extension ("Pi Rover"). It covers two distinct
needs — do not skip straight to automation when a 30-second manual load answers the question.

1. **Run/try/debug the extension manually** in a real browser (Section A).
2. **Automated browser verification / E2E smoke** with the bundled Puppeteer harness (Section B).

For pure logic (serializers, matching, normalization, stores as modules), use the fast node
tests instead: `cd apps/rover && npx vitest run test/<file>.test.ts`. Browser E2E supplements
those; it does not replace them.

---

## A. Run the extension in a browser (manual)

All paths below are relative to the repo root; the extension package is `apps/rover`.

### A1. Build the unpacked artifact

```bash
cd apps/rover
npm run build:chromium     # one-shot -> dist/chromium (what Chrome loads)
# or, during active development, rebuild on save:
npm run dev                # vite build --mode chromium --watch
```

After editing code with `npm run dev`, the bundle rebuilds; you still must **reload the
extension** in `chrome://extensions` (the watcher does not hot-reload the MV3 service worker).

### A2. Load in Chromium / Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top-right).
3. **Load unpacked** → select `apps/rover/dist/chromium` (the directory containing `manifest.json`).
4. Pin the Pi Rover toolbar icon for convenience.

Open the surfaces:

- **Side panel**: click the toolbar icon — the background sets
  `sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` (`src/platform/panel.ts`),
  so the icon opens the panel. The manifest also registers the suggested command
  `Ctrl+Shift+P` (`Command+Shift+P` on macOS).
- **Options page**: right-click the toolbar icon → **Options**, or the gear icon in the
  sidepanel header, or `chrome://extensions` → Pi Rover → **Details** → **Extension options**.
  `options_ui.open_in_tab` opens it as a full tab.
- **Content script** (`src/content/routine-monitor.ts`, matches `http(s)://*/*`): open or
  refresh any normal http(s) page after loading/reloading the extension.

Reload rules after a rebuild:

- Sidepanel/options: close and reopen the surface (or refresh the options tab).
- Service worker / manifest / background changes: click **Reload** on the extension card in
  `chrome://extensions`, then reopen the sidepanel.
- Content-script changes: reload the target web page too.

### A3. Logs / debugging

- **Sidepanel or Options DevTools**: right-click inside the panel/page → **Inspect**
  (the sidepanel is a normal extension page; its console shows React and `console.*`).
- **Service worker logs**: `chrome://extensions` → Pi Rover → click the **service worker**
  link (opens DevTools attached to the SW). The SW can be recycled by MV3; the link
  re-attaches to the current worker.
- **Storage inspection**: in any extension-page DevTools console:
  `indexedDB.open("pi_browser_extension")` for conversations; `await chrome.storage.local.get()`
  for settings/model profiles.
- The sidepanel can also be opened as a plain tab for easier automation/inspection:
  `chrome-extension://<extension-id>/sidepanel.html` (get the ID from the extension card or
  via `chrome://extensions`). It runs the same page and port reconnect logic as the real panel.

### A4. Firefox

```bash
cd apps/rover && npm run build:firefox     # -> dist/firefox
```

Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select
`apps/rover/dist/firefox/manifest.json` (or any file in that dir). Open the sidebar via the
Pi Rover sidebar action (manifest `sidebar_action`; Firefox 128+). Reload the temporary
add-on after rebuilds.

### A5. Real chat needs configuration

Actual model runs require a model profile + selected model in **Options → Models**
(`apiKey`, base URL, protocol). For UI/storage/export/routine verification you normally do
**not** need a real provider: seed IndexedDB / `chrome.storage` (Section B3) or use the
extension's own forms with a test profile. Never commit real API keys; tests use an
independent throwaway browser profile.

---

## B. Automated browser functional testing (Puppeteer harness)

Use this for behavior that must exercise the real extension runtime: download files,
IndexedDB persistence across the SW/page boundary, Radix menus in the real bundle,
content-script injection, `chrome.*` APIs, or a built-artifact smoke test.

The full, scenario-agnostic reference (architecture, every helper, troubleshooting,
storage/port cheatsheet) is **[`references/browser-e2e-guide.md`](references/browser-e2e-guide.md)**.
Read it before writing a new category of scenario. The bundled, path-independent harness is
[`scripts/e2e-harness.mjs`](scripts/e2e-harness.mjs); a runnable reference scenario is
[`scripts/example-export-scenario.mjs`](scripts/example-export-scenario.mjs).

### B1. Prerequisites (this machine)

- Built artifact: `cd apps/rover && npm run build:chromium` (the harness defaults to
  `<repo>/apps/rover/dist/chromium`, resolved relative to the script).
- A Chrome build that supports `--load-extension` from the CLI. **System Google Chrome 145
  does not** (the extension silently fails to load and no `service-worker.js` target appears;
  CDP `Extensions.loadUnpacked` is unavailable). The harness default is the cached
  Chrome for Testing 131:
  `~/.cache/puppeteer/chrome/linux-131.0.6778.204/chrome-linux64/chrome`.
  Override with `ROVER_CHROME=/path/to/chrome`. Install a matching build with
  `npx -y @puppeteer/browsers install chrome@131 --path ~/.cache/puppeteer`.
- `puppeteer-core` is **not** a dependency of `apps/rover`. Either reuse an existing install
  (this machine has one under another workspace) and point the harness at it:
  ```bash
  export ROVER_PUPPETEER_CORE=/abs/path/to/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js
  ```
  or install it in a scratch dir (`mkdir /tmp/pup && cd /tmp/pup && npm i puppeteer-core@22`)
  and set `ROVER_PUPPETEER_CORE=puppeteer-core` with `NODE_PATH`, or edit the call to
  `launchExtension({ puppeteerPath })`.
- Container/sandbox: the harness passes `--no-sandbox` and uses a fresh temp
  `--user-data-dir` per run (auto-deleted).

### B2. Run the bundled reference scenario

```bash
# from repo root, after build:
node apps/rover/.agents/skills/rover-browser-testing/scripts/example-export-scenario.mjs
```

Expected: `7/7 checks passed`, exit 0. It launches real Chrome, loads the extension, seeds a
conversation into IndexedDB, verifies Options "export all" JSON and the sidepanel single
JSON/Markdown downloads, reading the downloaded files back. This proves the harness + browser
toolchain works before you write a new scenario.

There is also a zero-abstraction self-contained script (fixed sleeps, no harness import) at
[`scripts/self-contained-smoke.mjs`](scripts/self-contained-smoke.mjs); copy it when you want
a single portable file.

### B3. Write a scenario for another feature (standard pattern)

1. **Prefer seeding state over driving a model**: open an extension page first (to get the
   `chrome-extension://` origin and let the DB initialize), then
   `seedIdb(page, { store, records })` or `setStorage(page, patch)`. Shapes come from
   `src/shared/types.ts`, `src/shared/storage.ts`, and the relevant `src/background/*-store.ts`.
2. **Open the surface**: `openPage(ctx, { path: "options.html" })`,
   `{ path: "sidepanel.html", width: 420, height: 800 }`, or an `{ url: "https://…" }` web page
   for content scripts.
3. **Interact with real selectors**: `clickByText(page, /General/)` for normal buttons/tabs;
   `clickByRoleText(page, { role: "menuitem", pattern: /Export/ })` for Radix portal menus;
   use `page.type(selector, …)` for React inputs (do not set DOM `.value` directly).
4. **Assert durable outputs**: read the file back with `readDownload` / `readdir`, re-read
   IndexedDB with `readIdbAll`, or assert `document.body.innerText`. Prefer structured
   assertions (`JSON.parse`, counts, IDs) over screenshots.
5. **Downloads** are auto-routed by `openPage` to `ctx.downloadDir` via CDP; use
   `clearDownloads(ctx)` between rounds and `waitForDownload(page, ctx)` or a short settle +
   `listDownloads(ctx)`.
6. End with the reporter + `cleanup(ctx)` and `process.exit(r.failures.length ? 1 : 0)`.

Skeleton:

```js
import { launchExtension, openPage, seedIdb, clickByRoleText, makeReporter, cleanup } from "./e2e-harness.mjs";
const r = makeReporter();
const ctx = await launchExtension({});
try {
  const page = await openPage(ctx, { path: "sidepanel.html", width: 420, height: 800, settleMs: 1500 });
  // await seedIdb(page, { store: "…", records: [ … ] });
  // …interact + assert; r.check("name", condition, detail)
} catch (e) {
  r.check("scenario run", false, e?.stack ?? String(e));
} finally {
  r.print();
  await cleanup(ctx);
  process.exit(r.failures.length ? 1 : 0);
}
```

### B4. Browser-testing rules that saved time (see reference for details)

- System Chrome 145 + `--load-extension` silently fails; verify the SW target exists before
  debugging your scenario (`launchExtension` already waits and throws an actionable error).
- Resolve the extension id via CDP `Target.getTargets` → the `service-worker.js` target URL;
  do not rely on `browser.workers()` under puppeteer-core 22.
- Radix menu items render in a body portal: match `[role="menuitem"]` + exact text and click
  the `elementHandle`; a union selector like `[role=menuitem], div, button` can click a
  non-interactive wrapper.
- Each download-producing target needs `Browser.setDownloadBehavior` (the harness does it in
  `openPage`); clear the directory between export rounds.
- The sidepanel is just `sidepanel.html`; opening it as a tab is a valid test surface, but it
  does **not** verify the native side-panel open/close container or the real toolbar gesture.
  Verify those manually (Section A).
- Never clean temp profiles with a broad glob that matches the skill's own `scripts/`;
  profiles use the `rover-e2e-profile-*` / `rover-smoke-profile-*` prefixes.

---

## C. Pre-submit verification for extension changes

After implementing a change (per repo `AGENTS.md`), run the cheapest checks that cover it:

```bash
cd apps/rover
npx vitest run test/<affected>.test.ts   # or `npx vitest run` for the whole rover suite (seconds)
npx biome check src test                  # formatting/lint
npx tsc --noEmit                          # rover type check (src must be clean)
npm run build:chromium                    # bundle must resolve/build
```

If the root pre-commit `npm run check` fails inside `packages/ai` on missing generated
`providers/data/*.json` or unlinked `@smithy/types` (environment/network, unrelated to
`apps/rover`), report that attribution; do not "fix" it by editing unrelated packages, and do
not bypass the hook unless the user explicitly authorizes `--no-verify`.

For UI/extension-runtime changes, finish with the manual loop (A) and/or the Puppeteer
scenario (B); a green node test suite alone does not prove the MV3 bundle loads.
