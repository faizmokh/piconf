import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, TextContent } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Key, Text, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { renderPlanWidget } from "./ui.ts";
import {
	extractPlanItems,
	formatPlanForModel,
	formatPlanWithStatus,
	isProtectedEnvPath,
	isSafeCommand,
	markCompletedSteps,
	plansEqual,
	reconcilePlanItems,
	type PlanItem,
	type PlanStatus,
	type RawPlanItem,
} from "./utils.ts";

const PLAN_STATE_TYPE = "planning-state";
const PLAN_CONTEXT_TYPE = "planning-context";
const UPDATE_PLAN_TOOL = "update_plan";
const MUTATING_TOOLS = new Set(["edit", "write"]);
const PLAN_MODE_SHORTCUTS = [Key.super("p"), Key.ctrlAlt("p")];
const PLAN_MODE_SHORTCUT_LABEL = "Cmd+P / Ctrl+Alt+P";

const UpdatePlanParams = Type.Object({
	explanation: Type.Optional(Type.String({ description: "Why the plan changed, if useful" })),
	plan: Type.Array(
		Type.Object({
			step: Type.String({ description: "Short actionable step" }),
			status: Type.Union([
				Type.Literal("pending"),
				Type.Literal("in_progress"),
				Type.Literal("blocked"),
				Type.Literal("completed"),
			]),
			note: Type.Optional(Type.String({ description: "Required when status is blocked; explains the blocker" })),
		}),
		{ description: "The full current plan in order" },
	),
});

interface PlanningState {
	planModeEnabled: boolean;
	todos: PlanItem[];
	nextPlanId?: number;
	toolsBeforePlanMode?: string[];
}

interface UpdatePlanDetails {
	todos: PlanItem[];
	planModeEnabled: boolean;
	nextPlanId?: number;
	error?: string;
}

function isAssistantMessage(message: AgentMessage): message is AssistantMessage {
	return message.role === "assistant" && Array.isArray(message.content);
}

function getTextContent(message: AssistantMessage): string {
	return message.content
		.filter((block): block is TextContent => block.type === "text")
		.map((block) => block.text)
		.join("\n");
}

function withoutUpdatePlan(toolNames: string[]): string[] {
	return toolNames.filter((name) => name !== UPDATE_PLAN_TOOL);
}

function uniqueToolNames(toolNames: string[]): string[] {
	return [...new Set(toolNames.filter(Boolean))];
}

function planningToolsFrom(toolNames: string[]): string[] {
	return uniqueToolNames([...withoutUpdatePlan(toolNames).filter((name) => !MUTATING_TOOLS.has(name)), UPDATE_PLAN_TOOL]);
}

function trackingToolsFrom(toolNames: string[]): string[] {
	return uniqueToolNames([...withoutUpdatePlan(toolNames), UPDATE_PLAN_TOOL]);
}

function normalizeStoredState(data: PlanningState | undefined): PlanningState | undefined {
	if (!data || typeof data !== "object") return undefined;
	const reconciled = reconcilePlanItems(
		(data.todos ?? []) as RawPlanItem[],
		[],
		typeof data.nextPlanId === "number" ? data.nextPlanId : 1,
	);
	return {
		planModeEnabled: data.planModeEnabled ?? false,
		todos: reconciled.items,
		nextPlanId: reconciled.nextPlanId,
		toolsBeforePlanMode: Array.isArray(data.toolsBeforePlanMode) ? data.toolsBeforePlanMode : undefined,
	};
}

function getCustomType(message: unknown): string | undefined {
	if (!message || typeof message !== "object") return undefined;
	const customType = (message as { customType?: unknown }).customType;
	return typeof customType === "string" ? customType : undefined;
}

