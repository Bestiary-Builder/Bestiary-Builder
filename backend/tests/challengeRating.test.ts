import type { FeatureEntity, Statblock } from "~/shared";
import type { Overrides } from "~/shared/src/challengeRating";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { defaultStatblock } from "~/shared";
import { calculateChallengeRating } from "~/shared/src/challengeRating";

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

	it.each([
		"The dragon makes one bite attack and two claw attacks, or uses its Fire Breath.",
		"The dragon makes three attacks: one with its bite and two with its claws. It can use its Fire Breath instead.",
		"The dragon makes three attacks: one with its bite and two with its claws. Instead, it can use its Fire Breath.",
		"The dragon makes one bite attack and two claw attacks. It can use Fire Breath in place of all attacks.",
		"The dragon makes one bite attack and two claw attacks. If available, it can use Fire Breath instead of these attacks.",
		"The dragon makes one bite attack and two claw attacks. It can replace all three attacks with Fire Breath.",
		"The dragon makes one bite attack and two claw attacks. It can't use its Fire Breath on the same turn.",
	])("doesn't use a breath weapon together with the attacks it replaces: %s", (multiattack) => {
		const { rounds } = calculateChallengeRating(createCreature(({ features }) => features.actions.push(
			feature("Multiattack", multiattack),
			feature("Bite", "Melee Weapon Attack: +14 to hit. Hit: 19 (2d10 + 8) piercing damage."),
			feature("Claw", "Melee Weapon Attack: +14 to hit. Hit: 15 (2d6 + 8) slashing damage."),
			feature("Fire Breath (Recharge 5-6)", "Each creature in a 60-foot cone must make a DC 21 Dexterity saving throw, taking 63 (18d6) fire damage on a failed save.")
		)), "2014").offensive;
		expect(rounds.map(({ sources }) => sources.map(({ name }) => name))).toEqual([["Fire Breath"], ["Bite", "2 × Claw"], ["Bite", "2 × Claw"]]);
	});

	it("only replaces the attacks that are mentioned", () => {
		const replaceOne = (text: string) => calculateChallengeRating(createCreature(({ features }) => features.actions.push(feature("Multiattack", `The ogre makes three club attacks. ${text}`), club, feature("Kick", "Melee Weapon Attack: +5 to hit. Hit: 25 bludgeoning damage."))), "2014").offensive.rounds[0].total;
		expect(replaceOne("It can replace one attack with a kick attack.")).toBe(45);
		expect(replaceOne("It can make one kick attack instead of one of these attacks.")).toBe(45);
		expect(replaceOne("It can make one kick attack in place of two club attacks.")).toBe(35);
	});

	it("tells the attacks of legendary actions apart from the ones on its turn", () => {
		const { rounds } = calculateChallengeRating(createCreature(({ features }) => {
			features.actions.push(
				feature("Multiattack", "The dragon makes three Rend attacks."),
				feature("Rend", "*Melee Attack Roll:* +14, reach 10 ft. *Hit:* 13 (1d10 + 8) Slashing damage."),
				feature("Fire Breath (Recharge 5-6)", "*Dexterity Saving Throw:* DC 21, each creature in a 60-foot Cone. *Failure:* 59 (17d6) Fire damage. *Success:* Half damage.")
			);
			features.legendary.push(feature("Pounce", "The dragon moves up to half its Speed, and it makes one Rend attack."));
		}), "2024").offensive;
		const legendary = Array.from({ length: 3 }, () => ({ kind: "legendary", name: "Rend", damage: 13 }));
		expect(rounds[0].sources).toEqual([{ kind: "action", name: "Fire Breath", damage: 118 }, ...legendary]);
		expect(rounds[1].sources).toEqual([{ kind: "action", name: "3 × Rend", damage: 39 }, ...legendary]);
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
});

