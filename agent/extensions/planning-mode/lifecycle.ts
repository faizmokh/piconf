import type { PlanItem } from "./todo.ts";

export const UPDATE_PLAN_TOOL = "update_plan";
export const ASK_USER_TOOL = "ask_user";
export const MUTATING_TOOLS = new Set(["edit", "write"]);

function unique(toolNames: string[]): string[] {
	return [...new Set(toolNames.filter(Boolean))];
}

export interface EnterPlanToolsResult {
	activeTools: string[];
	removedTools: string[];
}

export interface PlanFooterState {
	label: string;
	tone: "accent" | "warning";
}

export function enterPlanModeTools(toolNames: string[], previouslyRemoved: string[] = []): EnterPlanToolsResult {
	const withoutPlanTools = toolNames.filter((name) => name !== UPDATE_PLAN_TOOL && name !== ASK_USER_TOOL);
	const newlyRemoved = withoutPlanTools.filter((name) => MUTATING_TOOLS.has(name));
	return {
		activeTools: unique([
			...withoutPlanTools.filter((name) => !MUTATING_TOOLS.has(name)),
			UPDATE_PLAN_TOOL,
			ASK_USER_TOOL,
		]),
		removedTools: unique([...previouslyRemoved, ...newlyRemoved]),
	};
}

export function exitPlanModeTools(toolNames: string[], removedTools: string[], keepPlanTool: boolean): string[] {
	const current = toolNames.filter((name) => name !== UPDATE_PLAN_TOOL && name !== ASK_USER_TOOL);
	return unique([...current, ...removedTools, ...(keepPlanTool ? [UPDATE_PLAN_TOOL] : [])]);
}

export function implementationTarget(items: PlanItem[]): PlanItem | undefined {
	return items.find((item) => item.status === "pending");
}

export function implementationKickoff(items: PlanItem[], target: PlanItem): string {
	const remaining = items
		.filter((item) => !item.completed)
		.map((item) => `${item.step}. [${item.status}] ${item.text} (id: ${item.id})${item.note ? ` — ${item.note}` : ""}`)
		.join("\n");
	return `Implement the approved plan now.\n\nStart with ${target.id}: ${target.text}.\nUse update_plan as progress changes and continue through the remaining steps unless blocked.\n\nRemaining plan:\n${remaining}`;
}

export function triggerImplementationTurn(
	sendUserMessage: (content: string, options?: { deliverAs?: "followUp" }) => void,
	isIdle: boolean,
	kickoff: string,
): void {
	if (isIdle) sendUserMessage(kickoff);
	else sendUserMessage(kickoff, { deliverAs: "followUp" });
}

export function planFooterState(items: PlanItem[], planModeEnabled: boolean): PlanFooterState | undefined {
	if (!planModeEnabled) return undefined;
	const blocked = items.filter((item) => item.status === "blocked").length;
	return { label: blocked > 0 ? `plan · ${blocked} blocked` : "plan", tone: "warning" };
}

export function shouldShowPlanWidget(items: PlanItem[], planModeEnabled: boolean): boolean {
	return planModeEnabled && items.length > 0;
}

export function shouldClearCompletedPlan(items: PlanItem[]): boolean {
	return items.length > 0 && items.every((item) => item.completed);
}

export function widgetExpandedAfterTodoChange(previous: PlanItem[], next: PlanItem[], current: boolean): boolean {
	const wasComplete = previous.length > 0 && previous.every((item) => item.completed);
	const isComplete = next.length > 0 && next.every((item) => item.completed);
	if (isComplete && !wasComplete) return false;
	if (!isComplete && wasComplete) return true;
	return current;
}

export function planShouldCollapse(_items: PlanItem[], widgetExpanded: boolean): boolean {
	return !widgetExpanded;
}
