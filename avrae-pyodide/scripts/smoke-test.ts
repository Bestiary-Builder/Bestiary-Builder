import { readFileSync } from "node:fs";
import { loadAvrae, type RunPayload } from "../src/avraeRunner";

const stats = (str: number, dex: number) => ({
  prof_bonus: 2, strength: str, dexterity: dex, constitution: 12, intelligence: 10, wisdom: 10, charisma: 10,
});

const payload: RunPayload = {
  title: "Fireball-ish Longsword",
  caster: { name: "Thorn", ac: 16, max_hp: 30, stats: stats(16, 12) },
  targets: [{ name: "Goblin", ac: 12, max_hp: 30, stats: stats(8, 14) }],
  args: "hit -dc 13  -t goblin",
  automation: [
    { type: "target", target: "all", effects: [
      { type: "save", stat: "dex",
        fail: [{ type: "damage", damage: "2d6[fire]" }],
        success: [{ type: "damage", damage: "1d6[fire]" }] },
    ] },
    { type: "target", target: "each", effects: [
      { type: "attack", attackBonus: "5",
        hit: [{ type: "damage", damage: "1d8+{strengthMod}[slashing]" }], miss: [] },
    ] },
    { type: "text", text: "{caster.name} fights {len(targets)} foe(s)." },
  ],
};

const main = async () => {
  const t0 = Date.now();
  const avrae = await loadAvrae({
    bundleUrl: "",
    bundleBytes: readFileSync(new URL("../public/avrae-bundle.zip", import.meta.url)),
  });
  console.log(`loaded in ${Date.now() - t0}ms (avrae ${avrae.avraeCommit.slice(0, 10)})`);

  const out = await avrae.run(payload);
  console.log(JSON.stringify(out.ok ? { embed: out.embed, goblinHp: (out.targets[0] as any).hp } : out, null, 1));

  const bad = await avrae.run({ ...payload, automation: [{ type: "damage", damage: "1d8+nope+" }] });
  console.log("error path:", JSON.stringify(bad));
};

main();
