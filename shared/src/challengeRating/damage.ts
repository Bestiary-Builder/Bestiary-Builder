import type { AttackModel, AutomationModel, Effect } from "../attackModel";

/** An area effect is assumed to hit two creatures, Dungeon Master's Guide (2014), page 278 */
export const AREA_TARGETS = 2;

const KILLING_BLOW = 500;

/** Average damage of one use of something, assuming every attack hits and every save fails */
export interface Damage {
	/** dealt by attack rolls */
	attack: number;
	/** dealt by failed saves, against all targets together */
	save: number;
	/** dealt without either */
	auto: number;
	attackBonus: number | null;
	saveDc: number | null;
}

export const noDamage = (): Damage => ({ attack: 0, save: 0, auto: 0, attackBonus: null, saveDc: null });
export const totalDamage = (damage: Damage) => damage.attack + damage.save + damage.auto;

const DICE_RE = /(\d*)d(\d+)(?:(kh|kl)(\d+))?/gi;

/** Arithmetic with + - * / // (), names from `variables`, and the few functions Avrae offers for numbers */
const evaluate = (text: string, variables: Record<string, number>): number | null => {
	const tokens = text.match(/\d+(?:\.\d+)?|\.\d+|[a-z_]\w*|\/\/|\S/gi) ?? [];
	let position = 0;
	const next = () => tokens[position++];
	const functions: Record<string, (...values: number[]) => number> = {
		floor: Math.floor,
		ceil: Math.ceil,
		round: Math.round,
		int: Math.trunc,
		abs: Math.abs,
		min: Math.min,
		max: Math.max,
	};

	function value(): number {
		const token = next();
		if (token === "-")
			return -value();
		if (token === "+")
			return value();
		if (token === "(") {
			const inner = sum();
			if (next() !== ")")
				throw new Error("Unclosed bracket");
			return inner;
		}
		if (token !== undefined && /^[\d.]/.test(token))
			return Number(token);
		if (token !== undefined && token in functions && tokens[position] === "(") {
			next();
			const values = [sum()];
			while (tokens[position] === ",") {
				next();
				values.push(sum());
			}
			if (next() !== ")")
				throw new Error("Unclosed function");
			return functions[token](...values);
		}
		if (token !== undefined && Object.hasOwn(variables, token))
			return variables[token];
		throw new Error(`Unknown value ${token}`);
	}
	function product(): number {
		let result = value();
		while (["*", "/", "//"].includes(tokens[position])) {
			const operator = next();
			const right = value();
			result = operator === "*" ? result * right : operator === "/" ? result / right : Math.floor(result / right);
		}
		return result;
	}
	function sum(): number {
		let result = product();
		while (["+", "-"].includes(tokens[position]))
			result += next() === "+" ? product() : -product();
		return result;
	}

	try {
		const result = sum();
		return position === tokens.length && Number.isFinite(result) ? result : null;
	}
	catch {
		return null;
	}
};

/** Average of a dice expression such as `2d6 + 4 [fire]`. Null when it holds something that isn't a number. */
export const averageDice = (expression: string | number, variables: Record<string, number> = {}): number | null => {
	const filled = String(expression)
		.replace(/\[[^\]]*\]/g, "")
		.replace(/\{\{?([^{}]+)\}\}?/g, "($1)")
		.replace(DICE_RE, (_, count: string, size: string, keep: string | undefined, kept: string | undefined) => {
			const rolled = Number(count || 1);
			const sides = Number(size);
			const used = keep ? Math.min(rolled, Number(kept)) : rolled;
			// keeping one of several dice averages n * sides / (n + 1), or its mirror image for the lowest
			const best = (rolled * sides) / (rolled + 1) + 0.5;
			const perDie = keep && used < rolled ? (keep.toLowerCase() === "kh" ? best : sides + 1 - best) : (sides + 1) / 2;
			return `(${used * perDie})`;
		});
	return evaluate(filled, variables);
};

const DAMAGE_TYPE = "(?:acid|bludgeoning|cold|fire|force|lightning|necrotic|piercing|poison|psychic|radiant|slashing|thunder)";
const DAMAGE_RE = new RegExp(
	`(?:(\\d+) ?\\([^()]*\\)|(\\d*d\\d+(?: ?[+-] ?\\d+)?)|(\\d+))(?: points? of)?(?: (?:extra|additional|magical|nonmagical))? (?:${DAMAGE_TYPE}(?:(?:,? or|,? and|,) ${DAMAGE_TYPE})* )?damage`,
	"gi"
);
const SECTION_RE = /\b(failure or success|first failure|second failure|failure|success|hit or miss|hit|miss):/gi;
const AREA_RE = /\beach (?:\w+[ -]){0,3}?(?:creature|target|enemy|foe)|\ball (?:other )?(?:creatures|enemies)|\b(?:creatures|enemies|targets) (?:in|within)\b|\beach of (?:them|those)|(?:up to )?(?:two|three|four|five|six) (?:creatures|targets)/i;

