import { HighlightStyle } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

const color = (name: string, opacity?: string) => opacity ? `rgba(var(--v-theme-${name}), ${opacity})` : `rgb(var(--v-theme-${name}))`;
const muted = color("on-surface", "var(--v-medium-emphasis-opacity)");

/** The colors of Monaco's built-in `vs-dark` and `vs` themes, which the editors used before */
const monaco = {
	dark: {
		background: "#1e1e1e",
		foreground: "#d4d4d4",
		cursor: "#aeafad",
		selection: "#264f78",
		inactiveSelection: "#3a3d41",
		selectionMatch: "#add6ff26",
		findMatch: "#515c6a",
		otherFindMatch: "#ea5c0055",
		bracketMatch: "#0064001a",
		bracketMatchBorder: "#888888",
		lineHighlightBorder: "#282828",
		lineNumber: "#858585",
		activeLineNumber: "#c6c6c6",
		widget: "#252526",
		widgetBorder: "#454545",
		widgetForeground: "#cccccc",
		selectedItem: "#04395e",
		selectedItemForeground: "#ffffff",
		matchedText: "#2aaaff",
		warning: "#cca700",
		keyword: "#569cd6",
		string: "#ce9178",
		number: "#b5cea8",
		comment: "#6a9955",
		type: "#3dc9b0",
		delimiter: "#dcdcdc",
		regexp: "#d16969",
		brackets: "#ffd700",
		invalid: "#f44747",
	},
	light: {
		background: "#fffffe",
		foreground: "#000000",
		cursor: "#000000",
		selection: "#add6ff",
		inactiveSelection: "#e5ebf1",
		selectionMatch: "#add6ff80",
		findMatch: "#a8ac94",
		otherFindMatch: "#ea5c0055",
		bracketMatch: "#0064001a",
		bracketMatchBorder: "#b9b9b9",
		lineHighlightBorder: "#eeeeee",
		lineNumber: "#237893",
		activeLineNumber: "#0b216f",
		widget: "#f3f3f3",
		widgetBorder: "#c8c8c8",
		widgetForeground: "#000000",
		selectedItem: "#0060c0",
		selectedItemForeground: "#ffffff",
		matchedText: "#0066bf",
		warning: "#bf8803",
		keyword: "#0000ff",
		string: "#a31515",
		number: "#098658",
		comment: "#008000",
		type: "#008080",
		delimiter: "#000000",
		regexp: "#811f3f",
		brackets: "#0431fa",
		invalid: "#cd3131",
	},
};

type Palette = typeof monaco.dark;

/** Scopes each selector to the dark or light editor theme */
const scoped = (mode: "dark" | "light", styles: Record<string, Record<string, string>>) => Object.fromEntries(Object.entries(styles).map(([selector, style]) => [
	selector.split(", ").map(part => part.startsWith("&") ? `&${mode}${part.slice(1)}` : `&${mode} ${part}`).join(", "),
	style,
]));

const editorColors = (c: Palette) => ({
	"&": { color: c.foreground, backgroundColor: c.background },
	".cm-content": { caretColor: c.cursor },
	".cm-cursor, .cm-dropCursor": { borderLeftColor: c.cursor },
	".cm-selectionBackground, .cm-content ::selection": { backgroundColor: c.inactiveSelection },
	"&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": { backgroundColor: c.selection },
	".cm-selectionMatch": { backgroundColor: c.selectionMatch },
	// an inset shadow rather than an outline, which on `{}` meets between the brackets and looks like a cursor
	"&.cm-focused .cm-matchingBracket": { backgroundColor: c.bracketMatch, boxShadow: `inset 0 0 0 1px ${c.bracketMatchBorder}` },
	".cm-searchMatch": { backgroundColor: c.otherFindMatch },
	".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: c.findMatch },
	".cm-activeLine": { backgroundColor: "transparent", boxShadow: `inset 0 0 0 2px ${c.lineHighlightBorder}` },
	".cm-gutters": { backgroundColor: c.background, color: c.lineNumber, border: "none" },
	".cm-activeLineGutter": { backgroundColor: "transparent", color: c.activeLineNumber },
	".cm-tooltip": { backgroundColor: c.widget, color: c.widgetForeground, border: `1px solid ${c.widgetBorder}` },
	".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: c.selectedItem, color: c.selectedItemForeground },
	".cm-completionMatchedText": { color: c.matchedText },
	".cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionMatchedText": { color: "inherit" },
	".cm-diagnostic-warning": { borderLeft: `4px solid ${c.warning}` },
	".cm-lintRange-warning": { textDecorationColor: c.warning },
});

