<script setup lang="ts">
import type { AttackAction } from "~/avrae-pyodide/src/combatTypes";
import type { AttackModel } from "~/shared";
import { useElementVisibility } from "@vueuse/core";
import { computed, ref, useTemplateRef, watch } from "vue";
import AddCombatant from "./AddCombatant.vue";
import { avraeArguments } from "./avraeArguments";
import CombatantCard from "./CombatantCard.vue";
import DiscordEmbed from "./DiscordEmbed.vue";
import InitiativeList from "./InitiativeList.vue";
import TestingGuide from "./TestingGuide.vue";
import { useTestCombat } from "./useTestCombat";

const props = defineProps<{ automation: AttackModel | AttackModel[] | null }>();

const { view, casterId, log, loading, busy, canUndo, load, act, reset, undo } = useTestCombat();

// what to run
const attacks = computed(() => (Array.isArray(props.automation) ? props.automation : [props.automation]).filter(a => a !== null));
const attackIndex = ref(0);
const attack = computed<AttackModel | undefined>(() => attacks.value[attackIndex.value]);
watch(() => attacks.value.length, (length) => {
	if (attackIndex.value >= length)
		attackIndex.value = 0;
});

// who it involves: the targets are part of the arguments, as `-t` in Discord
const caster = ref<string | null>(null);
const args = ref("");

const combatants = computed(() => view.value?.combatants ?? []);

/** Who uses the automation when nobody is picked: the combatant whose turn it is, but not a group. */
const casterPlaceholder = computed(() => {
	const current = view.value?.order.find(entry => entry.id === view.value?.current?.id);
	if (!current)
		return "Nobody's turn yet";
	return current.is_group ? `Pick a member of ${current.name}` : `Current turn (${current.name})`;
});
const combatantItems = computed(() => combatants.value.map(c => ({ title: c.name, value: c.id })));

/** Avrae needs quotes around a name with spaces in it. */
const quote = (name: string) => /\s/.test(name) ? `"${name}"` : name;

watch([view, casterId], ([current, newCaster], [previous, oldCaster]) => {
	if (!current)
		return;
	// a new combat starts with its caster and a first target filled in, so that it is ready to run
	if (!previous || newCaster !== oldCaster) {
		caster.value = newCaster;
		const target = combatants.value.find(c => c.id !== newCaster);
		args.value = target ? `-t ${quote(target.name)}` : "";
	}
	// forget a caster who is no longer in combat
	if (caster.value && !combatants.value.some(c => c.id === caster.value))
		caster.value = null;
});

// whose status is shown: the combatant whose turn it is, until another one is selected
const selectedId = ref<string | null>(null);
const shown = computed(() => combatants.value.find(c => c.id === selectedId.value) ?? combatants.value.find(c => c.is_current));
watch(() => view.value?.current?.id, () => selectedId.value = null);

// The newest result is at the bottom, as in Discord. One that is added off screen is announced with a button that
// scrolls to it, unless it only follows from changing the turn.
const results = useTemplateRef("results");
const resultsEnd = useTemplateRef("resultsEnd");
const isEndVisible = useElementVisibility(resultsEnd);
const hasUnseenResult = ref(false);
watch(log, (entries) => {
	results.value?.scrollTo({ top: results.value.scrollHeight });
	if (entries.at(-1)?.quiet)
		return;
	const bottom = resultsEnd.value?.getBoundingClientRect().bottom;
	hasUnseenResult.value = bottom !== undefined && (bottom < 0 || bottom > window.innerHeight);
}, { flush: "post" });
watch(isEndVisible, (isVisible) => {
	if (isVisible)
		hasUnseenResult.value = false;
});
const scrollToNewest = () => resultsEnd.value?.scrollIntoView({ block: "end", behavior: "smooth" });

/** Adds an argument from the list at the end, ready for what it needs filled in. */
const argsField = useTemplateRef("argsField");
const addArgument = (insert: string) => {
	const current = args.value.trimEnd();
	args.value = current ? `${current} ${insert}` : insert;
	argsField.value?.focus();
};

/** Uses an attack with the arguments that were filled in, which include its targets. */
const attackTargets = async (options: Pick<AttackAction, "attack" | "caster" | "effect_id">) =>
	act({ type: "attack", args: args.value, ...options });

const runAutomation = async () => {
	if (attack.value)
		await attackTargets({ attack: attack.value, caster: caster.value ?? undefined });
};
</script>

