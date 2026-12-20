import type { CompletionSource } from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import { acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap, selectNextOccurrence } from "@codemirror/search";
import { EditorState, Prec } from "@codemirror/state";
import { drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, placeholder as placeholderText, rectangularSelection } from "@codemirror/view";
import { indentationMarkers } from "@replit/codemirror-indentation-markers";
import { expression } from "./expression";
import { highlightStyles, indentGuideColors, theme, yamlHighlightStyles } from "./theme";

/** expression: Avrae's annotated strings and int expressions, as in the visual editor's one-line fields */
export type CodeLanguage = "expression" | "yaml" | "markdown" | "typescript";

/** The bigger language packages load when an editor first needs them */
export const loadLanguage = async (language: CodeLanguage): Promise<Extension> => {
	switch (language) {
		case "yaml":
			return [(await import("@codemirror/lang-yaml")).yaml(), yamlHighlightStyles.map(style => syntaxHighlighting(style))];
		case "markdown":
			return (await import("@codemirror/lang-markdown")).markdown();
		case "typescript":
			return (await import("@codemirror/lang-javascript")).javascript({ typescript: true });
		case "expression":
			return expression;
	}
};

/** Line numbers and a guide for each indentation level, for longer code such as YAML */
export const codeGutter: Extension[] = [
	lineNumbers(),
	highlightActiveLine(),
	highlightActiveLineGutter(),
	indentationMarkers({
		thickness: 1,
		colors: indentGuideColors,
	}),
];

/** Turns new lines into spaces, so pasted text stays on one line */
const oneLine = EditorState.transactionFilter.of((tr) => {
	if (!tr.docChanged || tr.newDoc.lines === 1)
		return tr;
	const changes: { from: number; to: number; insert: string }[] = [];
	tr.changes.iterChanges((from, to, _fromB, _toB, inserted) => changes.push({ from, to, insert: inserted.toString().replace(/\n/g, " ") }));
	// replacing each new line with one space keeps every position, so the selection still fits
	return { changes, selection: tr.selection, effects: tr.effects, scrollIntoView: tr.scrollIntoView };
});

interface Options {
	singleLine: boolean;
	language: CodeLanguage;
	completions?: CompletionSource | null;
	placeholder?: string;
}

export const createExtensions = ({ singleLine, language, completions, placeholder }: Options): Extension => {
	const isCode = language !== "markdown";
	return [
		theme,
		highlightStyles.map(style => syntaxHighlighting(style)),
		history(),
		drawSelection(),
		dropCursor(),
		highlightSpecialChars(),
		EditorState.allowMultipleSelections.of(true),
		rectangularSelection(),
		isCode ? [closeBrackets(), bracketMatching()] : [],
		completions
			? [
					autocompletion({ override: [completions], icons: true }),
					// Tab picks the highlighted suggestion; with no list open it indents or moves focus as usual
					Prec.highest(keymap.of([{ key: "Tab", run: acceptCompletion }])),
				]
			: [],
		placeholder ? placeholderText(placeholder) : [],
		singleLine
			? [
					oneLine,
					// one-line fields sit inside a Vuetify field, which draws the background
					EditorView.theme({ "&, & .cm-gutters": { backgroundColor: "transparent !important" } }),
					keymap.of([
						{ key: "Enter", run: () => true },
						{ key: "Mod-d", run: selectNextOccurrence, preventDefault: true },
						...closeBracketsKeymap,
						...historyKeymap,
						...defaultKeymap,
					]),
				]
			: [
					EditorView.lineWrapping,
					indentOnInput(),
					search(),
					highlightSelectionMatches(),
					keymap.of([
						...closeBracketsKeymap,
						...searchKeymap,
						...historyKeymap,
						...defaultKeymap,
						indentWithTab,
					]),
				],
	];
};
