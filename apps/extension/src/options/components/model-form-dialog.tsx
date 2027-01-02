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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/i18n";
import { BaseUrlCombobox } from "@/options/components/base-url-combobox";
import { type BaseUrlPreset, resolveProtocolForPreset } from "@/options/components/base-url-presets";
import { Field } from "@/options/components/field";
import { HeadersEditor } from "@/options/components/headers-editor";
import { type TestStatus, TestStatusBanner } from "@/options/components/test-status";
import { requestViaPort } from "@/options/request";
import { createId } from "@/shared/ids";
import type { ModelTestResult } from "@/shared/protocol";
import { parseExtraHeaders } from "@/shared/storage";
import type { ModelProfile, ModelProtocol } from "@/shared/types";

interface ModelFormDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	editing: ModelProfile | null;
	onSave: (profile: ModelProfile) => void | Promise<void>;
}

interface ModelFormState {
	label: string;
	protocol: ModelProtocol;
	baseUrl: string;
	model: string;
	apiKey: string;
	contextWindow: string;
	maxTokens: string;
	extraHeaders: string;
}

type ModelFormErrors = Partial<Record<keyof ModelFormState, string>>;

const CONTEXT_WINDOW_MIN = 1024;
const CONTEXT_WINDOW_MAX = 2_000_000;
const MAX_TOKENS_MIN = 1;
const MAX_TOKENS_MAX = 200_000;

function toFormState(profile: ModelProfile | null): ModelFormState {
	return {
		label: profile?.label ?? "",
		protocol: profile?.protocol ?? "openai-compatible",
		baseUrl: profile?.baseUrl ?? "",
		model: profile?.model ?? "",
		apiKey: profile?.apiKey ?? "",
		contextWindow: String(profile?.contextWindow ?? 128_000),
		maxTokens: String(profile?.maxTokens ?? 8192),
		extraHeaders: profile ? JSON.stringify(profile.extraHeaders ?? {}, null, 2) : "",
	};
}

