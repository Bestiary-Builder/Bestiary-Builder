<script setup lang="ts">
import type { Bestiary, CreatureSearchResult } from "~/shared";
import { watchDebounced } from "@vueuse/core";
import { computed, ref } from "vue";
import { useFetch } from "@/utils/utils";
import { crAsString } from "~/shared";

const { search, bestiaries } = defineProps<{ search: string; bestiaries: Pick<Bestiary, "id">[] }>();

const results = ref<CreatureSearchResult[]>([]);
const hasMore = ref(false);
const errorText = ref("");
// The search text that the shown results belong to
const shownSearch = ref("");

const searchCreatures = async () => {
	const requested = search;
	const { success, data, error } = await useFetch<{ results: CreatureSearchResult[]; hasMore: boolean }>(`/api/my-bestiaries/creatures?search=${encodeURIComponent(requested)}`);
	// The text changed while waiting, so a newer search will follow
	if (requested !== search)
		return;
	results.value = success ? data.results : [];
	hasMore.value = success && data.hasMore;
	errorText.value = success ? "" : error;
	shownSearch.value = requested;
};
watchDebounced(() => search, searchCreatures, { debounce: 300, immediate: true });

// Grouped per bestiary, in the same order as the bestiaries on the page
const groups = computed(() => {
	const order = new Map(bestiaries.map((bestiary, index) => [bestiary.id, index]));
	const grouped = new Map<string, { id: string; name: string; creatures: CreatureSearchResult[] }>();
	for (const creature of results.value) {
		const group = grouped.get(creature.bestiaryId) ?? { id: creature.bestiaryId, name: creature.bestiaryName, creatures: [] };
		group.creatures.push(creature);
		grouped.set(creature.bestiaryId, group);
	}
	return [...grouped.values()].sort((a, b) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size));
});
</script>

<template>
	<v-progress-linear :active="shownSearch !== search" indeterminate color="primary" />
	<template v-if="shownSearch">
		<p v-if="errorText" class="text-center text-error" role="alert">
			{{ errorText }}
		</p>
		<p v-else-if="results.length === 0" class="text-center">
			No creatures found for "{{ shownSearch }}"
		</p>
		<template v-else>
			<p v-if="hasMore" class="mb-2">
				Showing the first {{ results.length }} creatures. Type more of the name to narrow it down.
			</p>
			<v-list v-for="group in groups" :key="group.id" density="compact" class="mb-4">
				<v-list-item :to="`/bestiary/edit/${group.id}`" class="bestiary-name" :title="group.name" />
				<v-divider />
				<v-list-item
					v-for="creature in group.creatures" :key="creature.id" :to="`/creature/edit/${creature.id}`"
					:title="creature.name" :subtitle="`${creature.size} ${creature.race} • CR ${crAsString(creature.cr)}`"
				/>
			</v-list>
		</template>
	</template>
</template>

<style scoped>
.bestiary-name :deep(.v-list-item-title) {
	font-weight: bold;
}
</style>
