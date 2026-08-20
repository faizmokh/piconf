import assert from "node:assert/strict";
import test from "node:test";

import { NERD_ICONS, renderFooter, sanitizeFooterStatus } from "./ui.ts";

const fullInput = {
	cwd: "/Users/faizmokh/.pi",
	home: "/Users/faizmokh",
	branch: "main",
	gitStatus: "git: clean",
	planStatus: "plan 1/4",
	contextPercent: 42,
	model: "gpt-5.6-sol",
};

const taggedStyles = {
	muted: (text: string) => `[muted]${text}`,
	accent: (text: string) => `[accent]${text}`,
	success: (text: string) => `[success]${text}`,
	warning: (text: string) => `[warning]${text}`,
	error: (text: string) => `[error]${text}`,
	separator: (text: string) => text,
};

test("renders every requested category on one quiet line when space permits", () => {
	const lines = renderFooter(fullInput, 100);
	assert.equal(lines.length, 1);
	for (const icon of [
		NERD_ICONS.folder,
		NERD_ICONS.branch,
		NERD_ICONS.clean,
		NERD_ICONS.plan,
		NERD_ICONS.context,
		NERD_ICONS.model,
	]) {
		assert.ok(lines[0]?.includes(icon), `missing ${icon}`);
	}
	assert.match(lines[0] ?? "", /~\/.pi/);
	assert.match(lines[0] ?? "", /main/);
	assert.match(lines[0] ?? "", /clean/);
	assert.match(lines[0] ?? "", /plan 1\/4/);
	assert.match(lines[0] ?? "", /42%/);
	assert.match(lines[0] ?? "", /gpt-5\.6-sol$/);
	assert.equal(Array.from(lines[0] ?? "").length, 100);
});

test("wraps complete segments at narrow widths without dropping categories", () => {
	const lines = renderFooter(fullInput, 24);
	assert.ok(lines.length > 1);
	assert.ok(lines.every((line) => Array.from(line).length <= 24), lines.join("\n"));
	for (const icon of [
		NERD_ICONS.folder,
		NERD_ICONS.branch,
		NERD_ICONS.clean,
		NERD_ICONS.plan,
		NERD_ICONS.context,
		NERD_ICONS.model,
	]) {
		assert.ok(lines.some((line) => line.includes(icon)), `missing ${icon}`);
	}
});

test("handles missing repository, plan, context, and model data clearly", () => {
	const lines = renderFooter({ cwd: "/tmp/work", contextPercent: null }, 80);
	const footer = lines.join("\n");
	assert.match(footer, / \/tmp\/work/);
	assert.match(footer, /󰍛 \?/);
	assert.match(footer, /󰧑 no model/);
	assert.doesNotMatch(footer, /|||/);
});

test("uses semantic styles for dirty, blocked, and high-context states", () => {
	const lines = renderFooter(
		{
			...fullInput,
			gitStatus: "\u001b[33mgit: dirty\u001b[0m",
			planStatus: "\u001b[33mplan 1/3 · 1 blocked\u001b[0m",
			contextPercent: 94,
		},
		200,
		taggedStyles,
	);
	const footer = lines.join("\n");
	assert.match(footer, /\[warning\] dirty/);
	assert.match(footer, /\[warning\] plan 1\/3 · 1 blocked/);
	assert.match(footer, /\[error\]󰍛 94%/);
});

test("distinguishes normal plan progress and elevated context usage", () => {
	const footer = renderFooter({ ...fullInput, contextPercent: 75 }, 200, taggedStyles).join("\n");
	assert.match(footer, /\[accent\] plan 1\/4/);
	assert.match(footer, /\[warning\]󰍛 75%/);
});

test("sanitizes themed extension status text before composing the footer", () => {
	assert.equal(sanitizeFooterStatus("\u001b[33mplan\t0/2\n\u001b[0m"), "plan 0/2");
	assert.equal(sanitizeFooterStatus("\n\t"), undefined);
});
