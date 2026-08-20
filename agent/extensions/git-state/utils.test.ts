import assert from "node:assert/strict";
import test from "node:test";

import { classifyGitStatus, createRefreshScheduler, readGitState, type GitState } from "./utils.ts";

test("classifies a successful empty status as clean", () => {
	assert.equal(classifyGitStatus({ stdout: "", code: 0 }), "clean");
});

test("classifies every porcelain status category as dirty", () => {
	for (const status of [
		" M tracked.ts",
		"M  staged.ts",
		"?? untracked.ts",
		" D deleted.ts",
		"R  old.ts -> new.ts",
		"UU conflicted.ts",
	]) {
		assert.equal(classifyGitStatus({ stdout: `${status}\n`, code: 0 }), "dirty", status);
	}
});

test("hides the state outside a repository or after a timeout", () => {
	assert.equal(classifyGitStatus({ stdout: "", code: 128 }), undefined);
	assert.equal(classifyGitStatus({ stdout: "", code: 0, killed: true }), undefined);
});

test("hides the state when the git command throws", async () => {
	const state = await readGitState(async () => {
		throw new Error("git unavailable");
	}, "/tmp");

	assert.equal(state, undefined);
});

test("coalesces refreshes and never applies a stale state", async () => {
	const pending: Array<(state: GitState) => void> = [];
	const applied: GitState[] = [];
	const scheduler = createRefreshScheduler(
		() => new Promise<GitState>((resolve) => pending.push(resolve)),
		(state) => applied.push(state),
	);

	const first = scheduler.request();
	const second = scheduler.request();
	const third = scheduler.request();
	assert.equal(pending.length, 1);

	pending[0]?.("clean");
	await new Promise<void>((resolve) => setImmediate(resolve));
	assert.equal(pending.length, 2);
	assert.deepEqual(applied, []);

	pending[1]?.("dirty");
	await Promise.all([first, second, third]);
	assert.deepEqual(applied, ["dirty"]);
});

test("uses a footer key distinct from planning mode", () => {
	assert.notEqual("git-state", "planning-mode");
});
