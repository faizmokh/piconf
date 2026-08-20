import assert from "node:assert/strict";
import test from "node:test";

import {
	extractDoneReferences,
	extractPlanItems,
	isSafeCommand,
	markCompletedSteps,
	reconcilePlanItems,
} from "./utils.ts";

test("allows representative read-only inspection commands", () => {
	for (const command of ["rg planning .", "git status --short", "find . -type f", "curl -I https://example.com"]) {
		assert.equal(isSafeCommand(command), true, command);
	}
});

test("blocks commands and flags that can write", () => {
	for (const command of [
		"awk 'BEGIN { print 1 > \"out\" }'",
		"python3 - <<'PY'\nprint('mutating-capable')\nPY",
		"find . -fprint out.txt",
		"fd . -x touch changed.txt",
		"rg --pre='touch changed.txt' pattern .",
		"sort -o out.txt input.txt",
		"git branch new-branch",
		"git remote add origin example.com/repo.git",
		"git log --output=log.txt",
		"npm audit fix",
		"curl -oout.txt https://example.com",
		"curl --output=out.txt https://example.com",
		"curl --cookie-jar cookies.txt https://example.com",
		"curl --remote-name-all https://example.com/file",
		"curl -XPOST https://example.com",
		"curl --data=value https://example.com",
		"wget -O- https://example.com",
	]) {
		assert.equal(isSafeCommand(command), false, command);
	}
});

test("parses checkbox and named plan statuses", () => {
	assert.deepEqual(extractPlanItems("Plan:\n1. [completed] Inspect code\n2. [in_progress] Refine behavior\n3. [ ] Add tests"), [
		{ id: "s1", step: 1, text: "Inspect code", status: "completed", completed: true, note: undefined },
		{ id: "s2", step: 2, text: "Refine behavior", status: "in_progress", completed: false, note: undefined },
		{ id: "s3", step: 3, text: "Add tests", status: "pending", completed: false, note: undefined },
	]);
});

test("allows planning-only plans and rejects duplicate active steps", () => {
	const planningOnly = reconcilePlanItems([
		{ text: "Inspect code", status: "pending" },
		{ text: "Design changes", status: "pending" },
	]);
	assert.deepEqual(planningOnly.items.map((item) => item.status), ["pending", "pending"]);

	const duplicateActive = reconcilePlanItems([
		{ text: "Implement first", status: "in_progress" },
		{ text: "Implement second", status: "in_progress" },
		{ text: "Validate", status: "pending" },
	]);
	assert.deepEqual(duplicateActive.items, []);
	assert.match(duplicateActive.error ?? "", /multiple in_progress steps/);

	const migrated = reconcilePlanItems(
		[
			{ text: "Implement first", status: "in_progress" },
			{ text: "Implement second", status: "in_progress" },
		],
		[],
		1,
		{ duplicateInProgress: "demote" },
	);
	assert.deepEqual(migrated.items.map((item) => item.status), ["in_progress", "pending"]);
});

test("preserves stable IDs across insertion, reordering, and explicit wording changes", () => {
	const initial = reconcilePlanItems([
		{ text: "Inspect code", status: "completed" },
		{ text: "Add tests", status: "pending" },
	]);
	const updated = reconcilePlanItems(
		[
			{ text: "Document behavior", status: "pending" },
			{ id: "s2", text: "Add regression tests", status: "in_progress" },
			{ text: "Inspect code", status: "completed" },
		],
		initial.items,
		initial.nextPlanId,
	);

	assert.deepEqual(updated.items.map(({ id, text }) => ({ id, text })), [
		{ id: "s3", text: "Document behavior" },
		{ id: "s2", text: "Add regression tests" },
		{ id: "s1", text: "Inspect code" },
	]);
});

test("normalizes duplicate and malformed IDs without duplicating identity", () => {
	const previous = reconcilePlanItems([
		{ id: "s1", text: "Alpha", status: "pending" },
		{ id: "s2", text: "Beta", status: "pending" },
	]);
	const updated = reconcilePlanItems(
		[
			{ id: "s1", text: "Alpha", status: "pending" },
			{ id: "s1", text: "Beta", status: "pending" },
			{ id: "invalid", text: "Gamma", status: "pending" },
		],
		previous.items,
		previous.nextPlanId,
	);

	assert.deepEqual(updated.items.map((item) => item.id), ["s1", "s2", "s3"]);
});

test("migrates legacy plans without IDs and continues allocation", () => {
	const migrated = reconcilePlanItems([
		{ step: 1, text: "Legacy first", status: "completed", completed: true },
		{ step: 2, text: "Legacy second", status: "pending", completed: false },
	]);

	assert.deepEqual(migrated.items.map((item) => item.id), ["s1", "s2"]);
	assert.equal(migrated.nextPlanId, 3);
});

test("requires notes for blocked steps and parses model-formatted blockers", () => {
	assert.match(
		reconcilePlanItems([{ text: "Wait for access", status: "blocked" }]).error ?? "",
		/requires a non-empty note/,
	);
	assert.deepEqual(extractPlanItems("Plan:\n1. [blocked] Wait for access (id: s7) — Need repository credentials"), [
		{
			id: "s7",
			step: 1,
			text: "Wait for access",
			status: "blocked",
			completed: false,
			note: "Need repository credentials",
		},
	]);
});

test("completes steps by stable ID or legacy display number", () => {
	const plan = reconcilePlanItems([
		{ id: "s8", text: "First", status: "in_progress" },
		{ id: "s2", text: "Second", status: "pending" },
	]).items;

	assert.deepEqual(extractDoneReferences("[DONE:s8] [done:2] [DONE:s8]"), ["s8", "2"]);
	assert.equal(markCompletedSteps("[DONE:s8] [DONE:2]", plan), 2);
	assert.deepEqual(plan.map((item) => item.status), ["completed", "completed"]);
});
