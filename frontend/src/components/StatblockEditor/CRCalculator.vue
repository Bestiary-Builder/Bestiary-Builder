<script setup lang="ts">
import type { Statblock } from "~/shared";
import type { Adjustment, FeatureKind, Overrides, Ruleset } from "~/shared/src/challengeRating";
import { useElementBounding, useTimeout } from "@vueuse/core";
import { computed, nextTick, ref, useTemplateRef } from "vue";
import { store } from "@/utils/store";
import { crAsString, getXPbyCR, signedNumber } from "~/shared";
import { calculateChallengeRating } from "~/shared/src/challengeRating";
import { getBenchmarks } from "~/shared/src/challengeRating/tables";

const { data, editor = null } = defineProps<{
	data: Statblock;
	/** the editor next to the statblock, which the calculator covers on larger screens */
	editor?: HTMLElement | null;
}>();
const emit = defineEmits<{ apply: [cr: number] }>();
const isOpen = defineModel<boolean>({ required: true });
const overrides = defineModel<Overrides>("overrides", { required: true });

const ruleset = ref<Ruleset>("2024");
const inLair = ref(false);
// on larger screens the calculator only covers the editor, so the statblock can still be read and scrolled
const { left, width } = useElementBounding(() => editor);
const isDocked = computed(() => !store.isMobile && width.value > 0);
const dockedProps = computed(() => isDocked.value
	? {
			"class": "docked",
			"scrim": false,
			"scrollStrategy": "none" as const,
			"retainFocus": false,
			"persistent": true, // using the statblock should not close it
			"noClickAnimation": true,
			"closeOnBack": false,
			"aria-modal": false,
			"contentProps": { style: { left: `${left.value}px`, width: `${width.value}px` } }
		}
	: { maxWidth: 720 });

// calculating takes no time at all, so this is only to show that something happened
const isReady = useTimeout(1200);

const calculateWith = (chosen: Overrides) => {
	const result = calculateChallengeRating(data, ruleset.value, chosen);
	return (inLair.value && result.inLair) || result;
};
const result = computed(() => calculateChallengeRating(data, ruleset.value, overrides.value));
const shown = computed(() => (inLair.value && result.value.inLair) || result.value);

const isAdjusting = ref(false);
const hasOwnHp = computed(() => typeof overrides.value.effectiveHp === "number");
const hasOwnDamage = computed(() => typeof overrides.value.damagePerRound === "number");
const isAdjusted = computed(() => hasOwnHp.value || hasOwnDamage.value || chosenActions.value.some(Boolean)
	|| !!overrides.value.ignored?.length || Object.keys(overrides.value.damages ?? {}).length > 0);
/** What the numbers would be if the user didn't enter their own */
const calculated = computed(() => calculateWith({ ...overrides.value, effectiveHp: null, damagePerRound: null }));

const change = (changes: Overrides) => {
	overrides.value = { ...overrides.value, ...changes };
};

const AUTOMATIC = null;
const KINDS: Record<FeatureKind, string> = { action: "action", bonus: "bonus action", reaction: "reaction", legendary: "legendary", trait: "trait", lair: "lair" };
const KIND_ORDER = Object.keys(KINDS);
const actionItems = computed(() => [
	{ title: "Automatic", value: AUTOMATIC },
	...shown.value.offensive.turnChoices.map(({ name, damage }) => ({ title: name, value: name, props: { subtitle: `${damage} damage` } }))
]);
/** The chosen action of each round, as far as the creature still has it */
const chosenActions = computed(() => shown.value.offensive.rounds.map((_, index) =>
	shown.value.offensive.turnChoices.find(({ name }) => name === overrides.value.actions?.[index])?.name ?? AUTOMATIC
));
const chooseAction = (round: number, name: string | null) => change({ actions: chosenActions.value.map((action, index) => index === round ? name : action) });
const countExtra = (id: string, isCounted: boolean) => {
	const others = (overrides.value.ignored ?? []).filter(other => other !== id);
	change({ ignored: isCounted ? others : [...others, id] });
};
const correctDamage = (id: string, damage: number | null) => {
	const { [id]: _, ...others } = overrides.value.damages ?? {};
	change({ damages: damage === null ? others : { ...others, [id]: damage } });
};

