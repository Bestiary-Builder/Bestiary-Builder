<script setup lang="ts">
import type { AvraeCharacter } from "./utils";
import type { AttackModel, Automation, AutomationConsumables, Id } from "~/shared";
import { ref } from "vue";
import { getUmami } from "@/utils/app/analytics";
import { useToast } from "@/utils/app/toast";
import { sendToAvraeLogin, useFetch } from "@/utils/utils";
import { buildCounterCopyCommand, getAvraeCharacters } from "./utils";

const { automation = null, consumables = null, automationId = null, renderInputsOnly = false } = defineProps<{
	automation?: AttackModel | AttackModel[] | null;
	consumables?: AutomationConsumables | null;
	/** Fetches the automation and its consumables when it is imported, instead of passing them */
	automationId?: Id | null;
	renderInputsOnly?: boolean;
}>();
const { addToast, updateToast } = useToast();
const AvraeToken = localStorage.getItem("AvraeToken");
const isMenuOpen = ref(false);

const characters = ref<null | AvraeCharacter[]>(null);

const loading = ref(false);
const selectedCharacter = ref<null | AvraeCharacter["upstream"]>(null);
const hasFetched = ref(false);

const fetchCharacters = async () => {
	loading.value = true;
	characters.value = await getAvraeCharacters();
	loading.value = false;
};

const handleMenuOpen = async (isOpen: boolean) => {
	if (isOpen && !hasFetched.value) {
		await fetchCharacters();
		hasFetched.value = true;
	}
};

/** The automation and its consumables, fetched first if only its id was given */
const getAutomation = async (): Promise<Pick<Automation, "automation" | "consumables"> | null> => {
	if (automation || !automationId)
		return automation ? { automation, consumables } : null;
	const { success, data, error } = await useFetch<Automation>(`/api/automation/${automationId}`);
	if (!success) {
		addToast(error, { color: "error" });
		return null;
	}
	return data;
};

const confirmImport = async () => {
	void getUmami()?.track("Import automation to Character");
	if (!selectedCharacter.value) {
		addToast("No character selected", { color: "error" });
		return;
	}
	const data = await getAutomation();
	if (!data?.automation) {
		addToast("No automation set", { color: "error" });
		return;
	}
	const toastId = addToast("Waiting on the Avrae API", { loading: true });
	const body: { automationList: AttackModel[]; consumables: AutomationConsumables } = { automationList: toArray(data.automation), consumables: data.consumables || [] };
	const { error } = await useFetch(`/api/character/${selectedCharacter.value}/attacks/add`, "POST", body);

	if (error) {
		updateToast(toastId, { text: error, color: "error" });
	}
	else {
		updateToast(toastId, { color: "success", prependIcon: "mdi:check", text: "Successfully added this attack!" });
		isMenuOpen.value = false;
	}
};

const copyCommand = async () => {
	const automationData = await getAutomation();
	if (!automationData?.automation) {
		addToast("No automation set", { color: "error" });
		return;
	}
	const toastId = addToast("Waiting on the Avrae API", { loading: true });
	const { data, error } = await useFetch<{ gvarId: string }>(`/api/character/makeattackgvar`, "POST", toArray(automationData.automation));

	if (error) {
		updateToast(toastId, { text: error, color: "error" });
	}
	else if (data) {
		updateToast(toastId, { color: "success", prependIcon: "mdi:check", text: "Copied Avrae Command to Clipboard!" });
		const text = `!alias importactionfrombb multiline
!a import {{get_gvar("${data.gvarId}")}}${buildCounterCopyCommand(automationData.consumables)}
!alias delete importactionfrombb
# NOW RUN \`!importactionfrombb\` to import your Action.`;
		await navigator.clipboard.writeText(text);
		isMenuOpen.value = false;
	}
};

const toArray = <T>(input: T | T[]): T[] => {
	return Array.isArray(input) ? input : [input];
};
</script>

<template>
	<v-dialog v-if="!renderInputsOnly" v-model="isMenuOpen" max-width="600">
		<template #activator="{ props }">
			<v-icon-btn v-tooltip="'Import to Avrae'" icon="$avrae" v-bind="props" size="24" />
		</template>

		<template #default>
			<v-card class="text-center pa-4" title="Import this attack to your character.">
				<v-card-text>
					<span class="text-medium-emphasis -4">
						Importing this attack will add it to your character. Attacks from automation collections will
						also
						load its counters.
					</span>
					<v-row>
						<v-col v-if="AvraeToken" cols="12">
							<v-select
								v-model="selectedCharacter" :items="characters || []" :loading="loading"
								item-title="name" item-value="upstream" label="Select a character" class="mt-4"
								hide-details prepend-inner-icon="$avrae" @update:menu="handleMenuOpen"
							>
								<template #no-data>
									<v-list-item>
										<v-list-item-title>
											{{ loading ? 'Loading characters...' : 'No characters found' }}
										</v-list-item-title>
									</v-list-item>
								</template>
							</v-select>
							<p v-if="selectedCharacter !== null" class="py-5 text-error">
								Warning: this will override existing attacks of the same name.
							</p>
							<v-btn
								v-if="selectedCharacter !== null" class="w-100" size="large" color="success"
								prepend-icon="mdi:import" @click="confirmImport"
							>
								Confirm import
							</v-btn>
						</v-col>
						<v-col v-else cols="12">
							<v-btn
								color="#9c27b0" prepend-icon="$avrae" variant="flat" class="mt-4"
								@click.prevent="sendToAvraeLogin($route.path)"
							>
								Login with Avrae
							</v-btn>
						</v-col>
						<v-col cols="12">
							<div class="d-flex align-center my-4 w-100">
								<v-divider class="flex-grow-1" />
								<span class="mx-4 text-medium-emphasis">OR</span>
								<v-divider class="flex-grow-1" />
							</div>
						</v-col>

						<v-col cols="12">
							<v-btn prepend-icon="mdi:content-copy" size="large" class="w-100" @click="copyCommand">
								Copy
								Avrae
								Command
							</v-btn>
						</v-col>
					</v-row>
				</v-card-text>
			</v-card>
		</template>
	</v-dialog>
	<template v-else>
		<v-col v-if="AvraeToken" cols="12">
			<v-select
				v-model="selectedCharacter" :items="characters || []" :loading="loading" item-title="name"
				item-value="upstream" label="Select a character" prepend-inner-icon="$avrae"
				hide-details clearable @update:menu="handleMenuOpen"
			>
				<template #no-data>
					<v-list-item>
						<v-list-item-title>
							{{ loading ? 'Loading characters...' : 'No characters found' }}
						</v-list-item-title>
					</v-list-item>
				</template>
			</v-select>
			<p v-if="selectedCharacter !== null" class="py-5 text-error">
				Warning: this will override existing attacks of the same name.
			</p>
			<v-btn
				v-if="selectedCharacter !== null" class="w-100" size="large" color="success"
				prepend-icon="mdi:import" @click="confirmImport"
			>
				Confirm import
			</v-btn>
		</v-col>
		<v-col v-else cols="12">
			<v-btn
				color="#9c27b0" prepend-icon="$avrae" variant="flat" class="mt-4"
				@click.prevent="sendToAvraeLogin($route.path)"
			>
				Login with Avrae
			</v-btn>
		</v-col>

		<v-col cols="12">
			<v-btn prepend-icon="mdi:content-copy" size="large" class="w-100" @click="copyCommand">
				Copy
				Avrae
				Command
			</v-btn>
		</v-col>
	</template>
</template>
