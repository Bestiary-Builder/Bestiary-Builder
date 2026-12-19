import type { Statblock } from "../../shared/index";
import type { CharacterData, CombatAction, CombatResult, CombatState } from "../src/combatTypes";
/** End-to-end combat test: the real bundle in a real Pyodide, with the state passed through JSON on every call. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { defaultStatblock, editorHintsGlobal, getCreatureData } from "../../shared/index";
import { loadAvrae } from "../src/avraeRunner";

const avrae = await loadAvrae({
	bundleUrl: "",
	bundleBytes: readFileSync(new URL("../assets/avrae-bundle.zip", import.meta.url)),
});

/** Keeps the saved JSON between actions, the way an app would. */
const createSession = (characters: CharacterData[] = []) => {
	let combat: CombatState | null = null;
	let saved = characters;

	const attempt = (action: CombatAction) => avrae.runCombat({ combat, characters: saved, action });

	const act = async (action: CombatAction): Promise<CombatResult> => {
		const out = await attempt(action);
		if (!out.ok)
			throw new Error(`${action.type}: ${out.error.type}: ${out.error.message}`);
		combat = out.combat;
		saved = out.characters;
		if (combat) {
			const reloaded = await attempt({ type: "view" });
			assert.ok(reloaded.ok);
			assert.deepEqual(reloaded.combat, combat, "saving and loading should change nothing");
			assert.deepEqual(reloaded.view, out.view);
		}
		return out;
	};

	const fails = async (action: CombatAction, message: RegExp) => {
		const before = JSON.stringify(combat);
		const out = await attempt(action);
		assert.equal(out.ok, false, `${action.type} should have failed`);
		if (out.ok)
			return;
		assert.match(out.error.message, message);
		assert.equal(out.error.user_facing, true);
		assert.equal(JSON.stringify(combat), before);
	};

	return { act, fails, characters: () => saved, state: () => combat };
};

const stats = { prof_bonus: 2, strength: 16, dexterity: 12, constitution: 12, intelligence: 10, wisdom: 10, charisma: 10 };
const creature = (name: string, extra = {}) => ({ name, ac: 12, max_hp: 30, stats, ...extra });

const find = (out: CombatResult, name: string) => {
	const found = out.view?.combatants.find(c => c.name === name);
	assert.ok(found, `${name} should be in combat`);
	return found;
};
const effectNames = (out: CombatResult, name: string) => find(out, name).effects.map(e => e.name);
const fieldText = (out: CombatResult) => (out.embed?.fields ?? []).map(f => `${f.name}: ${f.value}`).join("\n");

const start = async (...names: string[]) => {
	const session = createSession();
	await session.act({ type: "start" });
	for (const [i, name] of names.entries()) {
		await session.act({ type: "add", combatant: creature(name), init: 20 - i * 5 });
	}
	return session;
};

const onEach = (...effects: unknown[]) => [{ type: "target", target: "each", effects }];

