import assert from "node:assert/strict";
import test from "node:test";

import {
	ClarificationFlow,
	normalizeClarificationQuestions,
	renderClarificationView,
	type ClarificationQuestion,
} from "./clarification-core.ts";

const questions: ClarificationQuestion[] = [
	{
		id: "scope",
		label: "Scope",
		prompt: "Which implementation scope should we use?",
		selection: "single",
		options: [
			{ value: "extension", label: "Native extension", description: "Integrate directly with plan mode." },
			{ value: "prompt", label: "Prompt convention" },
		],
	},
	{
		id: "priorities",
		label: "Priorities",
		prompt: "Which qualities matter most?",
		selection: "multiple",
		options: [
			{ value: "keyboard", label: "Keyboard flow" },
			{ value: "narrow", label: "Narrow terminal support" },
		],
	},
];

test("normalizes defaults and rejects duplicate identifiers or values", () => {
	const normalized = normalizeClarificationQuestions([
		{ id: "scope", prompt: "Choose scope", options: [{ value: "native", label: "Native" }] },
	]);
	assert.equal(normalized.error, undefined);
	assert.equal(normalized.questions[0]?.label, "Question 1");
	assert.equal(normalized.questions[0]?.selection, "single");

	assert.match(
		normalizeClarificationQuestions([
			{ id: "same", prompt: "First", options: [{ value: "a", label: "A" }] },
			{ id: "same", prompt: "Second", options: [{ value: "b", label: "B" }] },
		]).error ?? "",
		/must be unique/,
	);
	assert.match(
		normalizeClarificationQuestions([
			{
				id: "dup",
				prompt: "Duplicate options",
				options: [
					{ value: "a", label: "A" },
					{ value: "a", label: "Again" },
				],
			},
		]).error ?? "",
		/Option values must be unique/,
	);
});

test("advances through adaptive single and multiple questions", () => {
	const flow = new ClarificationFlow(questions);
	flow.move(1);
	assert.equal(flow.activateFocused(), "changed");
	assert.equal(flow.confirm(), "next");
	assert.equal(flow.currentQuestion.id, "priorities");

	assert.equal(flow.activateFocused(), "changed");
	flow.move(1);
	assert.equal(flow.activateFocused(), "changed");
	assert.equal(flow.confirm(), "submit");
	assert.deepEqual(flow.answers().map((answer) => answer.values), [["prompt"], ["keyboard", "narrow"]]);
});

test("always supports custom answers for single and multiple selection", () => {
	const single = new ClarificationFlow([questions[0]!]);
	single.move(2);
	assert.equal(single.confirm(), "edit_other");
	assert.equal(single.submitOther("A project-local extension"), "submit");
	assert.deepEqual(single.answers()[0]?.values, ["A project-local extension"]);

	const multiple = new ClarificationFlow([questions[1]!]);
	multiple.activateFocused();
	multiple.move(2);
	multiple.activateFocused();
	assert.equal(multiple.submitOther("Fast startup"), "changed");
	assert.equal(multiple.confirm(), "submit");
	assert.deepEqual(multiple.answers()[0]?.values, ["keyboard", "Fast startup"]);
});

test("requires a selection before confirming a multiple-choice question", () => {
	const flow = new ClarificationFlow([questions[1]!]);
	assert.equal(flow.confirm(), "incomplete");
	assert.equal(flow.warning, "Choose at least one option.");
});

test("renders semantic selection symbols and preserves narrow-width content", () => {
	const flow = new ClarificationFlow(questions);
	flow.activateFocused();
	const wide = renderClarificationView(flow, 60);
	assert.equal(wide[0], "Clarify 1/2 · Scope");
	assert.ok(wide.some((line) => line.startsWith("› ● Native extension")));
	assert.ok(wide.some((line) => line.includes("Other…")));

	const narrow = renderClarificationView(flow, 16);
	assert.ok(narrow.every((line) => Array.from(line).length <= 16), narrow.join("\n"));
	assert.ok(narrow.some((line) => line.includes("implementation")));
	assert.ok(narrow.some((line) => line.includes("Other…")));
});
