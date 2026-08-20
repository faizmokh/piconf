import assert from "node:assert/strict";
import test from "node:test";

import { renderPlanWidget, wrapPlanText } from "./ui.ts";
import type { PlanItem } from "./utils.ts";

const items: PlanItem[] = [
	{ id: "s1", step: 1, text: "Inspect the current implementation", status: "completed", completed: true },
	{ id: "s2", step: 2, text: "Build the improved checklist", status: "in_progress", completed: false },
	{
		id: "s3",
		step: 3,
		text: "Validate the rendering",
		status: "blocked",
		completed: false,
		note: "Need a narrow terminal snapshot",
	},
	{ id: "s4", step: 4, text: "Document the result", status: "pending", completed: false },
];

test("renders a quiet progress header and distinct state symbols", () => {
	const lines = renderPlanWidget(items, 60);
	assert.equal(lines[0], "PLAN  1/4  ━━━─────────");
	assert.match(lines[1] ?? "", /^✓ 1 /);
	assert.match(lines[2] ?? "", /^● 2 /);
	assert.match(lines[3] ?? "", /^! 3 /);
	assert.ok(lines.some((line) => line.includes("↳ Need a narrow terminal snapshot")));
	assert.match(lines.at(-1) ?? "", /^○ 4 /);
});

test("wraps rows and blocker notes with stable hanging indents", () => {
	const lines = renderPlanWidget(items, 24);
	assert.ok(lines.every((line) => Array.from(line).length <= 24), lines.join("\n"));
	assert.ok(lines.includes("    implementation"));
	assert.ok(lines.includes("    checklist"));
	assert.ok(lines.includes("    ↳ Need a narrow"));
	assert.ok(lines.includes("      terminal snapshot"));
});

test("keeps every step visible in compact terminals", () => {
	const lines = renderPlanWidget(items, 8);
	for (const symbol of ["✓", "●", "!", "○"]) {
		assert.ok(lines.some((line) => line.startsWith(`${symbol} `)), symbol);
	}
	assert.ok(lines.every((line) => Array.from(line).length <= 8), lines.join("\n"));
});

test("hard-wraps long unbroken content without dropping characters", () => {
	assert.deepEqual(wrapPlanText("abcdefghijkl", 5), ["abcde", "fghij", "kl"]);
});

test("collapses to the active row and reduces completed plans to the header", () => {
	const collapsed = renderPlanWidget(items, 60, undefined, undefined, { expanded: false });
	assert.equal(collapsed.length, 2);
	assert.match(collapsed[1] ?? "", /^● 2 Build the improved checklist/);

	const completed = items.map((item) => ({ ...item, status: "completed" as const, completed: true, note: undefined }));
	assert.deepEqual(renderPlanWidget(completed, 60, undefined, undefined, { expanded: false }), ["PLAN  4/4  ━━━━━━━━━━━━"]);
});

test("returns no widget lines for an empty plan", () => {
	assert.deepEqual(renderPlanWidget([], 80), []);
});
