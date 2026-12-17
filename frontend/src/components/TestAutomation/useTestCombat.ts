import type { TestCaster } from "./data";
import type { AvraeCharacter } from "@/components/Characters/utils";
import type { EmbedData } from "~/avrae-pyodide/src/avraeRunner";
import type { AddCreatureOptions, CharacterData, CombatAction, CombatPayload, CombatResult, CombatState, CombatView } from "~/avrae-pyodide/src/combatTypes";
import type { Statblock } from "~/shared";
import { StorageSerializers, useLocalStorage } from "@vueuse/core";
import { computed, inject, onUnmounted, ref, shallowRef } from "vue";
import { useToast } from "@/utils/app/toast";
import { createAvraeClient } from "~/avrae-pyodide/src/avraeClient";
import { getCreatureData } from "~/shared";
import { createErrorEmbed, createLeftoverEmbed, highlightErrors } from "./automationErrors";
import { createFallbackMonster, defaultTargets, testCasterKey } from "./data";

type AvraeClient = Awaited<ReturnType<typeof createAvraeClient>>;
export interface LogEntry { id: number; embed: Partial<EmbedData> }

interface SavedScene {
	combat: CombatState;
	/** Player characters live outside of the combat, as in Avrae. These copies are never sent back to Avrae. */
	characters: CharacterData[];
	/** See `getCasterKey`, or null if that caster could not be used. */
	casterKey: string | null;
	casterId: string;
}

const MAX_UNDO = 30;
const MAX_LOG = 50;
const AUTOMATION_ACTIONS: CombatAction["type"][] = ["attack", "press_button"];
const TURN_ACTIONS: CombatAction["type"][] = ["next_turn", "goto_turn", "skip_rounds"];

/** The worker cannot receive Vue's reactive proxies. */
const toPlain = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export const createAddAction = (statblock: Statblock, options: AddCreatureOptions): CombatAction =>
	({ type: "add", creature: getCreatureData(statblock), ...options });

/** Avrae refuses a name that is in use, and replaces # with the first free number. */
export const getFreeName = (name: string, takenNames: string[]) =>
	takenNames.some(taken => taken.toLowerCase() === name.toLowerCase()) ? `${name}#` : name;

/**
 * A saved combat is only continued for the same caster. The statistics and cvars are part of the key, because a saved
 * combat has its own copy of the caster, which would be out of date when they change. Features and attacks are not part
 * of it, because those change all the time while testing.
 */
const getCasterKey = (caster: TestCaster | null) => {
	if (caster?.type === "creature") {
		const { features: _, ...statistics } = caster.statblock;
		return `creature:${caster.id}:${JSON.stringify(statistics)}`;
	}
	if (caster?.type === "character") {
		const { upstream, cvars, stats, levels, saves, skills, ac, max_hp, resistances, spellbook } = caster.character;
		return `character:${upstream}:${JSON.stringify({ cvars, stats, levels, saves, skills, ac, max_hp, resistances, spellbook })}`;
	}
	return "fallback";
};

/** The names of the variables that players made themselves. */
const getCvars = (characters: CharacterData[]) => characters.flatMap(({ cvars }) => Object.keys(cvars ?? {}));

