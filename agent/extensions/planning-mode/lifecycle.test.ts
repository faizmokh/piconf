import assert from "node:assert/strict";
import test from "node:test";

import {
	enterPlanModeTools,
	exitPlanModeTools,
	implementationTarget,
	planShouldCollapse,
	widgetExpandedAfterTodoChange,
} from "./lifecycle.ts";
import { reconcilePlanItems } from "./todo.ts";

test("plan mode removes only mutating tools and restores them without clobbering additions", () => {
	const entered = enterPlanModeTools(["read", "edit", "write", "bash"]);
	assert.deepEqual(entered.activeTools, ["read", "bash", "update_plan"]);
	assert.deepEqual(entered.removedTools, ["edit", "write"]);

	const restored = exitPlanModeTools([...entered.activeTools, "custom_tool"], entered.removedTools, true);
	assert.deepEqual(restored, ["read", "bash", "custom_tool", "edit", "write", "update_plan"]);
});

test("tool restoration removes update_plan when no tracked plan remains", () => {
	assert.deepEqual(exitPlanModeTools(["read", "update_plan"], ["edit"], false), ["read", "edit"]);
});

test("implementation selects the first pending item, not a blocker", () => {
	const items = reconcilePlanItems([
		{ text: "Waiting", status: "blocked", note: "Need access" },
		{ text: "Ready", status: "pending" },
		{ text: "Later", status: "pending" },
	]).items;
	assert.equal(implementationTarget(items)?.text, "Ready");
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