export function ModelFormDialog({ open, onOpenChange, editing, onSave }: ModelFormDialogProps) {
	const { t } = useI18n();
	const [form, setForm] = useState<ModelFormState>(() => toFormState(editing));
	const [errors, setErrors] = useState<ModelFormErrors>({});
	const [testStatus, setTestStatus] = useState<TestStatus>({ state: "idle" });
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		if (open) {
			setForm(toFormState(editing));
			setErrors({});
			setTestStatus({ state: "idle" });
			setSaving(false);
		}
	}, [open, editing]);

	const update = <K extends keyof ModelFormState>(key: K, value: ModelFormState[K]) => {
		setForm((prev) => ({ ...prev, [key]: value }));
		setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
	};

	const handleBaseUrlPresetSelect = (preset: BaseUrlPreset) => {
		setForm((prev) => ({
			...prev,
			baseUrl: preset.url,
			protocol: resolveProtocolForPreset(preset, prev.protocol),
		}));
		setErrors((prev) => (prev.baseUrl ? { ...prev, baseUrl: undefined } : prev));
	};

	/** Validates every field and builds a complete profile (id/timestamps included). */
	const validate = (): { profile: ModelProfile | null; errors: ModelFormErrors } => {
		const nextErrors: ModelFormErrors = {};

		const label = form.label.trim();
		if (!label) nextErrors.label = t("settings.required");

		const baseUrl = form.baseUrl.trim();
		let parsedUrl: URL | null = null;
		if (!baseUrl) {
			nextErrors.baseUrl = t("settings.required");
		} else {
			try {
				parsedUrl = new URL(baseUrl);
				if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
					throw new Error("unsupported protocol");
				}
			} catch {
				nextErrors.baseUrl = t("settings.invalidUrl");
			}
		}

		const model = form.model.trim();
		if (!model) nextErrors.model = t("settings.required");

		const contextWindow = Number(form.contextWindow);
		if (
			!form.contextWindow.trim() ||
			!Number.isInteger(contextWindow) ||
			contextWindow < CONTEXT_WINDOW_MIN ||
			contextWindow > CONTEXT_WINDOW_MAX
		) {
			nextErrors.contextWindow = t("settings.invalidNumber");
		}

		const maxTokens = Number(form.maxTokens);
		if (
			!form.maxTokens.trim() ||
			!Number.isInteger(maxTokens) ||
			maxTokens < MAX_TOKENS_MIN ||
			maxTokens > MAX_TOKENS_MAX
		) {
			nextErrors.maxTokens = t("settings.invalidNumber");
		}

		const headersResult = parseExtraHeaders(form.extraHeaders);
		if (!headersResult.ok) nextErrors.extraHeaders = `${t("settings.invalidJson")}: ${headersResult.error}`;

		if (Object.keys(nextErrors).length > 0 || !parsedUrl || !headersResult.ok) {
			return { profile: null, errors: nextErrors };
		}

		const now = Date.now();
		const profile: ModelProfile = {
			id: editing?.id ?? createId("model"),
			createdAt: editing?.createdAt ?? now,
			updatedAt: now,
			label,
			protocol: form.protocol,
			baseUrl: parsedUrl.toString().replace(/\/$/, ""),
			model,
			apiKey: form.apiKey.trim(),
			extraHeaders: headersResult.value,
			contextWindow,
			maxTokens,
		};
		return { profile, errors: nextErrors };
	};

	const handleTest = async () => {
		const { profile, errors: validationErrors } = validate();
		setErrors(validationErrors);
		if (!profile) {
			// Field-level inline errors explain what is wrong; no request is sent.
			setTestStatus({ state: "idle" });
			return;
		}
		setTestStatus({ state: "testing" });
		try {
			const result = await requestViaPort<ModelTestResult>({ type: "model.test", profile });
			if (result.ok) {
				setTestStatus({
					state: "success",
					message: t("models.testOkModel", { model: result.model ?? profile.model }),
				});
			} else {
				setTestStatus({ state: "error", message: result.error ?? t("settings.testFail") });
			}
		} catch (error) {
			setTestStatus({
				state: "error",
				message: error instanceof Error ? error.message : t("settings.testFail"),
			});
		}
	};

	const handleSave = async () => {
		const { profile, errors: validationErrors } = validate();
		setErrors(validationErrors);
		if (!profile) return;
		setSaving(true);
		try {
			await onSave(profile);
			onOpenChange(false);
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-xl">
				<DialogHeader>
					<DialogTitle>{editing ? t("models.edit") : t("models.add")}</DialogTitle>
					<DialogDescription>{t("models.description")}</DialogDescription>
				</DialogHeader>

				<div className="grid gap-4">
					<div className="grid gap-4 sm:grid-cols-2">
						<Field label={t("models.field.label")} htmlFor="model-label" required error={errors.label}>
							<Input
								id="model-label"
								value={form.label}
								onChange={(e) => update("label", e.target.value)}
								placeholder="My Model"
								autoComplete="off"
							/>
						</Field>

						<Field label={t("models.field.protocol")} htmlFor="model-protocol" required>
							<Select
								value={form.protocol}
								onValueChange={(value) => update("protocol", value as ModelProtocol)}
							>
								<SelectTrigger id="model-protocol" className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="openai-compatible">OpenAI-compatible</SelectItem>
									<SelectItem value="anthropic-compatible">Anthropic-compatible</SelectItem>
								</SelectContent>
							</Select>
						</Field>
					</div>

					<Field label={t("models.field.baseUrl")} htmlFor="model-base-url" required error={errors.baseUrl}>
						<BaseUrlCombobox
							id="model-base-url"
							value={form.baseUrl}
							onValueChange={(value) => update("baseUrl", value)}
							onPresetSelect={handleBaseUrlPresetSelect}
							invalid={Boolean(errors.baseUrl)}
						/>
					</Field>

					<div className="grid gap-4 sm:grid-cols-2">
						<Field label={t("models.field.model")} htmlFor="model-name" required error={errors.model}>
							<Input
								id="model-name"
								value={form.model}
								onChange={(e) => update("model", e.target.value)}
								placeholder="gpt-4o-mini"
								autoComplete="off"
								spellCheck={false}
							/>
						</Field>

						<Field label={t("models.field.apiKey")} htmlFor="model-api-key" hint={t("models.field.apiKeyHint")}>
							<Input
								id="model-api-key"
								type="password"
								value={form.apiKey}
								onChange={(e) => update("apiKey", e.target.value)}
								placeholder="sk-..."
								autoComplete="off"
							/>
						</Field>
					</div>

					<div className="grid gap-4 sm:grid-cols-2">
						<Field
							label={t("models.field.contextWindow")}
							htmlFor="model-context-window"
							error={errors.contextWindow}
						>
							<Input
								id="model-context-window"
								type="number"
								min={CONTEXT_WINDOW_MIN}
								max={CONTEXT_WINDOW_MAX}
								step={1024}
								value={form.contextWindow}
								onChange={(e) => update("contextWindow", e.target.value)}
							/>
						</Field>

						<Field label={t("models.field.maxTokens")} htmlFor="model-max-tokens" error={errors.maxTokens}>
							<Input
								id="model-max-tokens"
								type="number"
								min={MAX_TOKENS_MIN}
								max={MAX_TOKENS_MAX}
								step={256}
								value={form.maxTokens}
								onChange={(e) => update("maxTokens", e.target.value)}
							/>
						</Field>
					</div>

					<Field
						label={t("models.field.extraHeaders")}
						hint={t("models.field.extraHeadersHint")}
						error={errors.extraHeaders}
					>
						<HeadersEditor value={form.extraHeaders} onChange={(json) => update("extraHeaders", json)} />
					</Field>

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
