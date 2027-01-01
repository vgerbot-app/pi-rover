import { ShieldCheck, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useI18n } from "@/i18n";
import type { ZhKey } from "@/i18n/zh-CN";
import { getPermissions, STORAGE_KEYS, setPermissions, subscribeStorageKey } from "@/shared/storage";
import type { PermissionAction, PermissionMap } from "@/shared/types";

const ACTION_KEYS: readonly PermissionAction[] = ["navigate", "read_page", "interact", "execute_js", "mcp"];

export function PermissionsSection() {
	const { t } = useI18n();
	const [permissions, setPermissionsState] = useState<PermissionMap>({});
	const [loaded, setLoaded] = useState(false);

	useEffect(() => {
		let active = true;
		void getPermissions().then((value) => {
			if (active) {
				setPermissionsState(value ?? {});
				setLoaded(true);
			}
		});
		const unsubscribe = subscribeStorageKey<PermissionMap>(STORAGE_KEYS.permissions, (next) => {
			setPermissionsState(next ?? {});
		});
		return () => {
			active = false;
			unsubscribe();
		};
	}, []);

	const persist = useCallback(async (next: PermissionMap) => {
		setPermissionsState(next);
		await setPermissions(next);
	}, []);

	const removeTarget = useCallback(
		async (target: string) => {
			const next: PermissionMap = { ...permissions };
			delete next[target];
			await persist(next);
		},
		[permissions, persist],
	);

	const removeAction = useCallback(
		async (target: string, action: PermissionAction) => {
			const remaining = (permissions[target] ?? []).filter((item) => item !== action);
			const next: PermissionMap = { ...permissions };
			if (remaining.length === 0) delete next[target];
			else next[target] = remaining;
			await persist(next);
		},
		[permissions, persist],
	);

	const clearAll = useCallback(async () => {
		if (!window.confirm(t("permissions.clearConfirm"))) return;
		await persist({});
	}, [persist, t]);

	const targets = Object.entries(permissions).filter(([, actions]) => Array.isArray(actions) && actions.length > 0);

	return (
		<Card>
			<CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div className="grid gap-1.5">
					<CardTitle>{t("permissions.title")}</CardTitle>
					<CardDescription>{t("permissions.description")}</CardDescription>
				</div>
				{targets.length > 0 ? (
					<Button
						variant="outline"
						size="sm"
						className="shrink-0 text-destructive hover:text-destructive"
						onClick={() => void clearAll()}
					>
						<Trash2 />
						{t("permissions.clearAll")}
					</Button>
				) : null}
			</CardHeader>

			<CardContent className="grid gap-3">
				{loaded && targets.length === 0 ? (
					<div className="border-dashed border-input flex flex-col items-center gap-3 rounded-lg border px-6 py-10 text-center">
						<ShieldCheck className="text-muted-foreground size-8" />
						<p className="text-muted-foreground text-sm">{t("permissions.empty")}</p>
					</div>
				) : (
					targets.map(([target, actions]) => (
						<div
							key={target}
							className="border-border bg-card flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-start sm:justify-between"
						>
							<div className="min-w-0 flex-1">
								<p className="truncate font-mono text-sm font-medium" title={target}>
									{target}
								</p>
								<div className="mt-2 flex flex-wrap gap-1.5">
									{ACTION_KEYS.filter((action) => actions.includes(action)).map((action) => (
										<Badge key={action} variant="secondary" className="gap-1 pr-1 font-normal">
											{t(`permissions.action.${action}` as ZhKey)}
											<button
												type="button"
												aria-label={t("permissions.removeAction")}
												title={t("permissions.removeAction")}
												className="hover:bg-background/70 -mr-0.5 flex size-4 items-center justify-center rounded-full transition-colors"
												onClick={() => void removeAction(target, action)}
											>
												<X className="size-3" />
											</button>
										</Badge>
									))}
								</div>
							</div>
							<Button
								variant="ghost"
								size="sm"
								className="text-muted-foreground hover:text-destructive shrink-0"
								onClick={() => void removeTarget(target)}
							>
								<Trash2 />
								{t("permissions.revoke")}
							</Button>
						</div>
					))
				)}
			</CardContent>
		</Card>
	);
}
