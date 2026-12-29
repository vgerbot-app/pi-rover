import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, ToolResultMessage, UserMessage } from "@earendil-works/pi-ai";
import { AlertTriangle, Brain, Globe } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/cn";
import type { MentionedTab } from "@/shared/types";
import { ToolCallCard, type ToolCallStatus } from "@/sidepanel/components/tool-call-card";

/** Live + persisted execution state for one tool call, keyed by toolCallId. */
export interface ToolLiveState {
	toolCallId: string;
	toolName: string;
	args?: unknown;
	status: ToolCallStatus;
	isError?: boolean;
	resultText?: string;
	imageDataUrls?: string[];
}

// ---------------------------------------------------------------------------
// Content extraction helpers
// ---------------------------------------------------------------------------

export function unescapeXml(text: string): string {
	return text
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&apos;", "'")
		.replaceAll("&#39;", "'")
		.replaceAll("&amp;", "&");
}

const TAB_TAG_RE = /<tab\s+id="(\d+)"\s+title="([^"]*)"\s+url="([^"]*)"\s*\/?>\s*(?:<\/tab>)?/g;

/** Parses the `<mentioned_tabs>` block persisted inside a user message. */
export function parseMentionedTabs(raw: string): MentionedTab[] {
	const blockMatch = /<mentioned_tabs>([\s\S]*?)<\/mentioned_tabs>/.exec(raw);
	const scope = blockMatch?.[1] ?? raw;
	const tabs: MentionedTab[] = [];
	for (const match of scope.matchAll(TAB_TAG_RE)) {
		const tabId = Number(match[1]);
		if (!Number.isFinite(tabId)) continue;
		tabs.push({ tabId, title: unescapeXml(match[2] ?? ""), url: unescapeXml(match[3] ?? "") });
	}
	return tabs;
}

/** Extracts the visible user text from the stable `<user_request>` envelope. */
export function extractUserText(raw: string): string {
	const match = /<user_request>([\s\S]*?)<\/user_request>/.exec(raw);
	if (match?.[1]) return match[1].trim();
	return raw.replace(/<mentioned_tabs>[\s\S]*?<\/mentioned_tabs>/g, "").trim();
}

/** Accepts both plain-string and block-array message content. */
function textFromContent(content: UserMessage["content"] | { type: "text"; text: string }[]): string {
	if (typeof content === "string") return content;
	return content
		.filter((block): block is { type: "text"; text: string } => block.type === "text")
		.map((block) => block.text)
		.join("\n");
}

function userImageSources(message: UserMessage): string[] {
	if (typeof message.content === "string") return [];
	return message.content
		.filter((block): block is Extract<(typeof message.content)[number], { type: "image" }> => block.type === "image")
		.map((block) => `data:${block.mimeType || "image/png"};base64,${block.data}`);
}

/** Extracts renderable text and image data URLs from a toolResult message. */
export function extractToolResultView(message: ToolResultMessage): { text: string; images: string[] } {
	const textParts: string[] = [];
	const images: string[] = [];
	for (const block of message.content) {
		if (block.type === "text") textParts.push(block.text);
		else if (block.type === "image") images.push(`data:${block.mimeType || "image/png"};base64,${block.data}`);
	}
	return { text: textParts.join("\n"), images };
}

// ---------------------------------------------------------------------------
// Minimal rich-text rendering (no Markdown dependency)
// ---------------------------------------------------------------------------

const URL_RE = /(https?:\/\/[^\s<>"'`]+)/gi;
const TRAILING_URL_PUNCTUATION = /[.,;:!?)\]}'">，。；：！？、）】」』]+$/;

function renderProse(text: string, keyPrefix: string): ReactNode[] {
	const nodes: ReactNode[] = [];
	let lastIndex = 0;
	let key = 0;
	URL_RE.lastIndex = 0;
	for (;;) {
		const match = URL_RE.exec(text);
		if (!match) break;
		if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index));
		let url = match[0];
		const trailing = TRAILING_URL_PUNCTUATION.exec(url);
		let suffix = "";
		if (trailing && trailing.index > 0) {
			suffix = trailing[0];
			url = url.slice(0, trailing.index);
		}
		nodes.push(
			<a key={`${keyPrefix}-url-${key++}`} href={url} target="_blank" rel="noreferrer">
				{url}
			</a>,
			suffix,
		);
		lastIndex = match.index + match[0].length;
	}
	if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
	return nodes;
}

function RichText({ text }: { text: string }) {
	const segments: ReactNode[] = [];
	const fenceRe = /```[^\n]*\n?([\s\S]*?)```/g;
	let lastIndex = 0;
	let key = 0;
	for (;;) {
		const match = fenceRe.exec(text);
		if (!match) break;
		if (match.index > lastIndex) {
			segments.push(...renderProse(text.slice(lastIndex, match.index), `f${key}`));
		}
		segments.push(
			<pre key={`code-${key++}`}>
				<code>{match[1]?.replace(/\n$/, "") ?? ""}</code>
			</pre>,
		);
		lastIndex = match.index + match[0].length;
	}
	if (lastIndex < text.length) segments.push(...renderProse(text.slice(lastIndex), `f${key}`));
	return <div className="pi-sp-message-text whitespace-pre-wrap break-words text-sm leading-relaxed">{segments}</div>;
}

