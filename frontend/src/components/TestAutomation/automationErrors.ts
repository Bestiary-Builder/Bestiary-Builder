import type { EmbedData } from "~/avrae-pyodide/src/avraeRunner";
import type { CombatAction } from "~/avrae-pyodide/src/combatTypes";
import { automationGlobalHints, editorHintsCharacter, editorHintsGlobal, exposedAutomationVariables } from "~/shared";

type Embed = Partial<EmbedData>;

const ERROR_COLOR = 0xED4245; // Discord's red

const VARIABLES = [...editorHintsGlobal, ...editorHintsCharacter, ...automationGlobalHints, ...exposedAutomationVariables].map(({ name }) => name);
const PYTHON_WORDS = ["and", "or", "not", "if", "else", "in", "is", "None", "True", "False", "int", "float", "min", "max", "abs", "floor", "ceil", "round", "len"];

const code = (text: string) => `\`${text}\``;

/** How many letters of `word` also appear in `name`, in the same order. */
const countSharedLetters = (word: string, name: string): number => {
	let previous = Array.from<number>({ length: name.length + 1 }).fill(0);
	for (const letter of word) {
		const row: number[] = [0];
		for (let i = 0; i < name.length; i++)
			row.push(letter === name[i] ? previous[i] + 1 : Math.max(previous[i + 1], row[i]));
		previous = row;
	}
	return previous[name.length];
};

/** The variable that was probably meant, for both typos (strenghtMod) and abbreviations (profBonus). */
const findSimilar = (word: string, names: string[]) => {
	const lowered = word.toLowerCase();
	const [best] = names
		.filter(name => name[0].toLowerCase() === lowered[0])
		.map(name => ({ name, score: countSharedLetters(lowered, name.toLowerCase()) / word.length }))
		.filter(({ score }) => score >= 0.8)
		.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
	return best?.name;
};

const describeUnknown = (words: string[], cvars: string[]) => words.map((word) => {
	const similar = findSimilar(word, [...cvars, ...VARIABLES]);
	return similar
		? `${code(word)} was not recognised. Did you mean ${code(similar)}?`
		: `${code(word)} was not recognised. Check the spelling and capitals, and that this creature or character has it.`;
}).join(" ");

/** The names in a calculation that are neither built in nor a cvar, without attributes such as `.hp` and text in quotes. */
const getUnknownNames = (expression: string, cvars: string[]) => {
	const names = expression.replace(/"[^"]*"|'[^']*'/g, "").match(/(?<![\w.])[a-z_]\w*/gi) ?? [];
	const known = new Set([...VARIABLES, ...PYTHON_WORDS, ...cvars]);
	return [...new Set(names)].filter(name => !known.has(name));
};

/** Why a calculation failed although it has no typos: cvars are text, so `myCvar + 1` is an error in Avrae. */
const describeCalculation = (expression: string, cvars: string[]) => {
	const unknown = getUnknownNames(expression, cvars);
	if (unknown.length)
		return describeUnknown(unknown, cvars);
	const [cvar] = cvars.filter(name => new RegExp(`(?<![\\w.])${name}(?!\\w)`).test(expression));
	return cvar
		? `Cvars are text, so write ${code(`int(${cvar})`)} to calculate with ${code(cvar)}.`
		: null;
};

/**
 * Avrae loads spells and features from D&D Beyond's licensed game data, which the test cannot load. It then reports them
 * as missing, the same way as an id that is wrong.
 */
const isLicensedContent = (message: string) =>
	/Spell \d+ not found|Invalid entity specified in text|Invalid ability specified in AbilityReference/.test(message);

const LICENSED_CONTENT_NOTE = "This is not a mistake in your automation. Spells and abilities from D&D Beyond are licensed content, which cannot be loaded here. Test this part in Discord instead.";

