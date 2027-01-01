import { Pencil, Plus, Terminal, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useI18n } from "@/i18n";
import { SkillFormDialog } from "@/options/components/skill-form-dialog";
import { getSkills, STORAGE_KEYS, setSkills, subscribeStorageKey } from "@/shared/storage";
import type { Skill } from "@/shared/types";

export function SkillsSection() {
	const { t } = useI18n();
	const [skills, setSkillsState] = useState<Skill[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [dialogOpen, setDialogOpen] = useState(false);
	const [editing, setEditing] = useState<Skill | null>(null);

	useEffect(() => {
		let active = true;
		void getSkills().then((items) => {
			if (active) {
				setSkillsState(items);
				setLoaded(true);
			}
		});
		const unsubscribe = subscribeStorageKey<Skill[]>(STORAGE_KEYS.skills, (next) => {
			if (Array.isArray(next)) setSkillsState(next);
		});
		return () => {
			active = false;
			unsubscribe();
		};
	}, []);

	const persist = useCallback(async (next: Skill[]) => {
		setSkillsState(next);
		await setSkills(next);
	}, []);

	const handleSave = useCallback(
		async (skill: Skill) => {
			const exists = skills.some((item) => item.id === skill.id);
			const next = exists ? skills.map((item) => (item.id === skill.id ? skill : item)) : [...skills, skill];
			await persist(next);
		},
		[skills, persist],
	);

	const handleDelete = useCallback(
		async (skill: Skill) => {
			if (!window.confirm(t("settings.deleteConfirm"))) return;
			await persist(skills.filter((item) => item.id !== skill.id));
		},
		[skills, persist, t],
	);

	return (
		<Card>
			<CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div className="grid gap-1.5">
					<CardTitle>{t("skills.title")}</CardTitle>
					<CardDescription>{t("skills.description")}</CardDescription>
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
					{t("skills.add")}
				</Button>
			</CardHeader>

			<CardContent className="grid gap-3">
				{loaded && skills.length === 0 ? (
					<div className="border-dashed border-input flex flex-col items-center gap-3 rounded-lg border px-6 py-10 text-center">
						<p className="text-muted-foreground text-sm">{t("skills.empty")}</p>
						<Button
							variant="outline"
							size="sm"
							onClick={() => {
								setEditing(null);
								setDialogOpen(true);
							}}
						>
							<Plus />
							{t("skills.add")}
						</Button>
					</div>
				) : (
					skills.map((skill) => (
						<div
							key={skill.id}
							className="border-border bg-card hover:bg-accent/40 flex items-start justify-between gap-3 rounded-lg border p-4 transition-colors"
						>
							<div className="flex min-w-0 flex-1 items-start gap-3">
								<div className="bg-muted text-muted-foreground mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md">
									<Terminal className="size-4" />
								</div>
								<div className="min-w-0 flex-1">
									<div className="flex flex-wrap items-center gap-2">
										<span className="truncate text-sm font-medium">{skill.name}</span>
										<Badge variant="secondary" className="font-mono font-normal">
											{skill.slash}
										</Badge>
									</div>
									{skill.description ? (
										<p className="text-muted-foreground mt-1 truncate text-xs">{skill.description}</p>
									) : null}
								</div>
							</div>
							<div className="flex shrink-0 items-center gap-1">
								<Button
									variant="ghost"
									size="icon"
									aria-label={t("settings.edit")}
									onClick={() => {
										setEditing(skill);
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
									onClick={() => void handleDelete(skill)}
								>
									<Trash2 />
								</Button>
							</div>
						</div>
					))
				)}
			</CardContent>

			<SkillFormDialog
				open={dialogOpen}
				onOpenChange={setDialogOpen}
				editing={editing}
				existing={skills}
				onSave={handleSave}
			/>
		</Card>
	);
}
