// Fails installs launched by npm/yarn so the committed pnpm lockfile remains authoritative.
const userAgent = process.env.npm_config_user_agent ?? "";

if (!/^pnpm\//.test(userAgent)) {
	console.error("pi-rover uses pnpm. Install dependencies with `pnpm install --frozen-lockfile`.");
	console.error(`Detected package manager user agent: ${userAgent || "unknown"}`);
	process.exit(1);
}
