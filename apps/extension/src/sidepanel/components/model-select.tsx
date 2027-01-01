import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import type { PublicModelProfile } from "@/shared/types";
import { EmptyModelState } from "@/sidepanel/components/empty-model-state";

interface ModelSelectProps {
	profiles: PublicModelProfile[];
	/** Effective selected id; empty string when nothing is selected. */
	value: string;
	onChange: (modelProfileId: string) => void;
	disabled?: boolean;
	className?: string;
}

export function ModelSelect({ profiles, value, onChange, disabled, className }: ModelSelectProps) {
	const { t } = useI18n();
	if (profiles.length === 0) return <EmptyModelState compact />;

	return (
		<Select value={value || undefined} onValueChange={onChange} disabled={disabled}>
			<SelectTrigger
				className={cn("h-8 min-w-0 max-w-[180px] gap-1.5 px-2.5 text-xs", className)}
				aria-label={t("models.title")}
			>
				<SelectValue className="truncate" placeholder={profiles[0]?.label} />
			</SelectTrigger>
			<SelectContent>
				{profiles.map((profile) => (
					<SelectItem key={profile.id} value={profile.id} className="text-xs">
						<span className="flex min-w-0 flex-col">
							<span className="truncate font-medium">{profile.label}</span>
							<span className="truncate text-[10px] text-muted-foreground">{profile.model}</span>
						</span>
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
