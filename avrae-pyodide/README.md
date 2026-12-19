# avrae-pyodide

Runs Avrae's **real, unmodified** `Automation.run()` (`cogs5e/models/automation`) in the browser via Pyodide.
JSON in (automation + caster + targets + arg string) → JSON out (the Discord-style embed, the structured
`AutomationResult` tree, and the updated caster/target state).

It also runs Avrae's real `Combat`: initiative order, turns, groups and initiative effects. See [Combat](#combat).

## How it works

Avrae's automation package imports a lot of bot infrastructure at module scope (disnake, motor, redis, aiohttp, …)
that it never uses while executing. Rather than fork Avrae, `py/avrae_shim.py` installs an import hook that:

* replaces those third-party modules with permissive stubs (`disnake`, `motor`, `pymongo`, …),
* provides *real* minimal implementations of what automation actually touches: `disnake.Embed`, discord.py's
  `StringView` (used by Avrae's argument parser), `escape_markdown` and `disnake.ButtonStyle`,
* stubs the Discord cog `cogs5e.initiative.cog`,
* re-creates `ast.Num/Str/Bytes/NameConstant/Ellipsis` (removed in Python 3.14, still used by `draconic`).

`py/avrae_bridge.py` then builds real `StatBlock`s, real `ParsedArguments`, a real embed, and awaits
`Automation.run(...)`. `py/avrae_combat.py` does the same for combat. Attacks are first validated and cleaned up by Avrae's `automation-common` models, as
`!a import` does: an empty optional field such as `duration: ""` becomes `null`, and automation that Avrae would refuse
to import is an error with its message. Everything (Avrae subset + d20 + lark + cachetools + draconic + pyyaml +
pydantic v1 as plain Python + automation-common) is packed into one ~600 KB zip, so there are **no runtime `micropip` installs** and no network access besides Pyodide itself.

## Layout

```
py/avrae_shim.py        import hooks + stubs
py/avrae_shim_real.py   Embed, StringView, escape_markdown, ButtonStyle
py/avrae_bridge.py      run_automation(json) -> json   (runs inside Pyodide)
py/avrae_combat.py      run_combat_action(json) -> json (runs inside Pyodide)
scripts/build_bundle.py builds assets/avrae-bundle.zip from an avrae checkout
src/avraeRunner.ts      loadAvrae() -> { run, runCombat }   (main-thread API)
src/combatTypes.ts      types and docs for every combat action and result
src/avrae.worker.ts     worker that hosts the runtime
src/avraeClient.ts      createAvraeClient() -> { ready, run, runCombat, terminate }   (use this in your app)
scripts/smoke-test.ts   end-to-end automation test under Node + real Pyodide
scripts/combat-test.ts  end-to-end combat tests under Node + real Pyodide
```

## Build the bundle

```bash
git clone https://github.com/avrae/avrae ../avrae
pip install d20==1.1.2 cachetools lark-parser pyyaml git+https://github.com/avrae/draconic@master \
  "pydantic>=1.10.26,<2" git+https://github.com/avrae/automation-common@v4.4.0
npm install
npm run build:bundle      # -> assets/avrae-bundle.zip (records the avrae commit inside)
npm run test:smoke
npm run test:combat
```

Re-run `build:bundle` against a newer checkout to upgrade; it re-discovers the import closure automatically.

## Use it

```ts
import { createAvraeClient } from "./src/avraeClient";

const avrae = createAvraeClient({ bundleUrl: "/avrae-bundle.zip" });
await avrae.ready; // ~3s first load, then runs are fast

const out = await avrae.run({
	title: "Longsword",
	caster: { name: "Thorn", ac: 16, max_hp: 30, stats: { prof_bonus: 2, strength: 16, dexterity: 12, constitution: 14, intelligence: 10, wisdom: 10, charisma: 10 } },
	targets: [{ name: "Goblin", ac: 12, max_hp: 7, stats: { /* ... */ } }],
	args: "adv -d 1d4",
	automation: [
		{ type: "target", target: "each", effects: [
			{ type: "attack", attackBonus: "5", hit: [{ type: "damage", damage: "1d8+{strengthMod}[slashing]" }], miss: [] },
		] },
	],
});

if (out.ok) {
	console.log(out.embed.fields); // same fields Discord users would see
	console.log(out.targets[0].hp); // post-run state to persist
}
else {
	console.error(out.error.message); // user_facing: true for bad automation/args
}
```

Caster/target objects use the shape of Avrae's `StatBlock.to_dict()`; only `name` is required (`stats`, `levels`,
`skills`, `saves`, `resistances`, `spellbook`, `ac`, `max_hp`, `hp`, `temp_hp`, … are optional).
`options` supports `ab_override`, `dc_override`, `spell_override`, `spell_level_override`, `crit_type` (0–3),
`allow_caster_ieffects`, `allow_target_ieffects`.