/** Monaco's colors; layout and the parts Monaco had no match for, such as the search panel, use the Vuetify theme */
export const theme = [EditorView.theme({
	"&.cm-focused": { outline: "none" },
	".cm-scroller": { fontFamily: "inherit", lineHeight: "1.5" },
	".cm-placeholder": { color: muted },
	".cm-panels": { backgroundColor: color("surface-light"), color: color("on-surface") },
	".cm-panels.cm-panels-bottom": { borderTop: `1px solid ${color("on-surface", "0.12")}` },
	".cm-textfield": { backgroundColor: "transparent", border: `1px solid ${color("on-surface", "0.38")}`, borderRadius: "4px", color: "inherit" },
	".cm-button": { backgroundImage: "none", backgroundColor: color("surface-variant"), color: color("on-surface-variant"), border: "none", borderRadius: "4px" },
	".cm-tooltip": { zIndex: "3000", borderRadius: "3px", boxShadow: "0 0 8px 2px rgb(0 0 0 / 36%)" },
	"& .cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "inherit", maxHeight: "16em" },
	".cm-tooltip-autocomplete > ul > li": { padding: "2px 8px" },
	".cm-completionDetail": { opacity: "0.7", fontStyle: "normal", marginLeft: "1em" },
	".cm-completionInfo": { padding: "6px 10px", maxWidth: "400px", whiteSpace: "pre-line" },
	".cm-completionMatchedText": { textDecoration: "none", fontWeight: "bold" },
	".cm-lineNumbers .cm-gutterElement": { padding: "0 12px 0 8px" },
	".cm-diagnostic": { padding: "6px 10px", maxWidth: "400px" },
	".cm-diagnosticAction": { backgroundColor: color("primary"), color: color("on-primary"), borderRadius: "4px", padding: "2px 8px", marginTop: "6px" },
}), EditorView.baseTheme({
	// `&dark` and `&light` only work in a base theme
	...scoped("dark", editorColors(monaco.dark)),
	...scoped("light", editorColors(monaco.light)),
})];

/** Monaco's token colors; `themeType` applies each set only in its own editor theme */
const highlight = (c: Palette, themeType: "dark" | "light") => HighlightStyle.define([
	{ tag: [tags.keyword, tags.bool, tags.null, tags.self, tags.operatorKeyword, tags.modifier], color: c.keyword },
	{ tag: [tags.string, tags.special(tags.string), tags.attributeValue, tags.monospace], color: c.string },
	{ tag: [tags.number, tags.integer, tags.float], color: c.number },
	{ tag: [tags.comment, tags.lineComment, tags.blockComment, tags.quote, tags.meta], color: c.comment },
	{ tag: [tags.typeName, tags.className, tags.namespace, tags.definition(tags.propertyName)], color: c.type },
	{ tag: [tags.separator, tags.punctuation, tags.operator], color: c.delimiter },
	// Monaco's bracket pair colors start with this one
	{ tag: [tags.brace, tags.squareBracket, tags.paren], color: c.brackets },
	{ tag: tags.regexp, color: c.regexp },
	{ tag: tags.heading, color: c.keyword, fontWeight: "bold" },
	{ tag: tags.strong, fontWeight: "bold" },
	{ tag: tags.emphasis, fontStyle: "italic" },
	{ tag: tags.strikethrough, textDecoration: "line-through" },
	{ tag: [tags.link, tags.url], color: c.string, textDecoration: "underline" },
	{ tag: tags.invalid, color: c.invalid },
], { themeType });

export const highlightStyles = [highlight(monaco.dark, "dark"), highlight(monaco.light, "light")];

/** Monaco shows YAML's unquoted values as strings; Markdown's plain text has the same tag, so this goes on YAML only */
export const yamlHighlightStyles = [
	HighlightStyle.define([{ tag: tags.content, color: monaco.dark.string }], { themeType: "dark" }),
	HighlightStyle.define([{ tag: tags.content, color: monaco.light.string }], { themeType: "light" }),
];

/** Monaco's indentation guide colors */
export const indentGuideColors = {
	dark: "#404040",
	activeDark: "#707070",
	light: "#d3d3d3",
	activeLight: "#939393",
};
