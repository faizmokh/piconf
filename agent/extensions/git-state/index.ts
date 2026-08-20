import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { createRefreshScheduler, readGitState, type RefreshScheduler } from "./utils.ts";

const STATUS_KEY = "git-state";
const REFRESHING_TOOLS = new Set(["edit", "write", "bash"]);
const GIT_TIMEOUT_MS = 2_000;

export default function gitStateExtension(pi: ExtensionAPI): void {
	let scheduler: RefreshScheduler | undefined;
	let schedulerCwd: string | undefined;
	let schedulerGeneration = 0;

	function getScheduler(ctx: ExtensionContext): RefreshScheduler {
		if (scheduler && schedulerCwd === ctx.cwd) return scheduler;

		const generation = ++schedulerGeneration;
		schedulerCwd = ctx.cwd;
		scheduler = createRefreshScheduler(
			() =>
				readGitState(async (cwd) => {
					const result = await pi.exec(
						"git",
						["status", "--porcelain=v1", "--untracked-files=normal"],
						{ cwd, timeout: GIT_TIMEOUT_MS },
					);
					return result;
				}, ctx.cwd),
			(state) => {
				if (generation !== schedulerGeneration) return;
				if (state === "clean") {
					ctx.ui.setStatus(STATUS_KEY, ctx.ui.theme.fg("success", "git: clean"));
				} else if (state === "dirty") {
					ctx.ui.setStatus(STATUS_KEY, ctx.ui.theme.fg("warning", "git: dirty"));
				} else {
					ctx.ui.setStatus(STATUS_KEY, undefined);
				}
			},
		);

		return scheduler;
	}

	function refresh(ctx: ExtensionContext): Promise<void> {
		return getScheduler(ctx).request();
	}

	pi.registerCommand("git-status", {
		description: "Refresh the git clean/dirty footer indicator",
		handler: async (_args, ctx) => {
			await refresh(ctx);
		},
	});

	pi.on("session_start", async (_event, ctx) => {
		await refresh(ctx);
	});

	pi.on("tool_result", (_event, ctx) => {
		if (REFRESHING_TOOLS.has(_event.toolName)) void refresh(ctx);
	});

	pi.on("turn_end", async (_event, ctx) => {
		await refresh(ctx);
	});

	pi.on("session_shutdown", async (_event, ctx) => {
		schedulerGeneration++;
		scheduler = undefined;
		schedulerCwd = undefined;
		ctx.ui.setStatus(STATUS_KEY, undefined);
	});
}
