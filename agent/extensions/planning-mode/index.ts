import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, TextContent } from "@earendil-works/pi-ai";
import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Key, Text, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import {
	ASK_USER_TOOL,
	implementationKickoff,
	implementationTarget,
	enterPlanModeTools,
	exitPlanModeTools,
	MUTATING_TOOLS,
	planFooterState,
	planShouldCollapse,
	shouldClearCompletedPlan,
	shouldShowPlanWidget,
	triggerImplementationTurn,
	UPDATE_PLAN_TOOL,
	widgetExpandedAfterTodoChange,
} from "./lifecycle.ts";
import {
	addTodo,
	blockTodo,
	clearTodos,
	completeTodo,
	formatPlanForModel,
	formatPlanWithStatus,
	markCompletedSteps,
	plansEqual,
	reconcilePlanItems,
	removeTodo,
	startTodo,
	unblockTodo,
	type PlanItem,
	type PlanStatus,
	type RawPlanItem,
	type TodoCollection,
	type TodoMutationResult,
} from "./todo.ts";
import {
	compactClarificationSummary,
	formatClarificationAnswers,
	normalizeClarificationQuestions,
	showClarification,
	type ClarificationResult,
} from "./clarification.ts";
import { renderPlanWidget } from "./ui.ts";
import { extractPlanItems, isProtectedEnvPath, isSafeCommand } from "./utils.ts";

const PLAN_STATE_TYPE = "planning-state";
const PLAN_CONTEXT_TYPE = "planning-context";
const PLAN_MODE_SHORTCUTS = [Key.super("p"), Key.ctrlAlt("p")];
const PLAN_MODE_SHORTCUT_LABEL = "Cmd+P / Ctrl+Alt+P";

const ClarificationOptionParams = Type.Object({
	value: Type.String({ description: "Stable value returned for this option" }),
	label: Type.String({ description: "Concise option label" }),
	description: Type.Optional(Type.String({ description: "Short tradeoff or explanation" })),
});

const ClarificationQuestionParams = Type.Object({
	id: Type.String({ description: "Unique question identifier" }),
	label: Type.Optional(Type.String({ description: "Short context label, such as Scope or Priorities" })),
	prompt: Type.String({ description: "Focused question shown to the user" }),
	selection: Type.Optional(
		StringEnum(["single", "multiple"] as const, {
			description: "Use multiple only when more than one option may be selected; defaults to single",
		}),
	),
	options: Type.Array(ClarificationOptionParams, {
		description: "Concrete choices with meaningful tradeoffs; Other is added automatically",
		minItems: 1,
		maxItems: 8,
	}),
});

const AskUserParams = Type.Object({
	questions: Type.Array(ClarificationQuestionParams, {
		description: "One important question, or a related group asked as a short flow",
		minItems: 1,
		maxItems: 6,
	}),
});

