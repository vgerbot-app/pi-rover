import { Blocks, Info, Plug, Settings2, ShieldCheck, Terminal, Workflow } from "lucide-react";
import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import { AboutSection } from "@/options/sections/about-section";
import { GeneralSection } from "@/options/sections/general-section";
import { McpSection } from "@/options/sections/mcp-section";
import { ModelsSection } from "@/options/sections/models-section";
import { PermissionsSection } from "@/options/sections/permissions-section";
import { RoutinesSection } from "@/options/sections/routines-section";
import { SkillsSection } from "@/options/sections/skills-section";

type OptionsTab = "general" | "models" | "skills" | "routines" | "mcp" | "permissions" | "about";

const TAB_ITEMS: Array<{
	value: OptionsTab;
	icon: typeof Blocks;
	labelKey: "nav.general" | "nav.models" | "nav.skills" | "nav.routines" | "nav.mcp" | "nav.permissions" | "nav.about";
}> = [
	{ value: "general", icon: Settings2, labelKey: "nav.general" },
	{ value: "models", icon: Blocks, labelKey: "nav.models" },
	{ value: "skills", icon: Terminal, labelKey: "nav.skills" },
	{ value: "routines", icon: Workflow, labelKey: "nav.routines" },
	{ value: "mcp", icon: Plug, labelKey: "nav.mcp" },
	{ value: "permissions", icon: ShieldCheck, labelKey: "nav.permissions" },
	{ value: "about", icon: Info, labelKey: "nav.about" },
];

export function OptionsApp() {
	const { t } = useI18n();
	const [tab, setTab] = useState<OptionsTab>(() => (window.location.hash === "#routines" ? "routines" : "models"));

	return (
		<div className="bg-muted/30 min-h-full">
			<div className="mx-auto flex w-full max-w-[960px] flex-col gap-5 px-4 py-6 sm:px-6 md:gap-6 md:py-10">
				<header className="flex items-center gap-3">
					<div className="bg-primary text-primary-foreground flex size-10 shrink-0 items-center justify-center rounded-xl shadow-sm">
						<Blocks className="size-5" />
					</div>
					<div className="min-w-0">
						<h1 className="truncate text-xl font-semibold tracking-tight">{t("app.name")}</h1>
						<p className="text-muted-foreground text-sm">{t("app.settings")}</p>
					</div>
				</header>

				<Tabs
					value={tab}
					onValueChange={(value) => setTab(value as OptionsTab)}
					className="flex flex-col gap-5 md:flex-row md:items-start md:gap-6"
				>
					<TabsList
						aria-label={t("app.settings")}
						className="h-10 w-full justify-start overflow-x-auto md:sticky md:top-6 md:h-auto md:w-48 md:shrink-0 md:flex-col md:items-stretch md:gap-1 md:overflow-visible md:p-1.5"
					>
						{TAB_ITEMS.map((item) => {
							const Icon = item.icon;
							return (
								<TabsTrigger
									key={item.value}
									value={item.value}
									className={cn(
										"h-8 shrink-0 justify-start gap-2 px-3 md:h-9",
										"data-[state=active]:bg-background md:data-[state=active]:shadow-sm",
									)}
								>
									<Icon className="size-4" />
									<span>{t(item.labelKey)}</span>
								</TabsTrigger>
							);
						})}
					</TabsList>

					<div className="min-w-0 flex-1">
						<TabsContent value="general" className="mt-0">
							<GeneralSection />
						</TabsContent>
						<TabsContent value="models" className="mt-0">
							<ModelsSection />
						</TabsContent>
						<TabsContent value="skills" className="mt-0">
							<SkillsSection />
						</TabsContent>
						<TabsContent value="routines" className="mt-0">
							<RoutinesSection />
						</TabsContent>
						<TabsContent value="mcp" className="mt-0">
							<McpSection />
						</TabsContent>
						<TabsContent value="permissions" className="mt-0">
							<PermissionsSection />
						</TabsContent>
						<TabsContent value="about" className="mt-0">
							<AboutSection />
						</TabsContent>
					</div>
				</Tabs>
			</div>
		</div>
	);
}
