import type { StringStream } from "@codemirror/language";
import { StreamLanguage } from "@codemirror/language";

/** Moves past `pattern` when the stream is at it */
const eat = (stream: StringStream, pattern: RegExp) => stream.match(pattern) !== null;

const keywords = new Set(["and", "or", "not", "in", "is", "if", "else", "True", "False", "None"]);

/** Highlighting for Avrae's annotated strings and int expressions: dice, numbers, names, strings and `{ }` */
export const expression = StreamLanguage.define<null>({
	name: "avrae-expression",
	token: (stream) => {
		if (stream.eatSpace())
			return null;
		if (eat(stream, /^\d*d\d+(?:[a-z]+\d*)*/i) || eat(stream, /^\d+(?:\.\d+)?/))
			return "number";
		if (eat(stream, /^"(?:[^"\\]|\\.)*"?/) || eat(stream, /^'(?:[^'\\]|\\.)*'?/))
			return "string";
		const word = stream.match(/^[a-z_]\w*/i);
		if (word)
			return keywords.has((word as RegExpMatchArray)[0]) ? "keyword" : "variableName";
		const char = stream.next();
		if (char === "{" || char === "}")
			return "brace";
		if (char === "(" || char === ")" || char === "[" || char === "]")
			return "paren";
		return "operator";
	},
});