const ratings = computed(() => [
	{
		label: "Calculated CR",
		cr: shown.value.cr,
		xp: getXPbyCR(shown.value.cr),
		hint: isAdjusted.value ? "Includes your adjustments" : `Compared with official ${ruleset.value} creatures`,
		isMain: true
	},
	{
		label: "Currently set CR",
		cr: data.description.cr,
		xp: data.description.xp,
		hint: "What this creature has now"
	},
	{
		label: "DMG guidelines",
		cr: shown.value.dmgCr,
		xp: shown.value.dmgCr === null ? null : getXPbyCR(shown.value.dmgCr),
		hint: shown.value.dmgCr === null ? "Not published for 2024" : "Uses the table in the 2014 DMG"
	}
]);

interface Stat {
	label: string;
	value: string;
	/** what the value is compared with */
	hint: string;
}

const describeEffects = ({ hp, ac, attackBonus }: Omit<Adjustment, "label">) => [
	hp && `${signedNumber(hp)} HP`,
	ac && `${signedNumber(ac)} AC`,
	attackBonus && `${signedNumber(attackBonus)} to hit`
].filter(Boolean).join(", ");

const panels = computed(() => {
	const { defensive, offensive } = shown.value;
	const accuracy: Stat = offensive.usesSaves
		? { label: "Save DC", value: `${offensive.saveDc ?? "None"}`, hint: `expected ${offensive.expectedAccuracy}` }
		: { label: "To hit", value: offensive.effectiveAttackBonus === null ? "None" : signedNumber(offensive.effectiveAttackBonus), hint: `expected ${signedNumber(offensive.expectedAccuracy)}` };

	return [
		{
			title: "Defense",
			icon: "mdi:shield",
			cr: defensive.cr,
			stats: [
				{ label: hasOwnHp.value ? "Your effective HP" : defensive.hp === defensive.effectiveHp ? "HP" : "Effective HP", value: `${defensive.effectiveHp}`, hint: `fits CR ${crAsString(defensive.hpCr)}` },
				{ label: defensive.ac === defensive.effectiveAc ? "AC" : "Effective AC", value: `${defensive.effectiveAc}`, hint: `expected ${defensive.expectedAc}` }
			],
			base: `${defensive.hp} HP, ${defensive.ac} AC`,
			adjustments: defensive.adjustments
				.filter(({ hp, ac }) => hp || ac)
				.map(({ label, hp, ac }) => ({ label, effect: describeEffects({ hp, ac }) }))
		},
		{
			title: "Offense",
			icon: "mdi:sword",
			cr: offensive.cr,
			stats: [
				{ label: hasOwnDamage.value ? "Your damage per round" : "Damage per round", value: `${Math.round(offensive.damagePerRound)}`, hint: `fits CR ${crAsString(offensive.damageCr)}` },
				accuracy
			],
			base: offensive.attackBonus === null ? "" : `${signedNumber(offensive.attackBonus)} to hit`,
			adjustments: offensive.adjustments.map(({ label, attackBonus }) => ({ label, effect: describeEffects({ attackBonus }) }))
		}
	];
});

/** Damage per round, where the same attack is one line for each kind of action and rounds that are the same are shown once */
const rounds = computed(() => {
	const all = shown.value.offensive.rounds.map(({ total, sources }) => {
		const lines = new Map<string, { kind: FeatureKind; name: string; count: number; damage: number }>();
		for (const { kind, name: fullName, damage } of sources) {
			const [, count = "1", name] = /^(?:(\d+) × )?(.*)$/.exec(fullName)!;
			// kept apart by kind, or the attacks of legendary actions look like they're part of its turn
			const key = `${kind} ${name}`;
			const line = lines.get(key) ?? { kind, name, count: 0, damage: 0 };
			lines.set(key, { ...line, count: line.count + Number(count), damage: line.damage + damage });
		}
		return { total: Math.round(total), lines: [...lines.values()].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || b.damage - a.damage) };
	});
	const groups: { from: number; to: number; round: typeof all[number] }[] = [];
	for (const [index, round] of all.entries()) {
		const last = groups.at(-1);
		if (last && JSON.stringify(last.round) === JSON.stringify(round))
			last.to = index + 1;
		else
			groups.push({ from: index + 1, to: index + 1, round });
	}
	return groups.map(({ from, to, round }) => ({
		...round,
		title: groups.length === 1 ? "Every round" : from === to ? `Round ${from}` : `Rounds ${from}-${to}`
	}));
});

