export type PlanStatus = "pending" | "in_progress" | "blocked" | "completed";

export interface PlanItem {
	id: string;
	step: number;
	text: string;
	status: PlanStatus;
	completed: boolean;
	note?: string;
}

export interface RawPlanItem {
	id?: string;
	step?: number;
	text?: string;
	status?: PlanStatus | string;
	completed?: boolean;
	note?: string;
}

export interface ReconciledPlan {
	items: PlanItem[];
	nextPlanId: number;
	error?: string;
}

export interface TodoCollection {
	items: PlanItem[];
	nextPlanId: number;
}

export interface TodoMutationResult {
	collection: TodoCollection;
	item?: PlanItem;
	error?: string;
}

export interface ReconcileOptions {
	duplicateInProgress?: "error" | "demote";
}

const STATUS_PREFIX_PATTERN = /^\s*(?:pending|todo|to do|in progress|doing|current|blocked|done|completed)\s*[:：-]\s*/i;
const PLAN_ID_PATTERN = /^s([1-9]\d*)$/;

export function normalizeStatus(status: unknown, completed?: boolean): PlanStatus {
	if (completed === true) return "completed";
	if (typeof status !== "string") return "pending";
	const normalized = status.toLowerCase().replace(/[\s-]+/g, "_");
	if (normalized === "completed" || normalized === "complete" || normalized === "done") return "completed";
	if (normalized === "in_progress" || normalized === "doing" || normalized === "current") return "in_progress";
	if (normalized === "blocked") return "blocked";
	return "pending";
}

