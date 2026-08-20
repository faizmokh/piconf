import { isAbsolute, relative, resolve, sep } from "node:path";

export const NERD_ICONS = {
	folder: "",
	branch: "",
	dirty: "*",
	plan: "",
	context: "󰍛",
	model: "󰧑",
	mcp: "󰒋",
} as const;

export interface FooterStyles {
	muted(text: string): string;
	accent(text: string): string;
	success(text: string): string;
	warning(text: string): string;
	error(text: string): string;
	separator(text: string): string;
}

export interface FooterMetrics {
	width(text: string): number;
	truncate(text: string, width: number, ellipsis?: string): string;
}

export interface FooterInput {
	cwd: string;
	home?: string;
	branch?: string | null;
	gitStatus?: string;
	planStatus?: string;
	contextPercent?: number | null;
	contextTokens?: number | null;
	contextWindow?: number | null;
	model?: string;
	provider?: string;
	thinkingLevel?: string;
	mcpConnectedCount?: number | null;
}

interface Segment {
	plain: string;
	styled: string;
}

const PLAIN_STYLES: FooterStyles = {
	muted: (text) => text,
	accent: (text) => text,
	success: (text) => text,
	warning: (text) => text,
	error: (text) => text,
	separator: (text) => text,
};

const PLAIN_METRICS: FooterMetrics = {
	width: (text) => Array.from(text).length,
	truncate: (text, width, ellipsis = "…") => {
		if (width <= 0) return "";
		const characters = Array.from(text);
		if (characters.length <= width) return text;
		const suffix = Array.from(ellipsis);
		if (suffix.length >= width) return suffix.slice(0, width).join("");
		return characters.slice(0, width - suffix.length).join("") + suffix.join("");
	},
};