/** The numbers each CR is compared with. HP and damage run from just above the previous CR up to the CR's own maximum. */
const benchmarks = computed(() => getBenchmarks(ruleset.value, "srd").map(({ cr, ac, maxHp, attackBonus, maxDamage, saveDc }, index, all) => {
	const describeRange = (key: "maxHp" | "maxDamage", max: number) => {
		const min = index === 0 ? 0 : all[index - 1][key] + 1;
		return index === all.length - 1 ? `${min}+` : `${min}-${max}`;
	};
	return {
		cr,
		hp: describeRange("maxHp", maxHp),
		ac,
		damage: describeRange("maxDamage", maxDamage),
		attackBonus: signedNumber(attackBonus),
		saveDc,
		isDefense: cr === shown.value.defensive.hpCr,
		isOffense: cr === shown.value.offensive.damageCr
	};
}));

const areBenchmarksShown = ref(false);
const benchmarkPanel = useTemplateRef<HTMLElement>("benchmarkPanel");
const toggleBenchmarks = async () => {
	areBenchmarksShown.value = !areBenchmarksShown.value;
	await nextTick();
	// start with the calculated CR in the middle, as the creature's HP and damage are around it
	const wrapper = benchmarkPanel.value?.querySelector(".v-table__wrapper");
	const row = wrapper?.querySelector<HTMLElement>("tr.calculated");
	if (wrapper && row)
		wrapper.scrollTop = row.offsetTop - wrapper.clientHeight / 2;
};

const apply = () => {
	emit("apply", shown.value.cr);
	isOpen.value = false;
};
</script>

