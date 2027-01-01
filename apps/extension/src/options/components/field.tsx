import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/cn";

interface FieldProps {
	label: string;
	htmlFor?: string;
	required?: boolean;
	error?: string | null;
	hint?: ReactNode;
	className?: string;
	children: ReactNode;
}

/** Label + control + optional hint/inline error stack used by the option dialogs. */
export function Field({ label, htmlFor, required, error, hint, className, children }: FieldProps) {
	return (
		<div className={cn("grid gap-1.5", className)}>
			<Label htmlFor={htmlFor} className="text-foreground">
				{label}
				{required ? (
					<span aria-hidden="true" className="text-destructive">
						*
					</span>
				) : null}
			</Label>
			{children}
			{error ? (
				<p role="alert" className="text-destructive text-xs leading-relaxed">
					{error}
				</p>
			) : hint ? (
				<p className="text-muted-foreground text-xs leading-relaxed">{hint}</p>
			) : null}
		</div>
	);
}
