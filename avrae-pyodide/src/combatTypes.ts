import type { AutomationOptions, EmbedData, RunFailure, StatBlockData } from "./avraeRunner";

// ---- saved state ---------------------------------------------------------------------------------------------

/**
 * Avrae's own `Combat.to_dict()`. Store it as is and pass it to the next call. Treat it as opaque: read `CombatView`
 * for display, because the values here leave out what active effects change (AC, max HP, resistances).
 */
export interface CombatState {
	round: number;
	/** The initiative count of the current turn. */
	turn: number;
	/** Index into `combatants`, or null when it is nobody's turn. */
	current: number | null;
	options: CombatOptions;
	combatants: Array<Record<string, unknown>>;
	[key: string]: unknown;
}

export interface CombatOptions {
	name?: string | null;
	/** Reroll initiative at the start of each round. */
	dynamic?: boolean;
	/** Remove monsters at 0 HP at the end of their own turn. Avrae's default is true. */
	deathdelete?: boolean;
	/** Monsters use a static initiative score (10 + modifier) instead of rolling. */
	initscore?: boolean;
	turnnotif?: boolean;
}

/** Avrae's `Character.to_dict()`, e.g. from an Avrae export. Only needed for player combatants. */
export interface CharacterData {
	owner: string;
	upstream: string;
	name: string;
	[key: string]: unknown;
}

/** Bestiary Builder's `AvraeCreature`. Not spelled out, so that this package does not depend on the site. */
export interface BestiaryBuilderCreature {
	name: string;
	[key: string]: unknown;
}

// ---- actions -------------------------------------------------------------------------------------------------

/** A combatant or group: its id, its name, or any part of its name that matches only one of them. */
export type CombatantRef = string;

/** An attack in Avrae's format, which is also Bestiary Builder's `AttackModel`. */
export interface AttackData {
	name: string;
	automation: unknown[];
}

/** Only monsters are removed automatically at 0 HP. */
export type CreatureKind = "monster" | "common";

export type ResistanceKind = "resist" | "immune" | "vuln" | "neutral";

interface AddOptions {
	/** A fixed initiative. Leave it out to roll. */
	init?: number;
	/** For the initiative roll: `adv`, `dis`, `-b 1d4`. */
	args?: string;
	/** Put it in this group, which is created if needed. The whole group acts on one turn. */
	group?: string;
	notes?: string;
	private?: boolean;
	controller_id?: number;
}

export interface AddCreatureOptions extends AddOptions {
	/** Defaults to "monster". */
	kind?: CreatureKind;
	/** Defaults to the creature's own name. A `#` becomes the number; without one, numbers start at the second copy. */
	name?: string;
	/** Up to 25. */
	count?: number;
}

type AddAction = { type: "add" } & (
  | (AddCreatureOptions & { combatant: StatBlockData })
  /** One creature from Bestiary Builder's Avrae export (`getCreatureData`). Avrae's own bestiary importer reads it. */
  | (AddCreatureOptions & { creature: BestiaryBuilderCreature })
  /** The character itself must be in `characters`. */
  | (AddOptions & { kind: "player"; combatant: Pick<CharacterData, "owner" | "upstream"> })
);

export interface CombatantChanges {
	name?: string;
	init?: number;
	/** A group name, or null to leave the current group. */
	group?: string | null;
	hp?: number;
	/** Added to the current HP. Negative values are damage and use up temporary HP first. */
	modify_hp?: number;
	max_hp?: number;
	temp_hp?: number;
	ac?: number;
	notes?: string | null;
	private?: boolean;
	controller_id?: number;
	resistances?: Record<string, ResistanceKind>;
}

export interface AttackAction
	extends Pick<AutomationOptions, "ab_override" | "dc_override" | "spell_override" | "spell_level_override"> {
	type: "attack";
	/** Defaults to the combatant whose turn it is. */
	caster?: CombatantRef;
	/** The name of one of the caster's attacks (including those granted by effects), or any attack object. */
	attack: string | AttackData;
	/** Only look at attacks granted by this effect, for when two attacks share a name. */
	effect_id?: string;
	targets?: CombatantRef[];
	/** Raw avrae argument string. `-t` adds targets, and `-t "goblin|adv"` sets arguments for one target. */
	args?: string;
}