const ANSI_PATTERN = /\x1B\[[0-?]*[ -/]*[@-~]/g;

export function sanitizeFooterStatus(text: string | undefined): string | undefined {
	if (!text) return undefined;
	const sanitized = text
		.replace(ANSI_PATTERN, "")
		.replace(/[\r\n\t\u0000-\u001F\u007F]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return sanitized || undefined;
}

export function formatTokenCount(tokens: number | null | undefined): string {
	if (tokens == null || !Number.isFinite(tokens)) return "?";
	const abs = Math.abs(tokens);
	if (abs >= 1_000_000) {
		const value = tokens / 1_000_000;
		return `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}M`;
	}
	if (abs >= 1_000) {
		const value = tokens / 1_000;
		return `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}k`;
	}
	return tokens.toFixed(0);
}

export function formatContextLabel(percent: number | null | undefined, tokens: number | null | undefined, window: number | null | undefined): string {
	const percentLabel = percent == null ? "?" : `${percent.toFixed(0)}%`;
	if (tokens == null && window == null) return percentLabel;
	return `${percentLabel} ${formatTokenCount(tokens)}/${formatTokenCount(window)}`;
}

export function formatFooterCwd(cwd: string, home?: string): string {
	if (!home) return cwd;
	const resolvedCwd = resolve(cwd);
	const resolvedHome = resolve(home);
	const relativeToHome = relative(resolvedHome, resolvedCwd);
	const insideHome =
		relativeToHome === "" ||
		(relativeToHome !== ".." && !relativeToHome.startsWith(`..${sep}`) && !isAbsolute(relativeToHome));
	if (!insideHome) return cwd;
	return relativeToHome === "" ? "~" : `~${sep}${relativeToHome}`;
}

function makeSegment(icon: string, label: string, style: (text: string) => string): Segment {
	const plain = `${icon} ${label}`;
	return { plain, styled: style(plain) };
}

function joinSegments(segments: Segment[], styles: FooterStyles): { plain: string; styled: string } {
	return {
		plain: segments.map((segment) => segment.plain).join("  "),
		styled: segments.map((segment) => segment.styled).join(styles.separator("  ")),
	};
}

function fitSegment(segment: Segment, width: number, metrics: FooterMetrics): string {
	if (metrics.width(segment.plain) <= width) return segment.styled;
	return metrics.truncate(segment.styled, width, "…");
}

function packSegments(
	segments: Segment[],
	width: number,
	styles: FooterStyles,
	metrics: FooterMetrics,
): string[] {
	if (segments.length === 0) return [];
	const lines: string[] = [];
	let current: Segment[] = [];
	let currentWidth = 0;

	for (const segment of segments) {
		const segmentWidth = metrics.width(segment.plain);
		const nextWidth = current.length === 0 ? segmentWidth : currentWidth + 2 + segmentWidth;
		if (current.length > 0 && nextWidth > width) {
			lines.push(joinSegments(current, styles).styled);
			current = [];
			currentWidth = 0;
		}

		if (segmentWidth > width) {
			lines.push(fitSegment(segment, width, metrics));
			continue;
		}

		current.push(segment);
		currentWidth = current.length === 1 ? segmentWidth : currentWidth + 2 + segmentWidth;
	}

	if (current.length > 0) lines.push(joinSegments(current, styles).styled);
	return lines;
}

function gitState(status: string | undefined): "clean" | "dirty" | undefined {
	const sanitized = sanitizeFooterStatus(status)?.toLowerCase();
	if (sanitized?.includes("dirty") || sanitized?.includes(NERD_ICONS.dirty)) return "dirty";
	if (sanitized?.includes("clean")) return "clean";
	return undefined;
}

export function renderFooter(
	input: FooterInput,
	width: number,
	styles: FooterStyles = PLAIN_STYLES,
	metrics: FooterMetrics = PLAIN_METRICS,
): string[] {
	if (width <= 0) return [];

	const state = gitState(input.gitStatus);
	const left: Segment[] = [makeSegment(NERD_ICONS.folder, formatFooterCwd(input.cwd, input.home), styles.muted)];
	if (input.branch) {
		const branchLabel = state === "dirty" ? `${input.branch} ${NERD_ICONS.dirty}` : input.branch;
		left.push(makeSegment(NERD_ICONS.branch, branchLabel, state === "dirty" ? styles.warning : styles.muted));
	}

	const right: Segment[] = [];
	const plan = sanitizeFooterStatus(input.planStatus);
	if (plan) {
		const planStyle = plan === "plan" || plan.includes("blocked") ? styles.warning : styles.accent;
		right.push(makeSegment(NERD_ICONS.plan, plan, planStyle));
	}

	const contextLabel = formatContextLabel(input.contextPercent, input.contextTokens, input.contextWindow);
	const contextStyle =
		input.contextPercent != null && input.contextPercent > 90
			? styles.error
			: input.contextPercent != null && input.contextPercent > 70
				? styles.warning
				: styles.muted;
	right.push(makeSegment(NERD_ICONS.context, contextLabel, contextStyle));
	const modelDetails = [input.provider, input.thinkingLevel].filter(Boolean).join(", ");
	const modelLabel = input.model ? `${input.model}${modelDetails ? `(${modelDetails})` : ""}` : "no model";
	right.push(makeSegment(NERD_ICONS.model, modelLabel, styles.muted));
	if (input.mcpConnectedCount != null && Number.isFinite(input.mcpConnectedCount)) {
		right.push(makeSegment(NERD_ICONS.mcp, `${input.mcpConnectedCount.toFixed(0)} mcp`, styles.muted));
	}

	const leftLine = joinSegments(left, styles);
	const rightLine = joinSegments(right, styles);
	const totalWidth = metrics.width(leftLine.plain) + 2 + metrics.width(rightLine.plain);
	if (totalWidth <= width) {
		const padding = styles.separator(" ".repeat(width - metrics.width(leftLine.plain) - metrics.width(rightLine.plain)));
		return [leftLine.styled + padding + rightLine.styled];
	}

	return [...packSegments(left, width, styles, metrics), ...packSegments(right, width, styles, metrics)];
}
