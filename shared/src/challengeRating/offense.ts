import type { FeatureEntity, Statblock } from "../statblock";
import type { Damage } from "./damage";
import type { Option, PlanContext, Pools, Step, Used } from "./plan";
import type { Ruleset } from "./tables";
import { hpCalc, statCalc, statFullName } from "../statblock-helpers";
import { cleanText, damageFromAutomation, damageFromText, fillExpressions, isArea, noDamage, readAttackBonus, readSaveDc, totalDamage } from "./damage";
import { bestOption, bestPlan, NUMBER, planDamage, readPlans, spend, toNumber, usePlan } from "./plan";
import { isSpellcasting, readSpellcasting } from "./spellcasting";

export interface DamageSource {
	name: string;
	damage: number;
}

export interface Offense {
	/** average over three rounds */
	damagePerRound: number;
	rounds: { total: number; sources: DamageSource[] }[];
	attackBonus: number | null;
	saveDc: number | null;
	/** whether most of the damage comes from saving throws */
	usesSaves: boolean;
	hasRangedDamage: boolean;
	notes: string[];
}

const ROUNDS = 3;
const MAX_LEGENDARY_ACTIONS = 20;
const once = (options: Option[]): Step[] => [{ options, count: 1 }];
const baseName = (name: string) => cleanText(name).replace(/\([^)]*\)/g, "").replace(/[.:\s]+$/, "").trim();
const isMultiattack = ({ name }: FeatureEntity) => /^multi-?attack/i.test(name.trim());
const withoutSpecials = (list: FeatureEntity[]) => list.filter(feature => !isMultiattack(feature) && !isSpellcasting(feature));

