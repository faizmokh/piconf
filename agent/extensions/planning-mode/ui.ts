import type { PlanItem } from "./utils.ts";

export interface PlanWidgetStyles {
	header(text: string): string;
	summary(text: string): string;
	progressDone(text: string): string;
	progressRemaining(text: string): string;
	completedIcon(text: string): string;
	completedText(text: string): string;
	activeIcon(text: string): string;
	activeText(text: string): string;
	blockedIcon(text: string): string;
	blockedText(text: string): string;
	pendingIcon(text: string): string;
	pendingText(text: string): string;
	note(text: string): string;
}

export interface PlanWidgetMetrics {
	width(text: string): number;
	wrap(text: string, width: number): string[];
}

export interface PlanWidgetOptions {
	expanded?: boolean;
}

const PLAIN_STYLES: PlanWidgetStyles = {
	header: (text) => text,
	summary: (text) => text,
	progressDone: (text) => text,
	progressRemaining: (text) => text,
	completedIcon: (text) => text,
	completedText: (text) => text,
	activeIcon: (text) => text,
	activeText: (text) => text,
	blockedIcon: (text) => text,
	blockedText: (text) => text,
	pendingIcon: (text) => text,
	pendingText: (text) => text,
	note: (text) => text,
};

const PLAIN_METRICS: PlanWidgetMetrics = {
	width: (text) => Array.from(text).length,
	wrap: wrapPlanText,
};

function hardWrap(text: string, width: number): string[] {
	const characters = Array.from(text);
	const lines: string[] = [];
	for (let index = 0; index < characters.length; index += width) {
		lines.push(characters.slice(index, index + width).join(""));
	}
	return lines.length > 0 ? lines : [""];
}

export function wrapPlanText(text: string, width: number): string[] {
	const safeWidth = Math.max(1, width);
	const words = text.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return [""];

	const lines: string[] = [];
	let current = "";
	for (const word of words) {
		if (Array.from(word).length > safeWidth) {
			if (current) lines.push(current);
			const chunks = hardWrap(word, safeWidth);
			lines.push(...chunks.slice(0, -1));
			current = chunks.at(-1) ?? "";
			continue;
		}

		const candidate = current ? `${current} ${word}` : word;
		if (Array.from(candidate).length <= safeWidth) {
			current = candidate;
		} else {
			if (current) lines.push(current);
			current = word;
		}
	}
	if (current) lines.push(current);
	return lines.length > 0 ? lines : [""];
}

function itemAppearance(item: PlanItem, styles: PlanWidgetStyles): {
	symbol: string;
	iconStyle: (text: string) => string;
	textStyle: (text: string) => string;
} {
	if (item.completed) {
		return { symbol: "✓", iconStyle: styles.completedIcon, textStyle: styles.completedText };
	}
	if (item.status === "in_progress") {
		return { symbol: "●", iconStyle: styles.activeIcon, textStyle: styles.activeText };
	}
	if (item.status === "blocked") {
		return { symbol: "!", iconStyle: styles.blockedIcon, textStyle: styles.blockedText };
	}
	return { symbol: "○", iconStyle: styles.pendingIcon, textStyle: styles.pendingText };
}

export function renderPlanWidget(
	items: PlanItem[],
	width: number,
	styles: PlanWidgetStyles = PLAIN_STYLES,
	metrics: PlanWidgetMetrics = PLAIN_METRICS,
	options: PlanWidgetOptions = {},
): string[] {
	if (items.length === 0 || width <= 0) return [];

	const safeWidth = Math.max(1, width);
	const completed = items.filter((item) => item.completed).length;
	const summary = `${completed}/${items.length}`;
	const roomyHeaderWidth = 6 + summary.length;
	const tightHeaderWidth = 5 + summary.length;
	const headerText =
		safeWidth >= roomyHeaderWidth
			? `${styles.header("PLAN")}  ${styles.summary(summary)}`
			: safeWidth >= tightHeaderWidth
				? `${styles.header("PLAN")} ${styles.summary(summary)}`
				: styles.summary(summary.slice(0, safeWidth));
	const plainHeaderWidth = Math.min(
		safeWidth,
		safeWidth >= roomyHeaderWidth ? roomyHeaderWidth : safeWidth >= tightHeaderWidth ? tightHeaderWidth : summary.length,
	);
	const barWidth = Math.min(12, safeWidth - plainHeaderWidth - 2);
	const progressWidth = barWidth >= 4 ? barWidth : 0;
	const completedWidth = progressWidth === 0 ? 0 : Math.round((completed / items.length) * progressWidth);
	const progress =
		progressWidth > 0
			? `  ${styles.progressDone("━".repeat(completedWidth))}${styles.progressRemaining("─".repeat(progressWidth - completedWidth))}`
			: "";
	const lines = [headerText + progress];

	const expanded = options.expanded ?? true;
	const visibleItems = expanded
		? items
		: items.every((item) => item.completed)
			? []
			: [
				items.find((item) => item.status === "in_progress") ??
				items.find((item) => item.status === "blocked") ??
				items.find((item) => item.status === "pending") ??
				items.at(-1)!,
			];
	const digitWidth = String(items.length).length;
	const compact = safeWidth <= digitWidth + 7;
	for (const item of visibleItems) {
		const appearance = itemAppearance(item, styles);
		const marker = appearance.iconStyle(appearance.symbol);
		const plainPrefix = compact ? `${appearance.symbol} ` : `${appearance.symbol} ${String(item.step).padStart(digitWidth)} `;
		const styledPrefix = compact ? `${marker} ` : `${marker} ${styles.summary(String(item.step).padStart(digitWidth))} `;
		const prefixWidth = metrics.width(plainPrefix);
		const indent = " ".repeat(prefixWidth);
		const textWidth = Math.max(1, safeWidth - prefixWidth);
		const wrapped = metrics.wrap(item.text, textWidth);
		lines.push(`${styledPrefix}${appearance.textStyle(wrapped[0] ?? "")}`);
		for (const continuation of wrapped.slice(1)) {
			lines.push(`${indent}${appearance.textStyle(continuation)}`);
		}

		if (item.status === "blocked" && item.note) {
			const notePrefix = compact ? "  ↳ " : `${indent}↳ `;
			const notePrefixWidth = metrics.width(notePrefix);
			const noteWidth = Math.max(1, safeWidth - notePrefixWidth);
			const noteLines = metrics.wrap(item.note, noteWidth);
			lines.push(styles.note(`${notePrefix}${noteLines[0] ?? ""}`));
			const noteIndent = " ".repeat(notePrefixWidth);
			for (const continuation of noteLines.slice(1)) {
				lines.push(styles.note(`${noteIndent}${continuation}`));
			}
		}
	}

	return lines;
}