function MentionChips({ tabs }: { tabs: MentionedTab[] }) {
	if (tabs.length === 0) return null;
	return (
		<div className="mb-1.5 flex flex-wrap gap-1">
			{tabs.map((tab) => (
				<span
					key={tab.tabId}
					title={tab.url}
					className="inline-flex max-w-full items-center gap-1 rounded-md bg-background/70 px-1.5 py-0.5 text-[11px] text-foreground/80 ring-1 ring-border"
				>
					<Globe className="size-3 shrink-0" />
					<span className="truncate">{tab.title || tab.url}</span>
				</span>
			))}
		</div>
	);
}

function UserBubble({ message }: { message: UserMessage }) {
	const { t } = useI18n();
	const raw = textFromContent(message.content);
	const tabs = parseMentionedTabs(raw);
	const text = extractUserText(raw);
	const images = userImageSources(message);
	return (
		<div className="flex justify-end">
			<div className="max-w-[92%] rounded-2xl rounded-br-md bg-primary px-3 py-2 text-primary-foreground shadow-sm">
				<MentionChips tabs={tabs} />
				{text ? (
					<div className="pi-sp-message-text whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</div>
				) : null}
				{images.map((src) => (
					<a key={src} href={src} target="_blank" rel="noreferrer" className="mt-1 block">
						<img src={src} alt={t("chat.imageAlt")} className="max-h-56 max-w-full rounded-md object-contain" />
					</a>
				))}
			</div>
		</div>
	);
}

function AssistantBubble({
	message,
	toolStates,
}: {
	message: AssistantMessage;
	toolStates?: ReadonlyMap<string, ToolLiveState>;
}) {
	const { t } = useI18n();
	return (
		<div className="flex justify-start">
			<div className="flex w-full max-w-[96%] flex-col gap-1.5">
				{message.content.length === 0 ? <RichText text="" /> : null}
				{message.content.map((block, index) => {
					// Streaming blocks are position-stable; the index is the correct key as content mutates in place.
					if (block.type === "text") {
						return (
							<RichText
								// biome-ignore lint/suspicious/noArrayIndexKey: streaming block position is stable
								key={`text-${index}`}
								text={block.text}
							/>
						);
					}
					if (block.type === "thinking") {
						return (
							<details
								// biome-ignore lint/suspicious/noArrayIndexKey: streaming block position is stable
								key={`thinking-${index}`}
								className="rounded-lg border bg-muted/30 px-2.5 py-1.5 text-xs"
							>
								<summary className="flex cursor-pointer select-none items-center gap-1.5 font-medium text-muted-foreground">
									<Brain className="size-3.5" />
									{t("chat.thinking")}
								</summary>
								<pre className="mt-1.5 max-h-64 overflow-auto whitespace-pre-wrap break-words font-sans leading-relaxed text-muted-foreground">
									{block.thinking}
								</pre>
							</details>
						);
					}
					if (block.type === "toolCall") {
						const state = toolStates?.get(block.id);
						return (
							<ToolCallCard
								key={block.id}
								toolName={block.name || state?.toolName || "tool"}
								args={block.arguments ?? state?.args}
								status={state?.status}
								isError={state?.isError}
								resultText={state?.resultText}
								imageDataUrls={state?.imageDataUrls}
							/>
						);
					}
					return (
						<UnknownBlock
							// biome-ignore lint/suspicious/noArrayIndexKey: fallback for unknown block shapes
							key={`unknown-${index}`}
							block={block}
						/>
					);
				})}
				{message.errorMessage ? (
					<div className="flex items-start gap-1.5 rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1.5 text-xs text-destructive">
						<AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
						<span className="whitespace-pre-wrap">{message.errorMessage}</span>
					</div>
				) : null}
			</div>
		</div>
	);
}

function UnknownBlock({ block }: { block: unknown }) {
	const type = block && typeof block === "object" && "type" in block ? String(block.type) : "unknown";
	return (
		<details className="rounded-md border bg-muted/30 p-2 text-[11px]">
			<summary className="cursor-pointer text-muted-foreground">{type}</summary>
			<pre className="mt-1 overflow-auto whitespace-pre-wrap break-words">{safeJson(block)}</pre>
		</details>
	);
}

function ToolResultBubble({ message }: { message: ToolResultMessage }) {
	const view = extractToolResultView(message);
	return (
		<ToolCallCard
			toolName={message.toolName}
			status={message.isError ? "error" : "done"}
			isError={message.isError}
			resultText={view.text}
			imageDataUrls={view.images}
			className="max-w-[96%]"
		/>
	);
}

interface MessageBubbleProps {
	message: AgentMessage;
	toolStates?: ReadonlyMap<string, ToolLiveState>;
}

export function MessageBubble({ message, toolStates }: MessageBubbleProps) {
	const { t } = useI18n();
	if (message.role === "user") return <UserBubble message={message} />;
	if (message.role === "assistant") return <AssistantBubble message={message} toolStates={toolStates} />;
	if (message.role === "toolResult") return <ToolResultBubble message={message} />;
	if (message.role === "system") {
		return (
			<details className="rounded-md bg-muted/30 px-2 py-1 text-[11px] text-muted-foreground">
				<summary className="cursor-pointer select-none">{t("chat.systemMessage")}</summary>
				<pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words">
					{textFromContent(message.content)}
				</pre>
			</details>
		);
	}
	// Defensive fallback for future message shapes.
	return (
		<details className={cn("rounded-md border bg-muted/30 p-2 text-[11px]")}>
			<summary className="cursor-pointer text-muted-foreground">{t("chat.unknownMessage")}</summary>
			<pre className="mt-1 overflow-auto whitespace-pre-wrap break-words">{safeJson(message)}</pre>
		</details>
	);
}

function safeJson(value: unknown): string {
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
}
