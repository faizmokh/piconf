import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { renderFooter } from "./ui.ts";

const MCP_STATUS_EVENT = "pi-mcp-adapter/status/v1";
type McpStatusSnapshot = { connectedCount?: number };

const GIT_STATUS_KEY = "git-state";
const PLAN_STATUS_KEY = "planning-mode";

export default function customFooterExtension(pi: ExtensionAPI): void {
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;

		let mcpConnectedCount: number | undefined;

		ctx.ui.setFooter((tui, theme, footerData) => {
			const unsubscribeBranch = footerData.onBranchChange(() => tui.requestRender());
			const onMcpStatus = (snapshot: unknown) => {
				const count = (snapshot as McpStatusSnapshot | undefined)?.connectedCount;
				mcpConnectedCount = typeof count === "number" && Number.isFinite(count) ? count : undefined;
				tui.requestRender();
			};
			pi.events.on(MCP_STATUS_EVENT, onMcpStatus);
			const unsubscribe = () => {
				unsubscribeBranch();
				(pi.events as { off?: (channel: string, listener: (data: unknown) => void) => void }).off?.(MCP_STATUS_EVENT, onMcpStatus);
			};
			return {
				dispose: unsubscribe,
				invalidate() {},
				render(width: number): string[] {
					const statuses = footerData.getExtensionStatuses();
					const contextUsage = ctx.getContextUsage();
					return renderFooter(
						{
							cwd: ctx.cwd,
							home: process.env.HOME || process.env.USERPROFILE,
							branch: footerData.getGitBranch(),
							gitStatus: statuses.get(GIT_STATUS_KEY),
							planStatus: statuses.get(PLAN_STATUS_KEY),
							contextPercent: contextUsage?.percent,
							contextTokens: contextUsage?.tokens,
							contextWindow: contextUsage?.contextWindow,
							model: ctx.model?.id,
							provider: (ctx.model as { provider?: string } | undefined)?.provider,
							thinkingLevel: ctx.thinkingLevel,
							mcpConnectedCount,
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