<template>
	<v-dialog v-model="isOpen" v-bind="dockedProps" scrollable @keydown.esc="isOpen = false">
		<v-card>
			<template #title>
				CR Calculator
				<v-chip text="Experimental" color="primary" size="small" variant="flat" class="ml-2" />
			</template>
			<template #append>
				<v-icon-btn icon="mdi:close" title="Close" @click="isOpen = false" />
			</template>

			<!-- the result is already there while loading, only invisible, so the panel doesn't change height -->
			<v-card-text class="calculator" :class="{ 'is-loading': !isReady }">
				<div v-if="!isReady" class="calculating text-medium-emphasis" role="status">
					<div class="die">
						<v-icon icon="mdi:dice-d20" color="primary" size="72" />
					</div>
					<span>Calculating...</span>
				</div>

				<div class="d-flex flex-wrap ga-2">
					<v-btn-toggle v-model="ruleset" mandatory density="compact" color="primary" variant="outlined" divided aria-label="Ruleset">
						<v-btn value="2014" text="2014 rules" />
						<v-btn value="2024" text="2024 rules" />
					</v-btn-toggle>
					<v-btn
						v-if="result.inLair" class="toggle" prepend-icon="roentgen:cave" text="In lair" variant="outlined"
						:color="inLair ? 'primary' : undefined" :active="inLair" :aria-pressed="inLair" @click="inLair = !inLair"
					/>
					<v-btn
						class="toggle" prepend-icon="mdi:tune" text="Adjust" variant="outlined" :color="isAdjusting ? 'primary' : undefined"
						:active="isAdjusting" :aria-expanded="isAdjusting" @click="isAdjusting = !isAdjusting"
					/>
					<v-btn
						class="toggle" prepend-icon="mdi:table" text="Numbers by CR" variant="outlined" :color="areBenchmarksShown ? 'primary' : undefined"
						:active="areBenchmarksShown" :aria-expanded="areBenchmarksShown" @click="toggleBenchmarks"
					/>
				</div>

				<div class="ratings">
					<v-sheet v-for="{ label, cr, xp, hint, isMain } in ratings" :key="label" class="rating pa-4" :class="{ main: isMain }" color="surface-light" rounded>
						<div class="rating-label">
							{{ label }}
						</div>
						<div class="rating-cr">
							{{ cr === null ? "None" : `CR ${crAsString(cr)}` }}
						</div>
						<div v-if="xp !== null">
							{{ xp.toLocaleString() }} XP
						</div>
						<div class="small text-medium-emphasis">
							{{ hint }}
						</div>
					</v-sheet>
				</div>

				<v-sheet v-if="isAdjusting" class="pa-4 adjust" color="surface-light" rounded>
					<div class="line panel-title">
						<span class="with-icon"><v-icon icon="mdi:tune" size="small" color="primary" />Adjust calculation</span>
						<v-btn text="Reset" size="small" :disabled="!isAdjusted" @click="overrides = {}" />
					</div>
					<div class="fields">
						<v-number-input
							label="Effective HP" :model-value="overrides.effectiveHp ?? null" :min="1" :placeholder="`${calculated.defensive.effectiveHp}`"
							persistent-placeholder control-variant="hidden" clearable hide-details @update:model-value="effectiveHp => change({ effectiveHp })"
						/>
						<v-number-input
							label="Damage per round" :model-value="overrides.damagePerRound ?? null" :min="0" :placeholder="`${Math.round(calculated.offensive.damagePerRound)}`"
							persistent-placeholder control-variant="hidden" clearable hide-details @update:model-value="damagePerRound => change({ damagePerRound })"
						/>
					</div>
					<div class="small text-medium-emphasis">
						<template v-if="hasOwnDamage">
							With your own damage per round, everything below only decides the attack bonus and save DC.
						</template>
					</div>
					<div>
						<div class="small text-medium-emphasis mb-1">
							Action it uses
						</div>
						<div class="fields">
							<v-select
								v-for="(action, index) in chosenActions" :key="index" :label="`Round ${index + 1}`" :model-value="action" :items="actionItems"
								hide-details @update:model-value="name => chooseAction(index, name)"
							/>
						</div>
					</div>
					<div v-if="shown.offensive.extras.length">
						<div class="small text-medium-emphasis">
							Also count
						</div>
						<div class="rounds extras">
							<v-checkbox
								v-for="{ id, kind, name, damage } in shown.offensive.extras" :key="id" :model-value="!overrides.ignored?.includes(id)"
								density="compact" hide-details @update:model-value="isCounted => countExtra(id, !!isCounted)"
							>
								<template #label>
									<span class="small">{{ name }} <span class="text-medium-emphasis">({{ KINDS[kind] }}, {{ damage }})</span></span>
								</template>
							</v-checkbox>
						</div>
					</div>
					<div v-if="shown.offensive.attacks.length">
						<div class="small text-medium-emphasis mb-1">
							Damage of one use. For areas, enter the total against two creatures.
						</div>
						<div class="fields attacks">
							<v-number-input
								v-for="{ id, kind, name, damage } in shown.offensive.attacks" :key="id" :label="kind === 'action' ? name : `${name} (${KINDS[kind]})`"
								:model-value="overrides.damages?.[id] ?? null" :min="0" :placeholder="`${damage}`" persistent-placeholder control-variant="hidden" clearable hide-details
								@update:model-value="own => correctDamage(id, own)"
							/>
						</div>
					</div>
				</v-sheet>

				<div v-if="areBenchmarksShown" ref="benchmarkPanel">
					<v-table class="benchmarks rounded" density="compact" height="20rem" fixed-header hover>
						<thead>
							<tr>
								<th>CR</th>
								<th>HP</th>
								<th>AC</th>
								<th>Damage</th>
								<th>To hit</th>
								<th>DC</th>
							</tr>
						</thead>
						<tbody>
							<tr v-for="{ cr, hp, ac, damage, attackBonus, saveDc, isDefense, isOffense } in benchmarks" :key="cr" :class="{ calculated: cr === shown.cr }">
								<th scope="row">
									{{ crAsString(cr) }}
								</th>
								<td :class="{ current: isDefense }">
									{{ hp }}
								</td>
								<td :class="{ current: isDefense }">
									{{ ac }}
								</td>
								<td :class="{ current: isOffense }">
									{{ damage }}
								</td>
								<td :class="{ current: isOffense }">
									{{ attackBonus }}
								</td>
								<td :class="{ current: isOffense }">
									{{ saveDc }}
								</td>
							</tr>
						</tbody>
					</v-table>
					<div class="small text-medium-emphasis mt-2">
						Based on official {{ ruleset }} creatures. Damage is per round. The highlighted numbers are where this creature's HP and damage fit.
					</div>
				</div>

				<div class="columns">
					<v-sheet v-for="{ title, icon, cr, stats, base, adjustments } in panels" :key="title" class="pa-4" color="surface-light" rounded>
						<div class="line panel-title">
							<span class="with-icon"><v-icon :icon="icon" size="small" color="primary" />{{ title }}</span>
							<span>CR {{ crAsString(cr) }}</span>
						</div>
						<div class="stats">
							<div v-for="{ label, value, hint } in stats" :key="label">
								<div class="small text-medium-emphasis">
									{{ label }}
								</div>
								<div class="stat-value">
									{{ value }}
								</div>
								<div class="small text-medium-emphasis">
									{{ hint }}
								</div>
							</div>
						</div>
						<div v-if="adjustments.length" class="adjustments small">
							<div class="line text-medium-emphasis">
								<span>Without traits</span><span>{{ base }}</span>
							</div>
							<div v-for="{ label, effect } in adjustments" :key="label" class="line">
								<span>{{ label }}</span><span class="amount">{{ effect }}</span>
							</div>
						</div>
					</v-sheet>
				</div>

				<v-sheet class="pa-4" color="surface-light" rounded>
					<div class="line panel-title">
						<span class="with-icon"><v-icon icon="mdi:sword-cross" size="small" color="primary" />Damage counted</span>
					</div>
					<div v-if="hasOwnDamage" class="small">
						You entered {{ overrides.damagePerRound }} damage per round, so the creature's own damage isn't counted.
					</div>
					<div v-else class="rounds">
						<div v-for="{ title, total, lines } in rounds" :key="title">
							<div class="line round-title">
								<span>{{ title }}</span><span>{{ total }}</span>
							</div>
							<div v-for="{ kind, name, count, damage } in lines" :key="`${kind} ${name}`" class="line small">
								<span>{{ name }}<span class="text-medium-emphasis">{{ count > 1 ? ` ×${count}` : "" }}{{ kind === "action" ? "" : ` (${KINDS[kind]})` }}</span></span>
								<span class="amount">{{ damage }}</span>
							</div>
							<div v-if="!lines.length" class="small text-medium-emphasis">
								No damage found
							</div>
						</div>
					</div>
				</v-sheet>

				<v-alert v-if="shown.notes.length" type="warning" variant="tonal" density="compact">
					<div v-for="note in shown.notes" :key="note" class="small text-high-emphasis">
						{{ note }}
					</div>
				</v-alert>

				<details class="small text-medium-emphasis">
					<summary>How is this calculated?</summary>
					<p>
						The CR is the average of the creature's defense and offense, as in the 2014 Dungeon Master's Guide, compared with the official
						{{ ruleset }} SRD creatures.
						<template v-if="ruleset === '2024'">
							The 2024 rules have no official way to calculate CR.
						</template>
					</p>
					<p>It looks at three rounds in which every attack hits, every save fails, and areas hit two creatures.</p>
					<p>It is an estimate. Conditions, control effects and mobility are mostly left out, so playtest your creature.</p>
				</details>
			</v-card-text>

			<v-card-actions>
				<v-btn text="Cancel" @click="isOpen = false" />
				<v-btn color="primary" variant="elevated" :disabled="!isReady" :text="!isReady ? 'Use CR' : `Use CR ${crAsString(shown.cr)}`" @click="apply" />
			</v-card-actions>
		</v-card>
	</v-dialog>
