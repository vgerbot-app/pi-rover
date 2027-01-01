import { Blocks, Cpu, Info } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { useI18n } from "@/i18n";
import { browserFamily, supportsCdp, supportsSidebar } from "@/platform/capabilities";

declare const __PI_ROVER_VERSION__: string;

const APP_VERSION = __PI_ROVER_VERSION__;

export function AboutSection() {
	const { t } = useI18n();

	const backendLabel = supportsCdp
		? t("about.backend.cdp")
		: browserFamily === "firefox" || supportsSidebar
			? t("about.backend.dom")
			: t("about.backend.unknown");

	const rows: Array<{ label: string; value: string; mono?: boolean }> = [
		{ label: t("about.version"), value: APP_VERSION, mono: true },
		{ label: t("about.backend"), value: backendLabel },
		{ label: t("about.platform"), value: browserFamily, mono: true },
	];

	return (
		<Card>
			<CardHeader>
				<div className="flex items-center gap-3">
					<div className="bg-primary text-primary-foreground flex size-10 shrink-0 items-center justify-center rounded-xl">
						<Blocks className="size-5" />
					</div>
					<div className="grid gap-1">
						<CardTitle>{t("app.name")}</CardTitle>
						<CardDescription>{t("about.description")}</CardDescription>
					</div>
				</div>
			</CardHeader>
			<CardContent>
				<div className="rounded-lg border">
					{rows.map((row, index) => (
						<div key={row.label}>
							{index > 0 ? <Separator /> : null}
							<dl className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
								<dt className="text-muted-foreground flex items-center gap-2 text-sm">
									{row.label === t("about.backend") ? (
										<Cpu className="size-4 shrink-0" />
									) : row.label === t("about.version") ? (
										<Info className="size-4 shrink-0" />
									) : null}
									{row.label}
								</dt>
								<dd className={`text-sm font-medium text-right ${row.mono ? "font-mono" : ""}`}>{row.value}</dd>
							</dl>
						</div>
					))}
				</div>
			</CardContent>
		</Card>
	);
}
