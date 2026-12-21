<script setup lang="ts">
import type { Statblock } from "~/shared";
import type { Adjustment, Ruleset } from "~/shared/src/challengeRating";
import { useTimeout } from "@vueuse/core";
import { computed, ref } from "vue";
import { store } from "@/utils/store";
import { crAsString, getXPbyCR, signedNumber } from "~/shared";
import { calculateChallengeRating, detectRuleset } from "~/shared/src/challengeRating";

const { data } = defineProps<{ data: Statblock }>();
const emit = defineEmits<{ apply: [cr: number] }>();
const isOpen = defineModel<boolean>({ required: true });

const ruleset = ref<Ruleset>(detectRuleset(data) ?? (store.user?.SRDVersion === "SRD_2024" ? "2024" : "2014"));
const inLair = ref(false);
// calculating takes no time at all, so this is only to show that something happened
const isReady = useTimeout(1200);

const result = computed(() => calculateChallengeRating(data, ruleset.value));
const shown = computed(() => (inLair.value && result.value.inLair) || result.value);

const ratings = computed(() => [
	{
		label: "Calculated CR",
		cr: shown.value.cr,
		xp: getXPbyCR(shown.value.cr),
		hint: `Compared with official ${ruleset.value} creatures`,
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
				{ label: defensive.hp === defensive.effectiveHp ? "HP" : "Effective HP", value: `${defensive.effectiveHp}`, hint: `fits CR ${crAsString(defensive.hpCr)}` },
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
				{ label: "Damage per round", value: `${Math.round(offensive.damagePerRound)}`, hint: `fits CR ${crAsString(offensive.damageCr)}` },
				accuracy
			],
			base: offensive.attackBonus === null ? "" : `${signedNumber(offensive.attackBonus)} to hit`,
			adjustments: offensive.adjustments.map(({ label, attackBonus }) => ({ label, effect: describeEffects({ attackBonus }) }))
		}
	];
});

/** Damage per round, where the same attack is one line and rounds that are the same are shown once */
const rounds = computed(() => {
	const all = shown.value.offensive.rounds.map(({ total, sources }) => {
		const lines = new Map<string, { name: string; count: number; damage: number }>();
		for (const { name: fullName, damage } of sources) {
			const [, count = "1", name] = /^(?:(\d+) × )?(.*)$/.exec(fullName)!;
			const line = lines.get(name) ?? { name, count: 0, damage: 0 };
			lines.set(name, { name, count: line.count + Number(count), damage: line.damage + damage });
		}
		return { total: Math.round(total), lines: [...lines.values()].sort((a, b) => b.damage - a.damage) };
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

const apply = () => {
	emit("apply", shown.value.cr);
	isOpen.value = false;
};
</script>

<template>
	<v-dialog v-model="isOpen" max-width="720" scrollable>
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
						v-if="result.inLair" class="lair" prepend-icon="roentgen:cave" text="In lair" variant="outlined"
						:color="inLair ? 'primary' : undefined" :active="inLair" :aria-pressed="inLair" @click="inLair = !inLair"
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
					<div class="rounds">
						<div v-for="{ title, total, lines } in rounds" :key="title">
							<div class="line round-title">
								<span>{{ title }}</span><span>{{ total }}</span>
							</div>
							<div v-for="{ name, count, damage } in lines" :key="name" class="line small">
								<span>{{ name }}<span v-if="count > 1" class="text-medium-emphasis"> ×{{ count }}</span></span>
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
	display: grid;
	grid-auto-rows: max-content;
	gap: 1rem;
}

.ratings {
	display: grid;
	grid-template-columns: repeat(3, 1fr);
	gap: 1rem;

	@media (max-width: 600px) {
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

	@media (max-width: 600px) {
		font-size: 1.75rem;
	}
}

.lair:not(.v-btn--active) {
	border-color: rgba(var(--v-border-color), var(--v-border-opacity));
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
