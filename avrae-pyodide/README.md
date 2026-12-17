# avrae-pyodide

Runs Avrae's **real, unmodified** `Automation.run()` (`cogs5e/models/automation`) in the browser via Pyodide.
JSON in (automation + caster + targets + arg string) → JSON out (the Discord-style embed, the structured
`AutomationResult` tree, and the updated caster/target state).

## How it works

Avrae's automation package imports a lot of bot infrastructure at module scope (disnake, motor, redis, aiohttp, …)
that it never uses while executing. Rather than fork Avrae, `py/avrae_shim.py` installs an import hook that:

* replaces those third-party modules with permissive stubs (`disnake`, `motor`, `pymongo`, `pydantic`, …),
* provides *real* minimal implementations of what automation actually touches: `disnake.Embed`, discord.py's
  `StringView` (used by Avrae's argument parser), `escape_markdown`,
* stubs the Discord cog `cogs5e.initiative.cog`,
* re-creates `ast.Num/Str/Bytes/NameConstant/Ellipsis` (removed in Python 3.14, still used by `draconic`).

`py/avrae_bridge.py` then builds real `StatBlock`s, real `ParsedArguments`, a real embed, and awaits
`Automation.run(...)`. Everything (Avrae subset + d20 + lark + cachetools + draconic + pyyaml) is packed into one
~400 KB zip, so there are **no runtime `micropip` installs** and no network access besides Pyodide itself.

## Layout

```
py/avrae_shim.py        import hooks + stubs
py/avrae_shim_real.py   Embed, StringView, escape_markdown
py/avrae_bridge.py      run_automation(json) -> json   (runs inside Pyodide)
scripts/build_bundle.py builds public/avrae-bundle.zip from an avrae checkout
src/avraeRunner.ts      loadAvrae() -> { run }          (main-thread API)
src/avrae.worker.ts     worker that hosts the runtime
src/avraeClient.ts      createAvraeClient() -> { ready, run, terminate }   (use this in your app)
scripts/smoke-test.ts   end-to-end test under Node + real Pyodide
```

## Build the bundle

```bash
git clone https://github.com/avrae/avrae ../avrae
pip install d20==1.1.2 cachetools lark-parser pyyaml git+https://github.com/avrae/draconic@master
npm install
npm run build:bundle      # -> public/avrae-bundle.zip (records the avrae commit inside)
npm run test:smoke
```

Re-run `build:bundle` against a newer checkout to upgrade; it re-discovers the import closure automatically.

## Use it

```ts
import { createAvraeClient } from "./src/avraeClient";

const avrae = createAvraeClient({ bundleUrl: "/avrae-bundle.zip" });
await avrae.ready; // ~3s first load, then runs are fast

const out = await avrae.run({
  title: "Longsword",
  caster: { name: "Thorn", ac: 16, max_hp: 30, stats: { prof_bonus: 2, strength: 16, dexterity: 12,
            constitution: 14, intelligence: 10, wisdom: 10, charisma: 10 } },
  targets: [{ name: "Goblin", ac: 12, max_hp: 7, stats: { /* ... */ } }],
  args: "adv -d 1d4",
  automation: [
    { type: "target", target: "each", effects: [
      { type: "attack", attackBonus: "5",
        hit: [{ type: "damage", damage: "1d8+{strengthMod}[slashing]" }], miss: [] },
    ] },
  ],
});

if (out.ok) {
  console.log(out.embed.fields);      // same fields Discord users would see
  console.log(out.targets[0].hp);     // post-run state to persist
} else {
  console.error(out.error.message);   // user_facing: true for bad automation/args
}
```

Caster/target objects use the shape of Avrae's `StatBlock.to_dict()`; only `name` is required (`stats`, `levels`,
`skills`, `saves`, `resistances`, `spellbook`, `ac`, `max_hp`, `hp`, `temp_hp`, … are optional).
`options` supports `ab_override`, `dc_override`, `spell_override`, `spell_level_override`, `crit_type` (0–3),
`allow_caster_ieffects`, `allow_target_ieffects`.

## What works / what doesn't (yet)

Works: Target, Attack, Save, Damage, Temp HP, Roll, Variable, Text (plain strings), Condition, Check, Use Counter
(against caster counters), arg parsing (`adv`, `-d`, `-b`, `-dc`, `-t`, `-f`, `-phrase`, …), draconic `{}` / `<>`
evaluation, resistances, crits, embed building.

Not wired up (needs data/services the browser doesn't have):

* **Gamedata / compendium** – Cast Spell effects and `Text` nodes that reference a spell/item by id report "not found".
  To support them, load Avrae's compendium JSON into `gamedata.compendium` before running.
* **Initiative effects** – IEffect / Remove IEffect need a `Combat`; `combat=None` is passed.
* Persistence and DDB/Dicecloud syncing; DM-ing (`pm_queue`) is silently ignored.
* The bot's licensing (`ctx.bot.ddb`) is stubbed to "everything accessible".

## Python / Pyodide versions

Verified on Pyodide **314.0.8 (Python 3.14)** and **0.27.7 (Python 3.12)** and on native CPython 3.12.

## License note

Avrae is **GPL-3.0**. Serving the bundle to browsers distributes Avrae's code, so the app that ships it needs to be
GPL-compatible (and offer source). `draconic`, `d20`, `lark-parser` and PyYAML are MIT.
