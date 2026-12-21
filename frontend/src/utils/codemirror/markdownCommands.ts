import type { EditorView } from "@codemirror/view";
import { EditorSelection } from "@codemirror/state";

/** Wraps each selection in `marker`, or unwraps it when it already is */
export const toggleMarkdown = (view: EditorView, marker: string) => {
	const { state } = view;
	const length = marker.length;
	view.dispatch(state.changeByRange((range) => {
		const isWrapped = state.sliceDoc(range.from - length, range.from) === marker && state.sliceDoc(range.to, range.to + length) === marker;
		if (isWrapped) {
			return {
				changes: [{ from: range.from - length, to: range.from }, { from: range.to, to: range.to + length }],
				range: EditorSelection.range(range.from - length, range.to - length),
			};
		}
		return {
			changes: [{ from: range.from, insert: marker }, { from: range.to, insert: marker }],
			range: EditorSelection.range(range.from + length, range.to + length),
		};
	}), { userEvent: "input" });
	view.focus();
	return true;
};

/** Replaces the lines the selection touches with what `transform` makes of them */
const transformSelectedLines = (view: EditorView, transform: (lines: string[]) => string[]) => {
	const { state } = view;
	const { main } = state.selection;
	const first = state.doc.lineAt(main.from);
	const last = state.doc.lineAt(main.to);
	const lines = state.sliceDoc(first.from, last.to).split("\n");
	view.dispatch({ changes: { from: first.from, to: last.to, insert: transform(lines).join("\n") }, userEvent: "input" });
	view.focus();
};

export const toggleLinePrefix = (view: EditorView, prefix: string) => transformSelectedLines(view, (lines) => {
	const remove = lines.every(line => line.trim().startsWith(prefix));
	return lines.map((line) => {
		if (!remove)
			return prefix + line;
		const index = line.indexOf(prefix);
		return line.slice(0, index) + line.slice(index + prefix.length);
	});
});

export const toggleLineSuffix = (view: EditorView, suffix: string) => transformSelectedLines(view, (lines) => {
	const remove = lines.every(line => line.trimEnd().endsWith(suffix));
	return lines.map(line => remove ? line.trimEnd().slice(0, -suffix.length) : line + suffix);
});

export const toggleOrderedList = (view: EditorView) => transformSelectedLines(view, (lines) => {
	const numbered = /^\s*\d+\.\s/;
	const remove = lines.every(line => numbered.test(line));
	return lines.map((line, index) => remove ? line.replace(numbered, "") : `${index + 1}. ${line}`);
});

/** Sets the heading level, removes it when it is that level already */
export const toggleHeading = (view: EditorView, level: number) => transformSelectedLines(view, (lines) => {
	const prefix = `${"#".repeat(level)} `;
	return lines.map((line) => {
		const existing = line.match(/^#{1,4}\s+/)?.[0];
		if (!existing)
			return prefix + line;
		return existing === prefix ? line.slice(existing.length) : prefix + line.slice(existing.length);
	});
});

const sentenceEnd = /[.!?…]["'”’)\]]*$/;
/** Joins lines broken in the middle of a sentence, as text copied from a PDF is */
export const replaceNewlinesWithSpaces = (view: EditorView) => {
	const text = view.state.doc.toString()
		.replace(
			/(\S+)[^\S\r\n]*((?:\r\n|\r|\n)+)[^\S\r\n]*/g,
			(_match, word: string, breaks: string) => sentenceEnd.test(word) ? `${word}${breaks}` : `${word} `,
		)
		.trim();
	view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, userEvent: "input" });
};
