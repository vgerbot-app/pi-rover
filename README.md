# Pi Rover

Pi Rover is a Chromium/Firefox Manifest V3 extension that puts a Pi agent in the browser side panel. It can inspect and operate tabs, call browser tools, use MCP servers and skills, and run trigger-based routines.

This repository is standalone. It consumes the published Pi packages from npm:

- `@earendil-works/pi-agent-core`
- `@earendil-works/pi-ai`
- `@earendil-works/pi-schema`

## Requirements

- Node.js 22.19 or newer
- npm
- Chromium/Chrome 121+ for the Chromium build
- Firefox 128+ for the Firefox build

## Install

```bash
npm ci --ignore-scripts
```

If this is the first lockfile generation or `package-lock.json` changes:

```bash
npm install --package-lock-only --ignore-scripts
npm ci --ignore-scripts
```

## Develop

Watch and rebuild the Chromium bundle:

```bash
npm run dev
```

Then open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select `dist/chromium`. After source changes, reload the extension and reopen the side panel.

## Build

```bash
npm run build:chromium
npm run build:firefox
```

Load `dist/chromium` as an unpacked extension in Chromium, or load `dist/firefox/manifest.json` as a temporary add-on in `about:debugging` in Firefox.

## Test and check

```bash
npm run check
npm test
npm run lint:firefox
```

`npm run check` runs Biome and TypeScript. The Vitest suite covers pure logic, stores, protocols, browser-tool behavior and selected components.

Real-browser E2E notes and an optional Puppeteer harness live in [`.agents/skills/rover-browser-testing/`](.agents/skills/rover-browser-testing/SKILL.md).

## Configuration

Open the extension options page to configure model profiles, MCP servers, skills, permissions and routines. API keys are stored in browser extension storage. Do not commit real keys or browser profiles.

## Permissions

The extension requests broad browser access because its agent tools can operate across tabs and pages:

- `storage`, `tabs`, `activeTab`, `windows`, `scripting`, `alarms`, `notifications`
- `sidePanel` and `debugger` in Chromium
- `<all_urls>` host access

Review `manifest/manifest.common.json` and the browser-specific manifests before distributing a build.

## Project layout

```text
manifest/                  Merged MV3 manifest templates
src/background/            Service worker, agent runtime, browser backends and tools
src/content/               Content scripts
src/sidepanel/             React side panel UI
src/options/               React options page
src/shared/                Protocol, storage and shared domain logic
src/mcp/                   MCP client integration
test/                      Vitest tests and fixtures
.agents/skills/            Browser testing skill and optional E2E scripts
```

## License

Apache-2.0. See [LICENSE](LICENSE). The Pi packages remain under their own licenses. The Firefox manifest ID currently uses a local development namespace and should be changed before official publication.
