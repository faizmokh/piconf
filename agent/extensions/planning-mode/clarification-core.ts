export type SelectionMode = "single" | "multiple";

export interface ClarificationOption {
	value: string;
	label: string;
	description?: string;
}

export interface ClarificationQuestion {
	id: string;
	label: string;
	prompt: string;
	selection: SelectionMode;
	options: ClarificationOption[];
}

export interface ClarificationAnswer {
	questionId: string;
	label: string;
	selection: SelectionMode;
	values: string[];
	labels: string[];
	custom?: string;
}

export interface ClarificationResult {
	status: "submitted" | "cancelled" | "unavailable";
	answers: ClarificationAnswer[];
}

export interface RawClarificationQuestion {
	id?: unknown;
	label?: unknown;
	prompt?: unknown;
	selection?: unknown;
	options?: Array<{ value?: unknown; label?: unknown; description?: unknown }>;
}

export interface ClarificationViewStyles {
	header(text: string): string;
	label(text: string): string;
	prompt(text: string): string;
	focus(text: string): string;
	selected(text: string): string;
	text(text: string): string;
	description(text: string): string;
	hint(text: string): string;
	warning(text: string): string;
}

export interface ClarificationViewMetrics {
	width(text: string): number;
	wrap(text: string, width: number): string[];
	truncate(text: string, width: number): string;
}

const OTHER_VALUE = "__other__";

const PLAIN_STYLES: ClarificationViewStyles = {
	header: (text) => text,
	label: (text) => text,
	prompt: (text) => text,
	focus: (text) => text,
	selected: (text) => text,
	text: (text) => text,
	description: (text) => text,
	hint: (text) => text,
	warning: (text) => text,
};

function hardWrap(text: string, width: number): string[] {
	const characters = Array.from(text);
	const lines: string[] = [];
	for (let index = 0; index < characters.length; index += width) {
		lines.push(characters.slice(index, index + width).join(""));
	}
	return lines.length > 0 ? lines : [""];
}

function plainWrap(text: string, width: number): string[] {
	const safeWidth = Math.max(1, width);
	const words = text.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return [""];
	const lines: string[] = [];
	let current = "";
	for (const word of words) {
		if (Array.from(word).length > safeWidth) {
			if (current) lines.push(current);
			const chunks = hardWrap(word, safeWidth);
			lines.push(...chunks.slice(0, -1));
			current = chunks.at(-1) ?? "";
			continue;
		}
		const candidate = current ? `${current} ${word}` : word;
		if (Array.from(candidate).length <= safeWidth) current = candidate;
		else {
			if (current) lines.push(current);
			current = word;
		}
	}
	if (current) lines.push(current);
	return lines;
}

const PLAIN_METRICS: ClarificationViewMetrics = {
	width: (text) => Array.from(text).length,
	wrap: plainWrap,
	truncate: (text, width) => Array.from(text).slice(0, Math.max(0, width)).join(""),
};

