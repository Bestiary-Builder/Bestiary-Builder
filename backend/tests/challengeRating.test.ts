import type { FeatureEntity, Statblock } from "~/shared";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { defaultStatblock } from "~/shared";
import { calculateChallengeRating, detectRuleset } from "~/shared/src/challengeRating";

const feature = (name: string, description: string, automation: FeatureEntity["automation"] = null): FeatureEntity => ({ name, description, automation });

const createCreature = (change: (creature: Statblock) => void): Statblock => {
	const creature = structuredClone(defaultStatblock);
	change(creature);
	return creature;
};

const club = feature("Club", "*Melee Weapon Attack:* +5 to hit, reach 5 ft., one target. *Hit:* 10 (2d6 + 3) bludgeoning damage.");
const damageOf = (change: (creature: Statblock) => void) => Math.round(calculateChallengeRating(createCreature(change), "2014").offensive.damagePerRound);

describe("damage per round", () => {
	it("reads Multiattack", () => {
		expect(damageOf(({ features }) => features.actions.push(feature("Multiattack", "The ogre makes three club attacks."), club))).toBe(30);
	});

	it("uses the stronger side of a versatile weapon", () => {
		expect(damageOf(({ features }) => features.actions.push(feature("Longsword", "Melee Weapon Attack: +5 to hit. Hit: 7 (1d8 + 3) slashing damage, or 8 (1d10 + 3) slashing damage if used with two hands.")))).toBe(8);
	});

	it("counts areas twice, and recharging actions once in three rounds", () => {
		const breath = feature("Fire Breath (Recharge 5-6)", "Each creature in a 30-foot cone must make a DC 13 Dexterity saving throw, taking 25 (7d6) fire damage on a failed save, or half as much damage on a successful one.");
		expect(damageOf(({ features }) => features.actions.push(club, breath))).toBe(Math.round((50 + 10 + 10) / 3));
	});

	it("doesn't count damage the creature takes itself", () => {
		expect(damageOf(({ features }) => {
			features.actions.push(club);
			features.features.push(feature("Running Water", "The new creature takes 20 acid damage if it ends its turn in running water."));
		})).toBe(10);
	});

	it("doesn't count damage that only happens after a critical hit or an escape attempt", () => {
		const gore = feature("Gore", "*Melee Attack Roll:* +10, reach 10 ft. *Hit:* 21 (4d6 + 7) Piercing damage. On a Critical Hit, if the target is Large or smaller, it becomes impaled and has the Grappled condition (escape DC 15). While Grappled, the target has the Restrained condition, and a failed attempt to escape the Grapple deals 28 (8d6) Piercing damage to the target. The rhinotitan can have two creatures impaled at a time.");
		const tentacle = feature("Tentacle", "Melee Weapon Attack: +6 to hit. Hit: 10 (2d6 + 3) bludgeoning damage, and the target is grappled (escape DC 14). Each time the target tries to escape, it takes 7 (2d6) acid damage.");
		expect(damageOf(({ features }) => features.actions.push(gore))).toBe(21);
		expect(damageOf(({ features }) => features.actions.push(tentacle))).toBe(10);
	});

	it("doesn't take a parried attack for an attack of its own", () => {
		expect(damageOf(({ features }) => {
			features.actions.push(club);
			features.reactions.push(feature("Parry", "The noble adds 2 to its AC against one melee attack that would hit it."));
		})).toBe(10);
	});

	it("falls back to the automation when the description has no damage", () => {
		const automation = {
			_v: 2 as const,
			name: "Slam",
			automation: [
				{ type: "variable" as const, name: "bonus", value: "strengthMod + 1" },
				{ type: "target" as const, target: "each" as const, effects: [{ type: "attack" as const, attackBonus: "6", hit: [{ type: "damage" as const, damage: "2d6 + {bonus} [bludgeoning]" }], miss: [] }] }
			]
		};
		expect(damageOf(({ features, abilities }) => {
			abilities.stats.str = 18;
			features.actions.push(feature("Slam", "It slams.", automation));
		})).toBe(12);
	});

	it("doesn't cast a damaging spell when another one is named", () => {
		expect(damageOf(({ features, spellcasting }) => {
			features.actions.push(club);
			features.legendary.push(feature("Commanding Presence", "The dragon uses Spellcasting to cast Command (level 2 version)."));
			spellcasting.innateSpells.spellCastingAbility = "cha";
			spellcasting.innateSpells.spellList[1].push({ spell: "Magic Missile", comment: "" });
		})).toBe(Math.round((10.5 + 10 + 10) / 3));
	});
});