</template>

<style scoped lang="less">
.docked > :deep(.v-overlay__content) {
	max-width: none;
	margin-inline: 0;
}

.is-loading {
	position: relative;
	overflow: hidden !important;

	> :not(.calculating) {
		visibility: hidden;
	}
}

.calculating {
	position: absolute;
	inset: 0;
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 1.5rem;
}

.die {
	display: grid;
	animation: roll 0.8s linear both;
}

// rolls in from the left with two bounces, slowing down until it lands
@keyframes roll {
	0% {
		transform: translate(-7rem, -2rem) rotate(-540deg);
	}

	25% {
		transform: translate(-3.5rem, 0) rotate(-300deg);
	}

	45% {
		transform: translate(-1.75rem, -1.25rem) rotate(-160deg);
	}

	65% {
		transform: translate(-0.75rem, 0) rotate(-60deg);
	}

	80% {
		transform: translate(-0.25rem, -0.3rem) rotate(-20deg);
	}

	100% {
		transform: none;
	}
}

@media (prefers-reduced-motion: reduce) {
	.die {
		animation: none;
	}
}

.calculator {
	container-type: inline-size;
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	grid-auto-rows: max-content;
	gap: 1rem;
}

.ratings {
	display: grid;
	grid-template-columns: repeat(3, 1fr);
	gap: 1rem;

	@container (max-width: 500px) {
		grid-template-columns: 1fr 1fr;

		.main {
			grid-column: 1 / -1;
		}
	}
}

