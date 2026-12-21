import type { Statblock } from "../statblock";
import type { Option, Pools } from "./plan";
import type { Ruleset } from "./tables";
import { spellAttackBonus, spellDc } from "../statblock-helpers";
import { AREA_TARGETS, cleanText, noDamage, readAttackBonus, readSaveDc } from "./damage";
import { damagingSpellNames, getSpell, spellDamageAt } from "./spells";

export interface Spellcasting {
	/** every damaging spell the creature can cast as its action */
	options: Option[];
	attackBonus: number;
	saveDc: number;
	casterLevel: number;
	/** Damaging spells named in a text, such as "casts Scorching Ray (level 3 version)" */
	namedIn: (text: string) => Option[];
}

/** Where the next group of spells starts, also when they're all written on one line */
const LINE_RE = /\n|(?=\bcantrips?\b)|(?=\b\d(?:st|nd|rd|th)[- ]level \()|(?=\b\d+\/day\b)|(?=\bat will\b)/i;

export const isSpellcasting = ({ name }: { name: string }) => /spellcasting/i.test(name);

/** Reads the creature's spells, and adds how often it can cast them to the pools */
export const readSpellcasting = (statblock: Statblock, ruleset: Ruleset, pools: Pools): Spellcasting => {
	const { core, features, spellcasting: { innateSpells, casterSpells } } = statblock;
	const options: Option[] = [];
	const stats = { attackBonus: core.proficiencyBonus, saveDc: 8 + core.proficiencyBonus, casterLevel: 1 };

	const toOption = (name: string, castLevel?: number, pool?: string): Option[] => {
		const spell = getSpell(name, ruleset);
		if (!spell)
			return [];
		const amount = (spell.level === 0
			? spellDamageAt(spell, 0, castLevel ?? stats.casterLevel)
			: spellDamageAt(spell, castLevel ?? spell.level, stats.casterLevel)) * (spell.isArea ? AREA_TARGETS : 1);
		return [{
			name,
			damage: { ...noDamage(), [spell.kind]: amount, attackBonus: stats.attackBonus, saveDc: stats.saveDc },
			pool,
			isCantrip: spell.level === 0,
		}];
	};

	const namedIn = (text: string, pool?: string, slotLevel?: number): Option[] => {
		let remaining = text.toLowerCase();
		return damagingSpellNames.flatMap((name) => {
			const match = new RegExp(`\\b${name}\\b(?: ?\\(level (\\d+)[^)]*\\))?`).exec(remaining);
			if (!match)
				return [];
			remaining = remaining.replaceAll(name, " ");
			const displayName = name.replace(/\b[a-z]/g, letter => letter.toUpperCase());
			return toOption(displayName, match[1] ? Number(match[1]) : slotLevel, pool);
		});
	};

	if (casterSpells.castingClass && casterSpells.casterLevel) {
		stats.casterLevel = casterSpells.casterLevel;
		stats.attackBonus = spellAttackBonus(false, statblock);
		stats.saveDc = spellDc(false, statblock);
		const slots = Object.entries(casterSpells.spellSlotList ?? {}).map(([level, count]) => ({ level: Number(level), count }));
		for (const { level, count } of slots)
			pools.set(`slot ${level}`, count);
		casterSpells.spellList.forEach((spells, level) => {
			for (const spell of spells) {
				if (level === 0)
					options.push(...toOption(spell));
				else
					options.push(...slots.filter(slot => slot.level >= level).flatMap(slot => toOption(spell, slot.level, `slot ${slot.level}`)));
			}
		});
	}

	if (innateSpells.spellCastingAbility) {
		stats.attackBonus = spellAttackBonus(true, statblock);
		stats.saveDc = spellDc(true, statblock);
		for (const [uses, spells] of Object.entries(innateSpells.spellList)) {
			for (const { spell, comment } of spells) {
				const pool = uses === "0" ? undefined : `innate ${spell}`;
				if (pool)
					pools.set(pool, Number(uses));
				const level = /level (\d+)|(\d+)(?:st|nd|rd|th)[- ]level/i.exec(comment);
				options.push(...toOption(spell, level ? Number(level[1] ?? level[2]) : undefined, pool));
			}
		}
	}

	// spellcasting that was written out as a feature
	const written = [...features.features, ...features.actions].find(isSpellcasting);
	if (options.length === 0 && written) {
		const text = cleanText(written.description);
		stats.attackBonus = readAttackBonus(text) ?? stats.attackBonus;
		stats.saveDc = readSaveDc(text) ?? stats.saveDc;
		stats.casterLevel = Number(/(\d+)(?:st|nd|rd|th)-level spellcaster/i.exec(text)?.[1] ?? 1);
		for (const [index, line] of text.split(LINE_RE).entries()) {
			const perDay = /(\d+)\/day/i.exec(line);
			const slots = /(\d+) (?:\d(?:st|nd|rd|th)[- ]level )?slots?/i.exec(line);
			if (perDay) {
				for (const spell of namedIn(line)) {
					const pool = `written ${spell.name}`;
					pools.set(pool, Number(perDay[1]));
					options.push({ ...spell, pool });
				}
			}
			else if (slots) {
				const pool = `written slots ${index}`;
				pools.set(pool, Number(slots[1]));
				options.push(...namedIn(line, pool, Number(/(\d)(?:st|nd|rd|th)[- ]level/i.exec(line)?.[1] ?? 0) || undefined));
			}
			else {
				// a levelled spell without a stated limit isn't free
				options.push(...namedIn(line).filter(({ isCantrip }) => isCantrip || /at will/i.test(line)));
			}
		}
	}

	return { ...stats, options, namedIn: text => namedIn(text) };
};