/** How often a limited feature can be used in a fight of three rounds */
const readUses = ({ name, description }: FeatureEntity): number | undefined => {
	const perDay = new RegExp(`\\b(${NUMBER}) ?(?:/|times per|times a|per|a) ?(?:day|short|long|rest)\\b`, "i").exec(`${name} ${cleanText(description)}`);
	if (perDay)
		return toNumber(perDay[1]);
	// the published guidelines count a recharging feature once in three rounds
	return /recharge/i.test(name) || /\(recharge/i.test(description) ? 1 : undefined;
};

/** "It shoots three of the following rays": the average ray when they're random, else the strongest */
const damageFromList = (text: string, creatureName: string): Damage | null => {
	const intro = new RegExp(`\\b(?:(${NUMBER}) (?:of the following|(?:\\w+ ){0,2}rays?\\b)|(?:of )?the following\\b|one of (?:its|these|two|three|four)\\b|breath weapons\\b|random )`, "i").exec(text);
	// "Fire Breath. Each creature must make a DC 18...", with every breath on its own line
	const titled = text.split("\n").filter(line => /^ ?[A-Z][\w' -]{2,30}\. /.test(line) && readSaveDc(line) !== null);
	if (!intro && titled.length < 2)
		return null;
	const items = intro
		? text.slice(intro.index).split(/\n+|(?=\b\d{1,2}(?:-\d+)?[.:] ?[A-Z])/).slice(1).filter(item => item.trim())
		: titled;
	const damages = items.map(item => damageFromText(item, creatureName));
	if (damages.filter(damage => totalDamage(damage) > 0).length < 2)
		return null;
	const strongest = damages.reduce((best, damage) => totalDamage(damage) > totalDamage(best) ? damage : best);
	const average = damages.reduce((sum, damage) => sum + totalDamage(damage), 0) / damages.length;
	const isRandom = /\brandom|\brolls? \d*d\d+|\brolling\b/i.test(text);
	const factor = (intro?.[1] ? toNumber(intro[1]) : 1) * (isRandom ? average / totalDamage(strongest) : 1);
	return { ...strongest, attack: strongest.attack * factor, save: strongest.save * factor, auto: strongest.auto * factor };
};

/** Damage a creature deals without using an action, split by when it happens */
const readTraits = (statblock: Statblock) => {
	const { features, description } = statblock;
	const counted = new Set([...features.actions, ...features.bonus, ...features.reactions, ...features.legendary].map(({ name }) => baseName(name).toLowerCase()));
	const everyRound: Option[] = [];
	const firstRound: Option[] = [];
	const auras: Option[] = [];
	for (const feature of features.features) {
		const name = baseName(feature.name);
		const text = cleanText(feature.description);
		// imported creatures repeat their attacks here
		if (counted.has(name.toLowerCase()) || isSpellcasting(feature) || readAttackBonus(text) !== null)
			continue;
		if (/^(?:aggressive|rampage)$/i.test(name)) {
			everyRound.push({ name, damage: { ...noDamage(), auto: 2 } });
			continue;
		}
		if (/^damage transfer$/i.test(name)) {
			everyRound.push({ name, damage: { ...noDamage(), auto: Math.round(hpCalc(statblock) / 3) } });
			continue;
		}
		const option = { name, damage: damageFromText(text, description.name) };
		if (totalDamage(option.damage) === 0)
			continue;
		if (/^wounded fury$/i.test(name) || /\bdies\b|\bdrops to 0\b|\bexplodes\b|\bis destroyed\b/i.test(text))
			firstRound.push(option);
		else if (/\bonce per turn\b/i.test(text))
			everyRound.push(option);
		else if (/\bmoves? (?:at least )?\d+|\bsurpris|\bfirst (?:round|turn)\b/i.test(text))
			firstRound.push(option);
		else if (/\b(?:starts?|ends?) (?:its|their|a) turn|\b(?:start|end) of each of|\btouches\b|\bmelee attack\b/i.test(text))
			auras.push(option);
	}
	const strongestAura = bestOption(auras, new Map());
	if (strongestAura)
		everyRound.push(strongestAura);
	return { everyRound, firstRound };
};

export const calculateOffense = (original: Statblock, ruleset: Ruleset, inLair: boolean): Offense => {
	const { core, abilities, description, misc } = original;
	const notes = new Set<string>();
	let pools: Pools = new Map();
	const spellcasting = readSpellcasting(original, ruleset, pools);
	let hasRangedDamage = spellcasting.options.length > 0;

	const variables: Record<string, number> = { proficiencyBonus: core.proficiencyBonus, dc: spellcasting.saveDc, caster_level: spellcasting.casterLevel };
	for (const stat of ["str", "dex", "con", "int", "wis", "cha"] as const) {
		const fullName = statFullName[stat].toLowerCase();
		variables[`${fullName}Mod`] = statCalc(stat, original);
		variables[fullName] = abilities.stats[stat];
	}

	const fill = (list: FeatureEntity[]) => list.map(feature => ({ ...feature, description: fillExpressions(feature.description, variables) }));
	const features = { ...original.features };
	for (const type of Object.keys(features) as (keyof Statblock["features"])[])
		features[type] = fill(features[type]);

	const readDamage = (feature: FeatureEntity): Damage => {
		const text = cleanText(feature.description);
		const fromText = damageFromList(text, description.name) ?? damageFromText(text, description.name);
		const fromAutomation = damageFromAutomation(feature.automation, {
			variables,
			attackBonus: spellcasting.attackBonus,
			saveDc: spellcasting.saveDc,
			isArea: isArea(text),
		});
		const [textTotal, automationTotal] = [totalDamage(fromText), totalDamage(fromAutomation)];
		if (textTotal + automationTotal === 0 && (/d\d+\)? [a-z ,]*\bdamage\b(?! roll)/i.test(text) || /\bhit:[^\d.]*\d[^.]* damage\b/i.test(text)))
			notes.add(`${baseName(feature.name)}: its damage couldn't be read, so it isn't counted. Write it like "11 (2d6 + 4) slashing damage".`);
		if (textTotal === 0)
			return fromAutomation;
		if (automationTotal > 0 && Math.abs(automationTotal - textTotal) > Math.max(3, textTotal * 0.25))
			notes.add(`${baseName(feature.name)}: the description deals about ${Math.round(textTotal)} damage, but its automation about ${Math.round(automationTotal)}. The description was used.`);
		return { ...fromText, attackBonus: fromText.attackBonus ?? fromAutomation.attackBonus, saveDc: fromText.saveDc ?? fromAutomation.saveDc };
	};

	const toOption = (feature: FeatureEntity, kind: string): Option => {
		const name = baseName(feature.name);
		const uses = readUses(feature);
		const pool = uses === undefined ? undefined : `${kind} ${name}`;
		if (pool)
			pools.set(pool, uses!);
		if (/\brange \d+|\branged (?:weapon |spell )?attack/i.test(cleanText(feature.description)))
			hasRangedDamage = true;
		return { name, damage: readDamage(feature), pool };
	};

	const actions = withoutSpecials(features.actions).map(feature => ({ feature, option: toOption(feature, "action") }));
	// some creatures only have their attacks as traits
	if (!actions.some(({ option }) => totalDamage(option.damage) > 0)) {
		const attackTraits = features.features.filter(trait => readAttackBonus(cleanText(trait.description)) !== null);
		actions.push(...attackTraits.map(feature => ({ feature, option: toOption(feature, "action") })));
	}
	const bonusActions = withoutSpecials(features.bonus).map(feature => ({ feature, option: toOption(feature, "bonus") }));
	const reactions = withoutSpecials(features.reactions).map(feature => ({ feature, option: toOption(feature, "reaction") }));

	const heads = features.features.map(trait => new RegExp(`\\bhas (${NUMBER}) heads`, "i").exec(trait.description)?.[1]).find(Boolean);
	const context: PlanContext = {
		named: [...actions, ...bonusActions].map(({ option }) => option),
		attacks: actions.map(({ option }) => option).filter(({ damage }) => damage.attackBonus !== null && totalDamage(damage) > 0),
		spellcasting,
		heads: heads ? toNumber(heads) : 1,
	};

	/** A feature either deals damage itself, or has the creature use something else that does */
	const plansOf = ({ feature, option }: { feature: FeatureEntity; option: Option }): Step[][] => {
		if (totalDamage(option.damage) > 0)
			return [once([option])];
		const spells = spellcasting.namedIn(cleanText(feature.description)).filter(() => /\bcasts?\b/i.test(feature.description));
		const plans = spells.length > 0 ? [once(spells)] : readPlans(feature.description, context);
		return option.pool
			? plans.map(steps => steps.map(step => ({ ...step, options: step.options.map(other => ({ ...other, pool: other.pool ?? option.pool })) })))
			: plans;
	};

	const multiattacks = features.actions.filter(isMultiattack).flatMap(feature => readPlans(feature.description, context));
	if (features.actions.some(isMultiattack) && !multiattacks.some(plan => planDamage(usePlan(plan, pools)) > 0))
		notes.add("Multiattack couldn't be read, so it counts one action a turn. Name the attacks as they are named in the other actions.");
	const turnPlans = [...multiattacks, ...actions.flatMap(plansOf), ...spellcasting.options.map(option => once([option]))];
	const bonusPlans = bonusActions.flatMap(plansOf);
	const reactionPlans = reactions.flatMap(plansOf);

	const legendaryActions = withoutSpecials(features.legendary).map((feature) => {
		const text = `${feature.name} ${cleanText(feature.description)}`;
		return {
			plans: plansOf({ feature, option: toOption(feature, "legendary") }),
			cost: Math.max(1, Number((/\bcosts (\d+) actions?/i.exec(text) ?? /\((\d+) actions?\)/i.exec(feature.name))?.[1] ?? 1)),
			isOncePerRound: /can't take this action again until/i.test(text),
		};
	});
	const hasExtraInLair = inLair && /\bin lair\b/i.test([...features.features, ...features.legendary].map(({ name }) => name).join(" "));
	const legendaryBudget = legendaryActions.length > 0 ? Math.min(MAX_LEGENDARY_ACTIONS, (misc.legActionsPerRound || 3) + (hasExtraInLair ? 1 : 0)) : 0;

	/** The most damaging combination of legendary actions for one round */
	const useLegendaryActions = (): Used[] => {
		// the best way to spend every number of legendary actions, improved by one feature at a time
		let best = Array.from({ length: legendaryBudget + 1 }, () => ({ used: [] as Used[], left: pools }));
		for (const { plans, cost, isOncePerRound } of legendaryActions) {
			const without = best;
			best = [];
			for (const [budget, current] of without.entries()) {
				// after using this feature already, or for the first time
				const earlier = isOncePerRound ? [without[budget - cost]] : [best[budget - cost], without[budget - cost]];
				best.push(earlier.filter(Boolean).reduce((strongest, { used, left }) => {
					const chosen = bestPlan(plans, left);
					const total = [...used, ...chosen];
					return planDamage(total) > planDamage(strongest.used) ? { used: total, left: spend(chosen, left) } : strongest;
				}, current));
			}
		}
		return best[legendaryBudget].used;
	};

	const { everyRound, firstRound } = readTraits({ ...original, features });
	const lairActions = inLair
		? withoutSpecials(features.lair).map(feature => toOption(feature, "lair")).sort((a, b) => totalDamage(b.damage) - totalDamage(a.damage))
		: [];

	const allUsed: Used[] = [];
	const rounds = Array.from({ length: ROUNDS }, (_, round) => {
		const used: Used[] = [];
		const use = (chosen: Used[]) => {
			pools = spend(chosen, pools);
			used.push(...chosen);
		};
		use(bestPlan(turnPlans, pools));
		use(bestPlan(bonusPlans, pools));
		use(bestPlan(reactionPlans, pools));
		use(useLegendaryActions());
		const traits = [...everyRound, ...(round === 0 ? firstRound : [])];
		// the same lair action can't be used two rounds in a row
		const lairAction = lairActions[round % 2];
		if (lairAction)
			traits.push({ ...lairAction, name: `${lairAction.name} (lair)` });
		used.push(...traits.map(option => ({ ...option, count: 1 })));
		allUsed.push(...used);
		return {
			total: planDamage(used),
			sources: used
				.filter(({ damage }) => totalDamage(damage) > 0)
				.map(({ name, damage, count }) => ({ name: count > 1 ? `${count} × ${name}` : name, damage: Math.round(totalDamage(damage) * count) })),
		};
	});

	/** The bonus or DC of everything used, weighted by how much damage depends on it */
	const averageOf = (kind: "attack" | "save", key: "attackBonus" | "saveDc") => {
		const known = allUsed.filter(({ damage }) => damage[kind] > 0 && damage[key] !== null);
		const total = known.reduce((sum, { damage, count }) => sum + damage[kind] * count, 0);
		const average = known.reduce((sum, { damage, count }) => sum + damage[kind] * count * damage[key]!, 0) / total;
		return { total, average: total > 0 ? Math.round(average) : null };
	};
	const attacks = averageOf("attack", "attackBonus");
	const saves = averageOf("save", "saveDc");

	for (const feature of withoutSpecials([...features.actions, ...features.bonus, ...features.legendary])) {
		if (/\bsummons?\b|\bconjures\b/i.test(feature.description))
			notes.add(`${baseName(feature.name)}: creatures it summons aren't counted.`);
	}

	return {
		damagePerRound: rounds.reduce((sum, { total }) => sum + total, 0) / ROUNDS,
		rounds,
		attackBonus: attacks.average,
		saveDc: saves.average,
		usesSaves: saves.total > attacks.total,
		hasRangedDamage,
		notes: [...notes],
	};
};
