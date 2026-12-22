import type { Damage } from "./damage";
import type { Spellcasting } from "./spellcasting";
import { averageDice, cleanText, totalDamage } from "./damage";

/** One thing the creature can do */
export interface Option {
	name: string;
	damage: Damage;
	/** the limited resource this uses, if any */
	pool?: string;
	isCantrip?: boolean;
}

/** Options to choose from, and how often to use the chosen one */
export interface Step {
	options: Option[];
	count: number;
}

/** How many uses of each limited resource are left */
export type Pools = Map<string, number>;
export type Used = Option & { count: number };

const NUMBER_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, once: 1, twice: 2, thrice: 3 };
const NUMBERS = "one|two|three|four|five|six|seven|eight|nine|ten|once|twice|thrice|\\d+";
export const NUMBER = `(?:${NUMBERS})`;
export const toNumber = (word: string) => NUMBER_WORDS[word.toLowerCase()] ?? Number(word);

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Leaves the choice of spell open, unlike "uses Spellcasting to cast Command" */
const ANY_SPELL_RE = /\bspellcasting\b(?! to cast)|\bcantrip\b|\bcasts? (?:a|one) spell\b/i;

export const bestOption = (options: Option[], pools: Pools) => options
	.filter(({ pool }) => pool === undefined || (pools.get(pool) ?? 0) > 0)
	.reduce<Option | undefined>((best, option) => best && totalDamage(best.damage) >= totalDamage(option.damage) ? best : option, undefined);

export const planDamage = (used: Used[]) => used.reduce((sum, { damage, count }) => sum + totalDamage(damage) * count, 0);

/** Picks the best option of every step while its uses last */
export const usePlan = (steps: Step[], pools: Pools): Used[] => {
	const left = new Map(pools);
	const used: Used[] = [];
	for (const { options, count } of steps) {
		for (let i = 0; i < count; i++) {
			const option = bestOption(options, left);
			if (!option)
				break;
			if (option.pool)
				left.set(option.pool, left.get(option.pool)! - 1);
			const same = used.find(other => other.name === option.name && other.pool === option.pool);
			if (same)
				same.count++;
			else
				used.push({ ...option, count: 1 });
		}
	}
	return used;
};

/** What's left of the limited resources after using something */
export const spend = (used: Used[], pools: Pools): Pools => {
	const left = new Map(pools);
	for (const { pool, count } of used) {
		if (pool)
			left.set(pool, Math.max(0, (left.get(pool) ?? 0) - count));
	}
	return left;
};

export const bestPlan = (plans: Step[][], pools: Pools) => plans
	.map(plan => usePlan(plan, pools))
	.reduce<Used[]>((best, used) => planDamage(used) > planDamage(best) ? used : best, []);

export interface PlanContext {
	/** everything a text can refer to by name */
	named: Option[];
	/** what "makes two attacks" can mean */
	attacks: Option[];
	spellcasting: Spellcasting;
	/** for creatures that make "as many bite attacks as it has heads" */
	heads: number;
}

/** Features a text refers to by name, also when it's singular in one and plural in the other */
const readNames = (text: string, named: Option[]): { mentioned: Option[]; rest: string } => {
	let rest = text;
	const mentioned = named
		.filter(({ name }) => name.length > 1)
		.sort((a, b) => b.name.length - a.name.length)
		.filter(({ name }) => {
			const stem = escapeRegExp(name.replace(/([^s])s$/i, "$1"));
			const pattern = new RegExp(`\\b${stem}(?:e?s)?\\b`, "gi");
			if (!pattern.test(rest))
				return false;
			rest = rest.replace(pattern, " ");
			return true;
		});
	return { mentioned, rest };
};