export function cleanStepText(text: string): string {
	let cleaned = text
		.replace(/\*{1,2}([^*]+)\*{1,2}/g, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(STATUS_PREFIX_PATTERN, "")
		.replace(/\s+/g, " ")
		.trim();

	cleaned = cleaned.replace(/[.;:]\s*$/, "");
	if (cleaned.length > 0) cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
	return cleaned;
}

function cleanNote(note: unknown): string | undefined {
	if (typeof note !== "string") return undefined;
	const cleaned = note.replace(/\s+/g, " ").trim();
	return cleaned || undefined;
}

function planIdNumber(id: string | undefined): number | undefined {
	const match = id?.match(PLAN_ID_PATTERN);
	if (!match) return undefined;
	const value = Number(match[1]);
	return Number.isSafeInteger(value) ? value : undefined;
}

export function getNextPlanId(items: RawPlanItem[]): number {
	let highest = 0;
	for (const item of items) highest = Math.max(highest, planIdNumber(item.id) ?? 0);
	return highest + 1;
}

export function reconcilePlanItems(
	items: RawPlanItem[],
	previousItems: PlanItem[] = [],
	initialNextPlanId = getNextPlanId(previousItems),
	options: ReconcileOptions = {},
): ReconciledPlan {
	const duplicatePolicy = options.duplicateInProgress ?? "error";
	let sawInProgress = false;
	let duplicateInProgressStep: number | undefined;
	const normalized = items
		.map((item, index) => {
			const text = cleanStepText(String(item.text ?? ""));
			if (!text) return undefined;
			let status = normalizeStatus(item.status, item.completed);
			if (status === "in_progress") {
				if (sawInProgress) {
					duplicateInProgressStep = index + 1;
					if (duplicatePolicy === "demote") status = "pending";
				}
				sawInProgress = true;
			}
			return {
				requestedId: typeof item.id === "string" ? item.id.trim().toLowerCase() : undefined,
				step: index + 1,
				text,
				status,
				completed: status === "completed",
				note: cleanNote(item.note),
			};
		})
		.filter((item): item is NonNullable<typeof item> => item !== undefined);

	if (duplicatePolicy === "error" && duplicateInProgressStep !== undefined) {
		return {
			items: [],
			nextPlanId: Math.max(1, initialNextPlanId),
			error: `Plan has multiple in_progress steps; step ${duplicateInProgressStep} must use another status.`,
		};
	}

	const blockedWithoutNote = normalized.find((item) => item.status === "blocked" && !item.note);
	if (blockedWithoutNote) {
		return {
			items: [],
			nextPlanId: Math.max(1, initialNextPlanId),
			error: `Blocked step ${blockedWithoutNote.step} requires a non-empty note explaining the blocker.`,
		};
	}

	const usedIds = new Set<string>();
	const matchedPreviousIds = new Set<string>();
	let nextPlanId = Math.max(1, initialNextPlanId, getNextPlanId(previousItems));
	const allocateId = (): string => {
		let id = `s${nextPlanId++}`;
		while (usedIds.has(id)) id = `s${nextPlanId++}`;
		return id;
	};

	const reconciled = normalized.map((item) => {
		let id: string | undefined;
		if (planIdNumber(item.requestedId) !== undefined && !usedIds.has(item.requestedId!)) {
			id = item.requestedId;
			nextPlanId = Math.max(nextPlanId, (planIdNumber(id) ?? 0) + 1);
		}

		if (!id) {
			const matched = previousItems.find(
				(previous) => previous.text === item.text && !matchedPreviousIds.has(previous.id) && !usedIds.has(previous.id),
			);
			if (matched) id = matched.id;
		}

		id ??= allocateId();
		usedIds.add(id);
		matchedPreviousIds.add(id);
		return {
			id,
			step: item.step,
			text: item.text,
			status: item.status,
			completed: item.completed,
			note: item.status === "blocked" ? item.note : undefined,
		} satisfies PlanItem;
	});

	return { items: reconciled, nextPlanId };
}

export function normalizePlanItems(items: RawPlanItem[]): PlanItem[] {
	return reconcilePlanItems(items).items;
}

function renumber(items: PlanItem[]): PlanItem[] {
	return items.map((item, index) => ({ ...item, step: index + 1 }));
}

function unchanged(collection: TodoCollection, error: string): TodoMutationResult {
	return { collection: { items: collection.items.map((item) => ({ ...item })), nextPlanId: collection.nextPlanId }, error };
}

export function findTodoIndex(items: PlanItem[], reference: string | number): number {
	const normalized = String(reference).trim().toLowerCase().replace(/^#/, "");
	if (!normalized) return -1;
	const byId = items.findIndex((item) => item.id.toLowerCase() === normalized);
	if (byId !== -1) return byId;
	if (/^\d+$/.test(normalized)) return items.findIndex((item) => item.step === Number(normalized));
	return -1;
}

export function addTodo(collection: TodoCollection, text: string): TodoMutationResult {
	const cleaned = cleanStepText(text);
	if (!cleaned) return unchanged(collection, "Todo text cannot be empty.");
	const item: PlanItem = {
		id: `s${collection.nextPlanId}`,
		step: collection.items.length + 1,
		text: cleaned,
		status: "pending",
		completed: false,
	};
	return {
		collection: { items: [...collection.items.map((entry) => ({ ...entry })), item], nextPlanId: collection.nextPlanId + 1 },
		item,
	};
}

function updateTodo(
	collection: TodoCollection,
	reference: string | number,
	status: PlanStatus,
	note?: string,
): TodoMutationResult {
	const index = findTodoIndex(collection.items, reference);
	if (index === -1) return unchanged(collection, `Todo not found: ${String(reference)}`);
	const blockerNote = cleanNote(note);
	if (status === "blocked" && !blockerNote) return unchanged(collection, "Blocking a todo requires a reason.");

	const items = collection.items.map((item, itemIndex) => {
		let next = { ...item };
		if (status === "in_progress" && itemIndex !== index && item.status === "in_progress") {
			next = { ...next, status: "pending", completed: false, note: undefined };
		}
		if (itemIndex === index) {
			next = {
				...next,
				status,
				completed: status === "completed",
				note: status === "blocked" ? blockerNote : undefined,
			};
		}
		return next;
	});
	return { collection: { items, nextPlanId: collection.nextPlanId }, item: items[index] };
}

export function startTodo(collection: TodoCollection, reference: string | number): TodoMutationResult {
	return updateTodo(collection, reference, "in_progress");
}

export function completeTodo(collection: TodoCollection, reference: string | number): TodoMutationResult {
	return updateTodo(collection, reference, "completed");
}

export function blockTodo(collection: TodoCollection, reference: string | number, reason: string): TodoMutationResult {
	return updateTodo(collection, reference, "blocked", reason);
}

export function unblockTodo(collection: TodoCollection, reference: string | number): TodoMutationResult {
	return updateTodo(collection, reference, "pending");
}

export function removeTodo(collection: TodoCollection, reference: string | number): TodoMutationResult {
	const index = findTodoIndex(collection.items, reference);
	if (index === -1) return unchanged(collection, `Todo not found: ${String(reference)}`);
	const item = { ...collection.items[index]! };
	const items = renumber(collection.items.filter((_entry, itemIndex) => itemIndex !== index));
	return { collection: { items, nextPlanId: collection.nextPlanId }, item };
}

export function clearTodos(collection: TodoCollection): TodoMutationResult {
	return { collection: { items: [], nextPlanId: Math.max(1, collection.nextPlanId) } };
}

export function extractDoneReferences(message: string): string[] {
	const references: string[] = [];
	for (const match of message.matchAll(/\[DONE:([a-z][a-z0-9_-]*|\d+)\]/gi)) {
		const reference = match[1]?.toLowerCase();
		if (reference) references.push(reference);
	}
	return [...new Set(references)];
}

export function markCompletedSteps(text: string, items: PlanItem[]): number {
	let updated = 0;
	for (const reference of extractDoneReferences(text)) {
		const index = findTodoIndex(items, reference);
		const item = index === -1 ? undefined : items[index];
		if (item && !item.completed) {
			item.status = "completed";
			item.completed = true;
			item.note = undefined;
			updated += 1;
		}
	}
	return updated;
}

export function plansEqual(a: PlanItem[], b: PlanItem[]): boolean {
	if (a.length !== b.length) return false;
	return a.every(
		(item, index) =>
			item.text === b[index]?.text && item.status === b[index]?.status && item.note === b[index]?.note,
	);
}

export function formatPlan(items: PlanItem[]): string {
	return items.map((item) => `${item.step}. ${item.text}`).join("\n");
}

export function formatPlanWithStatus(items: PlanItem[]): string {
	return items
		.map((item) => `${item.step}. [${item.status}] ${item.text}${item.note ? ` — ${item.note}` : ""}`)
		.join("\n");
}

export function formatPlanForModel(items: PlanItem[]): string {
	return items
		.map((item) => `${item.step}. [${item.status}] ${item.text} (id: ${item.id})${item.note ? ` — ${item.note}` : ""}`)
		.join("\n");
}
