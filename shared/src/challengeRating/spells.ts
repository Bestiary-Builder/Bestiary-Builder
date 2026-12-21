import type { Ruleset } from "./tables";

export interface SpellDamage {
	level: number;
	kind: "attack" | "save" | "auto";
	/** average damage to one target at the spell's own level */
	damage: number;
	/** extra damage for each level above that. Cantrips scale with the caster's level instead */
	perLevel: number;
	isArea: boolean;
}

type Row = [level: number, kind: SpellDamage["kind"], damage: number, perLevel?: number, area?: "area"];

const SPELLS: Record<string, Row> = {
	"acid splash": [0, "save", 3.5, 0, "area"],
	"chill touch": [0, "attack", 4.5],
	"eldritch blast": [0, "attack", 5.5],
	"fire bolt": [0, "attack", 5.5],
	"poison spray": [0, "save", 6.5],
	"produce flame": [0, "attack", 4.5],
	"ray of frost": [0, "attack", 4.5],
	"sacred flame": [0, "save", 4.5],
	"shocking grasp": [0, "attack", 4.5],
	"starry wisp": [0, "attack", 4.5],
	"thorn whip": [0, "attack", 3.5],
	"mind sliver": [0, "save", 3.5],
	"toll the dead": [0, "save", 6.5],
	"vicious mockery": [0, "save", 2.5],
	"word of radiance": [0, "save", 3.5, 0, "area"],

	"burning hands": [1, "save", 10.5, 3.5, "area"],
	"chromatic orb": [1, "attack", 13.5, 4.5],
	"dissonant whispers": [1, "save", 10.5, 3.5],
	"guiding bolt": [1, "attack", 14, 3.5],
	"hellish rebuke": [1, "save", 11, 5.5],
	// 1d10 to one target and 2d6 to all
	"ice knife": [1, "save", 9.75, 3.5, "area"],
	"inflict wounds": [1, "attack", 16.5, 5.5],
	"magic missile": [1, "auto", 10.5, 3.5],
	"ray of sickness": [1, "attack", 9, 4.5],
	"thunderwave": [1, "save", 9, 4.5, "area"],
	"witch bolt": [1, "attack", 6.5, 6.5],

	"acid arrow": [2, "attack", 15, 5],
	"flame blade": [2, "attack", 10.5, 1.75],
	"flaming sphere": [2, "save", 7, 3.5],
	"heat metal": [2, "auto", 9, 4.5],
	"mind spike": [2, "save", 13.5, 4.5],
	"moonbeam": [2, "save", 11, 5.5],
	"scorching ray": [2, "attack", 21, 7],
	"shatter": [2, "save", 13.5, 4.5, "area"],
	"spiritual weapon": [2, "attack", 8.5, 2.25],

	"call lightning": [3, "save", 16.5, 5.5, "area"],
	"fireball": [3, "save", 28, 3.5, "area"],
	"lightning bolt": [3, "save", 28, 3.5, "area"],
	"spirit guardians": [3, "save", 13.5, 4.5, "area"],
	"vampiric touch": [3, "attack", 10.5, 3.5],

	"blight": [4, "save", 36, 4.5],
	"guardian of faith": [4, "save", 20],
	"ice storm": [4, "save", 23, 4.5, "area"],
	"phantasmal killer": [4, "save", 22, 5.5],
	"vitriolic sphere": [4, "save", 37.5, 5, "area"],
	"wall of fire": [4, "save", 22.5, 4.5, "area"],

	"cloudkill": [5, "save", 22.5, 4.5, "area"],
	"cone of cold": [5, "save", 36, 4.5, "area"],
	"destructive wave": [5, "save", 35, 0, "area"],
	"flame strike": [5, "save", 28, 3.5, "area"],
	"synaptic static": [5, "save", 28, 0, "area"],
	"insect plague": [5, "save", 22, 5.5, "area"],

	"blade barrier": [6, "save", 33, 0, "area"],
	"chain lightning": [6, "save", 45, 0, "area"],
	"circle of death": [6, "save", 28, 7, "area"],
	"disintegrate": [6, "save", 75, 10.5],
	"freezing sphere": [6, "save", 35, 3.5, "area"],
	"harm": [6, "save", 49],
	"sunbeam": [6, "save", 27, 0, "area"],

	"arcane sword": [7, "attack", 16.5],
	"delayed blast fireball": [7, "save", 42, 3.5, "area"],
	"finger of death": [7, "save", 61.5],
	"fire storm": [7, "save", 38.5, 0, "area"],
	"prismatic spray": [7, "save", 35, 0, "area"],

	"incendiary cloud": [8, "save", 45, 0, "area"],
	"sunburst": [8, "save", 42, 0, "area"],

	"meteor swarm": [9, "save", 140, 0, "area"],
	"psychic scream": [9, "save", 49, 0, "area"],
	"weird": [9, "save", 22, 0, "area"],
	"power word kill": [9, "auto", 100],
};

/** Spells that deal different damage in the 2024 rules */
const CHANGED_IN_2024: Record<string, Row> = {
	"chill touch": [0, "attack", 5.5],
	"poison spray": [0, "attack", 6.5],
	"vicious mockery": [0, "save", 3.5],
	"inflict wounds": [1, "save", 11, 5.5],
	"witch bolt": [1, "attack", 13, 6.5],
	"flame blade": [2, "attack", 14.5, 3.5],
	"spiritual weapon": [2, "attack", 8.5, 4.5],
	"flame strike": [5, "save", 35, 7, "area"],
	"circle of death": [6, "save", 36, 9, "area"],
	"arcane sword": [7, "attack", 30],
	"prismatic spray": [7, "save", 42, 0, "area"],
	"weird": [9, "save", 55, 0, "area"],
	"ice storm": [4, "save", 25, 5.5, "area"],
};

export const normalizeSpellName = (name: string) => name
	.toLowerCase()
	.replaceAll("’", "'")
	.replace(/\([^)]*\)/g, "")
	.replace(/^(?:melf|otiluke|evard|tasha|bigby|mordenkainen)'s\s+/, "")
	.trim();

export const getSpell = (name: string, ruleset: Ruleset): SpellDamage | undefined => {
	const key = normalizeSpellName(name);
	const row = (ruleset === "2024" ? CHANGED_IN_2024[key] : undefined) ?? SPELLS[key];
	if (!row)
		return undefined;
	const [level, kind, damage, perLevel = 0, area] = row;
	return { level, kind, damage, perLevel, isArea: area === "area" };
};

const cantripDice = (casterLevel: number) => 1 + [5, 11, 17].filter(level => casterLevel >= level).length;

export const spellDamageAt = (spell: SpellDamage, castLevel: number, casterLevel: number) => spell.level === 0
	? spell.damage * cantripDice(casterLevel)
	: spell.damage + spell.perLevel * Math.max(0, castLevel - spell.level);

export const damagingSpellNames = Object.keys(SPELLS).sort((a, b) => b.length - a.length);
