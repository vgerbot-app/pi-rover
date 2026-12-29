import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import type { ConversationRecord, PublicModelProfile } from "@/shared/types";

export interface ContextUsage {
	usedTokens: number;
	contextWindow: number;
	/** Rounded integer percentage, already clamped to 0–100. */
	percent: number;
	/** True when no provider usage was available and the value is a local estimate. */
	estimated: boolean;
}

const CJK_RANGES: ReadonlyArray<[number, number]> = [
	[0x3040, 0x30ff], // hiragana + katakana
	[0x3400, 0x4dbf], // CJK extension A
	[0x4e00, 0x9fff], // CJK unified ideographs
	[0xac00, 0xd7af], // Hangul syllables
];

function isCjk(codePoint: number): boolean {
	return CJK_RANGES.some(([start, end]) => codePoint >= start && codePoint <= end);
}

/** Rough token estimate for one persisted message; base64 image payloads are not counted as text. */
function estimateMessageTokens(message: AgentMessage): number {
	const content = (message as { content?: unknown }).content;
	let text = "";
	let images = 0;
	if (typeof content === "string") {
		text = content;
	} else if (Array.isArray(content)) {
		for (const block of content) {
			const part = block as { type?: string; text?: string };
			if (part.type === "image") {
				images += 1;
			} else if (typeof part.text === "string") {
				text += part.text;
			} else {
				// Tool calls and structured blocks: count their JSON minus embedded payloads.
				text += JSON.stringify(block ?? {});
			}
		}
	}
	text = text.replace(/data:[^;,]+;base64,[A-Za-z0-9+/=\s]+/g, "");
	let cjkChars = 0;
	let otherChars = 0;
	for (const char of text) {
		const codePoint = char.codePointAt(0) ?? 0;
		if (isCjk(codePoint)) cjkChars += 1;
		else otherChars += 1;
	}
	// CJK scripts are roughly one token per character; other text averages ~4 chars/token; images ≈1k tokens.
	return cjkChars + Math.ceil(otherChars / 4) + images * 1000;
}

/**
 * Selects the context occupancy for the active conversation.
 * Prefers the latest assistant message's provider usage (prompt tokens + its output);
 * falls back to a local message-size estimate when the provider reports no usage.
 */
export function getContextUsage(
	conversation: ConversationRecord | null,
	profiles: PublicModelProfile[],
	selectedModelId: string | null,
): ContextUsage | null {
	const profileId = conversation?.modelProfileId ?? selectedModelId;
	const profile = profiles.find((item) => item.id === profileId) ?? profiles[0] ?? null;
	if (!profile || profile.contextWindow <= 0) return null;

	const messages = (conversation?.messages ?? []) as AgentMessage[];
	let usedTokens = 0;
	let estimated = true;
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = messages[index];
		if (message?.role !== "assistant") continue;
		const usage = (message as AssistantMessage).usage;
		if (usage && (usage.input > 0 || usage.totalTokens > 0)) {
			usedTokens = usage.input + usage.cacheRead + usage.cacheWrite + usage.output;
			estimated = false;
			break;
		}
	}
	if (estimated) {
		usedTokens = messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
	}
	const percent = Math.max(0, Math.min(100, Math.round((usedTokens / profile.contextWindow) * 100)));
	return { usedTokens, contextWindow: profile.contextWindow, percent, estimated };
}

const compactTokenFormatter = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

export function formatTokens(value: number): string {
	return compactTokenFormatter.format(value);
}

/** Compact circular context-capacity indicator meant to sit immediately left of the model picker. */
export function ContextUsageRing({ usage }: { usage: ContextUsage }) {
	const { t } = useI18n();
	const size = 28;
	const stroke = 2.5;
	const radius = (size - stroke) / 2;
	const circumference = 2 * Math.PI * radius;
	const dashOffset = circumference * (1 - usage.percent / 100);
	const tone =
		usage.percent >= 90 ? "text-destructive" : usage.percent >= 70 ? "text-amber-500" : "text-muted-foreground";
	const label = t(usage.estimated ? "composer.contextUsageEstimated" : "composer.contextUsage", {
		percent: usage.percent,
		used: formatTokens(usage.usedTokens),
		total: formatTokens(usage.contextWindow),
	});

	return (
		<span
			role="img"
			aria-label={label}
			title={label}
			className={cn("relative inline-flex size-7 shrink-0 items-center justify-center", tone)}
		>
			<svg
				width={size}
				height={size}
				viewBox={`0 0 ${size} ${size}`}
				className="-rotate-90"
				aria-hidden="true"
				focusable="false"
			>
				<circle cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} className="stroke-muted" />
				<circle
					cx={size / 2}
					cy={size / 2}
					r={radius}
					fill="none"
					strokeWidth={stroke}
					strokeLinecap="round"
					strokeDasharray={circumference}
					strokeDashoffset={dashOffset}
					className="stroke-current transition-[stroke-dashoffset] duration-300 ease-out"
				/>
			</svg>
			<span className="absolute text-[7.5px] font-bold leading-none tabular-nums">{usage.percent}%</span>
		</span>
	);
}
