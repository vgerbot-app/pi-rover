import { FlaskConical, Loader2 } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/i18n";
import { Field } from "@/options/components/field";
import { type TestStatus, TestStatusBanner } from "@/options/components/test-status";
import { requestViaPort } from "@/options/request";
import { createId } from "@/shared/ids";
import type { McpTestResult } from "@/shared/protocol";
import type { McpServerConfig } from "@/shared/types";

interface McpFormDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	editing: McpServerConfig | null;
	existing: McpServerConfig[];
	onSave: (config: McpServerConfig) => void | Promise<void>;
}

interface McpFormState {
	name: string;
	slug: string;
	url: string;
	bearerToken: string;
	enabled: boolean;
}

type McpFormErrors = Partial<Record<keyof McpFormState, string>>;

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function suggestSlug(name: string): string {
	return name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");
}

function toFormState(config: McpServerConfig | null): McpFormState {
	return {
		name: config?.name ?? "",
		slug: config?.slug ?? "",
		url: config?.url ?? "",
		bearerToken: config?.bearerToken ?? "",
		enabled: config?.enabled ?? true,
	};
}

export function McpFormDialog({ open, onOpenChange, editing, existing, onSave }: McpFormDialogProps) {
	const { t } = useI18n();
	const [form, setForm] = useState<McpFormState>(() => toFormState(editing));
	const [errors, setErrors] = useState<McpFormErrors>({});
	const [testStatus, setTestStatus] = useState<TestStatus>({ state: "idle" });
	const [saving, setSaving] = useState(false);
	// Existing slugs are manually chosen; only auto-fill the slug for new servers.
	const [slugDirty, setSlugDirty] = useState(false);

	useEffect(() => {
		if (open) {
			setForm(toFormState(editing));
			setErrors({});
			setTestStatus({ state: "idle" });
			setSaving(false);
			setSlugDirty(editing !== null);
		}
	}, [open, editing]);

	const update = <K extends keyof McpFormState>(key: K, value: McpFormState[K]) => {
		setForm((prev) => ({ ...prev, [key]: value }));
		setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
	};

	const handleNameChange = (name: string) => {
		setForm((prev) => ({ ...prev, name, ...(slugDirty ? {} : { slug: suggestSlug(name) }) }));
		setErrors((prev) => (prev.name ? { ...prev, name: undefined } : prev));
	};

	const validate = (): { config: McpServerConfig | null; errors: McpFormErrors } => {
		const nextErrors: McpFormErrors = {};
		const name = form.name.trim();
		if (!name) nextErrors.name = t("settings.required");

		const slug = form.slug.trim();
		if (!slug || !SLUG_PATTERN.test(slug)) {
			nextErrors.slug = t("mcp.slugInvalid");
		} else if (existing.some((server) => server.id !== editing?.id && server.slug === slug)) {
			nextErrors.slug = t("mcp.slugDuplicate");
		}

		const url = form.url.trim();
		let parsedUrl: URL | null = null;
		if (!url) {
			nextErrors.url = t("settings.required");
		} else {
			try {
				parsedUrl = new URL(url);
				if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
					throw new Error("unsupported protocol");
				}
			} catch {
				nextErrors.url = t("settings.invalidUrl");
			}
		}

		if (Object.keys(nextErrors).length > 0 || !parsedUrl) {
			return { config: null, errors: nextErrors };
		}

		const now = Date.now();
		const config: McpServerConfig = {
			id: editing?.id ?? createId("mcp"),
			createdAt: editing?.createdAt ?? now,
			updatedAt: now,
			name,
			slug,
			url: parsedUrl.toString().replace(/\/$/, ""),
			bearerToken: form.bearerToken.trim(),
			enabled: form.enabled,
		};
		return { config, errors: nextErrors };
	};

	const handleTest = async () => {
		const { config, errors: validationErrors } = validate();
		setErrors(validationErrors);
		if (!config) return;
		setTestStatus({ state: "testing" });
		try {
			const result = await requestViaPort<McpTestResult>({ type: "mcp.test", config });
			if (result.ok) {
				const serverName = result.serverInfo?.name ? ` · ${result.serverInfo.name}` : "";
				setTestStatus({
					state: "success",
					message: `${t("mcp.testOk", { count: result.toolCount ?? 0 })}${serverName}`,
				});
			} else {
				setTestStatus({ state: "error", message: result.error ?? t("mcp.error") });
			}
		} catch (error) {
			setTestStatus({
				state: "error",
				message: error instanceof Error ? error.message : t("mcp.error"),
			});
		}
	};

	const handleSave = async () => {
		const { config, errors: validationErrors } = validate();
		setErrors(validationErrors);
		if (!config) return;
		setSaving(true);
		try {
			await onSave(config);
			onOpenChange(false);
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>{editing ? t("mcp.edit") : t("mcp.add")}</DialogTitle>
					<DialogDescription>{t("mcp.description")}</DialogDescription>
				</DialogHeader>

				<div className="grid gap-4">
					<div className="grid gap-4 sm:grid-cols-2">
						<Field label={t("mcp.field.name")} htmlFor="mcp-name" required error={errors.name}>
							<Input
								id="mcp-name"
								value={form.name}
								onChange={(e) => handleNameChange(e.target.value)}
								placeholder="Mock MCP"
								autoComplete="off"
							/>
						</Field>

						<Field label={t("mcp.field.slug")} htmlFor="mcp-slug" required error={errors.slug}>
							<Input
								id="mcp-slug"
								value={form.slug}
								onChange={(e) => {
									setSlugDirty(true);
									update("slug", e.target.value);
								}}
								placeholder="mock"
								className="font-mono"
								autoComplete="off"
								spellCheck={false}
							/>
						</Field>
					</div>

					<Field label={t("mcp.field.url")} htmlFor="mcp-url" required error={errors.url}>
						<Input
							id="mcp-url"
							value={form.url}
							onChange={(e) => update("url", e.target.value)}
							placeholder="http://127.0.0.1:8788/mcp"
							inputMode="url"
							autoComplete="off"
							spellCheck={false}
						/>
					</Field>

					<Field label={t("mcp.field.bearerToken")} htmlFor="mcp-token">
						<Input
							id="mcp-token"
							type="password"
							value={form.bearerToken}
							onChange={(e) => update("bearerToken", e.target.value)}
							placeholder="Bearer ..."
							autoComplete="off"
						/>
					</Field>

					<div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
						<label htmlFor="mcp-enabled" className="text-sm font-medium">
							{t("mcp.field.enabled")}
						</label>
						<Switch
							id="mcp-enabled"
							checked={form.enabled}
							onCheckedChange={(checked) => update("enabled", checked)}
						/>
					</div>

					<TestStatusBanner status={testStatus} />
				</div>

				<DialogFooter className="sm:justify-between">
					<Button type="button" variant="outline" onClick={handleTest} disabled={testStatus.state === "testing"}>
						{testStatus.state === "testing" ? <Loader2 className="animate-spin" /> : <FlaskConical />}
						{t("settings.test")}
					</Button>
					<div className="flex flex-col-reverse gap-2 sm:flex-row">
						<Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
							{t("settings.cancel")}
						</Button>
						<Button type="button" onClick={handleSave} disabled={saving}>
							{saving ? <Loader2 className="animate-spin" /> : null}
							{t("settings.save")}
						</Button>
					</div>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
