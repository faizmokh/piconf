import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import { renderFooter } from "./ui.ts";

const GIT_STATUS_KEY = "git-state";
const PLAN_STATUS_KEY = "planning-mode";

export default function customFooterExtension(pi: ExtensionAPI): void {
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;

		ctx.ui.setFooter((tui, theme, footerData) => {
			const unsubscribe = footerData.onBranchChange(() => tui.requestRender());
			return {
				dispose: unsubscribe,
				invalidate() {},
				render(width: number): string[] {
					const statuses = footerData.getExtensionStatuses();
					return renderFooter(
						{
							cwd: ctx.cwd,
							home: process.env.HOME || process.env.USERPROFILE,
							branch: footerData.getGitBranch(),
							gitStatus: statuses.get(GIT_STATUS_KEY),
							planStatus: statuses.get(PLAN_STATUS_KEY),
							contextPercent: ctx.getContextUsage()?.percent,
							model: ctx.model?.id,
						},
						width,
						{
							muted: (text) => theme.fg("dim", text),
							accent: (text) => theme.fg("accent", text),
							success: (text) => theme.fg("success", text),
							warning: (text) => theme.fg("warning", text),
							error: (text) => theme.fg("error", text),
							separator: (text) => theme.fg("dim", text),
						},
						{
							width: visibleWidth,
							truncate: truncateToWidth,
						},
					);
				},
			};
		});
	});

	pi.on("session_shutdown", (_event, ctx) => {
		if (ctx.mode === "tui") ctx.ui.setFooter(undefined);
	});
}
