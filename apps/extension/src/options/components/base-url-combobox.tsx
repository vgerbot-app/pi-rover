import { Check, ChevronDown } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import { BASE_URL_GROUP_ORDER, type BaseUrlPreset, filterBaseUrlPresets } from "@/options/components/base-url-presets";

interface BaseUrlComboboxProps {
	id: string;
	value: string;
	onValueChange: (value: string) => void;
	onPresetSelect: (preset: BaseUrlPreset) => void;
	disabled?: boolean;
	invalid?: boolean;
}

export function BaseUrlCombobox({
	id,
	value,
	onValueChange,
	onPresetSelect,
	disabled = false,
	invalid = false,
}: BaseUrlComboboxProps) {
	const { t } = useI18n();
	const rootRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const [activeIndex, setActiveIndex] = useState(0);
	const listId = useId();

	const presets = useMemo(() => filterBaseUrlPresets(value), [value]);
	const activePreset = presets[Math.min(activeIndex, Math.max(presets.length - 1, 0))] ?? null;
	const activeDescendantId = open && activePreset ? `${listId}-option-${activePreset.id}` : undefined;

	useEffect(() => {
		if (!open) return;
		setActiveIndex(0);
	}, [open, value]);

	useEffect(() => {
		if (!open) return;
		const handlePointerDown = (event: PointerEvent) => {
			if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
		};
		const handleFocusIn = (event: FocusEvent) => {
			if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", handlePointerDown);
		document.addEventListener("focusin", handleFocusIn);
		return () => {
			document.removeEventListener("pointerdown", handlePointerDown);
			document.removeEventListener("focusin", handleFocusIn);
		};
	}, [open]);

	useEffect(() => {
		if (!open || !activePreset) return;
		listRef.current
			?.querySelector<HTMLElement>(`[data-preset-id="${CSS.escape(activePreset.id)}"]`)
			?.scrollIntoView({ block: "nearest" });
	}, [open, activePreset]);

	const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (disabled) return;
		switch (event.key) {
			case "ArrowDown":
				event.preventDefault();
				if (!open) {
					setOpen(true);
					return;
				}
				setActiveIndex((index) => Math.min(index + 1, presets.length - 1));
				break;
			case "ArrowUp":
				event.preventDefault();
				if (!open) {
					setOpen(true);
					return;
				}
				setActiveIndex((index) => Math.max(index - 1, 0));
				break;
			case "Enter":
				if (open && activePreset) {
					event.preventDefault();
					onPresetSelect(activePreset);
					setOpen(false);
				}
				break;
			case "Escape":
				if (open) {
					event.preventDefault();
					event.stopPropagation();
					setOpen(false);
				}
				break;
			case "Tab":
				setOpen(false);
				break;
		}
	};

	return (
		<div ref={rootRef} className="relative">
			<Input
				ref={inputRef}
				id={id}
				role="combobox"
				value={value}
				disabled={disabled}
				aria-invalid={invalid}
				aria-expanded={open}
				aria-controls={open ? listId : undefined}
				aria-autocomplete="list"
				aria-activedescendant={activeDescendantId}
				onChange={(event) => {
					onValueChange(event.target.value);
					setOpen(true);
				}}
				onFocus={() => setOpen(true)}
				onClick={() => setOpen(true)}
				onKeyDown={handleKeyDown}
				placeholder="https://api.example.com/v1"
				inputMode="url"
				autoComplete="off"
				spellCheck={false}
				className="pr-9"
			/>
			<button
				type="button"
				tabIndex={-1}
				aria-label={t("models.baseUrl.toggle")}
				aria-expanded={open}
				disabled={disabled}
				onClick={() => {
					if (disabled) return;
					setOpen((next) => !next);
					inputRef.current?.focus();
				}}
				className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 absolute top-1/2 right-1 flex size-7 -translate-y-1/2 items-center justify-center rounded-md outline-none transition-colors focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50"
			>
				<ChevronDown className={cn("size-4 transition-transform duration-200", open && "rotate-180")} />
			</button>

			{open ? (
				<div
					ref={listRef}
					id={listId}
					role="listbox"
					aria-label={t("models.field.baseUrl")}
					className="border-border bg-popover text-popover-foreground absolute right-0 left-0 z-[60] mt-1 max-h-60 overflow-y-auto overscroll-contain rounded-md border p-1 shadow-lg"
				>
					{presets.length === 0 ? (
						<div className="text-muted-foreground px-2.5 py-3 text-xs leading-relaxed">
							{t("models.baseUrl.noMatches")}
						</div>
					) : (
						[...BASE_URL_GROUP_ORDER].flatMap((groupId) => {
							const groupPresets = presets.filter((preset) => preset.group === groupId);
							if (groupPresets.length === 0) return [];
							const heading = (
								<div
									key={`group-${groupId}`}
									role="presentation"
									className="text-muted-foreground px-2 pt-1.5 pb-1 text-[11px] font-medium uppercase tracking-wide"
								>
									{t(`models.baseUrl.group.${groupId}`)}
								</div>
							);
							const options = groupPresets.map((preset) => {
								const index = presets.indexOf(preset);
								const active = index === activeIndex;
								const selected = value.replace(/\/+$/, "") === preset.url.replace(/\/+$/, "");
								return (
									<div key={preset.id} role="presentation">
										<div
											id={`${listId}-option-${preset.id}`}
											role="option"
											tabIndex={-1}
											aria-selected={selected}
											data-preset-id={preset.id}
											data-active={active}
											// Keep focus on the input: focusing it from the option click must not reopen the menu.
											onMouseDown={(event) => event.preventDefault()}
											onMouseEnter={() => setActiveIndex(index)}
											onClick={() => {
												onPresetSelect(preset);
												setOpen(false);
												inputRef.current?.focus();
											}}
											onKeyDown={(event) => {
												if (event.key === "Enter" || event.key === " ") {
													event.preventDefault();
													onPresetSelect(preset);
													setOpen(false);
													inputRef.current?.focus();
												}
											}}
											className={cn(
												"flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5",
												active && "bg-accent text-accent-foreground",
											)}
										>
											<div className="min-w-0 flex-1">
												<div className="flex items-center gap-1.5">
													<span className="truncate text-sm font-medium">{preset.label}</span>
													<span className="border-border text-muted-foreground shrink-0 rounded border px-1 py-px text-[10px] leading-tight">
														{preset.protocols
															.map((protocol) =>
																protocol === "openai-compatible" ? "OpenAI" : "Anthropic",
															)
															.join(" / ")}
													</span>
												</div>
												<div className="text-muted-foreground mt-0.5 truncate font-mono text-[11px]">
													{preset.url}
												</div>
											</div>
											{selected ? <Check className="text-primary size-4 shrink-0" /> : null}
										</div>
									</div>
								);
							});
							return [heading, ...options];
						})
					)}
				</div>
			) : null}
		</div>
	);
}
