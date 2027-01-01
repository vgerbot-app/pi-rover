import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import { createId } from "@/shared/ids";

interface HeaderRow {
	id: string;
	key: string;
	value: string;
}

function emptyRow(): HeaderRow {
	return { id: createId("hdr"), key: "", value: "" };
}

/** Parses a JSON headers object into editable rows; null when the text is not a flat string map. */
function rowsFromJson(json: string): HeaderRow[] | null {
	const trimmed = json.trim();
	if (!trimmed) return [emptyRow()];
	try {
		const parsed: unknown = JSON.parse(trimmed);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
		const entries = Object.entries(parsed as Record<string, unknown>);
		if (
			entries.some(
				([, value]) =>
					value !== null && typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean",
			)
		) {
			return null;
		}
		return entries.map(([key, value]) => ({ id: createId("hdr"), key, value: String(value) }));
	} catch {
		return null;
	}
}

function rowsToJson(rows: HeaderRow[]): string {
	const object: Record<string, string> = {};
	for (const row of rows) {
		const key = row.key.trim();
		if (key) object[key] = row.value;
	}
	return JSON.stringify(object, null, 2);
}

interface HeadersEditorProps {
	/** Headers as a JSON object string, the single source of truth owned by the form. */
	value: string;
	onChange: (json: string) => void;
}

/**
 * Extra-request-headers editor with two synchronized modes:
 * a key/value form and the raw JSON textarea used by validation.
 */
export function HeadersEditor({ value, onChange }: HeadersEditorProps) {
	const { t } = useI18n();
	const [mode, setMode] = useState<"ui" | "json">(() => (rowsFromJson(value) ? "ui" : "json"));
	const [rows, setRows] = useState<HeaderRow[]>(() => rowsFromJson(value) ?? [emptyRow()]);
	const [switchError, setSwitchError] = useState<string | null>(null);

	const duplicateKeys = new Set<string>();
	const seen = new Set<string>();
	for (const row of rows) {
		const key = row.key.trim().toLowerCase();
		if (!key) continue;
		if (seen.has(key)) duplicateKeys.add(key);
		seen.add(key);
	}

	const updateRows = (next: HeaderRow[]) => {
		setRows(next);
		onChange(rowsToJson(next));
	};

	const switchMode = (next: "ui" | "json") => {
		if (next === mode) return;
		if (next === "ui") {
			const parsed = rowsFromJson(value);
			if (parsed === null) {
				setSwitchError(t("models.headersInvalidSwitch"));
				return;
			}
			setRows(parsed.length > 0 ? parsed : [emptyRow()]);
			setSwitchError(null);
		} else {
			setSwitchError(null);
		}
		setMode(next);
	};

	return (
		<div className="grid gap-2">
			<fieldset className="m-0 inline-flex w-fit min-w-0 rounded-lg border bg-muted/50 p-0.5">
				<legend className="sr-only">{t("models.field.extraHeaders")}</legend>
				{(["ui", "json"] as const).map((candidate) => (
					<button
						key={candidate}
						type="button"
						aria-pressed={mode === candidate}
						onClick={() => switchMode(candidate)}
						className={cn(
							"rounded-md px-2.5 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
							mode === candidate
								? "bg-background text-foreground shadow-sm"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						{candidate === "ui" ? t("models.headersModeUi") : t("models.headersModeJson")}
					</button>
				))}
			</fieldset>

			{mode === "json" ? (
				<Textarea
					id="model-extra-headers"
					rows={4}
					value={value}
					onChange={(event) => onChange(event.target.value)}
					placeholder='{"X-Org": "my-org"}'
					className="font-mono text-xs"
					spellCheck={false}
				/>
			) : (
				<div className="grid gap-1.5">
					{rows.map((row, index) => (
						<div key={row.id} className="flex items-center gap-1.5">
							<Input
								id={index === 0 ? "model-extra-headers" : undefined}
								value={row.key}
								onChange={(event) =>
									updateRows(
										rows.map((item) => (item.id === row.id ? { ...item, key: event.target.value } : item)),
									)
								}
								placeholder={t("models.headersKeyPlaceholder")}
								autoComplete="off"
								spellCheck={false}
								className="h-9 flex-1 font-mono text-xs"
								aria-label={t("models.headersKeyPlaceholder")}
							/>
							<Input
								value={row.value}
								onChange={(event) =>
									updateRows(
										rows.map((item) => (item.id === row.id ? { ...item, value: event.target.value } : item)),
									)
								}
								placeholder={t("models.headersValuePlaceholder")}
								autoComplete="off"
								spellCheck={false}
								className="h-9 flex-1 text-xs"
								aria-label={t("models.headersValuePlaceholder")}
							/>
							<Button
								type="button"
								variant="ghost"
								size="icon"
								className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
								aria-label={t("models.headersRemoveRow")}
								title={t("models.headersRemoveRow")}
								onClick={() => updateRows(rows.filter((item) => item.id !== row.id))}
							>
								<Trash2 className="size-3.5" />
							</Button>
						</div>
					))}
					<Button
						type="button"
						variant="outline"
						size="sm"
						className="h-8 w-fit gap-1 text-xs"
						onClick={() => updateRows([...rows, emptyRow()])}
					>
						<Plus className="size-3.5" />
						{t("models.headersAddRow")}
					</Button>
					{duplicateKeys.size > 0 ? (
						<p className="text-xs text-amber-600" role="note">
							{t("models.headersDuplicateKey")}
						</p>
					) : null}
				</div>
			)}
			{switchError ? (
				<p role="alert" className="text-destructive text-xs leading-relaxed">
					{switchError}
				</p>
			) : null}
		</div>
	);
}
