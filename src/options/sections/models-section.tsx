import { KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useI18n } from "@/i18n";
import { ModelFormDialog } from "@/options/components/model-form-dialog";
import { getModelProfiles, STORAGE_KEYS, setModelProfiles, subscribeStorageKey } from "@/shared/storage";
import type { ModelProfile } from "@/shared/types";

export function ModelsSection() {
	const { t } = useI18n();
	const [profiles, setProfiles] = useState<ModelProfile[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [dialogOpen, setDialogOpen] = useState(false);
	const [editing, setEditing] = useState<ModelProfile | null>(null);

	useEffect(() => {
		let active = true;
		void getModelProfiles().then((items) => {
			if (active) {
				setProfiles(items);
				setLoaded(true);
			}
		});
		const unsubscribe = subscribeStorageKey<ModelProfile[]>(STORAGE_KEYS.modelProfiles, (next) => {
			if (Array.isArray(next)) setProfiles(next);
		});
		return () => {
			active = false;
			unsubscribe();
		};
	}, []);

	const persist = useCallback(async (next: ModelProfile[]) => {
		setProfiles(next);
		await setModelProfiles(next);
	}, []);

	const handleSave = useCallback(
		async (profile: ModelProfile) => {
			const exists = profiles.some((item) => item.id === profile.id);
			const next = exists
				? profiles.map((item) => (item.id === profile.id ? profile : item))
				: [...profiles, profile];
			await persist(next);
		},
		[profiles, persist],
	);

	const handleDelete = useCallback(
		async (profile: ModelProfile) => {
			if (!window.confirm(t("settings.deleteConfirm"))) return;
			await persist(profiles.filter((item) => item.id !== profile.id));
		},
		[profiles, persist, t],
	);

	const openCreate = () => {
		setEditing(null);
		setDialogOpen(true);
	};

	const openEdit = (profile: ModelProfile) => {
		setEditing(profile);
		setDialogOpen(true);
	};

	return (
		<Card>
			<CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div className="grid gap-1.5">
					<CardTitle>{t("models.title")}</CardTitle>
					<CardDescription>{t("models.description")}</CardDescription>
				</div>
				<Button onClick={openCreate} size="sm" className="shrink-0">
					<Plus />
					{t("models.add")}
				</Button>
			</CardHeader>

			<CardContent className="grid min-w-0 gap-3">
				{loaded && profiles.length === 0 ? (
					<div className="border-dashed border-input flex flex-col items-center gap-3 rounded-lg border px-6 py-10 text-center">
						<p className="text-muted-foreground text-sm">{t("models.empty")}</p>
						<Button variant="outline" size="sm" onClick={openCreate}>
							<Plus />
							{t("models.add")}
						</Button>
					</div>
				) : (
					profiles.map((profile) => (
						<div
							key={profile.id}
							className="border-border bg-card hover:bg-accent/40 flex min-w-0 items-start justify-between gap-3 rounded-lg border p-4 transition-colors"
						>
							<div className="min-w-0 flex-1">
								<div className="flex flex-wrap items-center gap-2">
									<span className="min-w-0 break-words text-sm font-medium">{profile.label}</span>
									<Badge variant="secondary" className="font-normal">
										{profile.protocol}
									</Badge>
									<Badge variant="outline" className="gap-1 font-normal">
										<KeyRound className="size-3" />
										{profile.apiKey ? t("models.hasKey") : t("models.noKey")}
									</Badge>
								</div>
								<p className="text-muted-foreground mt-1 font-mono text-xs leading-relaxed">
									<span className="block min-w-0 break-all">{profile.baseUrl}</span>
									<span className="mt-0.5 block min-w-0 break-all">{profile.model}</span>
								</p>
							</div>
							<div className="flex shrink-0 items-center gap-1">
								<Button
									variant="ghost"
									size="icon"
									aria-label={t("settings.edit")}
									onClick={() => openEdit(profile)}
								>
									<Pencil />
								</Button>
								<Button
									variant="ghost"
									size="icon"
									aria-label={t("settings.delete")}
									className="text-muted-foreground hover:text-destructive"
									onClick={() => void handleDelete(profile)}
								>
									<Trash2 />
								</Button>
							</div>
						</div>
					))
				)}
			</CardContent>

			<ModelFormDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} onSave={handleSave} />
		</Card>
	);
}