<template>
	<!-- the read-only automation page disables all inputs below it, but testing should still work there -->
	<v-defaults-provider root>
		<v-badge class="w-100" color="primary" content="experimental" location="top right" offset-x="60">
			<v-sheet id="test-automation" class="panel d-flex flex-column ga-4 pa-4 w-100" color="surface-light" rounded>
				<header>
					<h2>Test {{ attack?.name || "automation" }}</h2>
					<p class="text-medium-emphasis">
						Test your automation in a combat that is run in a simulation of Avrae, directly in your browser.
					</p>
				</header>

				<TestingGuide />

				<v-btn v-if="!view" class="align-self-start" text="Start testing" prepend-icon="mdi:play" color="primary" :loading="loading" @click="load()" />

				<div v-else class="d-flex flex-column ga-6">
					<section aria-label="Run automation">
						<v-row>
							<v-col v-if="attacks.length > 1" cols="12">
								<v-select
									v-model="attackIndex" label="Action" hide-details
									:items="attacks.map((a, value) => ({ title: a.name, value }))"
								/>
							</v-col>
							<v-col cols="12">
								<v-text-field
									ref="argsField" v-model="args" label="Avrae Arguments" placeholder="-t Goblin adv -d 1d4 -dc 15" hide-details
									persistent-placeholder @keydown.enter="runAutomation()"
								>
									<template #append-inner>
										<v-menu location="bottom end" max-height="400">
											<template #activator="{ props: menu }">
												<v-btn v-bind="menu" icon="mdi:tune" variant="text" size="small" aria-label="List of arguments" />
											</template>
											<v-list density="compact" max-width="480">
												<template v-for="({ group, items }, index) in avraeArguments" :key="group">
													<v-divider v-if="index > 0" class="my-1" />
													<v-list-subheader>{{ group }}</v-list-subheader>
													<v-list-item
														v-for="item in items" :key="item.syntax" :title="item.syntax" :subtitle="item.description"
														@click="addArgument(item.insert)"
													/>
												</template>
											</v-list>
										</v-menu>
									</template>
								</v-text-field>
							</v-col>
						</v-row>
						<div class="d-flex flex-wrap align-center ga-4 mt-4">
							<v-btn
								size="large" variant="elevated" color="primary" prepend-icon="mdi:play" :disabled="!attack" :loading="busy"
								:text="attack ? `Run ${attack.name}` : 'No automation to run'" @click="runAutomation()"
							/>
							<v-select
								v-model="caster" class="caster" label="Attack is made by" :items="combatantItems" density="compact" hide-details clearable
								:placeholder="casterPlaceholder" persistent-placeholder
							/>
						</div>
					</section>

					<v-divider />

					<section aria-label="Combat">
						<div class="d-flex flex-wrap align-center ga-2 mb-4">
							<h3>
								<b> Combat </b>
							</h3>
							<v-btn text="Next turn" color="primary" :disabled="busy || !combatants.length" prepend-icon="mdi:forward" @click="act({ type: 'next_turn' })" />
							<v-btn text="Previous turn" prepend-icon="mdi:arrow-left-bold" :disabled="busy || !combatants.length" @click="act({ type: 'previous_turn' })" />
							<v-btn text="Undo" prepend-icon="mdi:restore" :disabled="busy || !canUndo" @click="undo()" />
							<AddCombatant :busy="busy" :taken-names="combatants.map(c => c.name)" @add="act($event)" />
							<v-btn text="New combat" prepend-icon="mdi:sword-cross" :disabled="busy" @click="reset()" />
						</div>
						<InitiativeList :view="view" :selected-id="shown?.id" @select="selectedId = $event" />
						<CombatantCard
							v-if="shown" :key="shown.id" class="mt-4" :combatant="shown" :round="view.round" :busy="busy"
							@act="act($event)" @attack="attackTargets($event)"
						/>
					</section>

					<v-divider />
					<section v-if="log.length" class="d-flex flex-column ga-3" aria-label="Results">
						<h3>
							<b> Results </b>
						</h3>
						<div ref="results" class="results" role="log" tabindex="0" aria-label="Results, newest last">
							<DiscordEmbed v-for="entry in log" :key="entry.id" :embed="entry.embed" :plain="entry.plain" />
						</div>
						<div ref="resultsEnd" class="results-end" />
					</section>
				</div>
			</v-sheet>
		</v-badge>

		<!-- the key replays the animation for every new result -->
		<v-btn
			v-if="hasUnseenResult" :key="log.at(-1)?.id" class="new-result" variant="elevated" color="primary" rounded="pill"
			size="large" prepend-icon="mdi:arrow-down" text="New result" @click="scrollToNewest()"
		/>
	</v-defaults-provider>
</template>

<style scoped lang="less">
.panel {
	line-height: 1.5; // the badge around it sets 1
}

.new-result {
	position: fixed;
	z-index: 1000;
	bottom: 1.5rem;
	left: 50%;
	translate: -50%;
	animation: pop-in 0.5s ease-out;
}

@keyframes pop-in {
	0% {
		opacity: 0;
		transform: translateY(4rem);
	}

	60% {
		opacity: 1;
		transform: translateY(-0.75rem);
	}
}

@media (prefers-reduced-motion: reduce) {
	.new-result {
		animation: none;
	}
}

.caster {
	flex: 0 1 16rem;
}

.results-end {
	scroll-margin-bottom: 1rem;
}

.results {
	display: flex;
	flex-direction: column;
	gap: 0.75rem;
	max-height: 48rem;
	overflow-y: auto;

	> * {
		flex-shrink: 0;
	}
}
</style>
