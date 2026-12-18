<script setup lang="ts">
import type { CombatView } from "~/avrae-pyodide/src/combatTypes";
import { computed } from "vue";

const props = defineProps<{ view: CombatView; selectedId?: string }>();
defineEmits<{ select: [combatantId: string] }>();

interface Line { id: string; text: string; isCurrent: boolean; isCombatant: boolean }

// the name of the combat, the current initiative and the line of equal signs below it
const header = computed(() => props.view.summary.split("\n").slice(1, 3).join("\n"));

/** The lines of `!init list`, but one for each combatant, so that they can be selected. */
const lines = computed(() => {
	const summaries = new Map(props.view.combatants.map(c => [c.id, c.summary]));
	return props.view.order.flatMap((entry): Line[] => {
		const isCurrent = entry.id === props.view.current?.id;
		const marker = isCurrent ? "# " : "  ";
		if (!entry.is_group)
			return [{ id: entry.id, text: marker + summaries.get(entry.id), isCurrent, isCombatant: true }];
		return [
			{ id: entry.id, text: `${marker}${String(entry.init).padStart(2)}: ${entry.name}`, isCurrent, isCombatant: false },
			// Avrae leaves the initiative out for the members of a group
			...entry.member_ids.map(id => ({ id, text: `     - ${summaries.get(id)?.replace(/^.*?: /, "")}`, isCurrent: false, isCombatant: true }))
		];
	});
});
</script>

<template>
	<div class="initiative-list">
		<div class="line heading">
			{{ header }}
		</div>
		<template v-for="line in lines" :key="line.id">
			<button
				v-if="line.isCombatant" type="button" class="line" :class="{ heading: line.isCurrent, selected: line.id === selectedId }"
				:aria-pressed="line.id === selectedId" @click="$emit('select', line.id)"
				v-text="line.text"
			/>
			<div v-else class="line" :class="{ heading: line.isCurrent }" v-text="line.text" />
		</template>
	</div>
</template>

<style scoped lang="less">
@import url("./discord.less");

.initiative-list {
	.discord-code-block();

	padding: 0.5rem 0;
}

.line {
	display: block;
	width: 100%;
	margin: 0;
	padding: 0.1rem 0.75rem;
	color: inherit;
	font: inherit;
	text-align: left;
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}

.heading {
	color: @discord-heading;
	font-weight: 700;
}

button.line {
	border: 0;
	border-radius: 0;
	background: transparent;
	cursor: pointer;

	&:hover {
		background: @discord-hover;
	}

	&.selected {
		background: @discord-selected;
	}

	&:focus-visible {
		outline-width: 2px;
		outline-style: solid;
		outline-offset: -2px;
	}
}
</style>