function clean(value: unknown): string {
	return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

export function normalizeClarificationQuestions(rawQuestions: RawClarificationQuestion[]): {
	questions: ClarificationQuestion[];
	error?: string;
} {
	if (rawQuestions.length === 0) return { questions: [], error: "At least one question is required." };

	const questions: ClarificationQuestion[] = [];
	const usedIds = new Set<string>();
	for (let questionIndex = 0; questionIndex < rawQuestions.length; questionIndex++) {
		const raw = rawQuestions[questionIndex]!;
		const id = clean(raw.id);
		const prompt = clean(raw.prompt);
		const label = clean(raw.label) || `Question ${questionIndex + 1}`;
		if (!id) return { questions: [], error: `Question ${questionIndex + 1} requires an id.` };
		if (usedIds.has(id)) return { questions: [], error: `Question id must be unique: ${id}` };
		if (!prompt) return { questions: [], error: `Question ${id} requires prompt text.` };

		const selection: SelectionMode = raw.selection === "multiple" ? "multiple" : "single";
		const options: ClarificationOption[] = [];
		const usedValues = new Set<string>();
		for (const rawOption of raw.options ?? []) {
			const value = clean(rawOption.value);
			const optionLabel = clean(rawOption.label);
			if (!value || !optionLabel) continue;
			if (value === OTHER_VALUE) return { questions: [], error: `${OTHER_VALUE} is reserved for the Other option.` };
			if (usedValues.has(value)) return { questions: [], error: `Option values must be unique in ${id}: ${value}` };
			usedValues.add(value);
			options.push({ value, label: optionLabel, description: clean(rawOption.description) || undefined });
		}
		if (options.length === 0) return { questions: [], error: `Question ${id} requires at least one valid option.` };

		usedIds.add(id);
		questions.push({ id, label, prompt, selection, options });
	}
	return { questions };
}

export type ClarificationAction = "changed" | "edit_other" | "next" | "submit" | "incomplete";

export class ClarificationFlow {
	readonly questions: ClarificationQuestion[];
	questionIndex = 0;
	optionIndex = 0;
	editingOther = false;
	warning?: string;

	private readonly selected = new Map<string, Set<string>>();
	private readonly custom = new Map<string, string>();
	private readonly confirmedAnswers: ClarificationAnswer[] = [];

	constructor(questions: ClarificationQuestion[]) {
		this.questions = questions;
		for (const question of questions) this.selected.set(question.id, new Set());
	}

	get currentQuestion(): ClarificationQuestion {
		return this.questions[this.questionIndex]!;
	}

	get optionCount(): number {
		return this.currentQuestion.options.length + 1;
	}

	get focusedIsOther(): boolean {
		return this.optionIndex === this.currentQuestion.options.length;
	}

	move(delta: number): void {
		this.optionIndex = Math.max(0, Math.min(this.optionCount - 1, this.optionIndex + delta));
		this.warning = undefined;
	}

	isSelected(value: string): boolean {
		return this.selected.get(this.currentQuestion.id)?.has(value) ?? false;
	}

	get customAnswer(): string | undefined {
		return this.custom.get(this.currentQuestion.id);
	}

	activateFocused(): ClarificationAction {
		this.warning = undefined;
		if (this.focusedIsOther) {
			this.editingOther = true;
			return "edit_other";
		}

		const option = this.currentQuestion.options[this.optionIndex]!;
		const selections = this.selected.get(this.currentQuestion.id)!;
		if (this.currentQuestion.selection === "single") {
			selections.clear();
			this.custom.delete(this.currentQuestion.id);
			selections.add(option.value);
		} else if (selections.has(option.value)) {
			selections.delete(option.value);
		} else {
			selections.add(option.value);
		}
		return "changed";
	}

	confirm(): ClarificationAction {
		this.warning = undefined;
		if (this.focusedIsOther && !this.customAnswer) {
			this.editingOther = true;
			return "edit_other";
		}

		if (this.currentQuestion.selection === "single" && !this.focusedIsOther) this.activateFocused();

		const selections = this.selected.get(this.currentQuestion.id)!;
		if (selections.size === 0) {
			this.warning = "Choose at least one option.";
			return "incomplete";
		}
		return this.advance();
	}

	submitOther(value: string): ClarificationAction {
		const custom = clean(value);
		if (!custom) {
			this.warning = "Other response cannot be empty.";
			return "incomplete";
		}

		const question = this.currentQuestion;
		const selections = this.selected.get(question.id)!;
		if (question.selection === "single") selections.clear();
		selections.add(OTHER_VALUE);
		this.custom.set(question.id, custom);
		this.editingOther = false;
		this.warning = undefined;
		return question.selection === "single" ? this.advance() : "changed";
	}

	answers(): ClarificationAnswer[] {
		return this.confirmedAnswers.map((answer) => ({ ...answer, values: [...answer.values], labels: [...answer.labels] }));
	}

	private advance(): ClarificationAction {
		this.confirmedAnswers.push(this.buildCurrentAnswer());
		if (this.questionIndex === this.questions.length - 1) return "submit";
		this.questionIndex += 1;
		this.optionIndex = 0;
		this.editingOther = false;
		return "next";
	}

	private buildCurrentAnswer(): ClarificationAnswer {
		const question = this.currentQuestion;
		const selections = this.selected.get(question.id)!;
		const values: string[] = [];
		const labels: string[] = [];
		for (const option of question.options) {
			if (!selections.has(option.value)) continue;
			values.push(option.value);
			labels.push(option.label);
		}
		const custom = selections.has(OTHER_VALUE) ? this.custom.get(question.id) : undefined;
		if (custom) {
			values.push(custom);
			labels.push(custom);
		}
		return { questionId: question.id, label: question.label, selection: question.selection, values, labels, custom };
	}
}

function addWrappedWithPrefix(
	lines: string[],
	prefix: string,
	text: string,
	width: number,
	metrics: ClarificationViewMetrics,
): void {
	const prefixWidth = metrics.width(prefix);
	if (prefixWidth >= width) {
		lines.push(...metrics.wrap(prefix + text, width));
		return;
	}
	const wrapped = metrics.wrap(text, Math.max(1, width - prefixWidth));
	const continuation = " ".repeat(prefixWidth);
	for (let index = 0; index < wrapped.length; index++) {
		lines.push(`${index === 0 ? prefix : continuation}${wrapped[index] ?? ""}`);
	}
}

export function renderClarificationView(
	flow: ClarificationFlow,
	width: number,
	styles: ClarificationViewStyles = PLAIN_STYLES,
	editorLines: string[] = [],
	metrics: ClarificationViewMetrics = PLAIN_METRICS,
): string[] {
	if (width <= 0) return [];
	const safeWidth = Math.max(1, width);
	const question = flow.currentQuestion;
	const lines: string[] = [];
	const progress = flow.questions.length > 1 ? ` ${flow.questionIndex + 1}/${flow.questions.length}` : "";
	const header = `${styles.header("Clarify")}${styles.label(`${progress} · ${question.label}`)}`;
	lines.push(metrics.truncate(header, safeWidth));
	lines.push("");
	addWrappedWithPrefix(lines, "", styles.prompt(question.prompt), safeWidth, metrics);
	lines.push("");

	const renderOption = (label: string, description: string | undefined, selected: boolean, focused: boolean): void => {
		const marker = question.selection === "single" ? (selected ? "●" : "○") : selected ? "■" : "□";
		const focus = focused ? styles.focus("›") : " ";
		const styledMarker = selected ? styles.selected(marker) : styles.description(marker);
		const prefix = `${focus} ${styledMarker} `;
		const styledLabel = focused ? styles.focus(label) : selected ? styles.selected(label) : styles.text(label);
		addWrappedWithPrefix(lines, prefix, styledLabel, safeWidth, metrics);
		if (description) addWrappedWithPrefix(lines, "    ", styles.description(description), safeWidth, metrics);
	};

	for (let index = 0; index < question.options.length; index++) {
		const option = question.options[index]!;
		renderOption(option.label, option.description, flow.isSelected(option.value), flow.optionIndex === index);
	}
	const otherLabel = flow.customAnswer ? `Other: ${flow.customAnswer}` : "Other…";
	renderOption(otherLabel, undefined, flow.isSelected(OTHER_VALUE), flow.focusedIsOther);

	if (flow.editingOther) {
		lines.push("");
		lines.push(styles.description("Other response"));
		for (const editorLine of editorLines) lines.push(metrics.truncate(editorLine, safeWidth));
	}
	if (flow.warning) {
		lines.push("");
		addWrappedWithPrefix(lines, "", styles.warning(flow.warning), safeWidth, metrics);
	}
	lines.push("");
	const hint = flow.editingOther
		? "Enter save · Esc return to editor"
		: "↑↓ move · Space select · Enter confirm · Esc return";
	addWrappedWithPrefix(lines, "", styles.hint(hint), safeWidth, metrics);
	return lines;
}

export function formatClarificationAnswers(answers: ClarificationAnswer[]): string {
	return answers.map((answer) => `${answer.label}: ${answer.labels.join(", ")}`).join("\n");
}

export function compactClarificationSummary(answers: ClarificationAnswer[]): string {
	return answers.map((answer) => `${answer.label}: ${answer.labels.join(", ")}`).join(" · ");
}
