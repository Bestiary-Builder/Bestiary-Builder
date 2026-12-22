<script setup lang="ts">
import type { BestiaryExtended } from "~/shared";
import { computed, onMounted, reactive, ref, toValue } from "vue";
import { VueDraggable } from "vue-draggable-plus";
import { useRules } from "vuetify/labs/rules";
import CreatureSearchResults from "@/components/Bestiary/CreatureSearchResults.vue";
import CollectionTile from "@/components/Collections/CollectionTile.vue";
import { getUmami } from "@/utils/app/analytics";
import { useToast } from "@/utils/app/toast";
import { store } from "@/utils/store";
import { useFetch } from "@/utils/utils";
import { bestiaryTags, globalLimits } from "~/shared";

const rules = useRules();
const { addToast, updateToast, removeToast } = useToast();

onMounted(async () => {
	await getBestiaries();
});

const bestiaries = ref<(BestiaryExtended & { creatureCount: number })[]>([]);

const getBestiaries = async (shouldNotify = true) => {
	const toastId = addToast("Loading...", { loading: true, show: shouldNotify });
	const { success, data, error } = await useFetch<(BestiaryExtended & { creatureCount: number })[]>(`/api/my-bestiaries`);
	if (success) {
		removeToast(toastId);
		bestiaries.value = data;
	}
	else {
		bestiaries.value = [];
		updateToast(toastId, { text: error, color: "error" });
	}
};

const createOptions = reactive({
	name: "",
	description: "",
	status: "unlisted",
	tags: [],
	image: ""
});

const resetCreateInput = () => {
	createOptions.name = "";
	createOptions.description = "";
	createOptions.status = "unlisted";
	createOptions.tags = [];
	createOptions.image = "";
};

const createBestiary = async () => {
	const toastId = addToast("Creating bestiary...", { loading: true });
	const { success, error } = await useFetch<BestiaryExtended>("/api/bestiary/add", "POST", toValue(createOptions));

	if (success) {
		updateToast(toastId, { text: "Created bestiary", color: "success" });
		void getUmami()?.track("Add bestiary");
		newBestiaryIsOpen.value = false;
		resetCreateInput();
	}
	else {
		updateToast(toastId, { text: error, color: "error" });

		if (error.includes("includes blocked words or phrases"))
			void getUmami()?.track("Blocked words", { error });
	}

	await getBestiaries();
};

const deleteBestiary = async (id: BestiaryExtended["id"]) => {
	if (!id)
		return;
	const { success, error } = await useFetch(`/api/bestiary/${id}/delete`);
	if (success) {
		addToast("Deleted bestiary succesfully", { color: "success" });
		void getUmami()?.track("Delete bestiary");
	}
	else {
		addToast(error, { color: "error" });
	}
	await getBestiaries(false);
};

const saveOrder = async () => {
	if (!bestiaries.value)
		return;
	const orderIds = bestiaries.value.map(coll => coll.id);
	await useFetch("/api/my-bestiaries/order", "POST", orderIds);
};

const newBestiaryIsOpen = ref(false);

const creatureSearch = ref("");
const isSearching = computed(() => creatureSearch.value.trim() !== "");
</script>

<template>
	<Breadcrumbs
		:routes="[
			{
				path: '',
				text: 'My Bestiaries',
				isCurrent: true
			}
		]"
	>
		<DropdownMenu v-if="bestiaries.length > 0">
			<template #activator="{ props }">
				<v-icon-btn
					v-tooltip="'Search creatures'" icon="mdi:magnify" v-bind="props" text="Search creatures"
					size="24"
				/>
			</template>
			<v-card width="500" max-width="100%" title="Search creatures" subtitle="In all your bestiaries">
				<v-card-text>
					<v-text-field
						v-model="creatureSearch" label="Creature name" prepend-inner-icon="mdi:magnify" clearable
						autofocus hide-details :maxlength="globalLimits.nameLength" @click:clear="creatureSearch = ''"
					/>
					<div v-if="isSearching" class="search-results mt-4">
						<CreatureSearchResults :search="creatureSearch.trim()" :bestiaries />
					</div>
				</v-card-text>
			</v-card>
		</DropdownMenu>
		<v-icon-btn
			v-tooltip="'Create new bestiary'" icon="mdi:plus" label="Create new bestiary" inverted size="24"
			@click="newBestiaryIsOpen = true"
		/>
	</Breadcrumbs>
	<div class="content">
		<VueDraggable
			v-if="bestiaries.length > 0" v-model="bestiaries" :animation="150" class="tile-container"
			:handle="store.isMobile ? '.handle' : ''" @update="saveOrder"
		>
			<RouterLink v-for="element, idx, in bestiaries" :key="idx" :to="`/bestiary/edit/${element.id}`">
				<CollectionTile :data="element" @delete-collection-item="(id) => deleteBestiary(id)" />
			</RouterLink>
		</VueDraggable>
		<div v-else class="text-center">
			<p> You do not have any bestiaries. </p>
		</div>
		<v-fab
			icon="mdi:plus" location="bottom end" app color="primary" size="large"
			@click="newBestiaryIsOpen = true"
		/>
	</div>

	<v-dialog v-model="newBestiaryIsOpen" max-width="750">
		<v-card title="Create new bestiary" class="pa-4">
			<v-container class="pa-0">
				<v-row>
					<v-col cols="6">
						<div>
							<v-text-field
								v-model="createOptions.name" label="Name" :maxlength="globalLimits.nameLength"
								:min-length="globalLimits.nameMin"
								:rules="[rules.required(), rules.minLength(globalLimits.nameMin), rules.maxLength(globalLimits.nameLength)]"
							/>
						</div>
					</v-col>
					<v-col cols="6">
						<div>
							<v-text-field
								v-model="createOptions.image" label="Image" :rules="[rules.imageLink()]"
								hide
							/>
						</div>
					</v-col>
					<v-col cols="12">
						<v-textarea
							v-model="createOptions.description" :max-length="globalLimits.descriptionLength"
							:rules="[rules.maxLength(globalLimits.descriptionLength)]" label="Description" class="mb-4"
							hint="Supports Markdown" persistent-hint
						/>
					</v-col>
					<v-col>
						<div>
							<v-select
								v-model="createOptions.status" label="Status"
								:items="[{ value: 'private', title: 'Private' }, { value: 'unlisted', title: 'Unlisted' }, { value: 'public', title: 'Public' }]"
							/>
						</div>
					</v-col>
					<v-col>
						<div>
							<v-select
								v-model="createOptions.tags" multiple :items="bestiaryTags" label="Tags" chips
								closable-chips
							/>
						</div>
					</v-col>
				</v-row>
			</v-container>

			<v-card-actions>
				<v-spacer />
				<v-btn text="Create" color="success" size="large" @click="createBestiary" />
				<v-btn text="Close" size="large" @click="newBestiaryIsOpen = false; resetCreateInput()" />
			</v-card-actions>
		</v-card>
	</v-dialog>
</template>

<style scoped>
.search-results {
	max-height: 50vh;
	overflow-y: auto;
}
</style>