/** Whether it can hit several creatures. "(it can have up to four creatures swallowed at a time)" doesn't count. */
export const isArea = (text: string) => AREA_RE.test(text.replace(/\([^)]*\)/g, ""));

export const cleanText = (text: string) => text
	.replace(/<avrae hidden>.*?<\/avrae>/gis, " ")
	.replace(/[*_]/g, "")
	.replace(/[’\uFFFD]/g, "'")
	.replace(/[−–]/g, "-")
	.replace(/\bescape DC \d+/gi, "")
	.replace(/[^\S\n]+/g, " ");

/** Fills in expressions such as {2d6 + strengthMod}, as far as they can be calculated */
export const fillExpressions = (text: string, variables: Record<string, number>) =>
	text.replace(/\{\{?([^{}]+)\}\}?/g, (original, expression: string) => {
		const value = averageDice(expression, variables);
		return value === null ? original : String(Math.floor(value));
	});

/** Writes every amount as "11 (2d6 + 4)" or "2d6 + 4", also "(2d6 + 4)" and "2d6 + 4 (11)" */
const normalizeAmounts = (text: string) => text
	.replace(/\d*d\d+(?: ?[+-] ?\d+)? ?\((\d+)\)/gi, "$1")
	.replace(/(?<!\d ?)\((\d*d\d+(?: ?[+-] ?\d+)?)\)/gi, "$1");

export const readAttackBonus = (text: string): number | null => {
	const match = /([+-] ?\d+) to hit/i.exec(text) ?? /\battack(?: roll)?: ?([+-] ?\d+)/i.exec(text);
	return match ? Number(match[1].replace(" ", "")) : null;
};

export const readSaveDc = (text: string): number | null => {
	const match = /\bDC (\d+)/i.exec(text) ?? /\bDC of (\d+)/i.exec(text);
	return match ? Number(match[1]) : null;
};

const ANYONE_RE = /^(?:target|creature|enemy|foe|humanoid|object)$/;

