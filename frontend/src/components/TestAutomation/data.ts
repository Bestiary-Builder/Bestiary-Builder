import type { InjectionKey, Ref } from "vue";
import type { AvraeCharacter } from "@/components/Characters/utils";
import type { CreatureKind } from "~/avrae-pyodide/src/combatTypes";
import type { Defenses, Stat, Statblock } from "~/shared";
import { defaultStatblock } from "~/shared";

/** What the page around the panel is about, which is then the caster in the test combat. */
export type TestCaster
	= | { type: "creature"; id: string; statblock: Statblock }
		| { type: "character"; character: AvraeCharacter };

/** Provided by creature and character pages. Without it, the fallback monster is the caster. */
export const testCasterKey: InjectionKey<Readonly<Ref<TestCaster | null>>> = Symbol("testCaster");

export interface CombatantPreset {
	/** Avrae removes monsters at 0 HP at the end of their turn; common combatants stay. */
	kind: CreatureKind;
	statblock: Statblock;
}

type Scores = [str: number, dex: number, con: number, int: number, wis: number, cha: number];

interface Extras extends Partial<Pick<Defenses, "resistances" | "immunities" | "vulnerabilities">> {
	proficiencyBonus?: number;
	saves?: Stat[];
}

const createStatblock = (name: string, race: string, ac: number, hp: number, [str, dex, con, int, wis, cha]: Scores, extras: Extras = {}) => {
	const { proficiencyBonus = 2, saves = [], ...defenses } = extras;
	const statblock = structuredClone(defaultStatblock);
	statblock.description.name = name;
	statblock.core.race = race;
	statblock.core.proficiencyBonus = proficiencyBonus;
	statblock.defenses.ac.ac = ac;
	statblock.defenses.hp.override = hp;
	statblock.abilities.stats = { str, dex, con, int, wis, cha };
	for (const save of saves)
		statblock.abilities.saves[save].isProficient = true;
	Object.assign(statblock.defenses, defenses);
	return statblock;
};

/** Weapon damage with a condition, the way Avrae reads it: "Nonmagical Nonsilvered Slashing". */
const weapons = (condition: string) => ["Bludgeoning", "Piercing", "Slashing"].map(type => `${condition} ${type}`);

/** Average at everything, with a spell save DC and spell attack bonus, so most automations work with it. */
export const createFallbackMonster = () => {
	const statblock = createStatblock("Test Monster", "Humanoid", 15, 60, [16, 14, 14, 16, 14, 14], { proficiencyBonus: 3 });
	statblock.spellcasting.casterSpells.spellCastingAbility = "int";
	return statblock;
};

/** 2014 SRD creatures with at least one of every creature type, without their features. */
const srdMonsters = [
	createStatblock("Goblin", "Humanoid (Goblinoid)", 15, 7, [8, 14, 10, 10, 8, 8]),
	createStatblock("Black Pudding", "Ooze", 7, 85, [16, 5, 16, 1, 6, 1], { immunities: ["Acid", "Cold", "Lightning", "Slashing"] }),
	createStatblock("Brown Bear", "Beast", 11, 34, [19, 10, 16, 2, 13, 7]),
	createStatblock("Couatl", "Celestial", 19, 97, [16, 20, 17, 18, 20, 18], {
		saves: ["con", "wis", "cha"],
		resistances: ["Radiant"],
		immunities: ["Psychic", ...weapons("Nonmagical")]
	}),
	createStatblock("Dryad", "Fey", 11, 22, [10, 12, 11, 14, 15, 18]),
	createStatblock("Fire Elemental", "Elemental", 13, 102, [10, 17, 16, 6, 10, 7], {
		proficiencyBonus: 3,
		resistances: weapons("Nonmagical"),
		immunities: ["Fire", "Poison"]
	}),
	createStatblock("Gibbering Mouther", "Aberration", 9, 67, [10, 8, 16, 3, 10, 6]),
	createStatblock("Imp", "Fiend (Devil)", 13, 10, [6, 17, 13, 11, 12, 14], {
		resistances: ["Cold", ...weapons("Nonmagical Nonsilvered")],
		immunities: ["Fire", "Poison"]
	}),
	createStatblock("Iron Golem", "Construct", 20, 210, [24, 9, 20, 3, 11, 1], {
		proficiencyBonus: 5,
		immunities: ["Fire", "Poison", "Psychic", ...weapons("Nonmagical Nonadamantine")]
	}),
	createStatblock("Ogre", "Giant", 11, 59, [19, 8, 16, 5, 7, 7]),
	createStatblock("Rust Monster", "Monstrosity", 14, 27, [13, 12, 13, 2, 13, 6]),
	createStatblock("Shadow", "Undead", 12, 16, [6, 14, 13, 6, 10, 8], {
		resistances: ["Acid", "Cold", "Fire", "Lightning", "Thunder", ...weapons("Nonmagical")],
		immunities: ["Necrotic", "Poison"],
		vulnerabilities: ["Radiant"]
	}),
	createStatblock("Skeleton", "Undead", 13, 13, [10, 14, 15, 6, 8, 5], { immunities: ["Poison"], vulnerabilities: ["Bludgeoning"] }),
	createStatblock("Treant", "Plant", 16, 138, [23, 8, 21, 12, 16, 12], {
		proficiencyBonus: 4,
		resistances: ["Bludgeoning", "Piercing"],
		vulnerabilities: ["Fire"]
	}),
	createStatblock("Werewolf", "Humanoid (Human Shapechanger)", 11, 58, [15, 13, 14, 10, 11, 10], { immunities: weapons("Nonmagical Nonsilvered") }),
	createStatblock("Young Red Dragon", "Dragon", 18, 178, [23, 10, 21, 14, 11, 19], {
		proficiencyBonus: 4,
		saves: ["dex", "con", "wis", "cha"],
		immunities: ["Fire"]
	})
];

/** Who the caster faces in a new combat, from weak to strong and with different defenses. */
export const defaultTargets = ["Skeleton", "Ogre", "Young Red Dragon"]
	.map(name => srdMonsters.find(({ description }) => description.name === name)!);

export const combatantPresets: CombatantPreset[] = [
	...srdMonsters.map((statblock): CombatantPreset => ({ kind: "monster", statblock })),
	{ kind: "monster", statblock: createFallbackMonster() },
	{ kind: "common", statblock: createStatblock("Training Dummy", "Construct", 10, 500, [10, 10, 10, 10, 10, 10]) }
];
