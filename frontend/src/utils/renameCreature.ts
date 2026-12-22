import type { FeatureEntity, Statblock } from "~/shared";

interface Mention {
	/** Object holding the text, e.g. a feature or an automation node */
	holder: Record<string, unknown>;
	key: string;
	/** The text before the rename */
	text: string;
	/** Whether the text is an expression, in which only quoted strings can mention the name */
	isCode: boolean;
}

/** Automation fields that contain text. All others are code, dice, or fixed options. */
const automationTextKeys = new Set(["name", "verb", "phrase", "list_display_override", "desc", "label", "text", "title", "displayName", "counter"]);

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Finds the name as a whole word, in any casing */
const getNamePattern = (name: string) => {
	const words = name.trim().split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
	return new RegExp(`(?<![\\p{L}\\p{N}_])${words.join("\\s+")}(?![\\p{L}\\p{N}_])`, "giu");
};

/** Replaces the name in text, keeping the casing of each mention */
const replaceName = (text: string, oldName: string, newName: string, isProperNoun: boolean) =>
	text.replace(getNamePattern(oldName), (match) => {
		const lowercase = match.toLowerCase();
		const newLowercase = isProperNoun ? newName : newName.toLowerCase();
		if (match === oldName)
			return newName;
		if (match === lowercase)
			return newLowercase;
		if (match === match.toUpperCase())
			return newName.toUpperCase();
		if (match === capitalize(lowercase))
			return capitalize(newLowercase);
		return newName;
	});

/** Replaces the name in the quoted strings of an expression, so that variables keep working */
const replaceInCode = (code: string, replace: (text: string) => string) =>
	code.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (literal) => {
		const quote = literal[0];
		const text = literal.slice(1, -1).replaceAll(`\\${quote}`, quote);
		const replaced = replace(text);
		return replaced === text ? literal : `${quote}${replaced.replaceAll(quote, `\\${quote}`)}${quote}`;
	});

/** Replaces the name in text that can contain links and {expressions} */
const replaceInText = (text: string, replace: (text: string) => string) =>
	text.split(/(\{\{.*?\}\}|\{.*?\}|https?:\/\/[^\s)]+)/s).map((part, index) => {
		if (index % 2 === 0)
			return replace(part);
		return part.startsWith("{") ? replaceInCode(part, replace) : part;
	}).join("");

const renameIn = ({ text, isCode }: Pick<Mention, "text" | "isCode">, oldName: string, newName: string, isProperNoun: boolean) => {
	const replace = (part: string) => replaceName(part, oldName, newName, isProperNoun);
	return isCode ? replaceInCode(text, replace) : replaceInText(text, replace);
};

/** Finds every text of the creature that mentions its current name */
const findMentions = (data: Statblock) => {
	const { name } = data.description;
	const mentions: Mention[] = [];

	const add = (holder: object, key: string, isCode = false) => {
		const record = holder as Record<string, unknown>;
		const text = record[key];
		if (typeof text !== "string")
			return;
		// a replacement that can't be part of the text shows whether anything would be replaced
		if (renameIn({ text, isCode }, name.trim(), "\0", true) !== text)
			mentions.push({ holder: record, key, text, isCode });
	};

	const addAutomation = (node: unknown) => {
		if (typeof node !== "object" || node === null)
			return;
		const type = (node as { type?: unknown }).type;
		// expressions refer to variables and rolls by name
		const isVariable = type === "variable" || type === "roll";
		for (const [key, value] of Object.entries(node)) {
			if (typeof value === "string")
				add(node, key, !automationTextKeys.has(key) || (key === "name" && isVariable));
			else
				addAutomation(value);
		}
	};

	add(data.description, "description");
	for (const key of Object.keys(data.misc.featureHeaderTexts))
		add(data.misc.featureHeaderTexts, key);
	add(data.spellcasting.innateSpells, "customDescription");
	add(data.spellcasting.casterSpells, "customDescription");
	for (const feature of (Object.values(data.features) as FeatureEntity[][]).flat()) {
		add(feature, "name");
		add(feature, "description");
		addAutomation(feature.automation);
	}
	return mentions;
};

/**
 * Starts renaming a creature. Call the returned function with each new name to update all mentions of the old one.
 * Every update starts from the original texts, so half-typed names never get lost in them.
 */
export const startRename = (data: Statblock) => {
	const oldName = data.description.name.trim();
	const mentions = oldName ? findMentions(data) : [];

	return (newName: string) => {
		const name = newName.trim();
		if (!name)
			return;
		for (const mention of mentions)
			mention.holder[mention.key] = name === oldName ? mention.text : renameIn(mention, oldName, name, data.description.isProperNoun);
	};
};
