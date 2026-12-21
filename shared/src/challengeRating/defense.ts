import type { Stat, Statblock } from "../statblock";
import type { Ruleset } from "./tables";
import { hpCalc, statCalc } from "../statblock-helpers";
import { cleanText } from "./damage";

/** Something that makes a creature count as having more HP, AC or attack bonus than it has */
export interface Adjustment {
	label: string;
	hp?: number;
	ac?: number;
	attackBonus?: number;
}

export interface Defense {
	hp: number;
	effectiveHp: number;
	ac: number;
	effectiveAc: number;
	adjustments: Adjustment[];
}

/** A value for creatures up to CR 4, 5 to 10, 11 to 16, and 17 or higher */
const byTier = (cr: number, values: [number, number, number, number]) => values[cr <= 4 ? 0 : cr <= 10 ? 1 : cr <= 16 ? 2 : 3];

const PHYSICAL = ["bludgeoning", "piercing", "slashing"];
const OTHER_TYPES = ["acid", "cold", "fire", "force", "lightning", "necrotic", "poison", "psychic", "radiant", "thunder"];

/** The guidelines only count defenses against "several" damage types, the physical ones in particular */
const coversMuch = (entries: string[]) => {
	const text = entries.join(" ").toLowerCase();
	return PHYSICAL.every(type => text.includes(type)) || OTHER_TYPES.filter(type => text.includes(type)).length >= OTHER_TYPES.length / 2;
};

interface TraitRule {
	label: string;
	name: RegExp;
	/** recognizes the trait when it goes by another name */
	text?: RegExp;
	effect: (cr: number, ruleset: Ruleset) => { hpFactor?: number; hp?: number; ac?: number; attackBonus?: number };
}

