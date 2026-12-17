import { loadPyodide, type PyodideInterface } from "pyodide";
import type { CombatOutput, CombatPayload } from "./combatTypes";

// ---- types ---------------------------------------------------------------------------------------------------

/** Same shape as avrae's StatBlock.to_dict(); only `name` is required. */
export interface StatBlockData {
  name: string;
  stats?: {
    prof_bonus: number;
    strength: number;
    dexterity: number;
    constitution: number;
    intelligence: number;
    wisdom: number;
    charisma: number;
  };
  ac?: number;
  max_hp?: number;
  hp?: number;
  temp_hp?: number;
  creature_type?: string;
  [key: string]: unknown; // levels, skills, saves, resistances, spellbook, attacks...
}

export interface AutomationOptions {
  ab_override?: number;
  dc_override?: number;
  spell_override?: number;
  spell_level_override?: number;
  /** 0 normal, 1 max+add, 2 double all, 3 double dice */
  crit_type?: 0 | 1 | 2 | 3;
  allow_caster_ieffects?: boolean;
  allow_target_ieffects?: boolean;
  author_name?: string;
}

export interface RunPayload {
  /** The automation JSON: a list of effect objects. */
  automation: unknown[];
  caster: StatBlockData;
  targets?: Array<StatBlockData | string>;
  /** Raw avrae argument string, e.g. `adv -d 1d4 -t Goblin`. */
  args?: string;
  title?: string;
  options?: AutomationOptions;
}

export interface EmbedField {
  name: string;
  value: string;
  inline: boolean;
}

export interface EmbedData {
  title?: string;
  description?: string;
  color?: number;
  fields: EmbedField[];
  footer?: { text?: string; icon_url?: string };
}

export interface RunFailure {
  ok: false;
  error: { type: string; message: string; user_facing: boolean };
}

export type RunOutput =
  | {
      ok: true;
      embed: EmbedData;
      /** The structured AutomationResult tree (attack/save/damage/... nodes). */
      result: Record<string, unknown>;
      caster_needs_commit: boolean;
      /** Post-run state: persist hp/temp_hp/counters from here. */
      caster: StatBlockData;
      targets: Array<StatBlockData | string>;
    }
  | RunFailure;

export interface AvraeRuntime {
  pyodide: PyodideInterface;
  avraeCommit: string;
  run: (payload: RunPayload) => Promise<RunOutput>;
  runCombat: (payload: CombatPayload) => Promise<CombatOutput>;
}

export interface LoadOptions {
  /** URL (or absolute path under Node) of avrae-bundle.zip, produced by scripts/build_bundle.py. */
  bundleUrl: string;
  /** Where pyodide.asm.wasm etc. live. Defaults to the jsDelivr CDN matching the installed pyodide version. */
  indexURL?: string;
  /** Test hook: supply the bundle bytes directly instead of fetching them. */
  bundleBytes?: ArrayBuffer | Uint8Array;
}

// ---- loader --------------------------------------------------------------------------------------------------

const SITE_DIR = "/avrae_site";

const fetchBundle = async (url: string): Promise<ArrayBuffer> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.status}`);
  return response.arrayBuffer();
};

export const loadAvrae = async (options: LoadOptions): Promise<AvraeRuntime> => {
  const pyodide = await loadPyodide(options.indexURL ? { indexURL: options.indexURL } : undefined);

  const raw = options.bundleBytes ?? (await fetchBundle(options.bundleUrl));
  // Normalise to a plain Uint8Array: unpackArchive rejects subclasses such as Node's Buffer.
  const bytes = new Uint8Array(raw as ArrayBufferLike);
  pyodide.unpackArchive(bytes, "zip", { extractDir: SITE_DIR });
  pyodide.runPython(`import sys; sys.path.insert(0, ${JSON.stringify(SITE_DIR)})`);

  // First import wires up the stubs and imports the real avrae modules (the slow part: ~1s).
  const bridge = pyodide.pyimport("avrae_bridge");
  const combatBridge = pyodide.pyimport("avrae_combat");
  const avraeCommit = (pyodide.FS.readFile(`${SITE_DIR}/AVRAE_COMMIT`, { encoding: "utf8" }) as string).trim();

  const run = async (payload: RunPayload): Promise<RunOutput> => {
    // run_automation is an async Python function: calling it returns an awaitable PyProxy.
    const json = (await bridge.run_automation(JSON.stringify(payload))) as string;
    return JSON.parse(json) as RunOutput;
  };

  const runCombat = async (payload: CombatPayload): Promise<CombatOutput> => {
    const json = (await combatBridge.run_combat_action(JSON.stringify(payload))) as string;
    return JSON.parse(json) as CombatOutput;
  };

  return { pyodide, avraeCommit, run, runCombat };
};