export type CombatAction
	= | { type: "start"; options?: CombatOptions }
		| { type: "end" }
  /** Changes nothing; use it to get the view of a saved combat. */
		| { type: "view" }
		| AddAction
		| { type: "remove"; combatant: CombatantRef }
  /** On a group, `name` and `init` change the group itself and everything else changes each member. */
		| { type: "update"; combatant: CombatantRef; changes: CombatantChanges }
		| { type: "next_turn" }
  /** Like Avrae, this moves the turn back but does not bring back effects that have already ended. */
		| { type: "previous_turn" }
		| { type: "goto_turn"; combatant: CombatantRef }
		| { type: "goto_turn"; init: number }
		| { type: "skip_rounds"; rounds?: number }
		| { type: "reroll"; restart?: boolean; remove_effects?: boolean }
		| { type: "set_options"; options: CombatOptions }
  /** `args` takes what `!init effect` takes, e.g. `-dur 10 conc -ac +2 -desc "Shielded"`. */
		| { type: "add_effect"; targets?: CombatantRef[]; name: string; args?: string }
  /** Leave out `effect` to remove all effects. */
		| { type: "remove_effect"; combatant: CombatantRef; effect?: string }
		| AttackAction
		| { type: "press_button"; combatant: CombatantRef; effect: string; button: string };

export interface CombatPayload {
	/** `combat` from the previous result. Leave it out only for the `start` action. */
	combat?: CombatState | null;
	/** Every player character in this combat. Pass back `characters` from the previous result. */
	characters?: CharacterData[];
	action: CombatAction;
	options?: Pick<AutomationOptions, "author_name">;
}

// ---- results -------------------------------------------------------------------------------------------------

export interface NamedRef {
	id: string;
	name: string;
}

export interface EffectView {
	id: string;
	name: string;
	description: string | null;
	/** Name, time left and modifiers, as Avrae shows them, e.g. `Shield [3 rounds] (AC Bonus: 2)`. */
	text: string;
	/** Ticks left, or null if the effect does not expire by itself. */
	remaining: number | null;
	concentration: boolean;
	hidden: boolean;
	parent: { combatant_id: string; effect_id: string } | null;
	/** Run one with the `press_button` action. Styles are Discord's: 1 primary, 2 secondary, 3 success, 4 danger. */
	buttons: Array<{ id: string; label: string; style: number }>;
}

export interface CombatantView {
	id: string;
	name: string;
	kind: CreatureKind | "player";
	group_id: string | null;
	init: number;
	is_current: boolean;
	hp: number | null;
	/** `max_hp`, `ac` and `resistances` include active effects. */
	max_hp: number;
	temp_hp: number;
	ac: number;
	notes: string | null;
	private: boolean;
	is_concentrating: boolean;
	resistances: Record<ResistanceKind, string[]>;
	/** This combatant's line in `!init list`, e.g. `10: Goblin <7/7 HP> (AC 15)`. */
	summary: string;
	/** Avrae's own status text for this combatant, as shown at the start of its turn. */
	status: string;
	/** `effect_id` is set for attacks granted by an effect. */
	attacks: Array<{ name: string; activation_type: number | null; effect_id: string | null }>;
	effects: EffectView[];
}

export interface CombatView {
	round: number;
	turn: number;
	current: NamedRef | null;
	next: NamedRef | null;
	/** One entry per turn, in initiative order. A group is one entry. */
	order: Array<NamedRef & { init: number; is_group: boolean; member_ids: string[] }>;
	/** Every combatant in initiative order, with groups flattened. */
	combatants: CombatantView[];
	/** Avrae's initiative summary, as a Discord code block. */
	summary: string;
}

export interface EffectChange {
	combatant_id: string;
	combatant: string;
	effect_id: string;
	name: string;
}

export interface CombatResult {
	ok: true;
	/** Persist this. Null after the `end` action. */
	combat: CombatState | null;
	/** Persist these too: a player's HP, spell slots and counters live on the character. */
	characters: CharacterData[];
	view: CombatView | null;
	messages: string[];
	/** Effects that this action started and ended, including those that ran out. */
	effects_added: EffectChange[];
	effects_removed: EffectChange[];
	/** `next_turn` only: whether a new round began. */
	changed_round?: boolean;
	/** Turn actions only: the message Avrae posts when the turn changes, or null if it is nobody's turn. */
	turn_message?: string | null;
	/** `attack` and `press_button` only. */
	embed?: EmbedData;
	result?: Record<string, unknown>;
}

/** On a failure nothing has changed: keep using the combat you passed in. */
export type CombatOutput = CombatResult | RunFailure;