describe("wordings of homebrew creatures", () => {
	const claw = feature("Claw", "*Melee Weapon Attack:* +7 to hit, reach 5 ft., one target. *Hit:* 10 (1d12 + 4) slashing damage.");
	const bite = feature("Bite", "*Melee Weapon Attack:* +7 to hit, reach 5 ft., one target. *Hit:* 20 (3d10 + 4) piercing damage.");
	const tail = feature("Tail", "*Melee Weapon Attack:* +7 to hit, reach 5 ft., one target. *Hit:* 15 (2d10 + 4) bludgeoning damage.");

	it.each([
		["it as the target", "The target must make a DC 15 Constitution saving throw. On a failed save, it takes 28 (8d6) cold damage.", 28],
		["it as the target of an attack", "+7 to hit. Hit: 7 (1d6 + 4) piercing damage. If the target is a creature, it takes 14 (4d6) poison damage.", 21],
		["damage of", "+7 to hit. Hit: 11 (2d6 + 4) points of slashing damage.", 11],
		["only dice", "+7 to hit. Hit: (2d6 + 4) slashing damage.", 11],
		["dice before the average", "+7 to hit. Hit: 2d6 + 4 (11) slashing damage.", 11],
		["an expression", "+7 to hit. Hit: {2d6 + proficiencyBonus + 2} slashing damage.", 11],
		["a critical hit", "+7 to hit. Hit: 11 slashing damage. On a critical hit, the target takes an extra 22 slashing damage.", 11],
		["a save after the damage", "The target takes 35 fire damage, or half as much on a successful DC 15 save.", 35],
		["a threshold", "+7 to hit. Hit: 11 slashing damage. If the new creature takes 20 damage, it flees.", 11],
		["a limit in the description", "Recharges (recharge 5-6). The target takes 30 fire damage.", 10],
		["uses per day", "(2 per day) The target takes 30 fire damage.", 20]
	])("reads %s", (_, description, expected) => {
		expect(damageOf(({ core, features }) => {
			core.proficiencyBonus = 2;
			features.actions.push(feature("Strike", description));
		})).toBe(expected);
	});

	it.each([
		["The beast attacks once with its bite and once with its claws.", 30],
		["The beast can attack twice.", 40],
		["2x Claw, 1x Bite", 40],
		["The beast uses Bite, Claw, and Tail.", 45],
		["The beast uses Bite, Claw, or Tail.", 20],
		["The beast makes three melee attacks, only one of which can be a bite.", 50]
	])("reads the Multiattack \"%s\"", (description, expected) => {
		expect(damageOf(({ features }) => features.actions.push(feature("Multiattack", description), claw, bite, tail))).toBe(expected);
	});

	it("uses limited legendary actions only as often as it can", () => {
		expect(damageOf(({ features }) => features.legendary.push(claw, feature("Blast (1/Day)", "The target takes 60 fire damage.")))).toBe(Math.round((60 + 8 * 10) / 3));
	});

	it("handles legendary actions that cost nothing, and very many of them", () => {
		const { offensive } = calculateChallengeRating(createCreature(({ features, misc }) => {
			misc.legActionsPerRound = 1000;
			features.legendary.push(feature("Free (Costs 0 Actions)", claw.description), ...Array.from({ length: 30 }, (_, i) => feature(`Claw ${i}`, claw.description)));
		}), "2014");
		expect(offensive.damagePerRound).toBe(200);
	});

	it("handles automation that isn't finished", () => {
		const automation = { _v: 2, name: "Slam", automation: [null, { type: "attack" }, { type: "target", target: "each" }, { type: "save" }, { type: "condition" }] };
		expect(damageOf(({ features }) => features.actions.push(feature("Slam", "It slams.", automation as unknown as FeatureEntity["automation"])))).toBe(0);
	});

	it("reads spellcasting that's written on one line", () => {
		const text = "The mage is a 9th-level spellcaster (spell save DC 15, +7 to hit with spell attacks). Cantrips (at will): fire bolt. 3rd level (3 slots): fireball. 5th level (1 slot): cone of cold.";
		expect(damageOf(({ features }) => features.features.push(feature("Spellcasting", text)))).toBe(Math.round((72 + 56 + 56) / 3));
	});
});

describe("challenge rating", () => {
	it("handles an empty creature", () => {
		expect(calculateChallengeRating(defaultStatblock, "2014").cr).toBe(0);
		expect(calculateChallengeRating(defaultStatblock, "2024").cr).toBe(0);
	});

	it("doesn't change the creature", () => {
		const creature = createCreature(({ features }) => features.actions.push(club));
		const before = structuredClone(creature);
		calculateChallengeRating(creature, "2024");
		expect(creature).toEqual(before);
	});

	it.each([
		["2014", 0.79],
		["2024", 0.88]
	] as const)("stays close to the official creatures of %s", (ruleset, minimum) => {
		const file = path.join(__dirname, `../src/staticData/${ruleset}/SRDCreatures${ruleset}.json`);
		// this data has every fractional CR stored as 1
		const creatures = (Object.values(JSON.parse(readFileSync(file, "utf8"))) as Statblock[]).filter(({ description }) => description.cr >= 2);
		const difference = (creature: Statblock) => Math.abs(calculateChallengeRating(creature, ruleset).cr - creature.description.cr);
		expect(creatures.filter(creature => difference(creature) <= 2).length / creatures.length).toBeGreaterThan(minimum);
	});

	it.each([20, 24, 27, 30])("gives CR %i to a creature with exactly the numbers of the DMG's table", (cr) => {
		const [ac, hp, attackBonus, damage] = { 20: [19, 400, 10, 140], 24: [19, 580, 12, 212], 27: [19, 715, 13, 266], 30: [19, 850, 14, 320] }[cr]!;
		expect(calculateChallengeRating(createCreature(({ defenses, features }) => {
			defenses.hp.override = hp;
			defenses.ac.ac = ac;
			features.actions.push(feature("Slam", `+${attackBonus} to hit. Hit: ${damage} bludgeoning damage.`));
		}), "2014").dmgCr).toBe(cr);
	});

	it("recognizes the ruleset by its wording", () => {
		expect(detectRuleset(defaultStatblock)).toBeNull();
		expect(detectRuleset(createCreature(({ features }) => features.actions.push(club)))).toBe("2014");
		expect(detectRuleset(createCreature(({ features }) => features.actions.push(feature("Rend", "*Melee Attack Roll:* +7, reach 10 ft. *Hit:* 11 (2d6 + 4) Slashing damage."))))).toBe("2024");
	});
});