const tests: Record<string, () => Promise<void>> = {
	"initiative order, turns and rounds": async () => {
		const { act } = await start("Low", "Mid");
		const added = await act({ type: "add", combatant: creature("Top"), init: 25 });
		assert.deepEqual(added.view?.order.map(c => c.name), ["Top", "Low", "Mid"]);
		for (const c of added.view!.combatants) assert.ok(added.view!.summary.includes(`  ${c.summary}`));
		assert.match(find(added, "Top").summary, /^25: Top <30\/30 HP> \(AC 12\)$/);
		assert.equal(added.view?.current, null);

		const first = await act({ type: "next_turn" });
		assert.equal(first.view?.round, 1);
		assert.equal(first.view?.turn, 25);
		assert.equal(first.view?.current?.name, "Top");
		assert.equal(first.view?.next?.name, "Low");
		assert.match(first.turn_message ?? "", /^\*\*Initiative 25 \(round 1\)\*\*: Top \(<@\d+>\)\n```md\nTop <30\/30 HP> \(AC 12\)```$/);
		await act({ type: "next_turn" });
		await act({ type: "next_turn" });
		const wrapped = await act({ type: "next_turn" });
		assert.equal(wrapped.changed_round, true);
		assert.equal(wrapped.view?.round, 2);
		assert.equal(wrapped.view?.current?.name, "Top");

		const back = await act({ type: "previous_turn" });
		assert.equal(back.view?.round, 1);
		assert.equal(back.view?.current?.name, "Mid");
		assert.match(back.turn_message ?? "", /^\*\*Initiative 15 \(round 1\)\*\*: Mid /);
		assert.equal((await act({ type: "goto_turn", init: 20 })).view?.current?.name, "Low");
		assert.equal((await act({ type: "goto_turn", combatant: "mid" })).view?.current?.name, "Mid");
		assert.equal((await act({ type: "skip_rounds", rounds: 3 })).view?.round, 4);
	},

	"changing initiative keeps the current turn": async () => {
		const { act, fails } = await start("A", "B", "C");
		await act({ type: "next_turn" });
		await act({ type: "next_turn" });
		const moved = await act({ type: "update", combatant: "C", changes: { init: 99 } });
		assert.deepEqual(moved.view?.order.map(c => c.name), ["C", "A", "B"]);
		assert.equal(moved.view?.current?.name, "B");
		await fails({ type: "update", combatant: "B", changes: { init: 1 } }, /own turn/);
		await fails({ type: "remove", combatant: "B" }, /own turn/);
		const removed = await act({ type: "remove", combatant: "C" });
		assert.equal(removed.view?.current?.name, "B");
	},

	"rolled initiative, static scores, numbering and dynamic rerolls": async () => {
		const { act } = createSession();
		const started = await act({ type: "start", options: { dynamic: true, initscore: true, name: "Ambush" } });
		assert.deepEqual(started.combat?.options, { dynamic: true, initscore: true, name: "Ambush" });
		const goblins = await act({ type: "add", combatant: creature("Goblin"), count: 3 });
		assert.deepEqual(goblins.view?.combatants.map(c => c.name).sort(), ["Goblin", "Goblin2", "Goblin3"]);
		assert.ok(goblins.view?.combatants.every(c => c.init === 11));
		await act({ type: "set_options", options: { initscore: false } });
		const rolled = await act({ type: "add", combatant: creature("Orc"), args: "-b 100" });
		assert.ok(find(rolled, "Orc").init > 100);
		for (let i = 0; i < 4; i++) await act({ type: "next_turn" });
		const reroll = await act({ type: "next_turn" });
		assert.equal(reroll.changed_round, true);
		assert.match(reroll.messages[0], /New initiatives/);
		const restart = await act({ type: "reroll", restart: true, remove_effects: true });
		assert.equal(restart.view?.round, 0);
		assert.equal(restart.view?.current, null);
	},

	"effect durations tick on the right turn": async () => {
		const { act } = await start("A", "B");
		await act({ type: "next_turn" });
		const added = await act({ type: "add_effect", targets: ["B"], name: "Start", args: "-dur 1 -ac +2" });
		assert.equal(find(added, "B").ac, 14);
		assert.equal(find(added, "B").effects[0].remaining, 1);
		await act({ type: "add_effect", targets: ["B"], name: "End", args: "-dur 1 end" });
		await act({ type: "add_effect", targets: ["B"], name: "On A", args: "-dur 1 -tickon A" });
		await act({ type: "add_effect", targets: ["B"], name: "Forever" });

		const turnB = await act({ type: "next_turn" });
		assert.deepEqual(turnB.effects_removed.map(e => e.name), ["Start"]);
		assert.equal(find(turnB, "B").ac, 12);
		const turnA = await act({ type: "next_turn" });
		assert.deepEqual(turnA.effects_removed.map(e => e.name).sort(), ["End", "On A"]);
		assert.deepEqual(effectNames(turnA, "B"), ["Forever"]);
	},

	"IEffect from automation: passives, granted attacks and expiry": async () => {
		const { act } = await start("Mage", "Goblin");
		await act({ type: "next_turn" });
		const out = await act({
			type: "attack",
			targets: ["goblin"],
			attack: {
				name: "Curse",
				automation: onEach({
					type: "ieffect2",
					name: "Cursed",
					duration: 2,
					desc: "It hurts",
					effects: { ac_bonus: "-3", vulnerabilities: ["fire"], save_dis: ["dex"], to_hit_bonus: "1" },
					attacks: [{ attack: { name: "Lash Out", _v: 2, automation: onEach({ type: "damage", damage: "4[cold]" }) } }],
				}),
			},
		});
		assert.equal(out.embed?.title, "Mage attacks with a Curse!");
		assert.match(fieldText(out), /\*\*Effect\*\*: Cursed/);
		const goblin = find(out, "Goblin");
		assert.equal(goblin.ac, 9);
		assert.deepEqual(goblin.resistances.vuln, ["Fire"]);
		assert.equal(goblin.effects[0].description, "It hurts");
		assert.equal(goblin.attacks[0].effect_id, goblin.effects[0].id);

		const burned = await act({
			type: "attack",
			args: "-t goblin",
			attack: { name: "Flame", automation: onEach({ type: "damage", damage: "5[fire]" }) },
		});
		assert.equal(find(burned, "Goblin").hp, 20);

		await act({ type: "next_turn" });
		const lash = await act({ type: "attack", attack: "Lash Out", targets: ["Mage"] });
		assert.equal(find(lash, "Mage").hp, 26);
		await act({ type: "next_turn" });
		const ended = await act({ type: "next_turn" });
		assert.deepEqual(ended.effects_removed.map(e => e.name), ["Cursed"]);
		assert.equal(find(ended, "Goblin").ac, 12);
	},

	"legacy IEffect nodes": async () => {
		const { act } = await start("Mage", "Goblin");
		const out = await act({
			type: "attack",
			caster: "Mage",
			targets: ["Goblin"],
			attack: { name: "Old", automation: onEach({ type: "ieffect", name: "Slowed", duration: 3, effects: "-ac -2" }) },
		});
		assert.equal(find(out, "Goblin").ac, 10);
	},

	"Remove IEffect from a button, with its parent": async () => {
		const { act } = await start("Mage", "Goblin");
		await act({ type: "next_turn" });
		const cast = await act({
			type: "attack",
			targets: ["Goblin"],
			attack: {
				name: "Burning Bond",
				automation: onEach(
					{ type: "ieffect2", name: "Bond", target_self: true, conc: true, save_as: "bond" },
					{
						type: "ieffect2",
						name: "Burning",
						parent: "bond",
						buttons: [
							{
								label: "Burn",
								verb: "burns",
								style: "4",
								automation: [{ type: "target", target: "self", effects: [{ type: "damage", damage: "3[fire]" }] }],
							},
							{ label: "Put Out", automation: [{ type: "remove_ieffect", removeParent: "if_no_children" }] },
						],
					},
				),
			},
		});
		assert.equal(find(cast, "Mage").is_concentrating, true);
		const burning = find(cast, "Goblin").effects[0];
		assert.equal(burning.parent?.effect_id, find(cast, "Mage").effects[0].id);
		assert.deepEqual(burning.buttons.map(b => [b.label, b.style]), [["Burn", 4], ["Put Out", 1]]);

		const burn = await act({ type: "press_button", combatant: "Goblin", effect: burning.id, button: burning.buttons[0].id });
		assert.equal(burn.embed?.title, "Goblin burns!");
		assert.equal(find(burn, "Goblin").hp, 27);
		const out = await act({ type: "press_button", combatant: "Goblin", effect: "Burning", button: "Put Out" });
		assert.match(fieldText(out), /Removed Effect\*\*: Burning/);
		assert.deepEqual(out.effects_removed.map(e => e.name).sort(), ["Bond", "Burning"]);
	},

	"Remove IEffect from a granted attack": async () => {
		const { act } = await start("Mage", "Goblin");
		const automation = onEach({
			type: "ieffect2",
			name: "Charged",
			attacks: [{ attack: { name: "Discharge", _v: 2, automation: [{ type: "remove_ieffect" }] } }],
		});
		await act({ type: "attack", caster: "Mage", targets: ["Mage"], attack: { name: "Charge", automation } });
		const out = await act({ type: "attack", caster: "Mage", attack: "Discharge" });
		assert.deepEqual(effectNames(out, "Mage"), []);
	},

	"concentration conflicts and children": async () => {
		const { act } = await start("Mage", "Goblin");
		await act({ type: "add_effect", targets: ["Mage"], name: "Hex", args: "conc" });
		await act({ type: "add_effect", targets: ["Goblin"], name: "Hexed", args: "-parent \"Mage|Hex\"" });
		const out = await act({ type: "add_effect", targets: ["Mage"], name: "Bless", args: "conc" });
		assert.deepEqual(effectNames(out, "Mage"), ["Bless"]);
		assert.deepEqual(effectNames(out, "Goblin"), []);
		const cleared = await act({ type: "remove_effect", combatant: "Mage" });
		assert.deepEqual(effectNames(cleared, "Mage"), []);
	},

	"stacking effects": async () => {
		const { act } = await start("Mage");
		const attack = {
			name: "Stack",
			automation: onEach({ type: "ieffect2", name: "Rage", stacking: true, effects: { ac_bonus: "1" } }),
		};
		for (let i = 0; i < 3; i++) await act({ type: "attack", caster: "Mage", targets: ["Mage"], attack });
		const out = await act({ type: "view" });
		assert.deepEqual(effectNames(out, "Mage"), ["Rage", "Rage x2", "Rage x3"]);
		assert.equal(find(out, "Mage").ac, 15);
		const [first, ...stacks] = find(out, "Mage").effects;
		assert.ok(stacks.every(stack => stack.parent?.effect_id === first.id && !stack.buttons.length));
		const fewer = await act({ type: "remove_effect", combatant: "Mage", effect: "Rage x2" });
		assert.deepEqual(effectNames(fewer, "Mage"), ["Rage", "Rage x3"]);
		const none = await act({ type: "remove_effect", combatant: "Mage", effect: first.id });
		assert.deepEqual(effectNames(none, "Mage"), []);
	},

	"groups share a turn": async () => {
		const { act, fails } = await start("Hero");
		const add = (name: string) =>
			act({ type: "add", combatant: creature(name, { attacks: [{ name: "Bite", automation: [] }] }), init: 10, group: "Pack" });
		await add("Wolf A");
		const out = await add("Wolf B");
		assert.deepEqual(out.view?.order.map(c => [c.name, c.member_ids.length]), [["Hero", 1], ["Pack", 2]]);
		const moved = await act({ type: "update", combatant: "Pack", changes: { init: 30 } });
		assert.deepEqual(moved.view?.order.map(c => [c.name, c.init]), [["Pack", 30], ["Hero", 20]]);
		assert.equal(find(moved, "Wolf A").init, 30);
		await fails({ type: "update", combatant: "Wolf A", changes: { init: 1 } }, /from its group/);
		await act({ type: "goto_turn", combatant: "Wolf B" });
		const turn = await act({ type: "view" });
		assert.equal(turn.view?.current?.name, "Pack");
		assert.ok(find(turn, "Wolf A").is_current && find(turn, "Wolf B").is_current);
		await fails({ type: "attack", attack: "Bite" }, /group Pack/);

		const hit = await act({
			type: "attack",
			caster: "Hero",
			targets: ["Pack"],
			attack: { name: "Sweep", automation: onEach({ type: "damage", damage: "30" }) },
		});
		assert.equal(find(hit, "Wolf A").hp, 0);
		assert.equal(find(hit, "Wolf B").hp, 0);
		const gone = await act({ type: "next_turn" });
		assert.deepEqual(gone.view?.order.map(c => c.name), ["Hero"]);
		assert.equal(gone.messages.length, 2);

		await act({ type: "update", combatant: "Hero", changes: { group: "Party" } });
		const ungrouped = await act({ type: "update", combatant: "Hero", changes: { group: null } });
		assert.deepEqual(ungrouped.view?.order.map(c => [c.name, c.is_group]), [["Hero", false]]);
	},

	"only dead monsters are removed, unless turned off": async () => {
		const { act } = await start("Goblin");
		await act({ type: "add", kind: "common", combatant: creature("Crate"), init: 1 });
		await act({ type: "next_turn" });
		await act({ type: "update", combatant: "Goblin", changes: { hp: 0 } });
		await act({ type: "update", combatant: "Crate", changes: { hp: 0 } });
		await act({ type: "set_options", options: { deathdelete: false } });
		await act({ type: "next_turn" });
		assert.equal((await act({ type: "next_turn" })).view?.combatants.length, 2);
		await act({ type: "set_options", options: { deathdelete: true } });
		const out = await act({ type: "next_turn" });
		assert.deepEqual(out.view?.combatants.map(c => c.name), ["Crate"]);
		assert.equal(out.view?.current?.name, "Crate");
	},

	"direct changes to a combatant": async () => {
		const { act, fails } = await start("Goblin", "Orc");
		const out = await act({
			type: "update",
			combatant: "Goblin",
			changes: { name: "Boss", max_hp: 50, hp: 40, temp_hp: 5, ac: 18, notes: "angry", private: true, resistances: { Fire: "immune" } },
		});
		const boss = find(out, "Boss");
		assert.deepEqual([boss.max_hp, boss.hp, boss.temp_hp, boss.ac, boss.notes], [50, 40, 5, 18, "angry"]);
		assert.deepEqual(boss.resistances.immune, ["Fire"]);
		const hurt = find(await act({ type: "update", combatant: "Boss", changes: { modify_hp: -8 } }), "Boss");
		assert.deepEqual([hurt.hp, hurt.temp_hp], [37, 0]);
		await fails({ type: "update", combatant: "Boss", changes: { name: "Orc" } }, /already/);
	},

	"per-target arguments": async () => {
		const { act } = await start("Mage", "Goblin", "Orc");
		const attack = {
			name: "Zap",
			automation: onEach({ type: "attack", attackBonus: "0", hit: [{ type: "damage", damage: "5" }], miss: [] }),
		};
		const out = await act({ type: "attack", caster: "Mage", attack, args: "-t \"Goblin|hit\" -t \"Orc|miss\"" });
		assert.equal(find(out, "Goblin").hp, 25);
		assert.equal(find(out, "Orc").hp, 30);
	},

	"clear errors": async () => {
		const { act, fails } = createSession();
		await fails({ type: "next_turn" }, /no active combat/i);
		await act({ type: "start" });
		await fails({ type: "next_turn" }, /no combatants/i);
		await act({ type: "add", combatant: creature("Goblin#"), count: 2 });
		await fails({ type: "remove", combatant: "gob" }, /more than one combatant: /);
		await fails({ type: "remove", combatant: "dragon" }, /No combatant matches/);
		await fails({ type: "attack", attack: "Bite" }, /nobody's turn/);
		await fails({ type: "attack", caster: "Goblin1", attack: "Bite" }, /No attack matches/);
		const remove = { type: "remove_ieffect" };
		await fails({ type: "attack", caster: "Goblin1", attack: { name: "X", automation: [remove] } }, /without an active IEffect/);
		// inside a target, avrae reports the error in the embed and carries on
		const nested = await act({ type: "attack", caster: "Goblin1", targets: ["Goblin2"], attack: { name: "X", automation: onEach(remove) } });
		assert.match(fieldText(nested), /Error.*without an active IEffect/);
		const ended = await act({ type: "end" });
		assert.equal(ended.combat, null);
	},
};

/** Avrae's own test character when its checkout is next to this folder, else a minimal one in the same format. */
const loadCharacter = (): CharacterData => {
	const araUrl = new URL("../../avrae/tests/static/char-ara.json", import.meta.url);
	if (existsSync(araUrl))
		return JSON.parse(readFileSync(araUrl, "utf8"));
	return JSON.parse(avrae.pyodide.runPython(`
import json
from avrae_bridge import build_statblock, jsonable
json.dumps({
    **jsonable(build_statblock(json.loads(${JSON.stringify(JSON.stringify(creature("Ara", { hp: 30, temp_hp: 0 })))})).to_dict()),
    "_id": "1", "owner": "123", "upstream": "beyond-1", "active": True, "sheet_type": "beyond", "import_version": 18,
    "description": "", "image": "", "cvars": {}, "overrides": {}, "consumables": [], "live": None, "race": "Elf",
    "background": "Sage", "death_saves": {"successes": 0, "fails": 0},
})`) as string);
};

tests["player characters"] = async () => {
	const ara: CharacterData = { ...loadCharacter(), live: "beyond" };
	const { act, fails, characters, state } = createSession([ara]);
	await act({ type: "start" });
	await act({ type: "add", kind: "player", combatant: { owner: ara.owner, upstream: ara.upstream }, init: 12 });
	const hp = ara.hp as number;
	const out = await act({ type: "update", combatant: ara.name, changes: { modify_hp: -4 } });
	assert.equal(find(out, ara.name).hp, hp - 4);
	assert.equal(characters()[0].hp, hp - 4);
	assert.equal(characters()[0].live, "beyond");
	await act({ type: "next_turn" });
	await act({ type: "add_effect", targets: [ara.name], name: "Shield", args: "-dur 1 -ac +5" });
	assert.equal(find(await act({ type: "view" }), ara.name).ac, (ara.ac as number) + 5);
	await fails({ type: "add", kind: "player", combatant: ara }, /already exists/);
	const missing = await avrae.runCombat({ combat: state(), action: { type: "view" } });
	assert.ok(!missing.ok && /was not passed/.test(missing.error.message));
};

/** Attacks are validated and cleaned up the way `!a import` does it, before they run. */
tests["import validation"] = async () => {
	const { act, fails } = await start("Hero", "Goblin");
	const mark = (effect: Record<string, unknown>) => ({
		name: "Mark",
		automation: onEach({ type: "ieffect2", name: "Marked", ...effect }),
	});

	// an empty optional field is left out, so the effect lasts until it is removed, as in Discord
	const empty = await act({ type: "attack", caster: "Hero", targets: ["Goblin"], attack: mark({ duration: "", desc: "" }) });
	assert.doesNotMatch(fieldText(empty), /Error/);
	assert.deepEqual(find(empty, "Goblin").effects.map(e => [e.name, e.remaining, e.description]), [["Marked", null, null]]);

	// spaces around a value are trimmed
	const spaced = await act({ type: "attack", caster: "Hero", targets: ["Goblin"], attack: mark({ name: "Marked again", duration: " 2 " }) });
	assert.equal(find(spaced, "Goblin").effects.find(e => e.name === "Marked again")?.remaining, 2);

	// automation that Avrae refuses to import is not run
	await fails(
		{ type: "attack", caster: "Hero", targets: ["Goblin"], attack: { name: "Bad", automation: onEach({ type: "nope" }) } },
		/^This is not a valid attack: ```py\n1 validation error for AttackList\n/,
	);
	await fails({ type: "attack", caster: "Hero", attack: { name: "x".repeat(256), automation: [] } }, /not a valid attack[\s\S]*255/);
};

/**
 * Spells, and the descriptions and counters of features, come from D&D Beyond's licensed game data, which is not in the
 * bundle. Avrae then reports them as not found in the embed, the same way it does when an id is wrong.
 */
tests["licensed content"] = async () => {
	const ara: CharacterData = { ...loadCharacter(), consumables: [] };
	const { act, fails } = createSession([ara]);
	await act({ type: "start" });
	await act({ type: "add", kind: "player", combatant: { owner: ara.owner, upstream: ara.upstream }, init: 20 });
	await act({ type: "add", combatant: creature("Goblin"), init: 10 });
	const run = async (caster: string, automation: unknown[]) =>
		fieldText(await act({ type: "attack", caster, targets: ["Goblin"], attack: { name: "X", automation } }));
	const ability = { id: 75, typeId: 12168134 }; // a class feature

	assert.equal(await run("Goblin", [{ type: "spell", id: 2102 }]), "Meta: **Error**: Spell 2102 not found.");
	assert.equal(await run("Goblin", onEach({ type: "spell", id: 2102, level: 3 })), "Meta: **Error**: Spell 2102 not found.");
	assert.equal(await run("Goblin", [{ type: "text", text: ability }]), "Effect: **Error**: Invalid entity specified in text.");

	const counter = { type: "counter", counter: ability, amount: "1", errorBehaviour: "warn" };
	assert.equal(await run(ara.name, [counter]), "Meta: **Warning**: Could not use counter - Invalid ability specified in AbilityReference!");
	assert.equal(await run("Goblin", [counter]), "Meta: **Warning**: Could not use counter - The caster does not have custom counters.");
	assert.equal(await run(ara.name, [{ ...counter, errorBehaviour: "ignore" }]), "");
	// as after `!a import`: the validation fills in null for a missing errorBehaviour, which Avrae then treats as ignore
	assert.equal(await run(ara.name, [{ ...counter, errorBehaviour: undefined }]), "");
	await fails(
		{ type: "attack", caster: ara.name, targets: ["Goblin"], attack: { name: "X", automation: [{ ...counter, errorBehaviour: "raise" }] } },
		/^Could not use counter: Invalid ability specified in AbilityReference!$/
	);
};

tests["built-in variables and cvars"] = async () => {
	const cvars = { myBonus: "5", dice: "2d1", title: "Sir Bob" };
	const ara: CharacterData = { ...loadCharacter(), cvars };
	const { act } = createSession([ara]);
	await act({ type: "start" });
	await act({ type: "add", kind: "player", combatant: ara, init: 12 });
	await act({ type: "add", combatant: creature("Goblin"), init: 1 });
	const run = async (caster: string, automation: unknown[]) =>
		fieldText(await act({ type: "attack", caster, targets: ["Goblin"], attack: { name: "X", automation } }));
	const text = (value: string) => [{ type: "text", text: value }];

	for (const caster of [ara.name, "Goblin"]) {
		const names = editorHintsGlobal.map(hint => `{${hint.name}}`).join(" ");
		assert.match(await run(caster, text(names)), /^Effect: -?\d+(?: -?\d+)*$/, `every built-in variable has a value for ${caster}`);
	}
	assert.match(await run("Goblin", text("{strengthMod} {dexterity} {proficiencyBonus}")), /: 3 12 2$/);

	assert.match(await run(ara.name, text("{title}: {myBonus}")), /Sir Bob: 5/);
	assert.match(await run(ara.name, onEach({ type: "damage", damage: "{dice}+{myBonus}" })), /`7`/);
	const attack = (attackBonus: string) => onEach({ type: "attack", attackBonus, hit: [], miss: [] });
	assert.match(await run(ara.name, attack("myBonus")), /\+ 5 = /);
	assert.match(await run(ara.name, attack("int(myBonus) + 2")), /\+ 7 = /);
	assert.match(await run(ara.name, attack("myBonus + 2")), /cannot be interpreted/); // cvars are text
	assert.match(await run("Goblin", text("{myBonus}")), /\{myBonus\}/); // only the character has them
};

tests["Bestiary Builder creatures"] = async () => {
	const statblock: Statblock = structuredClone(defaultStatblock);
	statblock.description.name = "Ember Mage";
	statblock.defenses.hp.override = 44;
	statblock.defenses.ac.ac = 13;
	statblock.defenses.resistances = ["fire"];
	statblock.abilities.stats.int = 18;
	statblock.abilities.saves.dex.isProficient = true;
	statblock.spellcasting.casterSpells.spellCastingAbility = "int";
	statblock.spellcasting.casterSpells.spellList[0] = ["Fire Bolt"];
	const save = { type: "save", stat: "dex", fail: [{ type: "damage", damage: "1 [fire]" }], success: [] };
	const burst = { name: "Burst", automation: onEach(save) }; // no _v, as older creatures have
	statblock.features.actions = [{ name: "Burst", description: "Burns.", automation: burst as never }];

	const { act, fails } = createSession();
	await act({ type: "start" });
	const exported = getCreatureData(statblock);
	const added = await act({ type: "add", creature: exported, init: 20 });
	const mage = find(added, "Ember Mage");
	assert.deepEqual([mage.hp, mage.max_hp, mage.ac, mage.kind], [44, 44, 13, "monster"]);
	assert.deepEqual(mage.resistances.resist.map(r => r.toLowerCase()), ["fire"]);
	assert.deepEqual(mage.attacks.map(a => a.name), ["Burst"]);
	await act({ type: "add", creature: exported, name: "Copy#", count: 2, init: 10 });
	const used = await act({ type: "attack", caster: "Ember Mage", attack: "Burst", targets: ["Copy1", "Copy2"] });
	assert.match(fieldText(used), /\*\*DC\*\*: 14/); // 8 + 4 int + 2 proficiency
	assert.match(fieldText(used), /DEX Save.*\+ 2 = /); // proficient

	// act() also checks that the combat can be loaded again
	const common = await act({ type: "add", kind: "common", creature: exported, name: "Dummy", init: 5 });
	assert.equal(find(common, "Dummy").kind, "common");

	const broken = { ...exported, actions: [{ name: "Bad", description: "", automation: { name: "Bad", automation: [{ type: "nope" }] } }] };
	await fails({ type: "add", creature: broken }, /./);
	await fails({ type: "add", creature: { ...exported, hp: undefined } }, /could not be read/);
};

let failed = 0;
for (const [name, test] of Object.entries(tests)) {
	try {
		await test();
		console.log(`ok    ${name}`);
	}
	catch (error) {
		failed++;
		console.error(`FAIL  ${name}\n`, error);
	}
}
console.log(`${Object.keys(tests).length - failed}/${Object.keys(tests).length} passed, python ${avrae.pyodide.runPython("import sys; sys.version.split()[0]")}`);
process.exit(failed ? 1 : 0);
