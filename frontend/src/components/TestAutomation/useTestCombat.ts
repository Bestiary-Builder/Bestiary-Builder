import type { TestCaster } from "./data";
import type { AvraeCharacter } from "@/components/Characters/utils";
import type { EmbedData } from "~/avrae-pyodide/src/avraeRunner";
import type { AddCreatureOptions, CharacterData, CombatAction, CombatPayload, CombatResult, CombatState, CombatView } from "~/avrae-pyodide/src/combatTypes";
import type { Statblock } from "~/shared";
import { computed, inject, onUnmounted, ref, shallowRef } from "vue";
import { useToast } from "@/utils/app/toast";
import { createAvraeClient } from "~/avrae-pyodide/src/avraeClient";
import { getCreatureData } from "~/shared";
import { createErrorEmbed, createLeftoverEmbed, highlightErrors } from "./automationErrors";
import { createFallbackMonster, defaultTargets, testCasterKey } from "./data";

type AvraeClient = Awaited<ReturnType<typeof createAvraeClient>>;
export interface LogEntry {
	id: number;
	embed: Partial<EmbedData>;
	/** A plain Discord message rather than an embed, such as the start of a turn. */
	plain?: boolean;
	/** Not worth pointing out when it is added off screen, because it follows from changing the turn. */
	quiet?: boolean;
}

/** The combat and everything needed to continue it, as one step that can be undone. */
interface Scene {
	combat: CombatState;
	/** Player characters live outside of the combat, as in Avrae. These copies are never sent back to Avrae. */
	characters: CharacterData[];
	casterId: string;
}

const MAX_UNDO = 30;
const MAX_LOG = 50;
const AUTOMATION_ACTIONS: CombatAction["type"][] = ["attack", "press_button"];
const TURN_ACTIONS: CombatAction["type"][] = ["next_turn", "previous_turn", "goto_turn", "skip_rounds"];

/** The worker cannot receive Vue's reactive proxies. */
const toPlain = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** Avrae mentions whoever controls the combatant, which means nothing here, and ends its code block on the last line. */
const formatTurnMessage = (message: string) => message.replace(/ \(<@!?\d+>(?:, <@!?\d+>)*\)/, "").replace(/```$/, "\n```");

export const createAddAction = ({ statblock, ...options }: AddCreatureOptions & { statblock: Statblock }): CombatAction =>
	({ type: "add", creature: getCreatureData(statblock), ...options });

/** Avrae refuses a name that is in use, and replaces # with the first free number. */
export const getFreeName = (name: string, takenNames: string[]) =>
	takenNames.some(taken => taken.toLowerCase() === name.toLowerCase()) ? `${name}#` : name;

const getMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

/** The names of the variables that players made themselves. */
const getCvars = (characters: CharacterData[]) => characters.flatMap(({ cvars }) => Object.keys(cvars ?? {}));

/** One test combat, run by Avrae in a Web Worker. It is not saved, so it starts over when the panel is opened again. */
export const useTestCombat = () => {
	const { addToast } = useToast();

	const pageCaster = inject(testCasterKey, ref(null));
	const scene = shallowRef<Scene | null>(null);
	const view = shallowRef<CombatView | null>(null);
	const log = shallowRef<LogEntry[]>([]);
	const history = shallowRef<Scene[]>([]);
	const loading = ref(false);
	const busy = ref(false);

	let client: AvraeClient | null = null;
	let nextLogId = 0;

	const showError = (error: unknown) => {
		addToast(getMessage(error), { color: "error", timeout: 8000 });
	};

	const addToLog = (entries: Omit<LogEntry, "id">[]) => {
		log.value = [...log.value, ...entries.map(entry => ({ ...entry, id: nextLogId++ }))].slice(-MAX_LOG);
	};

	const describeResult = (action: CombatAction, { messages, effects_removed, embed, characters, turn_message }: CombatResult) => {
		const cvars = getCvars(characters);
		// a turn change is expected, so its messages are not pointed out
		const quiet = TURN_ACTIONS.includes(action.type);
		const lines = [...messages];
		if (quiet)
			lines.push(...effects_removed.map(e => `${e.name} ended on ${e.combatant}.`));
		const entries: Omit<LogEntry, "id">[] = [];
		if (embed) {
			entries.push({ embed: highlightErrors(embed, cvars) });
			const leftover = createLeftoverEmbed(embed, cvars);
			if (leftover)
				entries.push({ embed: leftover });
		}
		if (lines.length)
			entries.push({ embed: { description: lines.join("\n") }, quiet });
		if (turn_message)
			entries.push({ embed: { description: formatTurnMessage(turn_message) }, plain: true, quiet });
		return entries;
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

	const show = ({ casterId }: Pick<Scene, "casterId">, out: CombatResult) => {
		scene.value = { casterId, combat: out.combat!, characters: out.characters };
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
		const before = scene.value;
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
			addToLog([{ embed: createErrorEmbed(action, getMessage(error), getCvars(before.characters)) }]);
		}
	});

	const addCaster = async (empty: CombatResult, caster: TestCaster | null) => {
		if (caster?.type === "character") {
			const character = caster.character as AvraeCharacter & CharacterData;
			return request({ ...empty, characters: [character] }, { type: "add", kind: "player", combatant: character, init: 20 });
		}
		return request(empty, createAddAction({ statblock: caster?.statblock ?? createFallbackMonster(), init: 20 }));
	};

	/** The caster against the default targets, with the caster's turn first. */
	const startNewCombat = async () => {
		const caster = pageCaster.value;
		let out = await request({}, { type: "start", options: { name: "Test combat" } });
		try {
			out = await addCaster(out, caster);
		}
		catch (error) {
			if (!caster)
				throw error;
			addToast(`This ${caster.type} could not be loaded, so a test monster is used instead. ${getMessage(error)}`, { color: "warning", timeout: 10000 });
			out = await addCaster(out, null);
		}

		const { id: casterId, name: casterName } = out.view!.combatants[0];
		for (const [index, statblock] of defaultTargets.entries()) {
			const name = getFreeName(statblock.description.name, [casterName]);
			out = await request(out, createAddAction({ statblock, name, init: 15 - index * 5 }));
		}
		out = await request(out, { type: "next_turn" });

		show({ casterId }, out);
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

	const load = async () => {
		if (loading.value)
			return;
		loading.value = true;
		try {
			client ??= await createAvraeClient();
			await client.ready;
			await exclusively(startNewCombat);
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
		casterId: computed(() => scene.value?.casterId ?? null),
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
