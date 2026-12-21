import type { Completion, CompletionContext, CompletionSource } from "@codemirror/autocomplete";
import type { Text } from "@codemirror/state";
import type { AutomationDocumentation } from "~/shared";
import { useFetch } from "@/utils/utils";
import { automationCompletions } from "./completions";

let documentation: Promise<AutomationDocumentation> | undefined;
const getDocumentation = async () => {
	documentation ??= useFetch<AutomationDocumentation>("/api/automationDocumentation").then(({ success, data }) => success ? data : {});
	return documentation;
};

const effectTypes = ["target", "attack", "save", "damage", "temphp", "ieffect2", "remove_ieffect", "roll", "text", "variable", "condition", "counter", "spell", "check"];
/** Keys whose value is a list of effects */
const effectLists = new Set(["automation", "effects", "hit", "miss", "fail", "success", "onTrue", "onFalse"]);

interface Line { number: number; indent: number; key: string | null; value: string; isItem: boolean }

/** A line's key and where it starts; for `- key: value` that is after the dash */
const readLine = (doc: Text, number: number): Line | null => {
	const text = doc.line(number).text;
	if (!text.trim())
		return null;
	let rest = text.trimStart();
	let indent = text.length - rest.length;
	const isItem = rest === "-" || rest.startsWith("- ");
	if (isItem) {
		const afterDash = rest.slice(1);
		rest = afterDash.trimStart();
		indent += 1 + afterDash.length - rest.length;
	}
	const key = rest.match(/^([\w$]+) *:(?= |$)/);
	return { number, indent, key: key?.[1] ?? null, value: (key ? rest.slice(key[0].length) : rest).trim(), isItem };
};

interface Mapping { keys: Map<string, string>; parent: Line | null }

/** The keys of the mapping whose keys start at `indent` around line `number`, and the line holding it */
const readMapping = (doc: Text, number: number, indent: number): Mapping => {
	const keys = new Map<string, string>();
	// lines above: siblings, until the line holding the mapping or the dash that starts it
	let parentIndent = indent;
	let start = 1;
	for (let n = number; n >= 1; n--) {
		const line = readLine(doc, n);
		if (!line || line.indent > indent)
			continue;
		if (line.indent < indent) {
			start = n;
			break;
		}
		if (line.key)
			keys.set(line.key, line.value);
		if (line.isItem) {
			// the dash's column: the list belongs to the first line above with less indent than that
			parentIndent = doc.line(n).text.indexOf("-");
			start = n - 1;
			break;
		}
		start = 0;
	}
	let parent: Line | null = null;
	for (let n = start; n >= 1; n--) {
		const line = readLine(doc, n);
		if (line && line.indent < parentIndent) {
			parent = line;
			break;
		}
	}
	// lines below: siblings, until a new list item or less indent
	for (let n = number + 1; n <= doc.lines; n++) {
		const line = readLine(doc, n);
		if (!line || line.indent > indent)
			continue;
		if (line.indent < indent || line.isItem)
			break;
		if (line.key)
			keys.set(line.key, line.value);
	}
	return { keys, parent };
};

/** Which documentation entry describes the mapping: its `type`, or what its parent key holds */
const mappingKind = (doc: Text, mapping: Mapping, depth = 0): string | null => {
	const type = mapping.keys.get("type")?.replace(/["']/g, "").trim();
	if (type)
		return type;
	const parent = mapping.parent;
	if (!parent?.key)
		return "noderoot";
	if (parent.key === "attacks")
		return "attackroot";
	if (parent.key === "buttons")
		return "buttonroot";
	if (parent.key === "attack")
		return "attack";
	if (parent.key === "counter")
		return "SpellSlotReference";
	if (depth < 8 && parent.key === "effects") {
		const grandparent = mappingKind(doc, readMapping(doc, parent.number, parent.indent), depth + 1);
		if (grandparent === "ieffect2")
			return "PassiveEffects";
	}
	if (effectLists.has(parent.key))
		return "effect";
	return null;
};

/** The quoted choices a key's TypeScript type allows, such as `"hp_asc" | "hp_desc"` */
const literalChoices = (ts: string | undefined, key: string) => {
	const type = ts?.match(new RegExp(`\\b${key}\\??:\\s*([^;]+);`))?.[1];
	return type ? [...type.matchAll(/"([^"]+)"/g)].map(match => match[1]) : [];
};

const keyCompletions = async (context: CompletionContext, line: Line): Promise<Completion[]> => {
	const docs = await getDocumentation();
	const mapping = readMapping(context.state.doc, line.number, line.indent);
	const kind = mappingKind(context.state.doc, mapping);
	if (kind === "effect")
		return [{ label: "type", type: "property", detail: "the effect's type", apply: "type: " }];
	const entry = kind ? docs[kind] : undefined;
	if (!entry)
		return [];
	const keys = [...(kind && effectTypes.includes(kind) ? ["type"] : []), ...Object.keys(entry.opt ?? {})];
	return keys
		.filter(key => key === line.key || !mapping.keys.has(key))
		.map(key => ({ label: key, type: "property", info: entry.opt?.[key], apply: `${key}: `, boost: entry.opt?.[key]?.startsWith("*optional*") ? 0 : 1 }));
};

const valueCompletions = async (context: CompletionContext, line: Line): Promise<Completion[]> => {
	if (line.key === "type")
		return effectTypes.map(type => ({ label: type, type: "enum" }));
	const docs = await getDocumentation();
	const kind = mappingKind(context.state.doc, readMapping(context.state.doc, line.number, line.indent));
	return literalChoices(kind ? docs[kind]?.ts : undefined, line.key!).map(choice => ({ label: choice, type: "enum" }));
};

/** Keys for the effect under the cursor, effect types, fixed choices from the docs, then variables and damage types */
export const yamlCompletions: CompletionSource = async (context) => {
	const number = context.state.doc.lineAt(context.pos).number;
	const before = context.state.sliceDoc(context.state.doc.lineAt(context.pos).from, context.pos);
	// a blank line has no key yet, so its mapping starts where the cursor is
	const line = readLine(context.state.doc, number) ?? { number, indent: before.length, key: null, value: "", isItem: false };
	// a key being typed: only a name so far, maybe after a list dash
	const keyMatch = before.match(/^\s*(?:-\s+)?([\w$]*)$/);
	if (keyMatch && line) {
		if (!keyMatch[1] && !context.explicit)
			return null;
		const options = await keyCompletions(context, { ...line, key: keyMatch[1] || null });
		return options.length ? { from: context.pos - keyMatch[1].length, options, validFor: /^[\w$]*$/ } : null;
	}
	const valueMatch = before.match(/^ *(?:- +)?([\w$]+) *:(.*)$/);
	const partial = valueMatch?.[2].replace(/^ *["']?/, "") ?? "";
	if (valueMatch && line && /^[\w ]*$/.test(partial)) {
		const options = await valueCompletions(context, { ...line, key: valueMatch[1] });
		if (options.length)
			return { from: context.pos - partial.length, options, validFor: /^[\w ]*$/ };
	}
	return automationCompletions(context);
};
