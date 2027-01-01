import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { buildManifest } from "./scripts/build-manifest.mjs";
import packageJson from "./package.json" with { type: "json" };

const appRoot = dirname(fileURLToPath(import.meta.url));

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
		define: {
			__PI_ROVER_VERSION__: JSON.stringify(packageJson.version),
		},
		plugins: [react(), tailwindcss(), crossBrowserManifest(mode)],
		resolve: {
			alias: [{ find: "@", replacement: resolve(appRoot, "src") }],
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
				alias: [{ find: "@", replacement: resolve(appRoot, "src") }],
			},
		},
	};
});