/** What is probably wrong, for the mistakes that Avrae does not explain itself. */
const getHint = (message: string, cvars: string[]) => {
	const [, undefinedName] = message.match(/(\w+) is not defined/) ?? [];
	if (undefinedName)
		return describeUnknown([undefinedName], cvars);

	// " is not a valid stat", from a list of saves in an effect such as `save_dis: [dex, " "]`
	const [, stat] = message.match(/^(.*) is not a valid stat$/s) ?? [];
	if (stat !== undefined) {
		const listed = stat.trim() ? `${code(stat)} is not` : "One of the entries is empty, which is not";
		return `${listed} a stat. Check the save and check lists of the effects, such as save_adv and save_dis: each entry has to be str, dex, con, int, wis, cha or all.`;
	}

	// "Error in SetVariable (`x = myCvar + 1`):\nError evaluating expression: can only concatenate str (not "int") to str"
	const [, assigned] = message.match(/^Error in SetVariable \(`\w+ = (.*)`\)/) ?? [];
	if (assigned !== undefined)
		return describeCalculation(assigned, cvars);

	// "'strenMod + profBonus' cannot be interpreted as an attack bonus."
	const [, expression] = message.match(/^["'](.*)["'] cannot be interpreted as/) ?? [];
	if (expression !== undefined) {
		return describeCalculation(expression, cvars)
			?? "This has to be a number or a calculation, such as `strengthMod + proficiencyBonus`. Dice do not work here, and neither does a variable without a value.";
	}

	// "Unexpected input on line 1, col 5: expected DECIMAL, D, ..., got {strenghtMod} [fire]"
	const [, input] = message.match(/^Unexpected input .*?, got (.*)$/s) ?? [];
	if (input === undefined)
		return null;
	const [, braces] = input.match(/^\{+([^{}]*)\}/) ?? [];
	if (braces !== undefined) {
		return describeCalculation(braces, cvars) ?? `${code(`{${braces}}`)} could not be calculated, or has no value for this creature or character.`;
	}
	if (input.startsWith("{"))
		return "A `{` is never closed with a `}`.";
	const [word] = input.match(/^[a-z_]\w+/i) ?? [];
	if (word)
		return `${code(word)} is not a number or dice. Write a variable as ${code(`{${word}}`)}, and a damage type as ${code(`[${word}]`)}.`;
	return "The dice are not complete. Avrae also leaves out `<name>`, so write variables as `{name}`.";
};

const getActionName = (action: CombatAction) => {
	if (action.type !== "attack")
		return "This button";
	return typeof action.attack === "string" ? action.attack : action.attack.name || "This automation";
};

/** For an automation that Avrae stopped, so that nothing has changed. */
export const createErrorEmbed = (action: CombatAction, message: string, cvars: string[]): Embed => {
	const footer = { text: "Nothing was changed." };
	if (isLicensedContent(message)) {
		return {
			title: `${getActionName(action)} could not be tested`,
			description: `${LICENSED_CONTENT_NOTE}\n\nAvrae's message: ${message}`,
			footer
		};
	}
	return {
		title: `${getActionName(action)} failed`,
		description: [getHint(message, cvars), `Avrae's error: ${message}`].filter(Boolean).join("\n\n"),
		footer,
		color: ERROR_COLOR
	};
};

/** A line in which Avrae reports an error or warning, such as "**Error**: x is not defined". */
const MESSAGE_LINE = /^\*\*(Error|Warning)\*\*: (.*)$/gm;

/**
 * Avrae carries on after an error inside a target and only mentions it in the embed. This makes it red and adds hints,
 * and explains the messages that come from what cannot be tested here, without making those red.
 */
export const highlightErrors = (embed: EmbedData, cvars: string[]): EmbedData => {
	let changed = false;
	let hasError = false;
	const fields = embed.fields.map(field => ({
		...field,
		value: field.value.replace(MESSAGE_LINE, (line, kind: string, message: string) => {
			if (isLicensedContent(message)) {
				changed = true;
				return `${line}\n**Note**: ${LICENSED_CONTENT_NOTE}`;
			}
			if (kind !== "Error")
				return line;
			changed = hasError = true;
			const hint = getHint(message, cvars);
			return hint ? `${line}\n**Hint**: ${hint}` : line;
		})
	}));
	if (!changed)
		return embed;
	return { ...embed, fields, color: hasError ? ERROR_COLOR : embed.color };
};

/** Avrae leaves a `{variable}` that it does not know in the text, without an error. */
export const createLeftoverEmbed = ({ title, description, fields }: EmbedData, cvars: string[]): Embed | null => {
	const text = [title, description, ...fields.flatMap(({ name, value }) => [name, value])].join("\n").replace(MESSAGE_LINE, "");
	const leftovers = [...new Set(text.match(/\{[^{}\n]+\}/g))];
	if (!leftovers.length)
		return null;
	return {
		title: "Not filled in",
		description: [
			`${leftovers.map(code).join(", ")} was left as it is.`,
			describeCalculation(leftovers.join(" "), cvars) ?? "It has no value for this creature or character."
		].join("\n\n"),
		color: ERROR_COLOR
	};
};
