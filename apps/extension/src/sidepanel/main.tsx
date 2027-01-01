import { createRoot } from "react-dom/client";
import "@/main-shared/styles.css";
import "./sidepanel.css";
import { I18nProvider } from "@/i18n";
import { initTheme } from "@/platform/theme";
import { App } from "@/sidepanel/App";

void initTheme();

const container = document.getElementById("root");
if (!container) throw new Error("sidepanel.html is missing the #root element");

createRoot(container).render(
	<I18nProvider>
		<App />
	</I18nProvider>,
);