/** One test combat, run by Avrae in a Web Worker and kept in local storage between pages. */
export const useTestCombat = () => {
	const { addToast } = useToast();

	const pageCaster = inject(testCasterKey, ref(null));
	const saved = useLocalStorage<SavedScene | null>("testAutomationCombat", null, {
		shallow: true,
		serializer: StorageSerializers.object
	});
	const view = shallowRef<CombatView | null>(null);
	const log = shallowRef<LogEntry[]>([]);
	const history = shallowRef<SavedScene[]>([]);
	const loading = ref(false);
	const busy = ref(false);

	let client: AvraeClient | null = null;
	let nextLogId = 0;

	const getMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

	const showError = (error: unknown) => {
		addToast(getMessage(error), { color: "error", timeout: 8000 });
	};

	const addToLog = (embeds: Partial<EmbedData>[]) => {
		log.value = [...log.value, ...embeds.map(embed => ({ id: nextLogId++, embed }))].slice(-MAX_LOG);
	};

	const describeResult = (action: CombatAction, { messages, effects_removed, embed, characters }: CombatResult) => {
		const cvars = getCvars(characters);
		const lines = [...messages];
		if (TURN_ACTIONS.includes(action.type))
			lines.push(...effects_removed.map(e => `${e.name} ended on ${e.combatant}.`));
		return [
			embed && highlightErrors(embed, cvars),
			embed && createLeftoverEmbed(embed, cvars),
			lines.length ? { description: lines.join("\n") } : null
		].filter(entry => !!entry);
	};

	/** Throws if Avrae rejects the action. Nothing is saved or shown yet. */
	const request = async ({ combat, characters }: Pick<CombatPayload, "combat" | "characters">, action: CombatAction) => {
		if (!client)
			throw new Error("Avrae has not been loaded yet.");
		const out = await client.runCombat(toPlain({ combat, characters, action }));
		if (!out.ok)
			throw new Error(out.error.user_facing ? out.error.message : `This could not be read (${out.error.type}: ${out.error.message}).`);
		return out;
	};

	const show = ({ casterKey, casterId }: Pick<SavedScene, "casterKey" | "casterId">, out: CombatResult) => {
		saved.value = { casterKey, casterId, combat: out.combat!, characters: out.characters };
		view.value = out.view;
	};

	/** Ignores the task while another one is running, and shows its errors as a toast. */
	const exclusively = async (task: () => Promise<void>) => {
		if (busy.value)
			return;
		busy.value = true;
		try {
			await task();
		}
		catch (error) {
			showError(error);
		}
		finally {
			busy.value = false;
		}
	};

	/** A failed automation is shown in the log, where it stays visible, and any other error as a toast. */
	const act = async (action: CombatAction) => exclusively(async () => {
		const before = saved.value;
		if (!before)
			return;
		try {
			const out = await request(before, action);
			show(before, out);
			history.value = [...history.value, before].slice(-MAX_UNDO);
			addToLog(describeResult(action, out));
		}
		catch (error) {
			if (!AUTOMATION_ACTIONS.includes(action.type))
				throw error;
			addToLog([createErrorEmbed(action, getMessage(error), getCvars(before.characters))]);
		}
	});

	const addCaster = async (empty: CombatResult, caster: TestCaster | null) => {
		if (caster?.type === "character") {
			const character = caster.character as AvraeCharacter & CharacterData;
			return request({ ...empty, characters: [character] }, { type: "add", kind: "player", combatant: character, init: 20 });
		}
		return request(empty, createAddAction(caster?.statblock ?? createFallbackMonster(), { init: 20 }));
	};

	/** The caster against the default targets, with the caster's turn first. */
	const startNewCombat = async () => {
		const caster = pageCaster.value;
		let casterKey: string | null = getCasterKey(caster);
		let out = await request({}, { type: "start", options: { name: "Test combat" } });
		try {
			out = await addCaster(out, caster);
		}
		catch (error) {
			if (!caster)
				throw error;
			addToast(`This ${caster.type} could not be loaded, so a test monster is used instead. ${getMessage(error)}`, { color: "warning", timeout: 10000 });
			casterKey = null;
			out = await addCaster(out, null);
		}

		const { id: casterId, name: casterName } = out.view!.combatants[0];
		for (const [index, target] of defaultTargets.entries())
			out = await request(out, createAddAction(target, { name: getFreeName(target.description.name, [casterName]), init: 15 - index * 5 }));
		out = await request(out, { type: "next_turn" });

		show({ casterKey, casterId }, out);
		history.value = [];
		log.value = [];
	};

	const reset = async () => exclusively(startNewCombat);

	const undo = async () => exclusively(async () => {
		const previous = history.value.at(-1);
		if (!previous)
			return;
		show(previous, await request(previous, { type: "view" }));
		history.value = history.value.slice(0, -1);
	});

	/** Continues the saved combat if it is for the same caster, and starts a new one otherwise. */
	const openCombat = async () => {
		const scene = saved.value;
		if (!scene || scene.casterKey !== getCasterKey(pageCaster.value))
			return startNewCombat();
		try {
			show(scene, await request(scene, { type: "view" }));
		}
		catch {
			addToast("The saved test combat could not be opened, so a new one was started.", { color: "warning", timeout: 6000 });
			await startNewCombat();
		}
	};

	const load = async () => {
		if (loading.value)
			return;
		loading.value = true;
		try {
			client ??= await createAvraeClient();
			await client.ready;
			await exclusively(openCombat);
		}
		catch (error) {
			client?.terminate();
			client = null;
			showError(error);
		}
		finally {
			loading.value = false;
		}
	};

	onUnmounted(() => {
		client?.terminate();
	});

	return {
		view,
		casterId: computed(() => saved.value?.casterId ?? null),
		log,
		loading,
		busy,
		canUndo: computed(() => history.value.length > 0),
		load,
		act,
		reset,
		undo
	};
};