const UpdatePlanParams = Type.Object({
	explanation: Type.Optional(Type.String({ description: "Why the plan changed, if useful" })),
	plan: Type.Array(
		Type.Object({
			id: Type.Optional(Type.String({ description: "Stable step ID from the current plan, such as s2" })),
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
	version?: number;
	planModeEnabled: boolean;
	todos: PlanItem[];
	nextPlanId?: number;
	toolsRemovedByPlanMode?: string[];
	/** Legacy field retained for session migration. */
	toolsBeforePlanMode?: string[];
	widgetExpanded?: boolean;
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

function normalizeStoredState(data: PlanningState | undefined): PlanningState | undefined {
	if (!data || typeof data !== "object") return undefined;
	const reconciled = reconcilePlanItems(
		(data.todos ?? []) as RawPlanItem[],
		[],
		typeof data.nextPlanId === "number" ? data.nextPlanId : 1,
		{ duplicateInProgress: "demote" },
	);
	const legacyTools = Array.isArray(data.toolsBeforePlanMode)
		? data.toolsBeforePlanMode.filter((name) => MUTATING_TOOLS.has(name))
		: [];
	return {
		version: 2,
		planModeEnabled: data.planModeEnabled ?? false,
		todos: reconciled.items,
		nextPlanId: reconciled.nextPlanId,
		toolsRemovedByPlanMode: Array.isArray(data.toolsRemovedByPlanMode) ? data.toolsRemovedByPlanMode : legacyTools,
		widgetExpanded: data.widgetExpanded ?? true,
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
	let toolsRemovedByPlanMode: string[] = [];
	let widgetExpanded = true;

	function cloneItems(items: PlanItem[]): PlanItem[] {
		return items.map((item) => ({ ...item }));
	}

	function collection(): TodoCollection {
		return { items: cloneItems(todoItems), nextPlanId };
	}

	function assignTodos(items: PlanItem[]): void {
		widgetExpanded = widgetExpandedAfterTodoChange(todoItems, items, widgetExpanded);
		todoItems = cloneItems(items);
	}

	function clearCompletedPlan(): boolean {
		if (!shouldClearCompletedPlan(todoItems)) return false;
		todoItems = [];
		nextPlanId = 1;
		widgetExpanded = true;
		return true;
	}

	function snapshotState(): PlanningState {
		return {
			version: 2,
			planModeEnabled,
			todos: cloneItems(todoItems),
			nextPlanId,
			toolsRemovedByPlanMode: [...toolsRemovedByPlanMode],
			widgetExpanded,
		};
	}

	function persistState(): void {
		pi.appendEntry<PlanningState>(PLAN_STATE_TYPE, snapshotState());
	}

	function syncTools(): void {
		if (planModeEnabled) {
			const result = enterPlanModeTools(pi.getActiveTools(), toolsRemovedByPlanMode);
			toolsRemovedByPlanMode = result.removedTools;
			pi.setActiveTools(result.activeTools);
			return;
		}

		pi.setActiveTools(exitPlanModeTools(pi.getActiveTools(), toolsRemovedByPlanMode, todoItems.length > 0));
		toolsRemovedByPlanMode = [];
	}

	function updateUi(ctx: ExtensionContext): void {
		const footer = planFooterState(todoItems, planModeEnabled);
		ctx.ui.setStatus("planning-mode", footer ? ctx.ui.theme.fg(footer.tone, footer.label) : undefined);

		if (!shouldShowPlanWidget(todoItems, planModeEnabled)) {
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
						{ expanded: !planShouldCollapse(snapshot, widgetExpanded) },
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

	function applyMutation(result: TodoMutationResult, ctx: ExtensionContext): { message: string; updated: boolean } {
		if (result.error) return { message: result.error, updated: false };
		assignTodos(result.collection.items);
		nextPlanId = result.collection.nextPlanId;
		clearCompletedPlan();
		syncTools();
		updateUi(ctx);
		persistState();
		return { message: result.item ? `${result.item.id}: ${result.item.text} [${result.item.status}]` : "Todos updated.", updated: true };
	}

	function replacePlan(
		rawItems: RawPlanItem[],
		ctx: ExtensionContext,
	): { message: string; updated: boolean; displayItems: PlanItem[] } {
		const reconciled = reconcilePlanItems(rawItems, todoItems, nextPlanId);
		if (reconciled.error) return { message: reconciled.error, updated: false, displayItems: cloneItems(todoItems) };
		if (reconciled.items.length === 0) {
			return { message: "No valid plan steps were provided.", updated: false, displayItems: cloneItems(todoItems) };
		}

		const displayItems = cloneItems(reconciled.items);
		assignTodos(reconciled.items);
		nextPlanId = reconciled.nextPlanId;
		clearCompletedPlan();
		syncTools();
		updateUi(ctx);
		persistState();

		return {
			message: [
				`Plan updated: ${displayItems.filter((item) => item.completed).length}/${displayItems.length} completed.`,
				formatPlanForModel(displayItems),
			].join("\n"),
			updated: true,
			displayItems,
		};
	}

	function clearPlan(ctx: ExtensionContext): void {
		planModeEnabled = false;
		todoItems = [];
		nextPlanId = 1;
		widgetExpanded = true;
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
		toolsRemovedByPlanMode = [...(nextState.toolsRemovedByPlanMode ?? [])];
		widgetExpanded = nextState.widgetExpanded ?? true;
		clearCompletedPlan();
		syncTools();
		updateUi(ctx);
	}

	pi.registerFlag("plan", {
		description: "Start in plan mode",
		type: "boolean",
		default: false,
	});

	pi.registerTool({
		name: ASK_USER_TOOL,
		label: "Ask User",
		description:
			"Ask one important clarification question or a short group of related questions in plan mode. Supports single and multiple selection. Every question automatically includes an Other response.",
		promptSnippet: "Ask focused plan-mode clarification questions with selectable options",
		promptGuidelines: [
			"Use ask_user in plan mode when meaningful ambiguity could change the implementation plan.",
			"Use ask_user to offer concrete options and ask multiple related refinement questions in one call when useful.",
			"Do not call update_plan or present plan steps until required ask_user answers have been confirmed.",
		],
		parameters: AskUserParams,
		executionMode: "sequential",
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			if (!planModeEnabled) {
				return {
					content: [{ type: "text", text: "ask_user is available only while plan mode is active." }],
					details: { status: "unavailable", answers: [] } satisfies ClarificationResult,
				};
			}

			const normalized = normalizeClarificationQuestions(params.questions);
			if (normalized.error) throw new Error(normalized.error);
			const result = await showClarification(ctx, normalized.questions);
			if (result.status === "cancelled") {
				return {
					content: [{
						type: "text",
						text: "The user dismissed the clarification UI and returned to normal input. Do not infer answers or produce plan steps; wait for the user.",
					}],
					details: result,
					terminate: true,
				};
			}
			if (result.status === "unavailable") {
				return {
					content: [{
						type: "text",
						text: "Interactive options are unavailable in this mode. Ask the questions in normal text and do not produce plan steps yet.",
					}],
					details: result,
				};
			}
			return {
				content: [{ type: "text", text: `Answers confirmed:\n${formatClarificationAnswers(result.answers)}` }],
				details: result,
			};
		},
		renderCall(args, theme) {
			const count = Array.isArray(args.questions) ? args.questions.length : 0;
			return new Text(
				theme.fg("toolTitle", theme.bold("ask_user ")) +
					theme.fg("muted", `${count} question${count === 1 ? "" : "s"}`),
				0,
				0,
			);
		},
		renderResult(result, _options, theme) {
			const details = result.details as ClarificationResult | undefined;
			if (!details) return new Text("", 0, 0);
			if (details.status === "cancelled") return new Text(theme.fg("warning", "Returned to editor"), 0, 0);
			if (details.status === "unavailable") return new Text(theme.fg("warning", "Options UI unavailable"), 0, 0);
			return new Text(
				theme.fg("success", "✓ ") + theme.fg("muted", compactClarificationSummary(details.answers)),
				0,
				0,
			);
		},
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
					id: typeof item.id === "string" ? item.id : undefined,
					text: String(item.step ?? ""),
					status: item.status as PlanStatus,
					note: typeof item.note === "string" ? item.note : undefined,
				}))
				: [];
			const result = replacePlan(rawPlan, ctx);
			return {
				content: [{ type: "text", text: result.message }],
				details: {
					todos: cloneItems(result.displayItems),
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
		description: `Toggle plan mode or begin implementation (${PLAN_MODE_SHORTCUT_LABEL})`,
		handler: async (args, ctx) => {
			const mode = args.trim().toLowerCase();
			if (["on", "enable", "start"].includes(mode)) return setPlanMode(true, ctx);
			if (["off", "disable", "stop"].includes(mode)) return setPlanMode(false, ctx);
			if (["implement", "approve", "execute"].includes(mode)) {
				if (todoItems.length === 0) {
					ctx.ui.notify("No plan to implement.", "warning");
					return;
				}
				const active = todoItems.find((item) => item.status === "in_progress");
				const target = active ?? implementationTarget(todoItems);
				if (target && !active) {
					const result = startTodo(collection(), target.id);
					if (result.error) {
						ctx.ui.notify(result.error, "warning");
						return;
					}
					assignTodos(result.collection.items);
					nextPlanId = result.collection.nextPlanId;
				}
				planModeEnabled = false;
				syncTools();
				updateUi(ctx);
				persistState();
				ctx.ui.notify(
					target ? `Plan approved. Implementing ${target.id}: ${target.text}` : "Plan approved, but no pending step can be started.",
					target ? "info" : "warning",
				);
				if (target) {
					const currentTarget = todoItems.find((item) => item.id === target.id) ?? target;
					const kickoff = implementationKickoff(todoItems, currentTarget);
					triggerImplementationTurn(pi.sendUserMessage.bind(pi), ctx.isIdle(), kickoff);
				}
				return;
			}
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

	pi.registerCommand("todo", {
		description: "Mutate one todo: add, start, done, block, unblock, remove, or clear",
		handler: async (args, ctx) => {
			const trimmed = args.trim();
			if (!trimmed || ["list", "status"].includes(trimmed.toLowerCase())) {
				ctx.ui.notify(todoItems.length > 0 ? formatPlanWithStatus(todoItems) : "No plan.", "info");
				return;
			}

			const [rawAction = "", ...parts] = trimmed.split(/\s+/);
			const action = rawAction.toLowerCase();
			const reference = parts[0] ?? "";
			let result: TodoMutationResult;
			if (action === "add") {
				result = addTodo(collection(), parts.join(" "));
			} else if (action === "start") {
				if (planModeEnabled) {
					ctx.ui.notify("Use /plan implement to start execution and leave plan mode safely.", "warning");
					return;
				}
				result = startTodo(collection(), reference);
			} else if (["done", "complete"].includes(action)) {
				result = completeTodo(collection(), reference);
			} else if (action === "block") {
				result = blockTodo(collection(), reference, parts.slice(1).join(" "));
			} else if (action === "unblock") {
				result = unblockTodo(collection(), reference);
			} else if (["remove", "delete"].includes(action)) {
				result = removeTodo(collection(), reference);
			} else if (action === "clear") {
				result = clearTodos(collection());
			} else {
				ctx.ui.notify("Usage: /todo add <text> | start|done|unblock|remove <id|number> | block <id|number> <reason> | clear", "warning");
				return;
			}

			const applied = applyMutation(result, ctx);
			ctx.ui.notify(applied.message, applied.updated ? "info" : "warning");
		},
	});

	pi.registerCommand("todos", {
		description: "Show todos or expand/collapse the plan widget",
		handler: async (args, ctx) => {
			const action = args.trim().toLowerCase();
			if (["expand", "collapse", "toggle"].includes(action)) {
				widgetExpanded = action === "toggle" ? !widgetExpanded : action === "expand";
				updateUi(ctx);
				persistState();
				ctx.ui.notify(`Plan widget ${widgetExpanded ? "expanded" : "collapsed"}.`, "info");
				return;
			}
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
- Before creating plan steps, identify meaningful ambiguities that could change the implementation.
- When clarification is needed, use ask_user with concrete options, a recommendation where useful, and multiple related refinement questions in one call.
- Every ask_user question includes an Other response automatically.
- Do not call update_plan or present plan steps until the required choices are confirmed.
- Once the direction is confirmed, create or refine a concise implementation plan with update_plan.
- Use safe read-only bash inspection only; avoid commands that mutate files or system state.
- If the request is already specific enough, proceed directly to the plan.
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
		if (planModeEnabled) {
			const extracted = extractPlanItems(assistantText);
			if (extracted.length > 0 && !plansEqual(todoItems, extracted)) {
				const result = replacePlan(extracted, ctx);
				if (!result.updated) ctx.ui.notify(result.message, "warning");
			}
		}

		// Backward-compatible fallback for assistants that emit completion markers.
		// Apply it after plan extraction so a full rendered plan cannot undo completion.
		const markedItems = cloneItems(todoItems);
		if (markedItems.length > 0 && markCompletedSteps(assistantText, markedItems) > 0) {
			assignTodos(markedItems);
			clearCompletedPlan();
			syncTools();
			updateUi(ctx);
			persistState();
		}
	});

	pi.on("session_start", async (_event, ctx) => {
		restoreFromBranch(ctx);
		if (pi.getFlag("plan") === true && !planModeEnabled) setPlanMode(true, ctx);
	});

	pi.on("session_tree", async (_event, ctx) => {
		restoreFromBranch(ctx);
	});
}