// Monster Features, Dungeon Master's Guide (2014), page 280
const TRAIT_RULES: TraitRule[] = [
	{ label: "Magic Resistance", name: /^magic resistance$/i, text: /\badvantage on (?:all )?(?:saving throws|saves) against spells/i, effect: () => ({ ac: 2 }) },
	{ label: "Avoidance", name: /^avoidance$/i, effect: () => ({ ac: 1 }) },
	{ label: "Constrict", name: /^constrict$/i, effect: () => ({ ac: 1 }) },
	{ label: "Parry", name: /^parry$/i, text: /\badds \d+ to its AC against one/i, effect: () => ({ ac: 1 }) },
	{ label: "Stench", name: /^stench$/i, effect: () => ({ ac: 1 }) },
	{ label: "Web", name: /^web$/i, effect: () => ({ ac: 1 }) },
	{ label: "Superior Invisibility", name: /^superior invisibility$/i, effect: () => ({ ac: 2 }) },
	{ label: "Shadow Stealth", name: /^shadow stealth$/i, effect: () => ({ ac: 4 }) },
	{ label: "Nimble Escape", name: /^nimble escape$/i, effect: (_, ruleset) => ruleset === "2024" ? { ac: 2, attackBonus: 2 } : { ac: 4, attackBonus: 4 } },
	{ label: "Ambusher", name: /^ambusher$/i, effect: () => ({ attackBonus: 1 }) },
	{ label: "Blood Frenzy", name: /^blood frenzy$/i, text: /\badvantage on (?:melee )?attack rolls against any creature that doesn't have all its hit points/i, effect: () => ({ attackBonus: 4 }) },
	{ label: "Pack Tactics", name: /^pack tactics$/i, text: /\badvantage on an? attack rolls? against a creature if at least one of/i, effect: () => ({ attackBonus: 1 }) },
	{ label: "Damage Transfer", name: /^damage transfer$/i, effect: () => ({ hpFactor: 2 }) },
	{ label: "Possession", name: /^possession$/i, effect: () => ({ hpFactor: 2 }) },
	{ label: "Frightful Presence", name: /^(?:frightful presence|horrifying visage)$/i, effect: cr => cr <= 10 ? { hpFactor: 1.25 } : {} },
	{ label: "Relentless", name: /^relentless$/i, effect: cr => ({ hp: byTier(cr, [7, 14, 21, 28]) }) },
	{ label: "Undead Fortitude", name: /^undead fortitude$/i, effect: cr => ({ hp: byTier(cr, [7, 14, 21, 28]) }) },
];

export const calculateDefense = (statblock: Statblock, ruleset: Ruleset, expectedCr: number, hasRangedDamage: boolean, inLair: boolean): Defense => {
	const { defenses, features, core, abilities } = statblock;
	const hp = Math.max(1, hpCalc(statblock));
	const { ac } = defenses.ac;
	const adjustments: Adjustment[] = [];
	const multiplyHp = (label: string, factor: number) => {
		if (factor !== 1)
			adjustments.push({ label, hp: Math.round(hp * (factor - 1)) });
	};

	if (coversMuch(defenses.immunities))
		multiplyHp("Immunities", byTier(expectedCr, [2, 2, 1.5, 1.25]));
	else if (coversMuch([...defenses.resistances, ...defenses.immunities]))
		multiplyHp("Resistances", byTier(expectedCr, [2, 1.5, 1.25, 1]));
	if (coversMuch(defenses.vulnerabilities))
		multiplyHp("Vulnerabilities", 0.5);

	const applied = new Set<string>();
	for (const feature of [...features.features, ...features.actions, ...features.bonus, ...features.reactions]) {
		const name = cleanText(feature.name).replace(/\([^)]*\)/g, "").replace(/[.:\s]+$/, "").trim();
		const text = cleanText(feature.description);

		const resistancesPerDay = /legendary resistance/i.test(name) ? /(\d+) ?(?:\/|per|times per|times a|times each) ?day/i.exec(`${feature.name} ${text}`)?.[1] : undefined;
		if (resistancesPerDay && !applied.has("Legendary Resistance")) {
			applied.add("Legendary Resistance");
			const uses = Number(resistancesPerDay) + (inLair && /\bin lair\b/i.test(feature.name) ? 1 : 0);
			// legendary creatures have more HP in 2024, which only fits their CR when these count for half
			const hpPerUse = byTier(expectedCr, [10, 20, 30, 30]) * (ruleset === "2024" ? 0.5 : 1);
			adjustments.push({ label: `Legendary Resistance (${uses}/Day)`, hp: uses * hpPerUse });
		}

		const regeneration = text.split(/\.\s|\n/)
			.filter(sentence => /\b(?:start|end) of (?:each of )?its turns?\b/i.test(sentence))
			.map(sentence => /\bregains (\d+) (?:\([^)]*\) )?(?:hit points|hp)\b/i.exec(sentence)?.[1])
			.find(Boolean);
		if (regeneration && !applied.has("Regeneration")) {
			applied.add("Regeneration");
			adjustments.push({ label: "Regeneration", hp: Number(regeneration) * 3 });
		}

		for (const rule of TRAIT_RULES) {
			if (applied.has(rule.label) || !(rule.name.test(name) || rule.text?.test(text)))
				continue;
			applied.add(rule.label);
			const { hpFactor, ...effect } = rule.effect(expectedCr, ruleset);
			if (hpFactor)
				multiplyHp(rule.label, hpFactor);
			else if (Object.keys(effect).length > 0)
				adjustments.push({ label: rule.label, ...effect });
		}
	}

	const proficientSaves = Object.entries(abilities.saves)
		.filter(([stat, save]) => save.isProficient || (save.override ?? -Infinity) > statCalc(stat as Stat, statblock))
		.length;
	if (proficientSaves >= 3)
		adjustments.push({ label: `${proficientSaves} saving throw proficiencies`, ac: proficientSaves >= 5 ? 4 : 2 });
	if (expectedCr <= 10 && hasRangedDamage && core.speed.some(({ name, value }) => /\bfly/i.test(name) && value > 0))
		adjustments.push({ label: "Flies and attacks at range", ac: 2 });

	return {
		hp,
		effectiveHp: Math.max(1, hp + adjustments.reduce((sum, adjustment) => sum + (adjustment.hp ?? 0), 0)),
		ac,
		effectiveAc: ac + adjustments.reduce((sum, adjustment) => sum + (adjustment.ac ?? 0), 0),
		adjustments,
	};
};
