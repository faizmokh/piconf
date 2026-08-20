import type { PlanItem } from "./todo.ts";

export const UPDATE_PLAN_TOOL = "update_plan";
export const MUTATING_TOOLS = new Set(["edit", "write"]);

function unique(toolNames: string[]): string[] {
	return [...new Set(toolNames.filter(Boolean))];
}

export interface EnterPlanToolsResult {
	activeTools: string[];
	removedTools: string[];
}

export function enterPlanModeTools(toolNames: string[], previouslyRemoved: string[] = []): EnterPlanToolsResult {
	const withoutPlanTool = toolNames.filter((name) => name !== UPDATE_PLAN_TOOL);
	const newlyRemoved = withoutPlanTool.filter((name) => MUTATING_TOOLS.has(name));
	return {
		activeTools: unique([...withoutPlanTool.filter((name) => !MUTATING_TOOLS.has(name)), UPDATE_PLAN_TOOL]),
		removedTools: unique([...previouslyRemoved, ...newlyRemoved]),
	};
}

export function exitPlanModeTools(toolNames: string[], removedTools: string[], keepPlanTool: boolean): string[] {
	const current = toolNames.filter((name) => name !== UPDATE_PLAN_TOOL);
	return unique([...current, ...removedTools, ...(keepPlanTool ? [UPDATE_PLAN_TOOL] : [])]);
}

export function implementationTarget(items: PlanItem[]): PlanItem | undefined {
	return items.find((item) => item.status === "pending");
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
