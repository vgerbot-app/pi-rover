import { Pencil, Plug, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useI18n } from "@/i18n";
import { McpFormDialog } from "@/options/components/mcp-form-dialog";
import { getMcpServers, STORAGE_KEYS, setMcpServers, subscribeStorageKey } from "@/shared/storage";
import type { McpServerConfig } from "@/shared/types";

export function McpSection() {
	const { t } = useI18n();
	const [servers, setServers] = useState<McpServerConfig[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [dialogOpen, setDialogOpen] = useState(false);
	const [editing, setEditing] = useState<McpServerConfig | null>(null);

	useEffect(() => {
		let active = true;
		void getMcpServers().then((items) => {
			if (active) {
				setServers(items);
				setLoaded(true);
			}
		});
		const unsubscribe = subscribeStorageKey<McpServerConfig[]>(STORAGE_KEYS.mcpServers, (next) => {
			if (Array.isArray(next)) setServers(next);
		});
		return () => {
			active = false;
			unsubscribe();
		};
	}, []);

	const persist = useCallback(async (next: McpServerConfig[]) => {
		setServers(next);
		await setMcpServers(next);
	}, []);

	const handleSave = useCallback(
		async (config: McpServerConfig) => {
			const exists = servers.some((item) => item.id === config.id);
			const next = exists ? servers.map((item) => (item.id === config.id ? config : item)) : [...servers, config];
			await persist(next);
		},
		[servers, persist],
	);

	const handleDelete = useCallback(
		async (config: McpServerConfig) => {
			if (!window.confirm(t("settings.deleteConfirm"))) return;
			await persist(servers.filter((item) => item.id !== config.id));
		},
		[servers, persist, t],
	);

	return (
		<Card>
			<CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div className="grid gap-1.5">
					<CardTitle>{t("mcp.title")}</CardTitle>
					<CardDescription>{t("mcp.description")}</CardDescription>
				</div>
				<Button
					onClick={() => {
						setEditing(null);
						setDialogOpen(true);
					}}
					size="sm"
					className="shrink-0"
				>
					<Plus />
					{t("mcp.add")}
				</Button>
			</CardHeader>

			<CardContent className="grid gap-3">
				{loaded && servers.length === 0 ? (
					<div className="border-dashed border-input flex flex-col items-center gap-3 rounded-lg border px-6 py-10 text-center">
						<p className="text-muted-foreground text-sm">{t("mcp.empty")}</p>
						<Button
							variant="outline"
							size="sm"
							onClick={() => {
								setEditing(null);
								setDialogOpen(true);
							}}
						>
							<Plus />
							{t("mcp.add")}
						</Button>
					</div>
				) : (
					servers.map((server) => (
						<div
							key={server.id}
							className="border-border bg-card hover:bg-accent/40 flex items-start justify-between gap-3 rounded-lg border p-4 transition-colors"
						>
							<div className="flex min-w-0 flex-1 items-start gap-3">
								<div className="bg-muted text-muted-foreground mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md">
									<Plug className="size-4" />
								</div>
								<div className="min-w-0 flex-1">
									<div className="flex flex-wrap items-center gap-2">
										<span className="truncate text-sm font-medium">{server.name}</span>
										<Badge variant="secondary" className="font-mono font-normal">
											{server.slug}
										</Badge>
										<Badge variant={server.enabled ? "default" : "outline"} className="font-normal">
											{server.enabled ? t("settings.enabled") : t("settings.disabled")}
										</Badge>
									</div>
									<p className="text-muted-foreground mt-1 truncate font-mono text-xs">{server.url}</p>
								</div>
							</div>
							<div className="flex shrink-0 items-center gap-1">
								<Button
									variant="ghost"
									size="icon"
									aria-label={t("settings.edit")}
									onClick={() => {
										setEditing(server);
										setDialogOpen(true);
									}}
								>
									<Pencil />
								</Button>
								<Button
									variant="ghost"
									size="icon"
									aria-label={t("settings.delete")}
									className="text-muted-foreground hover:text-destructive"
									onClick={() => void handleDelete(server)}
								>
									<Trash2 />
								</Button>
							</div>
						</div>
					))
				)}
			</CardContent>

			<McpFormDialog
				open={dialogOpen}
				onOpenChange={setDialogOpen}
				editing={editing}
				existing={servers}
				onSave={handleSave}
			/>
		</Card>
	);
}