## Combat

`runCombat` applies one action to a saved combat and returns the updated one. Nothing is kept between calls, so you
decide where the state lives. `combat` is Avrae's own `Combat.to_dict()`: store it as is and pass it back.

```ts
const started = await avrae.runCombat({ action: { type: "start", options: { name: "Ambush" } } });
if (!started.ok)
	throw new Error(started.error.message);

const added = await avrae.runCombat({
	combat: started.combat,
	action: { type: "add", combatant: { name: "Goblin", ac: 15, max_hp: 7, attacks: [/* AttackModel */] }, count: 3 },
});
```

| Action | What it does |
| --- | --- |
| `start`, `end`, `view` | Begin, finish, or only read a combat |
| `add`, `remove`, `update` | Combatants: monsters, generic ones or players, optionally in a group |
| `next_turn`, `previous_turn`, `goto_turn`, `skip_rounds`, `reroll` | Turns and rounds |
| `set_options` | Dynamic initiative, removing dead monsters, static initiative, name |
| `add_effect`, `remove_effect` | Initiative effects by hand, with the arguments of `!init effect` |
| `attack` | A combatant's attack by name, or any attack object. This is how IEffect automation runs |
| `press_button` | A button granted by an effect |

`add` takes a statblock in `combatant`, or one creature of Bestiary Builder's Avrae export in `creature` (the result of
`getCreatureData` from `shared`). Avrae's own bestiary importer reads the latter, and validates its automation as in
Discord. Automation that cannot be read is an error.

Every result has:

* `combat` and `characters`, to persist.
* `view`, for display: turn order, AC, max HP and resistances *including* effects, time left on effects, and the
  attacks and buttons each combatant has.
* `effects_added` and `effects_removed`, which include effects that ran out, and `messages` in Avrae's wording.
* `embed` and `result` for `attack` and `press_button`, as with `run`.

On `ok: false` nothing has changed, so keep the combat you passed in. Errors inside a Target node do not fail the
action: as in Discord, Avrae shows them in the embed's Meta field and carries on.

Things to know:

* **Remove IEffect** needs an effect to act on, so it only works from an attack or button that an effect granted.
* **Dead monsters** are removed at the end of their own turn. Turn this off with `deathdelete: false`.
* **Going back a turn** does not bring back effects that ended. Keep the previous `combat` if you want a real undo.
* **Names** that match several combatants are an error, where Discord would ask. Pass the id from `view` to be sure.
* **Players** need a full Avrae character (`Character.to_dict()`) in `characters` on every call. HP, spell slots and
  counters are saved there and not in `combat`. Nothing is synced to D&D Beyond or Dicecloud.

## What works / what doesn't (yet)

Works: Target, Attack, Save, Damage, Temp HP, Roll, Variable, Text (plain strings), Condition, Check, Use Counter
(against caster counters), arg parsing (`adv`, `-d`, `-b`, `-dc`, `-t`, `-f`, `-phrase`, …), draconic `{}` / `<>`
evaluation, resistances, crits, embed building. In combat also IEffect and Remove IEffect, with passive effects, granted
attacks and buttons, durations, concentration, stacking and parent effects.

Not wired up (needs data/services the browser doesn't have):

* **Gamedata / compendium** – Cast Spell effects and `Text` nodes that reference a spell/item by id report "not found".
  To support them, load Avrae's compendium JSON into `gamedata.compendium` before running.
* **Concentration from casting a spell** – it depends on Cast Spell, so on the same data. Use `conc` on the effect instead.
* **`run()` outside combat** – it still passes `combat=None`, so IEffect is only described in the embed. Use `runCombat`.
* Who may press a button or end a turn is not checked, as there are no Discord users or roles.
* Persistence and DDB/Dicecloud syncing; DM-ing (`pm_queue`) is silently ignored.
* The bot's licensing (`ctx.bot.ddb`) is stubbed to "everything accessible".

## Python / Pyodide versions

Verified on Pyodide **314.0.8 (Python 3.14)** and **0.27.7 (Python 3.12)**.

## License note

The repository's root `LICENSE.md` is **MPL-2.0**; it does not replace upstream licenses for bundled code.
`assets/avrae-bundle.zip` ships complete upstream license texts and copyright notices under `LICENSES/`, plus
`LICENSES/manifest.json` identifying their sources. Avrae's included license is **GPL version 3**; d20,
lark-parser, cachetools, draconic and PyYAML include **MIT** terms. Distributing this archive (including serving
it to browsers) carries the upstream licenses' obligations, including applicable GPL corresponding-source
requirements. Including notices alone does not resolve application-level license compatibility or all
source-distribution obligations.

`build_bundle.py` collects license and copyright notices from the Avrae checkout and installed Python
dependencies. Building requires distribution metadata and nonempty license files for every dependency;
missing required notices abort the build.
