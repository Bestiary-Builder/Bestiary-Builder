import type { Diagnostic } from "@codemirror/lint";
import { linter } from "@codemirror/lint";
import { AliasAPIInstances, automationContextHints, consumableContextHints } from "~/shared/src/staticData";

const variables = new Set([...automationContextHints, ...consumableContextHints].map(hint => hint.name).concat(Object.keys(AliasAPIInstances)));

/** A name, then any `.property` and one `( )` call after it, such as `caster.levels.get("Wizard")` */
const reference = /[a-z_]\w*(?:\.[a-z_]\w*)*(?:\([^()]*\))?/gi;

/**
 * Prose such as "the caster regains" uses some variable names as plain words,
 * so a name only counts as code when it looks like code
 */
const looksLikeCode = (text: string, name: string, before: string, after: string) =>
	/[A-Z_]/.test(name.slice(1))
	|| text.includes(".")
	|| text.includes("(")
	|| /[+\-*/%]\s*$/.test(before)
	|| /^\s*[+\-*/%]/.test(after);

/** Finds variables outside `{ }` in an annotated string, where Avrae shows the name instead of its value */
export const findBareVariables = (doc: string) => {
	const found: { from: number; to: number; text: string }[] = [];
	let braces = 0;
	let brackets = 0;
	let index = 0;
	while (index < doc.length) {
		const char = doc[index];
		if (char === "{") {
			braces++;
		}
		else if (char === "}") {
			braces = Math.max(0, braces - 1);
		}
		else if (char === "[") {
			brackets++;
		}
		else if (char === "]") {
			brackets = Math.max(0, brackets - 1);
		}
		else if (braces === 0 && brackets === 0 && /[a-z_]/i.test(char) && !/\w/.test(doc[index - 1] ?? "")) {
			reference.lastIndex = index;
			const text = reference.exec(doc)![0];
			const name = text.match(/^\w+/)![0];
			if (variables.has(name) && looksLikeCode(text, name, doc.slice(0, index), doc.slice(index + text.length)))
				found.push({ from: index, to: index + text.length, text });
			index += text.length;
			continue;
		}
		index++;
	}
	return found;
};

/** Warns about variables and code outside `{ }`, with a fix that wraps them */
export const annotatedStringLint = linter(view => findBareVariables(view.state.doc.toString()).map((match): Diagnostic => ({
	from: match.from,
	to: match.to,
	severity: "warning",
	message: `In this field, code only runs inside { }. Without them, Avrae will error or show the text "${match.text}" instead of its value.`,
	actions: [{
		name: `Wrap in { }`,
		apply: (view, from, to) => view.dispatch({ changes: [{ from, insert: "{" }, { from: to, insert: "}" }] }),
	}],
})), { delay: 300 });
