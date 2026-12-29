import "@/platform/extension-api";
import { markInterruptedOnStartup } from "@/background/conversation-store";
import { setPermissionTransport } from "@/background/permission-broker";
import { PortHub } from "@/background/port-hub";
import { SessionManager } from "@/background/session-manager";
import { mcpManager } from "@/mcp/manager";
import { browserFamily, supportsCdp } from "@/platform/capabilities";
import { browser } from "@/platform/extension-api";
import { setupPanelBehavior } from "@/platform/panel";

async function bootstrap(): Promise<void> {
	await setupPanelBehavior().catch((error) => console.warn("[pi-browser] panel setup failed", error));

	// Recovery: runs that died with the SW are marked interrupted; history stays renderable.
	await markInterruptedOnStartup().catch((error) => console.warn("[pi-browser] startup recovery failed", error));

	const hub = new PortHub();
	const sessions = new SessionManager({ broadcast: (message) => hub.broadcast(message) });
	hub.sessions = sessions;
	setPermissionTransport({
		broadcast: (message) => hub.broadcast(message),
		connectionCount: () => hub.connectionCount(),
	});

	hub.init();
	mcpManager.start();

	browser.runtime.onInstalled.addListener(() => {
		void markInterruptedOnStartup().catch(() => {});
	});
	browser.runtime.onStartup.addListener(() => {
		void markInterruptedOnStartup().catch(() => {});
	});

	console.info("[pi-browser] background ready", { family: browserFamily, cdp: supportsCdp });
}

void bootstrap();