export default function planningModeExtension(pi: ExtensionAPI): void {
	let planModeEnabled = false;
	let todoItems: PlanItem[] = [];
	let nextPlanId = 1;
	let toolsBeforePlanMode: string[] | undefined;

	function cloneItems(items: PlanItem[]): PlanItem[] {
		return items.map((item) => ({ ...item }));
	}

	function snapshotState(): PlanningState {
		return {
			planModeEnabled,
			todos: cloneItems(todoItems),
			nextPlanId,
			toolsBeforePlanMode,
		};
	}

	function persistState(): void {
		pi.appendEntry<PlanningState>(PLAN_STATE_TYPE, snapshotState());
	}

	function syncTools(): void {
		if (planModeEnabled) {
			if (toolsBeforePlanMode === undefined) toolsBeforePlanMode = withoutUpdatePlan(pi.getActiveTools());
			pi.setActiveTools(planningToolsFrom(toolsBeforePlanMode));
			return;
		}

		if (toolsBeforePlanMode !== undefined) {
			const restored = todoItems.length > 0 ? trackingToolsFrom(toolsBeforePlanMode) : withoutUpdatePlan(toolsBeforePlanMode);
			pi.setActiveTools(restored);
			toolsBeforePlanMode = undefined;
			return;
		}

		if (todoItems.length > 0) {
			pi.setActiveTools(trackingToolsFrom(pi.getActiveTools()));
		} else {
			pi.setActiveTools(withoutUpdatePlan(pi.getActiveTools()));
		}
	}

	function updateUi(ctx: ExtensionContext): void {
		const completed = todoItems.filter((item) => item.completed).length;
		if (planModeEnabled) {
			ctx.ui.setStatus("planning-mode", ctx.ui.theme.fg("warning", "plan"));
		} else if (todoItems.length > 0) {
			ctx.ui.setStatus(
				"planning-mode",
				completed === todoItems.length
					? ctx.ui.theme.fg("success", `plan ${completed}/${todoItems.length}`)
					: ctx.ui.theme.fg("accent", `plan ${completed}/${todoItems.length}`),
			);
		} else {
			ctx.ui.setStatus("planning-mode", undefined);
		}

		if (todoItems.length === 0) {
			ctx.ui.setWidget("planning-mode", undefined);
			return;
		}

		const snapshot = cloneItems(todoItems);
		ctx.ui.setWidget(
			"planning-mode",
			(_tui, theme) => ({
				render: (width: number) =>
					renderPlanWidget(
						snapshot,
						width,
						{
							header: (text) => theme.fg("muted", theme.bold(text)),
							summary: (text) => theme.fg("dim", text),
							progressDone: (text) => theme.fg("success", text),
							progressRemaining: (text) => theme.fg("borderMuted", text),
							completedIcon: (text) => theme.fg("success", text),
							completedText: (text) => theme.fg("dim", theme.strikethrough(text)),
							activeIcon: (text) => theme.fg("accent", text),
							activeText: (text) => theme.fg("accent", theme.bold(text)),
							blockedIcon: (text) => theme.fg("warning", text),
							blockedText: (text) => theme.fg("warning", theme.bold(text)),
							pendingIcon: (text) => theme.fg("muted", text),
							pendingText: (text) => theme.fg("text", text),
							note: (text) => theme.fg("warning", text),
						},
						{ width: visibleWidth, wrap: wrapTextWithAnsi },
					),
				invalidate() {},
			}),
			{ placement: "aboveEditor" },
		);
	}

	function setPlanMode(enabled: boolean, ctx: ExtensionContext): void {
		if (enabled === planModeEnabled) return;
		planModeEnabled = enabled;
		syncTools();
		updateUi(ctx);
		persistState();
		ctx.ui.notify(
			enabled
				? `Plan mode on. Edits are disabled; make or refine a plan. Toggle with ${PLAN_MODE_SHORTCUT_LABEL}.`
				: `Plan mode off. Toggle with ${PLAN_MODE_SHORTCUT_LABEL}.`,
			"info",
		);
	}

	function replacePlan(rawItems: RawPlanItem[], ctx: ExtensionContext): { message: string; updated: boolean } {
		const reconciled = reconcilePlanItems(rawItems, todoItems, nextPlanId);
		if (reconciled.error) return { message: reconciled.error, updated: false };
		if (reconciled.items.length === 0) return { message: "No valid plan steps were provided.", updated: false };

		todoItems = reconciled.items;
		nextPlanId = reconciled.nextPlanId;
		syncTools();
		updateUi(ctx);
		persistState();

		return {
			message: [`Plan updated: ${todoItems.filter((item) => item.completed).length}/${todoItems.length} completed.`, formatPlanForModel(todoItems)].join("\n"),
			updated: true,
		};
	}

	function clearPlan(ctx: ExtensionContext): void {
		planModeEnabled = false;
		todoItems = [];
		nextPlanId = 1;
		syncTools();
		updateUi(ctx);
		persistState();
	}

	function restoreFromBranch(ctx: ExtensionContext): void {
		let nextState: PlanningState = { planModeEnabled: false, todos: [], nextPlanId: 1 };
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type === "custom" && entry.customType === PLAN_STATE_TYPE) {
				nextState = normalizeStoredState(entry.data as PlanningState | undefined) ?? nextState;
			}
		}

		planModeEnabled = nextState.planModeEnabled;
		todoItems = cloneItems(nextState.todos);
		nextPlanId = nextState.nextPlanId ?? 1;
		toolsBeforePlanMode = nextState.toolsBeforePlanMode;
		syncTools();
		updateUi(ctx);
	}

	pi.registerFlag("plan", {
		description: "Start in plan mode",
		type: "boolean",
		default: false,
	});

	pi.registerTool({
		name: UPDATE_PLAN_TOOL,
		label: "Update Plan",
		description: "Create or update the current plan. Use in_progress only for the step actively being executed.",
		promptSnippet: "Track a short plan with pending, in_progress, blocked, and completed statuses",
		promptGuidelines: [
			"Use update_plan for non-trivial work or whenever the plan changes.",
			"Keep plans concise: usually 3-7 steps.",
			"Planning-only plans may have all steps pending; use in_progress only for the step actively being executed.",
			"At most one step should be in_progress at a time.",
			"Use blocked with a note when a step cannot proceed without external input.",
			"Mark steps completed as you finish them.",
		],
		parameters: UpdatePlanParams,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const rawPlan = Array.isArray(params.plan)
				? params.plan.map((item) => ({
					text: String(item.step ?? ""),
					status: item.status as PlanStatus,
					note: typeof item.note === "string" ? item.note : undefined,
				}))
				: [];
			const result = replacePlan(rawPlan, ctx);
			return {
				content: [{ type: "text", text: result.message }],
				details: {
					todos: cloneItems(todoItems),
					planModeEnabled,
					nextPlanId,
					error: result.updated ? undefined : result.message,
				} satisfies UpdatePlanDetails,
			};
		},
		renderCall(args, theme) {
			const input = (args ?? {}) as { plan?: unknown[]; explanation?: unknown };
			const count = Array.isArray(input.plan) ? input.plan.length : 0;
			const explanation = typeof input.explanation === "string" ? ` ${theme.fg("dim", input.explanation)}` : "";
			return new Text(theme.fg("toolTitle", theme.bold("update_plan ")) + theme.fg("muted", `${count} step(s)`) + explanation, 0, 0);
		},
		renderResult(result, { expanded }, theme) {
			const details = result.details as UpdatePlanDetails | undefined;
			if (!details) return new Text("", 0, 0);
			if (details.error) return new Text(theme.fg("error", details.error), 0, 0);

			const done = details.todos.filter((item) => item.completed).length;
			let text = theme.fg("success", "✓ ") + theme.fg("muted", `Plan ${done}/${details.todos.length}`);
			if (expanded) {
				for (const item of details.todos) {
					const icon = item.completed
						? theme.fg("success", "[x]")
						: item.status === "in_progress"
							? theme.fg("accent", "[>]")
							: item.status === "blocked"
								? theme.fg("warning", "[!]")
								: theme.fg("dim", "[ ]");
					text += `\n${icon} ${item.step}. ${item.text}${item.note ? ` — ${item.note}` : ""}`;
				}
			}
			return new Text(text, 0, 0);
		},
	});

	pi.registerCommand("plan", {
		description: `Toggle simple plan mode (${PLAN_MODE_SHORTCUT_LABEL})`,
		handler: async (args, ctx) => {
			const mode = args.trim().toLowerCase();
			if (["on", "enable", "start"].includes(mode)) return setPlanMode(true, ctx);
			if (["off", "disable", "stop"].includes(mode)) return setPlanMode(false, ctx);
			if (["clear", "cancel", "reset"].includes(mode)) {
				clearPlan(ctx);
				ctx.ui.notify("Plan cleared.", "info");
				return;
			}
			if (mode === "status") {
				ctx.ui.notify(`${planModeEnabled ? "Plan mode: on" : "Plan mode: off"}\n${todoItems.length > 0 ? formatPlanWithStatus(todoItems) : "No plan."}`, "info");
				return;
			}
			setPlanMode(!planModeEnabled, ctx);
		},
	});

	pi.registerCommand("todos", {
		description: "Show the current plan",
		handler: async (_args, ctx) => {
			ctx.ui.notify(todoItems.length > 0 ? formatPlanWithStatus(todoItems) : "No plan.", "info");
		},
	});

	for (const shortcut of PLAN_MODE_SHORTCUTS) {
		pi.registerShortcut(shortcut, {
			description: "Toggle plan mode",
			handler: async (ctx) => setPlanMode(!planModeEnabled, ctx),
		});
	}

	pi.on("tool_call", async (event) => {
		if ((event.toolName === "write" || event.toolName === "edit") && isProtectedEnvPath(String(event.input.path ?? ""))) {
			return { block: true, reason: `Protected path blocked: ${String(event.input.path ?? "")}` };
		}
		if (planModeEnabled && MUTATING_TOOLS.has(event.toolName)) {
			return { block: true, reason: "Plan mode is on. Turn it off with /plan off before editing files." };
		}
		if (planModeEnabled && event.toolName === "bash") {
			const command = String(event.input.command ?? "");
			if (!isSafeCommand(command)) {
				return { block: true, reason: "Plan mode only allows read-only inspection commands. Turn it off with /plan off before mutating files or system state." };
			}
		}
	});

	pi.on("context", async (event) => {
		let keptLatestPlanContext = false;
		const messages = [...event.messages].reverse().filter((message) => {
			if (getCustomType(message) !== PLAN_CONTEXT_TYPE) return true;
			if (keptLatestPlanContext) return false;
			keptLatestPlanContext = true;
			return planModeEnabled || todoItems.length > 0;
		});
		return { messages: messages.reverse() };
	});

	pi.on("before_agent_start", async () => {
		if (planModeEnabled) {
			const currentPlan = todoItems.length > 0 ? `\n\nCurrent plan:\n${formatPlanForModel(todoItems)}` : "";
			return {
				message: {
					customType: PLAN_CONTEXT_TYPE,
					content: `Plan mode is active.

- Inspect and reason before changing anything.
- Do not call edit or write.
- Create or refine a concise implementation plan with update_plan.
- Use safe read-only bash inspection only; avoid commands that mutate files or system state.
- If you already have enough context, provide the plan and stop.
- Use in_progress only when actual execution begins; planning-only plans may have all steps pending.
- Keep at most one step in_progress.${currentPlan}`,
					display: false,
				},
			};
		}

		if (todoItems.length > 0) {
			return {
				message: {
					customType: PLAN_CONTEXT_TYPE,
					content: `Current plan:\n${formatPlanForModel(todoItems)}\n\nUse update_plan as progress changes. Use in_progress only for the step actively being executed; keep at most one step in_progress.`,
					display: false,
				},
			};
		}
	});

	pi.on("agent_end", async (event, ctx) => {
		const lastAssistant = [...event.messages].reverse().find(isAssistantMessage);
		if (!lastAssistant) return;

		const assistantText = getTextContent(lastAssistant);
		if (todoItems.length > 0 && markCompletedSteps(assistantText, todoItems) > 0) {
			syncTools();
			updateUi(ctx);
			persistState();
		}

		if (!planModeEnabled) return;
		const extracted = extractPlanItems(assistantText);
		if (extracted.length === 0 || plansEqual(todoItems, extracted)) return;
		const result = replacePlan(extracted, ctx);
		if (!result.updated) ctx.ui.notify(result.message, "warning");
	});

	pi.on("session_start", async (_event, ctx) => {
		restoreFromBranch(ctx);
		if (pi.getFlag("plan") === true && !planModeEnabled) setPlanMode(true, ctx);
	});

	pi.on("session_tree", async (_event, ctx) => {
		restoreFromBranch(ctx);
	});
}