/** Turns "makes two Claw attacks and uses Bite" into steps */
const readSteps = (text: string, { named, attacks, spellcasting, heads }: PlanContext): Step[] => {
	const steps: Step[] = [];
	const choices: Option[] = [];
	/** "only one of which can be a bite" */
	const limited: Option[] = [];
	const isChoice = /\bor\b/i.test(text);
	let namedCount = 0;
	let unnamedCount = 0;
	let hasOthers = false;
	let listOfUses: Step | undefined;

	for (const segment of text.split(/[,:;.]| and (?!in\b)|\bthen\b/i)) {
		const { mentioned, rest } = readNames(segment, named);
		// not in the name, since "uses Lightning Strike" isn't an attack
		const isAttack = /\battacks?\b|\bstrikes?\b/i.test(rest);
		const isUse = /\buses?\b|\bcasts?\b/i.test(segment);
		const options = isUse ? [...mentioned, ...spellcasting.namedIn(segment)] : mentioned;
		const numberWord = new RegExp(`\\b(${NUMBERS}|an?)\\b`, "i").exec(segment)?.[1];
		let count = numberWord ? toNumber(numberWord) : 0;
		if (/\bas many\b/i.test(segment) && /\bheads\b/i.test(segment))
			count = heads;
		else if (isUse && !isAttack)
			count = /\btwice\b/i.test(segment) ? 2 : /\bthree times\b|\bthrice\b/i.test(segment) ? 3 : 1;

		if (options.length > 0 && count > 0) {
			const step = { options, count };
			steps.push(step);
			if (/\bonly\b/i.test(segment))
				limited.push(...options);
			listOfUses = isUse && !isAttack ? step : undefined;
			if (isAttack || !isUse)
				namedCount += count;
		}
		else if (options.length > 0) {
			// "uses Fling, Lightning Strike, or Swallow", but "uses Bite, Claw, and Tail" is all of them
			if (listOfUses && !isChoice)
				steps.push({ options, count: 1 });
			else
				(listOfUses?.options ?? choices).push(...options);
		}
		// "against one melee attack that would hit it" isn't an attack it makes
		else if (isAttack && count > 0 && /\bmak(?:es?|ing)\b|\bother\b|\battacks? (?:once|twice|thrice|\w+ times)\b/i.test(segment)) {
			unnamedCount += count;
			hasOthers ||= /\bother attacks?\b/i.test(segment);
		}
		else if (isUse && ANY_SPELL_RE.test(segment)) {
			const onlyCantrips = /\bcantrip\b/i.test(segment);
			steps.push({ options: spellcasting.options.filter(({ isCantrip }) => isCantrip || !onlyCantrips), count: 1 });
		}
	}

	// "makes three attacks: one with its bite and two with its claws" already named all three
	const left = hasOthers ? unnamedCount : unnamedCount - namedCount;
	if (left > 0)
		steps.push({ options: (choices.length > 0 ? choices : attacks).filter(option => !limited.includes(option)), count: left });
	return steps;
};

/** Every way to do what a text such as Multiattack describes */
export const readPlans = (rawText: string, context: PlanContext): Step[][] => {
	const text = cleanText(rawText)
		.replace(/\([^)]*\)/g, match => /level \d/i.test(match) ? match : " ")
		.replace(/\bif [^,.]*, /gi, "")
		// "It can't use its Fire Breath on the same turn"
		.replace(/\b(?:can['’]t|can ?not|doesn['’]t|does not|won['’]t) (?:also )?(?:use|make|cast|take)\b[^.]*/gi, "")
		.replace(/, each of which it can replace with/gi, ". It can replace one attack with")
		.replace(/\b(\d+) ?[x×](?= )/gi, "$1")
		.replace(/\d*d\d+/gi, dice => String(Math.floor(averageDice(dice)!)));
	const sentences = text.split(".");
	const isReplacement = (sentence: string) => /\b(?:replace|in place of|instead)\b/i.test(sentence);
	const alternativePattern = new RegExp(`,? or (?=(?:it )?(?:makes?|uses?|casts?)\\b|${NUMBER} )|\\balternatively\\b|\\. (?=in \\w+(?: or \\w+)? form)`, "i");
	const plans = sentences
		.filter(sentence => !isReplacement(sentence))
		.join(".")
		.split(alternativePattern)
		.map(alternative => readSteps(alternative, context))
		.filter(steps => steps.length > 0);

	for (const sentence of sentences.filter(isReplacement)) {
		// "It can replace one attack with a Tail attack" or "It can make one tail attack in place of its two claw attacks"
		const [, replaced = "", by = ""] = /\breplace (.*?) with (.*)/i.exec(sentence) ?? [];
		const [, byBefore = "", replacedAfter = ""] = /(.*?)\b(?:in place of|instead of) (.*)/i.exec(sentence) ?? [];
		const oldText = replaced || replacedAfter;
		// "It can use its Fire Breath instead" doesn't say what it replaces
		const newText = by || byBefore || (/\binstead\b/i.test(sentence) ? sentence : "");
		const options = [...readNames(newText, context.named).mentioned, ...context.spellcasting.namedIn(newText)];
		if (options.length === 0 && ANY_SPELL_RE.test(newText))
			options.push(...context.spellcasting.options);
		if (options.length === 0)
			continue;

		const amount = toNumber(new RegExp(`\\b${NUMBER}\\b`, "i").exec(oldText)?.[0] ?? "one");
		const replaceable = readNames(oldText, context.named).mentioned;
		const replacesAll = !oldText || (replaceable.length === 0 && (
			/\ball\b|\battacking\b|\bmultiattack\b/i.test(oldText) || (/^\s*(?:both|these|those|them|its|the|making)\b/i.test(oldText) && !/\bone\b/i.test(oldText))
		));
		if (replacesAll) {
			plans.push([{ options, count: 1 }]);
			continue;
		}
		for (const plan of [...plans]) {
			const target = plan.find(step => step.count >= amount && (replaceable.length === 0 || step.options.some(option => replaceable.includes(option))));
			if (target)
				plans.push([...plan.filter(step => step !== target), { ...target, count: target.count - amount }, { options, count: 1 }]);
		}
	}
	return plans;
};
