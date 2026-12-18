<script setup lang="ts">
import type { AttackAction, CombatAction, CombatantView, EffectView } from "~/avrae-pyodide/src/combatTypes";
import { computed, ref } from "vue";

const props = defineProps<{
	combatant: CombatantView;
	round: number;
	busy: boolean;
}>();

const emit = defineEmits<{
	act: [action: CombatAction];
	/** Uses an attack of this combatant on the targets that are selected in the panel. */
	attack: [options: Pick<AttackAction, "attack" | "caster" | "effect_id">];
}>();

// Discord's button styles
const BUTTON_COLORS: Record<number, string> = { 1: "primary", 2: "secondary", 3: "success", 4: "error" };

const hpChange = ref<number | null>(null);

// like the message Avrae sends at the start of a turn
const title = computed(() => {
	const { name, init, is_current } = props.combatant;
	return is_current ? `Initiative ${init} (round ${props.round}): ${name}` : name;
});

/**
 * Avrae adds each stack as its own effect ("Rage x2", "Rage x3"), without buttons or attacks, as a child of the first.
 * Removing the first removes them all, so only that one is listed here, with the size of the stack.
 */
const effects = computed(() => {
	const all = props.combatant.effects;
	const getStacks = (first: EffectView) => all.filter(({ name, parent }) =>
		parent?.effect_id === first.id && name.startsWith(`${first.name} x`) && /^\d+$/.test(name.slice(first.name.length + 2)));
	const stacks = new Set(all.flatMap(getStacks));
	return all.filter(effect => !stacks.has(effect)).map(effect => ({ ...effect, stackSize: getStacks(effect).length + 1 }));
});

const changeHp = (sign: 1 | -1) => {
	if (!hpChange.value)
		return;
	emit("act", { type: "update", combatant: props.combatant.id, changes: { modify_hp: sign * hpChange.value } });
	hpChange.value = null;
};
</script>

<template>
	<section :aria-label="combatant.name" class="d-flex flex-column ga-3">
		<div class="d-flex flex-wrap align-center ga-2">
			<h4 class="mr-auto">
				{{ title }}
			</h4>
			<v-btn
				size="small" text="Go to this turn" prepend-icon="mdi:play" :disabled="busy || combatant.is_current"
				@click="emit('act', { type: 'goto_turn', combatant: combatant.id })"
			/>
			<v-btn
				size="small" text="Remove" prepend-icon="mdi:delete" :disabled="busy || combatant.is_current"
				@click="emit('act', { type: 'remove', combatant: combatant.id })"
			/>
		</div>

		<pre class="status">{{ combatant.status }}</pre>

		<div v-if="effects.length" class="d-flex flex-wrap ga-2">
			<template v-for="effect in effects" :key="effect.id">
				<v-btn
					v-for="button in effect.buttons" :key="button.id" size="small" :text="button.label"
					:color="BUTTON_COLORS[button.style]" :disabled="busy"
					@click="emit('act', { type: 'press_button', combatant: combatant.id, effect: effect.id, button: button.id })"
				/>
				<v-btn
					v-for="attack in combatant.attacks.filter(a => a.effect_id === effect.id)" :key="attack.name" size="small"
					:text="`Use ${attack.name}`" :disabled="busy"
					@click="emit('attack', { attack: attack.name, caster: combatant.id, effect_id: effect.id })"
				/>
				<v-btn
					size="small" variant="text" prepend-icon="mdi:close" :disabled="busy"
					:text="effect.stackSize > 1 ? `Remove ${effect.name} (${effect.stackSize} stacks)` : `Remove ${effect.name}`"
					@click="emit('act', { type: 'remove_effect', combatant: combatant.id, effect: effect.id })"
				/>
			</template>
		</div>

		<div class="d-flex align-center ga-2 hp">
			<v-number-input v-model="hpChange" :min="0" label="Modify HP" density="compact" control-variant="hidden" hide-details />
			<v-btn text="Damage" color="error" :disabled="busy || !hpChange" @click="changeHp(-1)" />
			<v-btn text="Heal" color="success" :disabled="busy || !hpChange" @click="changeHp(1)" />
		</div>
	</section>
</template>

<style scoped lang="less">
@import url("./discord.less");

.status {
	.discord-code-block();

	margin: 0;
	padding: 0.5rem 0.75rem;
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}

.hp {
	max-width: 24rem;
}
</style>
