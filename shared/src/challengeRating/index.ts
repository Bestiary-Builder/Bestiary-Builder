import type { Statblock } from "../statblock";
import type { Adjustment, Defense } from "./defense";
import type { Offense } from "./offense";
import type { Benchmark, BenchmarkSource, Ruleset } from "./tables";
import { calculateDefense } from "./defense";
import { calculateOffense } from "./offense";
import { CR_VALUES, getBenchmarks, HIGHEST_CALIBRATED_CR, nearestCr } from "./tables";

export type { Adjustment, Ruleset };

export interface ChallengeRating {
	cr: number;
	/** the CR according to the table in the Dungeon Master's Guide, which only exists for 2014 */
	dmgCr: number | null;
	defensive: Defense & {
		cr: number;
		/** the CR its effective HP belongs to, before its AC is taken into account */
		hpCr: number;
		expectedAc: number;
	};
	offensive: Omit<Offense, "notes"> & {
		cr: number;
		/** the CR its damage belongs to, before its attack bonus or save DC is taken into account */
		damageCr: number;
		effectiveAttackBonus: number | null;
		/** the attack bonus that belongs to that CR, or the save DC for creatures that mostly use saves */
		expectedAccuracy: number;
		adjustments: Adjustment[];
	};
	notes: string[];
}

export interface ChallengeRatingResult extends ChallengeRating {
	ruleset: Ruleset;
	/** only for creatures that are stronger in their lair */
	inLair: ChallengeRating | null;
}

const indexFor = (benchmarks: Benchmark[], key: "maxHp" | "maxDamage", value: number) => {
	const index = benchmarks.findIndex(benchmark => Math.round(value) <= benchmark[key]);
	return index === -1 ? benchmarks.length - 1 : index;
};

/** Moves a CR one step for every two points a creature is above or below what's expected */
const shift = (index: number, difference: number) => Math.min(CR_VALUES.length - 1, Math.max(0, index + Math.trunc(difference / 2)));

const calculate = (statblock: Statblock, ruleset: Ruleset, inLair: boolean, source: BenchmarkSource, { notes, ...offense }: Offense): Omit<ChallengeRating, "dmgCr"> => {
	const benchmarks = getBenchmarks(ruleset, source);
	const damageIndex = indexFor(benchmarks, "maxDamage", offense.damagePerRound);
	const expectedAccuracy = offense.usesSaves ? benchmarks[damageIndex].saveDc : benchmarks[damageIndex].attackBonus;

	const rate = (expectedCr: number): Omit<ChallengeRating, "dmgCr"> => {
		const defense = calculateDefense(statblock, ruleset, expectedCr, offense.hasRangedDamage, inLair);
		const hpIndex = indexFor(benchmarks, "maxHp", defense.effectiveHp);
		const expectedAc = benchmarks[hpIndex].ac;
		const defensiveCr = CR_VALUES[shift(hpIndex, defense.effectiveAc - expectedAc)];

		const adjustments = defense.adjustments.filter(({ attackBonus }) => attackBonus);
		const effectiveAttackBonus = offense.attackBonus === null
			? null
			: offense.attackBonus + adjustments.reduce((sum, { attackBonus }) => sum + attackBonus!, 0);
		const accuracy = (offense.usesSaves ? offense.saveDc : effectiveAttackBonus) ?? expectedAccuracy;
		const offensiveCr = CR_VALUES[shift(damageIndex, accuracy - expectedAccuracy)];

		return {
			cr: nearestCr((defensiveCr + offensiveCr) / 2, source),
			defensive: { ...defense, cr: defensiveCr, hpCr: CR_VALUES[hpIndex], expectedAc },
			offensive: { ...offense, cr: offensiveCr, damageCr: CR_VALUES[damageIndex], effectiveAttackBonus, expectedAccuracy, adjustments },
			notes,
		};
	};

	// some adjustments depend on the CR itself, so repeat until it settles
	const results = new Map<number, Omit<ChallengeRating, "dmgCr">>();
	let result = rate(5);
	while (!results.has(result.cr)) {
		results.set(result.cr, result);
		result = rate(result.cr);
	}
	// or until it goes back and forth between CRs, where the lowest one is used
	const start = [...results.keys()].indexOf(result.cr);
	return [...results.values()].slice(start + 1).reduce((lowest, other) => other.cr < lowest.cr ? other : lowest, result);
};

/** Recognizes the ruleset a creature was written for by its wording. Null when nothing gives it away. */
export const detectRuleset = ({ features }: Statblock): Ruleset | null => {
	const text = Object.values(features).flat().map(({ description }) => description).join("\n");
	const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0;
	const difference = count(/\battack roll:|\bsaving throw\*?:|\bfailure:/gi) - count(/\bto hit\b|\bon a failed save\b|\bmust (?:make|succeed on) a DC\b/gi);
	if (difference === 0)
		return null;
	return difference > 0 ? "2024" : "2014";
};

/**
 * Estimates a creature's CR with the method in chapter 9 of the Dungeon Master's Guide (2014), compared against the official
 * creatures of the ruleset. The 2024 rules don't publish a method, so those use the same one with their own creatures.
 */
export const calculateChallengeRating = (statblock: Statblock, ruleset: Ruleset): ChallengeRatingResult => {
	const { features } = statblock;
	const isStrongerInLair = features.lair.length > 0 || [...features.features, ...features.legendary].some(({ name }) => /\bin lair\b/i.test(name));
	const calculateBoth = (inLair: boolean): ChallengeRating => {
		const offense = calculateOffense(statblock, ruleset, inLair);
		return {
			...calculate(statblock, ruleset, inLair, "srd", offense),
			dmgCr: ruleset === "2014" ? calculate(statblock, ruleset, inLair, "dmg", offense).cr : null,
		};
	};
	const result = calculateBoth(false);
	if (result.cr > HIGHEST_CALIBRATED_CR)
		result.notes.push(`There are hardly any official creatures above CR ${HIGHEST_CALIBRATED_CR}, so this estimate is less certain.`);
	if (features.mythic.length > 0)
		result.notes.push("Mythic actions aren't counted. A mythic fight counts as two encounters with this creature in a row.");
	return { ...result, ruleset, inLair: isStrongerInLair ? calculateBoth(true) : null };
};
