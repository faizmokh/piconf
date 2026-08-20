import assert from "node:assert/strict";
import test from "node:test";

import {
	enterPlanModeTools,
	exitPlanModeTools,
	implementationKickoff,
	implementationTarget,
	planFooterState,
	planShouldCollapse,
	shouldClearCompletedPlan,
	shouldShowPlanWidget,
	triggerImplementationTurn,
	widgetExpandedAfterTodoChange,
} from "./lifecycle.ts";
import { reconcilePlanItems } from "./todo.ts";

test("plan mode removes only mutating tools and restores them without clobbering additions", () => {
	const entered = enterPlanModeTools(["read", "edit", "write", "bash"]);
	assert.deepEqual(entered.activeTools, ["read", "bash", "update_plan", "ask_user"]);
	assert.deepEqual(entered.removedTools, ["edit", "write"]);

	const restored = exitPlanModeTools([...entered.activeTools, "custom_tool"], entered.removedTools, true);
	assert.deepEqual(restored, ["read", "bash", "custom_tool", "edit", "write", "update_plan"]);
	assert.equal(restored.includes("ask_user"), false);
});

test("tool restoration removes update_plan when no tracked plan remains", () => {
	assert.deepEqual(exitPlanModeTools(["read", "update_plan", "ask_user"], ["edit"], false), ["read", "edit"]);
});

test("implementation selects the first pending item and builds an execution kickoff", () => {
	const items = reconcilePlanItems([
		{ text: "Waiting", status: "blocked", note: "Need access" },
		{ text: "Ready", status: "pending" },
		{ text: "Later", status: "pending" },
	]).items;
	const target = implementationTarget(items);
	assert.equal(target?.text, "Ready");
	assert.ok(target);
	const started = items.map((item) => item.id === target.id ? { ...item, status: "in_progress" as const } : item);
	const kickoff = implementationKickoff(started, started[1]!);
	assert.match(kickoff, /^Implement the approved plan now\./);
	assert.match(kickoff, /Start with s2: Ready\./);
	assert.match(kickoff, /2\. \[in_progress\] Ready \(id: s2\)/);
	assert.match(kickoff, /continue through the remaining steps unless blocked/);

	const calls: Array<{ content: string; options?: { deliverAs?: "followUp" } }> = [];
	const send = (content: string, options?: { deliverAs?: "followUp" }) => calls.push({ content, options });
	triggerImplementationTurn(send, true, kickoff);
	triggerImplementationTurn(send, false, kickoff);
	assert.deepEqual(calls, [
		{ content: kickoff, options: undefined },
		{ content: kickoff, options: { deliverAs: "followUp" } },
	]);
});

test("footer and widget are visible only while plan mode is active", () => {
	const completed = reconcilePlanItems([{ text: "Done", status: "completed" }]).items;
	const pending = reconcilePlanItems([{ text: "Next", status: "pending" }]).items;
	const blocked = reconcilePlanItems([{ text: "Waiting", status: "blocked", note: "Need access" }]).items;
	assert.equal(planFooterState(pending, false), undefined);
	assert.equal(planFooterState(blocked, false), undefined);
	assert.deepEqual(planFooterState(pending, true), { label: "plan", tone: "warning" });
	assert.deepEqual(planFooterState(blocked, true), { label: "plan · 1 blocked", tone: "warning" });
	assert.equal(shouldShowPlanWidget(pending, false), false);
	assert.equal(shouldShowPlanWidget([], true), false);
	assert.equal(shouldShowPlanWidget(pending, true), true);
	assert.equal(shouldClearCompletedPlan(completed), true);
	assert.equal(shouldClearCompletedPlan(pending), false);
	assert.equal(shouldClearCompletedPlan([]), false);
});

test("completion auto-collapses, reopening expands, and manual preference controls rendering", () => {
	const completed = reconcilePlanItems([{ text: "Done", status: "completed" }]).items;
	const pending = reconcilePlanItems([{ text: "Next", status: "pending" }]).items;
	assert.equal(widgetExpandedAfterTodoChange(pending, completed, true), false);
	assert.equal(widgetExpandedAfterTodoChange(completed, pending, false), true);
	assert.equal(planShouldCollapse(completed, true), false);
	assert.equal(planShouldCollapse(pending, true), false);
	assert.equal(planShouldCollapse(pending, false), true);
});
