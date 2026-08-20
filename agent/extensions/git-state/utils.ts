export type GitState = "clean" | "dirty" | undefined;

export interface GitStatusResult {
	stdout: string;
	code: number;
	killed?: boolean;
}

export type GitStatusRunner = (cwd: string) => Promise<GitStatusResult>;

export function classifyGitStatus(result: GitStatusResult): GitState {
	if (result.code !== 0 || result.killed === true) return undefined;
	return result.stdout.trim().length === 0 ? "clean" : "dirty";
}

export async function readGitState(runGitStatus: GitStatusRunner, cwd: string): Promise<GitState> {
	try {
		return classifyGitStatus(await runGitStatus(cwd));
	} catch {
		return undefined;
	}
}

export interface RefreshScheduler {
	request(): Promise<void>;
}

export function createRefreshScheduler(
	readState: () => Promise<GitState>,
	applyState: (state: GitState) => void,
): RefreshScheduler {
	let running: Promise<void> | undefined;
	let rerunRequested = false;

	return {
		request(): Promise<void> {
			if (running) {
				rerunRequested = true;
				return running;
			}

			running = (async () => {
				try {
					do {
						rerunRequested = false;
						const state = await readState();

						// A newer refresh was requested while this one was running.
						// Skip the stale result and apply only the final state.
						if (!rerunRequested) applyState(state);
					} while (rerunRequested);
				} finally {
					running = undefined;
				}
			})();

			return running;
		},
	};
}
