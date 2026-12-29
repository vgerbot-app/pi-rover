import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/main-shared/styles.css";
import { I18nProvider } from "@/i18n";
import { OptionsApp } from "@/options/OptionsApp";
import { initTheme } from "@/platform/theme";

void initTheme();

const container = document.getElementById("root");
if (!container) throw new Error("Options root element #root was not found");

createRoot(container).render(
	<StrictMode>
		<I18nProvider>
			<OptionsApp />
		</I18nProvider>
	</StrictMode>,
);
