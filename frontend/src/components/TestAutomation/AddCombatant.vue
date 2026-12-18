<script setup lang="ts">
import type { CombatAction } from "~/avrae-pyodide/src/combatTypes";
import type { Statblock } from "~/shared";
import { computed, ref, watch } from "vue";
import { creatureTypes, resistanceList, stats } from "@/utils/constants";
import { combatantPresets } from "./data";
import { createAddAction, getFreeName } from "./useTestCombat";

const props = defineProps<{ busy: boolean; takenNames: string[] }>();
const emit = defineEmits<{ add: [action: CombatAction] }>();

const DEFENSES = [
	{ key: "resistances", label: "Resistances", phrase: "resistant to" },
	{ key: "immunities", label: "Immunities", phrase: "immune to" },
	{ key: "vulnerabilities", label: "Vulnerabilities", phrase: "vulnerable to" }
] as const;

/**
 * e.g. "Undead, immune to Poison, vulnerable to Bludgeoning". The regex shortens "Nonmagical Bludgeoning, Nonmagical
 * Piercing, Nonmagical Slashing" to "Nonmagical Bludgeoning, Piercing, Slashing".
 */
const describe = ({ core, defenses }: Statblock) => [
	core.race,
	...DEFENSES.filter(({ key }) => defenses[key].length).map(({ key, phrase }) => `${phrase} ${defenses[key].join(", ")}`)
].join(", ").replace(/(\S.*?) Bludgeoning, \1 Piercing, \1 Slashing/, "$1 Bludgeoning, Piercing, Slashing");

const presetItems = combatantPresets.map(({ statblock }, value) => ({
	title: statblock.description.name,
	value,
	props: { subtitle: describe(statblock) }
}));

const isOpen = ref(false);
const preset = ref(0);
const count = ref(1);
const init = ref<number | null>(null);
const group = ref("");
const form = ref(structuredClone(combatantPresets[0]));

watch(preset, index => form.value = structuredClone(combatantPresets[index]));

const name = computed(() => form.value.statblock.description.name.trim());
const freeName = computed(() => getFreeName(name.value, props.takenNames));

const add = () => {
	const { kind, statblock } = form.value;
	statblock.description.name = name.value;
	statblock.core.race ??= ""; // a cleared combobox is null
	emit("add", createAddAction({
		statblock,
		kind,
		name: freeName.value,
		count: count.value,
		init: init.value ?? undefined,
		group: group.value.trim() || undefined
	}));
	isOpen.value = false;
};
</script>

<template>
	<v-dialog v-model="isOpen" max-width="600">
		<template #activator="{ props: activator }">
			<v-btn v-bind="activator" prepend-icon="mdi:plus" text="Add combatant" :disabled="busy" />
		</template>
		<v-card title="Add combatant">
			<v-card-text>
				<v-row>
					<v-col cols="12">
						<v-select v-model="preset" label="Start from" :items="presetItems" hide-details />
					</v-col>
					<v-col cols="12" sm="6">
						<v-text-field
							v-model="form.statblock.description.name" label="Name" persistent-hint hide-details="auto"
							:hint="freeName !== name ? 'Already in use, so a number will be added' : undefined"
						/>
					</v-col>
					<v-col cols="6" sm="3">
						<v-number-input v-model="form.statblock.defenses.hp.override" :min="1" label="Max HP" hide-details />
					</v-col>
					<v-col cols="6" sm="3">
						<v-number-input v-model="form.statblock.defenses.ac.ac" :min="0" label="AC" hide-details />
					</v-col>
					<v-col v-for="ability in stats" :key="ability" cols="4" sm="2">
						<v-number-input
							v-model="form.statblock.abilities.stats[ability]" :min="1" :max="30" control-variant="hidden"
							:label="ability.toUpperCase()" hide-details
						/>
					</v-col>
					<v-col cols="12">
						<v-combobox v-model="form.statblock.core.race" label="Creature type" :items="creatureTypes" hide-details />
					</v-col>
					<v-col v-for="{ key, label } in DEFENSES" :key="key" cols="12">
						<v-combobox
							v-model="form.statblock.defenses[key]" :label="label" :items="resistanceList" multiple chips closable-chips
							hide-details
						/>
					</v-col>
					<v-col cols="6" sm="3">
						<v-number-input v-model="count" :min="1" :max="25" label="Amount" hide-details />
					</v-col>
					<v-col cols="6" sm="4">
						<v-number-input v-model="init" label="Initiative" placeholder="Roll" persistent-placeholder clearable hide-details />
					</v-col>
					<v-col cols="12" sm="5">
						<v-text-field v-model="group" label="Group (optional)" hide-details />
					</v-col>
					<v-col cols="12">
						<v-checkbox
							v-model="form.kind" true-value="monster" false-value="common"
							label="Monster (removed at 0 HP when its turn ends)" hide-details
						/>
					</v-col>
				</v-row>
			</v-card-text>
			<v-card-actions>
				<v-btn text="Cancel" @click="isOpen = false" />
				<v-btn text="Add" color="primary" :disabled="!name" @click="add" />
			</v-card-actions>
		</v-card>
	</v-dialog>
</template>
