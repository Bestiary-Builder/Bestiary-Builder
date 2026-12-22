<script setup lang="ts">
import type { Statblock } from "~/shared";
import type { Overrides } from "~/shared/src/challengeRating";
import { useLocalStorage } from "@vueuse/core";
import { computed, defineAsyncComponent, ref, useTemplateRef, watch } from "vue";
import { useRules } from "vuetify/labs/rules";
import { alignments, creatureTypes, sizes } from "@/utils/constants";
import { startRename } from "@/utils/renameCreature";
import { getXPbyCR, globalLimits } from "~/shared";
import CRInput from "../FormInputs/CRInput.vue";
import SectionHeader from "../VisualEditor/Nodes/shared/SectionHeader.vue";
import Editor from "./Editor.vue";

const { data } = defineProps<{ data: Statblock }>();

const CRCalculator = defineAsyncComponent(async () => import("./CRCalculator.vue"));
const isCalculatorOpen = ref(false);
// kept here, so they're still there when the calculator is opened again
const crOverrides = ref<Overrides>({});
watch(() => data, () => crOverrides.value = {}); // another creature was imported
const panel = useTemplateRef("panel");
const editorElement = computed(() => panel.value?.closest<HTMLElement>(".editor-content"));

const nameOptions = useLocalStorage("creatureNameOptions", { updateMentions: true });
let renameMentions: ReturnType<typeof startRename> | null = null;

const onNameFocus = () => {
	// if the name was left empty, the mentions still have the previous one
	if (!renameMentions || data.description.name.trim())
		renameMentions = startRename(data);
};

const onNameUpdate = (name: string) => {
	if (nameOptions.value.updateMentions)
		renameMentions?.(name);
};
watch(() => data, () => renameMentions = null);

const updatePbAndXp = () => {
	data.core.proficiencyBonus = Math.max(2, Math.min(9, Math.floor((data.description.cr + 3) / 4)) + 1);
	data.description.xp = getXPbyCR(data.description.cr);
};

const applyCr = (cr: number) => {
	data.description.cr = cr;
	updatePbAndXp();
};

const rules = useRules();

const creatureTypeIcons: Record<string, string> = {
	Aberration: "game-icons:octopus",
	Beast: "game-icons:wolf-howl",
	Celestial: "game-icons:angel-wings",
	Construct: "game-icons:robot-golem",
	Dragon: "game-icons:spiked-dragon-head",
	Elemental: "mdi:fire",
	Fey: "game-icons:woman-elf-face",
	Fiend: "game-icons:evil-fork",
	Giant: "game-icons:giant",
	Humanoid: "game-icons:person",
	Monstrosity: "game-icons:frankenstein-creature",
	Ooze: "game-icons:melting-ice-cube",
	Plant: "mdi:leaf",
	Undead: "game-icons:broken-skull",
};
</script>

<template>
	<div ref="panel">
		<v-row density="comfortable">
			<v-col cols="6">
				<v-text-field
					v-model="data.description.name" label="Name" :maxlength="globalLimits.nameLength"
					:min-length="globalLimits.nameMin"
					:rules="[rules.required(), rules.minLength(globalLimits.nameMin), rules.maxLength(globalLimits.nameLength)]"
					@focus="onNameFocus" @update:model-value="onNameUpdate"
				>
					<template #append-inner>
						<v-menu :close-on-content-click="false" location="bottom end">
							<template #activator="{ props }">
								<v-icon-btn
									v-bind="props" :icon="nameOptions.updateMentions ? 'mdi:link-variant' : 'mdi:link-variant-off'"
									:color="nameOptions.updateMentions ? 'primary' : 'grey'" size="20" variant="text"
									title="Name sync options" @mousedown.stop
								/>
							</template>
							<v-card max-width="280">
								<v-card-text class="pa-3">
									<v-checkbox v-model="nameOptions.updateMentions" label="Update mentions of the name" density="compact" hide-details />
									<small class="text-medium-emphasis">
										<i>Changing the name also changes it in this creature's descriptions, features, and automation while enabled.</i>
									</small>
								</v-card-text>
							</v-card>
						</v-menu>
					</template>
				</v-text-field>
			</v-col>
			<v-col cols="6">
				<v-text-field v-model="data.description.image" label="Image URL" :rules="[rules.imageLink()]" />
			</v-col>
			<v-col cols="12">
				<Editor v-model="data.description.description" />
			</v-col>
			<v-col cols="6">
				<v-combobox v-model="data.core.size" :items="sizes" label="Size" hide-details />
			</v-col>
			<v-col cols="6">
				<v-combobox
					v-model="data.core.race" :items="creatureTypes" label="Type" hide-details
					:item-props="(item) => ({ prependIcon: creatureTypeIcons[item], style: '--v-list-prepend-gap: 8px' })"
				/>
			</v-col>
			<v-col cols="6">
				<v-combobox v-model="data.description.alignment" :items="alignments" label="Alignment" hide-details />
			</v-col>
			<v-col cols="6">
				<CRInput v-model="data.description.cr" label="Challenge Rating" @update:model-value="updatePbAndXp">
					<template #append-inner>
						<v-icon-btn
							v-tooltip="'Calculate challenge rating'" icon="mdi:calculator" aria-label="Calculate challenge rating" variant="flat" rounded
							@mousedown.stop @click.stop="isCalculatorOpen = true"
						/>
					</template>
				</CRInput>
				<CRCalculator v-if="isCalculatorOpen" v-model="isCalculatorOpen" v-model:overrides="crOverrides" :data :editor="editorElement" @apply="applyCr" />
			</v-col>
			<v-col cols="6">
				<v-number-input v-model="data.core.proficiencyBonus" label="Proficiency Bonus" hide-details />
			</v-col>
			<v-col cols="6">
				<v-number-input v-model="data.description.xp" label="XP" hide-details />
			</v-col>
			<v-col cols="12">
				<SectionHeader title="Flavor" />
			</v-col>
			<v-col cols="6">
				<v-text-field v-model="data.description.environment" label="Environment" hide-details />
			</v-col>
			<v-col cols="6">
				<v-text-field v-model="data.description.faction" label="Faction" hide-details />
			</v-col>

			<v-col cols="6">
				<v-text-field v-model="data.description.gear" label="Gear" hide-details />
			</v-col>
			<v-col cols="6">
				<v-text-field
					v-model="data.description.tag" label="Tag"
					hint="Use this to categorize your creatures on the Bestiary page." persistent-hint
				/>
			</v-col>
			<v-col cols="6">
				<v-checkbox
					v-model="data.description.isProperNoun" label="Proper noun" color="primary"
					density="compact"
					:hint="`Toggles display as '${data.description.name}' instead of 'the ${data.description.name}'`"
					persistent-hint
				/>
			</v-col>
		</v-row>
	</div>
</template>