describe("overrides", () => {
	const bite = feature("Bite", "Melee Weapon Attack: +5 to hit. Hit: 6 (1d6 + 3) piercing damage.");
	const breath = feature("Fire Breath (Recharge 5-6)", "Each creature in a 30-foot cone must make a DC 13 Dexterity saving throw, taking 25 (7d6) fire damage on a failed save.");
	const creature = createCreature(({ features }) => {
		features.actions.push(feature("Multiattack", "The ogre makes one bite attack and two club attacks."), club, bite, breath);
		features.bonus.push(feature("Kick", "Melee Weapon Attack: +5 to hit. Hit: 4 (1d4 + 2) bludgeoning damage."));
		features.features.push(feature("Fire Aura", "A creature that starts its turn within 5 feet takes 5 (1d10) fire damage."), feature("Cold Aura", "A creature that starts its turn within 5 feet takes 3 (1d6) cold damage."));
	});
	const totals = (overrides: Overrides) => calculateChallengeRating(creature, "2014", overrides).offensive.rounds.map(({ total }) => Math.round(total));
	const unchanged = calculateChallengeRating(creature, "2014");

	it("lists what can be chosen, whatever is chosen already", () => {
		const { turnChoices, extras } = unchanged.offensive;
		expect(turnChoices.map(({ name, damage }) => [name, damage])).toEqual([["Fire Breath", 50], ["Bite, 2 × Club", 26], ["Club", 10], ["Bite", 6], ["Nothing", 0]]);
		expect(extras.map(({ id }) => id)).toEqual(["bonus Kick", "trait Fire Aura", "trait Cold Aura"]);
		expect(calculateChallengeRating(creature, "2014", { ignored: extras.map(({ id }) => id), actions: ["Bite"] }).offensive).toMatchObject({ turnChoices, extras });
	});

	it("uses the chosen actions, also beyond their uses", () => {
		expect(totals({})).toEqual([59, 35, 35]);
		expect(totals({ actions: ["Club", null, "Nothing"] })).toEqual([19, 59, 9]);
		expect(totals({ actions: ["Fire Breath", "Fire Breath", "Fire Breath"] })).toEqual([59, 59, 59]);
		expect(totals({ actions: ["No longer exists"] })).toEqual(totals({}));
	});

	it("leaves out ignored extras, and then uses the next strongest aura", () => {
		expect(totals({ ignored: ["bonus Kick"] })).toEqual([55, 31, 31]);
		expect(totals({ ignored: ["trait Fire Aura"] })).toEqual([57, 33, 33]);
	});

	it("lists the attacks, also the ones it couldn't read", () => {
		const { attacks } = calculateChallengeRating(createCreature(({ features }) => {
			features.actions.push(club, feature("Drain", "The target takes necrotic damage equal to half its hit points."), feature("Teleport", "The mage teleports up to 30 feet."));
		}), "2014").offensive;
		expect(attacks).toEqual([{ id: "action Club", kind: "action", name: "Club", damage: 10 }, { id: "action Drain", kind: "action", name: "Drain", damage: 0 }]);
	});

	it("corrects the damage of an attack everywhere it's used", () => {
		expect(totals({ damages: { "action Club": 20 } })).toEqual([59, 55, 55]);
		expect(totals({ damages: { "action Fire Breath": 10, "bonus Kick": 0 } })).toEqual([31, 31, 31]);
		expect(totals({ damages: { "trait Cold Aura": 8 } })).toEqual([62, 38, 38]);
		const { offensive } = calculateChallengeRating(creature, "2014", { damages: { "action Club": 20 } });
		expect(offensive.attacks).toEqual(unchanged.offensive.attacks);
		expect(offensive.attackBonus).toBe(5);
	});

	it("counts an unreadable attack once its damage is entered, without a warning", () => {
		const unreadable = createCreature(({ features }) => features.actions.push(feature("Slam", "Melee Weapon Attack: +6 to hit. Hit: 2d6 + (strength) bludgeoning damage.")));
		expect(calculateChallengeRating(unreadable, "2014").notes).toHaveLength(1);
		const { offensive, notes } = calculateChallengeRating(unreadable, "2014", { damages: { "action Slam": 11 } });
		expect(notes).toEqual([]);
		expect(offensive).toMatchObject({ damagePerRound: 11, attackBonus: 6 });
	});

	it("uses the user's own effective HP and damage", () => {
		const { defensive, offensive } = calculateChallengeRating(creature, "2014", { effectiveHp: 243, damagePerRound: 86 });
		expect(defensive).toMatchObject({ effectiveHp: 243, hpCr: 14, hp: unchanged.defensive.hp });
		expect(offensive).toMatchObject({ damagePerRound: 86, damageCr: 14, attackBonus: 5 });
		expect(calculateChallengeRating(creature, "2014", { effectiveHp: null, damagePerRound: null })).toEqual(unchanged);
		expect(calculateChallengeRating(creature, "2014", { damagePerRound: 0 }).offensive.damagePerRound).toBe(0);
	});
});
