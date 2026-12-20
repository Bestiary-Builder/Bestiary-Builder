import type { Completion, CompletionSource } from "@codemirror/autocomplete";
import { AliasAPIClasses, AliasAPIInstances, automationContextHints, consumableContextHints } from "~/shared/src/staticData";

interface Hint { name: string; detail: string; doc?: string }

const toCompletions = (hints: Hint[]): Completion[] => hints.map(hint => ({ label: hint.name, type: "variable", detail: hint.detail, info: hint.doc }));

const variableSource = (hints: Hint[]): CompletionSource => {
	const options = toCompletions(hints);
	return (context) => {
		const word = context.matchBefore(/\w*/);
		if (!word || (word.from === word.to && !context.explicit))
			return null;
		return { from: word.from, options, validFor: /^\w*$/ };
	};
};

/** Properties after a dot, such as `caster.stats.`, from the Aliasing API classes */
const memberOptions = (path: string): Completion[] | null => {
	const [rootName, ...properties] = path.split(".");
	let className: string | undefined = AliasAPIInstances[rootName];
	for (const name of properties) {
		const property: (typeof AliasAPIClasses)[string]["properties"][number] | undefined = className ? AliasAPIClasses[className]?.properties.find(p => p.name === name) : undefined;
		className = property && AliasAPIClasses[property.type] ? property.type : undefined;
	}
	const classDef = className ? AliasAPIClasses[className] : undefined;
	if (!classDef)
		return null;
	return classDef.properties.map(property => ({ label: property.name, type: "property", detail: `${className}.${property.name}: ${property.type}`, info: property.doc }));
};

const automationVariables = variableSource(automationContextHints);

const damageTypes: Completion[] = [
	...["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"]
		.map(label => ({ label, type: "enum", detail: "damage type" })),
	...["magical", "nonmagical", "silvered", "adamantine"]
		.map(label => ({ label, type: "keyword", detail: "modifier", info: `Put it before the type, such as [${label} slashing]` })),
];

/** Damage types inside the `[ ]` of a damage annotation, such as `1d6 [fire]` */
export const damageTypeCompletions: CompletionSource = (context) => {
	const annotation = context.matchBefore(/\[[a-z ]*/i);
	if (!annotation)
		return null;
	const word = context.matchBefore(/[a-z]*/i)!;
	return { from: word.from, options: damageTypes, validFor: /^[a-z]*$/i };
};

/** Variables available in automation, Aliasing API properties after a dot, and damage types in `[ ]` */
export const automationCompletions: CompletionSource = async (context) => {
	const damageType = damageTypeCompletions(context);
	if (damageType)
		return damageType;
	const member = context.matchBefore(/[a-z_]\w*(?:\.[a-z_]\w*)*\.\w*/i);
	if (member) {
		const dot = member.text.lastIndexOf(".");
		const options = memberOptions(member.text.slice(0, dot));
		return options ? { from: member.from + dot + 1, options, validFor: /^\w*$/ } : null;
	}
	return automationVariables(context);
};

/** Variables available in a counter's minimum, maximum and reset fields */
export const consumableCompletions = variableSource(consumableContextHints);
