import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n";
import { Field } from "@/options/components/field";
import { createId } from "@/shared/ids";
import type { Skill } from "@/shared/types";

interface SkillFormDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	editing: Skill | null;
	existing: Skill[];
	onSave: (skill: Skill) => void | Promise<void>;
}

interface SkillFormState {
	name: string;
	slug: string;
	description: string;
	prompt: string;
}

type SkillFormErrors = Partial<Record<keyof SkillFormState, string>>;

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function toFormState(skill: Skill | null): SkillFormState {
	return {
		name: skill?.name ?? "",
		slug: skill ? skill.slash.replace(/^\//, "") : "",
		description: skill?.description ?? "",
		prompt: skill?.prompt ?? "",
	};
}

export function SkillFormDialog({ open, onOpenChange, editing, existing, onSave }: SkillFormDialogProps) {
	const { t } = useI18n();
	const [form, setForm] = useState<SkillFormState>(() => toFormState(editing));
	const [errors, setErrors] = useState<SkillFormErrors>({});
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		if (open) {
			setForm(toFormState(editing));
			setErrors({});
			setSaving(false);
		}
	}, [open, editing]);

	const update = (key: keyof SkillFormState, value: string) => {
		setForm((prev) => ({ ...prev, [key]: value }));
		setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
	};

	const handleSave = async () => {
		const nextErrors: SkillFormErrors = {};
		const name = form.name.trim();
		if (!name) nextErrors.name = t("settings.required");

		const slug = form.slug.trim().replace(/^\/+/, "");
		if (!slug || !SLUG_PATTERN.test(slug)) {
			nextErrors.slug = t("skills.slashInvalid");
		} else if (existing.some((skill) => skill.id !== editing?.id && skill.slash === `/${slug}`)) {
			nextErrors.slug = t("skills.slashDuplicate");
		}

		const prompt = form.prompt.trim();
		if (!prompt) nextErrors.prompt = t("settings.required");

		setErrors(nextErrors);
		if (Object.keys(nextErrors).length > 0) return;

		const now = Date.now();
		const skill: Skill = {
			id: editing?.id ?? createId("skill"),
			createdAt: editing?.createdAt ?? now,
			updatedAt: now,
			name,
			slash: `/${slug}`,
			description: form.description.trim(),
			prompt,
		};
		setSaving(true);
		try {
			await onSave(skill);
			onOpenChange(false);
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>{editing ? t("skills.edit") : t("skills.add")}</DialogTitle>
					<DialogDescription>{t("skills.description")}</DialogDescription>
				</DialogHeader>

				<div className="grid gap-4">
					<div className="grid gap-4 sm:grid-cols-2">
						<Field label={t("skills.field.name")} htmlFor="skill-name" required error={errors.name}>
							<Input
								id="skill-name"
								value={form.name}
								onChange={(e) => update("name", e.target.value)}
								placeholder="Greet"
								autoComplete="off"
							/>
						</Field>

						<Field
							label={t("skills.field.slash")}
							htmlFor="skill-slug"
							required
							hint={t("skills.field.slashHint")}
							error={errors.slug}
						>
							<div className="relative">
								<span className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm">
									/
								</span>
								<Input
									id="skill-slug"
									value={form.slug}
									onChange={(e) => update("slug", e.target.value.replace(/^\/+/, ""))}
									placeholder="greet"
									className="pl-6 font-mono"
									autoComplete="off"
									spellCheck={false}
								/>
							</div>
						</Field>
					</div>

					<Field label={t("skills.field.description")} htmlFor="skill-description">
						<Input
							id="skill-description"
							value={form.description}
							onChange={(e) => update("description", e.target.value)}
							placeholder="Say hello to the user"
							autoComplete="off"
						/>
					</Field>

					<Field label={t("skills.field.prompt")} htmlFor="skill-prompt" required error={errors.prompt}>
						<Textarea
							id="skill-prompt"
							rows={8}
							value={form.prompt}
							onChange={(e) => update("prompt", e.target.value)}
							placeholder={"Say hello to {{input}}"}
							className="font-mono text-xs"
							spellCheck={false}
						/>
					</Field>
				</div>

				<DialogFooter>
					<Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
						{t("settings.cancel")}
					</Button>
					<Button type="button" onClick={handleSave} disabled={saving}>
						{saving ? <Loader2 className="animate-spin" /> : null}
						{t("settings.save")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
