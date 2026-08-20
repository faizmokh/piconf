import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	type Component,
	Editor,
	type EditorTheme,
	type Focusable,
	Key,
	matchesKey,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import {
	ClarificationFlow,
	type ClarificationAction,
	type ClarificationQuestion,
	type ClarificationResult,
	renderClarificationView,
	type ClarificationViewMetrics,
	type ClarificationViewStyles,
} from "./clarification-core.ts";

export {
	compactClarificationSummary,
	formatClarificationAnswers,
	normalizeClarificationQuestions,
	type ClarificationAnswer,
	type ClarificationQuestion,
	type ClarificationResult,
	type RawClarificationQuestion,
} from "./clarification-core.ts";

const TUI_METRICS: ClarificationViewMetrics = {
	width: visibleWidth,
	wrap: wrapTextWithAnsi,
	truncate: (text, width) => truncateToWidth(text, width, ""),
};

export async function showClarification(
	ctx: ExtensionContext,
	questions: ClarificationQuestion[],
): Promise<ClarificationResult> {
	if (ctx.mode !== "tui") return { status: "unavailable", answers: [] };

	return ctx.ui.custom<ClarificationResult>((tui, theme, _keybindings, done) => {
		const flow = new ClarificationFlow(questions);
		let cachedWidth: number | undefined;
		let cachedLines: string[] | undefined;

		const editorTheme: EditorTheme = {
			borderColor: (text) => theme.fg("accent", text),
			selectList: {
				selectedPrefix: (text) => theme.fg("accent", text),
				selectedText: (text) => theme.fg("accent", text),
				description: (text) => theme.fg("muted", text),
				scrollInfo: (text) => theme.fg("dim", text),
				noMatch: (text) => theme.fg("warning", text),
			},
		};
		const editor = new Editor(tui, editorTheme);

		const refresh = (): void => {
			cachedWidth = undefined;
			cachedLines = undefined;
			tui.requestRender();
		};
		const finishIfNeeded = (action: ClarificationAction): void => {
			if (action === "submit") done({ status: "submitted", answers: flow.answers() });
			else refresh();
		};

		editor.onSubmit = (value) => {
			const action = flow.submitOther(value);
			if (action !== "incomplete") editor.setText("");
			finishIfNeeded(action);
		};

		const component: Component & Focusable = {
			get focused(): boolean {
				return editor.focused;
			},
			set focused(value: boolean) {
				editor.focused = value;
			},
			render(width: number): string[] {
				if (cachedLines && cachedWidth === width) return cachedLines;
				const styles: ClarificationViewStyles = {
					header: (text) => theme.fg("accent", theme.bold(text)),
					label: (text) => theme.fg("muted", text),
					prompt: (text) => theme.fg("text", theme.bold(text)),
					focus: (text) => theme.fg("accent", text),
					selected: (text) => theme.fg("accent", text),
					text: (text) => theme.fg("text", text),
					description: (text) => theme.fg("muted", text),
					hint: (text) => theme.fg("dim", text),
					warning: (text) => theme.fg("warning", text),
				};
				const editorWidth = Math.max(1, width - 2);
				const editorLines = flow.editingOther ? editor.render(editorWidth).map((line) => `  ${line}`) : [];
				cachedLines = renderClarificationView(flow, width, styles, editorLines, TUI_METRICS);
				cachedWidth = width;
				return cachedLines;
			},
			handleInput(data: string): void {
				if (matchesKey(data, Key.escape)) {
					done({ status: "cancelled", answers: [] });
					return;
				}
				if (flow.editingOther) {
					editor.handleInput(data);
					refresh();
					return;
				}

				let action: ClarificationAction | undefined;
				if (matchesKey(data, Key.up)) flow.move(-1);
				else if (matchesKey(data, Key.down)) flow.move(1);
				else if (matchesKey(data, Key.space)) action = flow.activateFocused();
				else if (matchesKey(data, Key.enter)) action = flow.confirm();
				else return;

				if (action === "submit") done({ status: "submitted", answers: flow.answers() });
				else refresh();
			},
			invalidate(): void {
				cachedWidth = undefined;
				cachedLines = undefined;
				editor.invalidate();
			},
		};
		return component;
	});
}
