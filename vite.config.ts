import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { buildManifest } from "./scripts/build-manifest.mjs";

const appRoot = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(appRoot, "..", "..");

const piAiAlias = /^@earendil-works\/pi-ai\/(.*)$/;

/** Emits the merged MV3 manifest into the bundle root instead of copying templates. */
function crossBrowserManifest(mode: "chromium" | "firefox"): Plugin {
	return {
		name: "pi-cross-browser-manifest",
		generateBundle() {
			const manifest = buildManifest(mode);
			this.emitFile({
				type: "asset",
				fileName: "manifest.json",
				source: `${JSON.stringify(manifest, null, 2)}\n`,
			});
		},
	};
}

export default defineConfig(({ mode: rawMode }) => {
	const mode = rawMode === "firefox" ? "firefox" : "chromium";
	return {
		base: "./",
		plugins: [react(), tailwindcss(), crossBrowserManifest(mode)],
		resolve: {
			conditions: ["source"],
			alias: [
				{ find: "@", replacement: resolve(appRoot, "src") },
				{
					find: "@earendil-works/pi-agent-core",
					replacement: resolve(repoRoot, "packages/agent/src/index.ts"),
				},
				{
					find: "@earendil-works/pi-schema/formats",
					replacement: resolve(repoRoot, "packages/schema/src/formats/index.ts"),
				},
				{
					find: "@earendil-works/pi-schema",
					replacement: resolve(repoRoot, "packages/schema/src/index.ts"),
				},
				{
					find: piAiAlias,
					replacement: resolve(repoRoot, "packages/ai/src/$1.ts"),
				},
				{
					find: "@earendil-works/pi-ai",
					replacement: resolve(repoRoot, "packages/ai/src/index.ts"),
				},
			],
		},
		build: {
			outDir: resolve(appRoot, "dist", mode),
			emptyOutDir: true,
			sourcemap: true,
			rollupOptions: {
				input: {
					sidepanel: resolve(appRoot, "sidepanel.html"),
					options: resolve(appRoot, "options.html"),
					sw: resolve(appRoot, "src/background/main.ts"),
					content: resolve(appRoot, "src/content/routine-monitor.ts"),
				},
				output: {
					entryFileNames: (chunkInfo) => {
						if (chunkInfo.name === "sw") return "service-worker.js";
						if (chunkInfo.name === "content") return "content/routine-monitor.js";
						return "assets/[name]-[hash].js";
					},
					chunkFileNames: "assets/[name]-[hash].js",
					assetFileNames: "assets/[name]-[hash].[ext]",
				},
			},
		},
		test: {
			environment: "node",
			globals: true,
			include: ["test/**/*.test.ts"],
			resolve: {
				conditions: ["source"],
				alias: [
					{ find: "@", replacement: resolve(appRoot, "src") },
					{
						find: "@earendil-works/pi-agent-core",
						replacement: resolve(repoRoot, "packages/agent/src/index.ts"),
					},
					{
						find: "@earendil-works/pi-schema/formats",
						replacement: resolve(repoRoot, "packages/schema/src/formats/index.ts"),
					},
					{
						find: "@earendil-works/pi-schema",
						replacement: resolve(repoRoot, "packages/schema/src/index.ts"),
					},
					{
						find: piAiAlias,
						replacement: resolve(repoRoot, "packages/ai/src/$1.ts"),
					},
					{
						find: "@earendil-works/pi-ai",
						replacement: resolve(repoRoot, "packages/ai/src/index.ts"),
					},
				],
			},
		},
	};
});