.rating {
	border: 2px solid transparent;

	&.main {
		border-color: rgb(var(--v-theme-primary));

		.rating-cr {
			color: rgb(var(--v-theme-primary));
		}
	}
}

.rating-label {
	font-weight: 600;
}

.rating-cr {
	font-size: 2.25rem;
	font-weight: 700;
	line-height: 1.2;
	white-space: nowrap;

	@container (max-width: 500px) {
		font-size: 1.75rem;
	}
}

.toggle:not(.v-btn--active) {
	border-color: rgba(var(--v-border-color), var(--v-border-opacity));
}

.adjust {
	display: grid;
	gap: 1rem;

	.panel-title {
		margin-bottom: 0;
	}

	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.5rem), 1fr));
		gap: 1rem;
	}

	.attacks {
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 12rem), 1fr));
	}

	.extras {
		gap: 0 1rem;
	}
}

.benchmarks {
	font-variant-numeric: tabular-nums;

	th,
	td {
		padding-inline: 0.5rem !important;
		white-space: nowrap;
	}

	.current {
		background-color: rgba(var(--v-theme-primary), 0.2);
		font-weight: 700;
	}
}

.with-icon {
	display: inline-flex;
	align-items: center;
	gap: 0.5rem;
}

.columns,
.rounds {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
	gap: 1rem;
}

.rounds {
	grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
	gap: 1rem 2rem;
}

.line {
	display: flex;
	justify-content: space-between;
	gap: 1rem;
}

.panel-title {
	margin-bottom: 0.75rem;
	font-size: 1.1rem;
	font-weight: 700;
}

.stats {
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 1rem;
}

.stat-value {
	font-size: 1.5rem;
	font-weight: 600;
	line-height: 1.3;
}

.adjustments {
	display: flex;
	flex-direction: column;
	gap: 0.25rem;
	margin-top: 0.75rem;
	padding-top: 0.75rem;
	border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.round-title {
	margin-bottom: 0.25rem;
	padding-bottom: 0.25rem;
	border-bottom: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
	font-weight: 600;
}

.amount {
	flex-shrink: 0;
	font-variant-numeric: tabular-nums;
}

.small {
	font-size: 0.875rem;
	line-height: 1.5;
}

summary {
	width: fit-content;
	cursor: pointer;
}

details p {
	margin-top: 0.5rem;
}
</style>
