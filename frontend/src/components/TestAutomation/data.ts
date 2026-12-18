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

interface StatblockOptions extends Partial<Pick<Defenses, "resistances" | "immunities" | "vulnerabilities">> {
	name: string;
	/** The creature type, such as "Fiend (Devil)". */
	race: string;
	ac: number;
	hp: number;
	scores: [str: number, dex: number, con: number, int: number, wis: number, cha: number];
	proficiencyBonus?: number;
	/** The saves it is proficient in. */
	saves?: Stat[];
}

const createStatblock = ({ name, race, ac, hp, scores, proficiencyBonus = 2, saves = [], ...defenses }: StatblockOptions) => {
	const [str, dex, con, int, wis, cha] = scores;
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
	const statblock = createStatblock({
		name: "Test Monster",
		race: "Humanoid",
		ac: 15,
		hp: 60,
		scores: [16, 14, 14, 16, 14, 14],
		proficiencyBonus: 3
	});
	statblock.spellcasting.casterSpells.spellCastingAbility = "int";
	return statblock;
};

/** 2014 SRD creatures with at least one of every creature type, without their features. */
const srdMonsters = [
	createStatblock({ name: "Goblin", race: "Humanoid (Goblinoid)", ac: 15, hp: 7, scores: [8, 14, 10, 10, 8, 8] }),
	createStatblock({
		name: "Black Pudding",
		race: "Ooze",
		ac: 7,
		hp: 85,
		scores: [16, 5, 16, 1, 6, 1],
		immunities: ["Acid", "Cold", "Lightning", "Slashing"]
	}),
	createStatblock({ name: "Brown Bear", race: "Beast", ac: 11, hp: 34, scores: [19, 10, 16, 2, 13, 7] }),
	createStatblock({
		name: "Couatl",
		race: "Celestial",
		ac: 19,
		hp: 97,
		scores: [16, 20, 17, 18, 20, 18],
		saves: ["con", "wis", "cha"],
		resistances: ["Radiant"],
		immunities: ["Psychic", ...weapons("Nonmagical")]
	}),
	createStatblock({ name: "Dryad", race: "Fey", ac: 11, hp: 22, scores: [10, 12, 11, 14, 15, 18] }),
	createStatblock({
		name: "Fire Elemental",
		race: "Elemental",
		ac: 13,
		hp: 102,
		scores: [10, 17, 16, 6, 10, 7],
		proficiencyBonus: 3,
		resistances: weapons("Nonmagical"),
		immunities: ["Fire", "Poison"]
	}),
	createStatblock({ name: "Gibbering Mouther", race: "Aberration", ac: 9, hp: 67, scores: [10, 8, 16, 3, 10, 6] }),
	createStatblock({
		name: "Imp",
		race: "Fiend (Devil)",
		ac: 13,
		hp: 10,
		scores: [6, 17, 13, 11, 12, 14],
		resistances: ["Cold", ...weapons("Nonmagical Nonsilvered")],
		immunities: ["Fire", "Poison"]
	}),
	createStatblock({
		name: "Iron Golem",
		race: "Construct",
		ac: 20,
		hp: 210,
		scores: [24, 9, 20, 3, 11, 1],
		proficiencyBonus: 5,
		immunities: ["Fire", "Poison", "Psychic", ...weapons("Nonmagical Nonadamantine")]
	}),
	createStatblock({ name: "Ogre", race: "Giant", ac: 11, hp: 59, scores: [19, 8, 16, 5, 7, 7] }),
	createStatblock({ name: "Rust Monster", race: "Monstrosity", ac: 14, hp: 27, scores: [13, 12, 13, 2, 13, 6] }),
	createStatblock({
		name: "Shadow",
		race: "Undead",
		ac: 12,
		hp: 16,
		scores: [6, 14, 13, 6, 10, 8],
		resistances: ["Acid", "Cold", "Fire", "Lightning", "Thunder", ...weapons("Nonmagical")],
		immunities: ["Necrotic", "Poison"],
		vulnerabilities: ["Radiant"]
	}),
	createStatblock({
		name: "Skeleton",
		race: "Undead",
		ac: 13,
		hp: 13,
		scores: [10, 14, 15, 6, 8, 5],
		immunities: ["Poison"],
		vulnerabilities: ["Bludgeoning"]
	}),
	createStatblock({
		name: "Treant",
		race: "Plant",
		ac: 16,
		hp: 138,
		scores: [23, 8, 21, 12, 16, 12],
		proficiencyBonus: 4,
		resistances: ["Bludgeoning", "Piercing"],
		vulnerabilities: ["Fire"]
	}),
	createStatblock({
		name: "Werewolf",
		race: "Humanoid (Human Shapechanger)",
		ac: 11,
		hp: 58,
		scores: [15, 13, 14, 10, 11, 10],
		immunities: weapons("Nonmagical Nonsilvered")
	}),
	createStatblock({
		name: "Young Red Dragon",
		race: "Dragon",
		ac: 18,
		hp: 178,
		scores: [23, 10, 21, 14, 11, 19],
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
	{ kind: "common", statblock: createStatblock({ name: "Training Dummy", race: "Construct", ac: 10, hp: 500, scores: [10, 10, 10, 10, 10, 10] }) }
];
