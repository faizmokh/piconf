import assert from "node:assert/strict";
import test from "node:test";

import {
	addTodo,
	blockTodo,
	clearTodos,
	completeTodo,
	reconcilePlanItems,
	removeTodo,
	startTodo,
	unblockTodo,
	type TodoCollection,
} from "./todo.ts";

function collection(): TodoCollection {
	const reconciled = reconcilePlanItems([
		{ id: "s4", text: "Inspect behavior", status: "pending" },
		{ id: "s7", text: "Implement changes", status: "pending" },
	]);
	return { items: reconciled.items, nextPlanId: reconciled.nextPlanId };
}

test("adds todos with monotonic stable IDs", () => {
	const initial = collection();
	const result = addTodo(initial, "document behavior");
	assert.equal(result.error, undefined);
	assert.equal(result.item?.id, "s8");
	assert.equal(result.item?.step, 3);
	assert.equal(result.item?.text, "Document behavior");
	assert.equal(result.collection.nextPlanId, 9);
});

test("starts one todo atomically and demotes the previous active todo", () => {
	const first = startTodo(collection(), "s4");
	const second = startTodo(first.collection, "2");
	assert.equal(second.error, undefined);
	assert.deepEqual(second.collection.items.map((item) => item.status), ["pending", "in_progress"]);
});

test("supports complete, block, unblock, and remove by stable ID or display number", () => {
	const completed = completeTodo(collection(), "s4");
	assert.equal(completed.collection.items[0]?.status, "completed");

	const missingReason = blockTodo(completed.collection, "2", "");
	assert.match(missingReason.error ?? "", /requires a reason/);

	const blocked = blockTodo(completed.collection, "s7", "Waiting for access");
	assert.equal(blocked.collection.items[1]?.status, "blocked");
	assert.equal(blocked.collection.items[1]?.note, "Waiting for access");

	const unblocked = unblockTodo(blocked.collection, "2");
	assert.equal(unblocked.collection.items[1]?.status, "pending");
	assert.equal(unblocked.collection.items[1]?.note, undefined);

	const removed = removeTodo(unblocked.collection, "s4");
	assert.equal(removed.collection.items.length, 1);
	assert.equal(removed.collection.items[0]?.id, "s7");
	assert.equal(removed.collection.items[0]?.step, 1);
});

test("clears todos without recycling stable IDs", () => {
	const initial = collection();
	const cleared = clearTodos(initial);
	const added = addTodo(cleared.collection, "New work");
	assert.deepEqual(cleared.collection.items, []);
	assert.equal(added.item?.id, "s8");
});