/** Whether "the dragon takes 10 damage" is about the creature itself. "It" only is when nobody else was mentioned before. */
const isSelfDamage = (sentence: string, textBefore: string, creatureName: string) => {
	const words = creatureName.toLowerCase().split(/\W+/).filter(word => word.length > 2 && !ANYONE_RE.test(word));
	const names = [creatureName.toLowerCase(), ...words].filter(name => !ANYONE_RE.test(name));
	const subject = /(?:^|, |\b(?:if|when|whenever) )(?:the )?([a-z' -]+?) (?:also |instead |immediately )?takes? $/i.exec(sentence.toLowerCase().trimStart().replace(/^(?:if|when|whenever) /, ""))?.[1].trim();
	if (subject === "it")
		return !/\b(?:target|creature|enemy|foe|humanoid|failure|saving throw|failed save|hit):?(?!\w)/i.test(textBefore);
	return subject !== undefined && names.includes(subject);
};

/** Reads the damage out of a feature's description */
export const damageFromText = (rawText: string, creatureName: string): Damage => {
	const text = normalizeAmounts(cleanText(rawText));
	const attackBonus = readAttackBonus(text);
	const saveDc = readSaveDc(text);
	const saveStart = /\bDC \d+|\bsaving throw/i.exec(text)?.index ?? Infinity;
	const targets = isArea(text.slice(attackBonus === null ? 0 : text.search(/\bhit:/i) + 1)) ? AREA_TARGETS : 1;
	const sections = [...text.matchAll(SECTION_RE)];
	const parts: { source: "attack" | "save" | "auto"; amount: number; targets: number }[] = [];
	let previousEnd = 0;

	for (const match of text.matchAll(DAMAGE_RE)) {
		const start = match.index;
		const end = start + match[0].length;
		const lead = text.slice(previousEnd, start);
		const sentence = text.slice(0, start).split(/[.:] |\n/).at(-1)!;
		const rest = text.slice(end).split(/\.\s|\n/)[0];
		const section = sections.filter(({ index }) => index < start).at(-1)?.[1].toLowerCase();
		previousEnd = end;

		if (section === "success" || section === "miss" || section === "second failure" || /\bon a success|\bsuccessful\b/i.test(sentence))
			continue;
		if (isSelfDamage(sentence, text.slice(0, start - sentence.length), creatureName) || /^ or more\b/i.test(rest))
			continue;
		if (/^ (?:for (?:every|each)|per)\b/i.test(rest) || /\bcritical\b/i.test(sentence) || /\bcritical\b/i.test(rest.split(",")[0]))
			continue;
		// only when the target chooses to try: "a failed attempt to escape the grapple deals 28 (8d6) piercing damage"
		if (/\b(?:attempts?|tries|try|fails?) to escape\b|\bescape attempts?\b/i.test(sentence))
			continue;
		// a state that only a critical hit causes: "On a Critical Hit, the target is impaled. While Grappled, ..."
		if (/^\s*while\b/i.test(sentence) && /\bcritical\b/i.test(text.slice(0, start - sentence.length)))
			continue;

		const amount = match[1] ? Number(match[1]) : averageDice(match[2] ?? match[3]) ?? 0;
		// "takes 35 damage, or half as much on a successful DC 15 save"
		const isHalvedBySave = attackBonus === null && /\bhalf\b/i.test(rest) && /\bDC \d|\bsav(?:e|ing throw)\b/i.test(rest);
		const source = start > saveStart || isHalvedBySave ? "save" : attackBonus !== null ? "attack" : "auto";
		const previous = parts.at(-1);
		// "8 (1d8 + 4) slashing damage, or 9 (1d10 + 4) slashing damage if used with two hands"
		if (previous && previous.source === source && (/\bor $/i.test(lead) || /\binstead\b|\btwo hands\b|\bshillelagh\b/i.test(rest))) {
			previous.amount = Math.max(previous.amount, amount);
		}
		else {
			// "a creature that touches it or hits it with a melee attack takes 10 damage" is only ever about one creature
			const isReaction = /\btouches\b|\bhits (?:it|the)\b/i.test(sentence);
			parts.push({ source, amount, targets: isReaction || source === "attack" || (source === "auto" && attackBonus !== null) ? 1 : targets });
		}
	}

	const sumOf = (source: string) => parts.filter(part => part.source === source).reduce((sum, part) => sum + part.amount * part.targets, 0);
	return { attack: sumOf("attack"), save: sumOf("save"), auto: sumOf("auto"), attackBonus, saveDc };
};

export interface AutomationContext {
	variables: Record<string, number>;
	attackBonus: number;
	saveDc: number;
	isArea: boolean;
}

const strongest = (a: Damage, b: Damage) => totalDamage(b) > totalDamage(a) ? b : a;

const add = (a: Damage, b: Damage): Damage => ({
	attack: a.attack + b.attack,
	save: a.save + b.save,
	auto: a.auto + b.auto,
	attackBonus: a.attackBonus ?? b.attackBonus,
	saveDc: a.saveDc ?? b.saveDc,
});

// automation can be incomplete while someone is still writing it
const walk = (effects: Effect[] | undefined, source: "attack" | "save" | "auto", targets: number, context: AutomationContext): Damage => {
	let result = noDamage();
	for (const effect of effects ?? []) {
		switch (effect?.type) {
			case "roll": {
				const average = averageDice(effect.dice, context.variables);
				if (average !== null)
					context.variables[effect.name] = average;
				break;
			}
			case "variable": {
				const value = averageDice(effect.value, context.variables);
				if (value !== null)
					context.variables[effect.name] = value;
				break;
			}
			case "target": {
				if (["self", "parent"].includes(String(effect.target)))
					break;
				const hits = effect.target === "all" || (effect.target === "each" && context.isArea) ? AREA_TARGETS : 1;
				result = add(result, walk(effect.effects, source, Math.max(targets, hits), context));
				break;
			}
			case "attack": {
				const attackBonus = averageDice(effect.attackBonus ?? context.attackBonus, context.variables) ?? context.attackBonus;
				result = add(result, { ...walk(effect.hit, "attack", 1, context), attackBonus });
				break;
			}
			case "save": {
				const saveDc = averageDice(effect.dc ?? context.saveDc, context.variables) ?? context.saveDc;
				result = add(result, { ...walk(effect.fail, "save", targets, context), saveDc });
				break;
			}
			case "damage": {
				const average = averageDice(effect.damage, context.variables) ?? 0;
				// negative damage is healing, and huge numbers are used to kill outright
				if (average > 0 && average < KILLING_BLOW)
					result = add(result, { ...noDamage(), [source]: average * targets });
				break;
			}
			case "condition":
				result = add(result, strongest(walk(effect.onTrue, source, targets, context), walk(effect.onFalse, source, targets, context)));
				break;
			case "check":
				result = add(result, strongest(walk(effect.success, source, targets, context), walk(effect.fail, source, targets, context)));
				break;
			case "ieffect2": {
				// damage over time, such as a button to roll at the start of a turn
				const interactions = [
					...(effect.buttons ?? []).map(button => button?.automation),
					...(effect.attacks ?? []).map(other => other?.attack?.automation),
				].map(automation => walk(automation, source, targets, context));
				result = add(result, interactions.reduce(strongest, noDamage()));
				break;
			}
		}
	}
	return result;
};

/** Reads the damage out of a feature's automation. With several attacks the strongest one counts. */
export const damageFromAutomation = (automation: AutomationModel, context: AutomationContext): Damage => {
	const attacks = (Array.isArray(automation) ? automation : [automation]).filter((attack): attack is AttackModel => Array.isArray(attack?.automation));
	return attacks
		.map(attack => walk(attack.automation, "auto", 1, { ...context, variables: { ...context.variables } }))
		.reduce(strongest, noDamage());
};
