<script setup lang="ts">
import type { TourName } from "@/utils/app/onboardingTours";
import { GlowTourAdvanceTrigger, GlowTourCancelTrigger, GlowTourContent, GlowTourFooter, GlowTourHeader, GlowTourOverlay, GlowTourPointer, GlowTourPopover, GlowTourPreviousTrigger, GlowTourRoot, useGlowTour } from "@glowhop/vue-tour";
import { nextTick, watch, watchEffect } from "vue";
import { runTour, tour } from "@/utils/app/onboardingTours";
import { requestedTour, tourState } from "@/utils/app/useOnboardingTour";
import "@glowhop/styles-tour/default.css";

const { name, status, currentStep } = useGlowTour(tour);
watchEffect(() => {
	Object.assign(tourState, {
		name: (name.value || null) as TourName | null,
		status: status.value,
		stepId: currentStep.value?.id ?? null
	});
});

watch(requestedTour, async (name) => {
	if (!name)
		return;
	requestedTour.value = null;
	await nextTick(); // the first time, the tour root has to be in the page first
	void runTour(name);
}, { immediate: true });
</script>

<template>
	<GlowTourRoot :tour="tour">
		<GlowTourOverlay />
		<GlowTourPointer />
		<GlowTourPopover>
			<GlowTourHeader />
			<GlowTourContent />
			<GlowTourFooter>
				<GlowTourCancelTrigger cancel-label="End" />
				<GlowTourPreviousTrigger> Previous </GlowTourPreviousTrigger>
				<GlowTourAdvanceTrigger> Next </GlowTourAdvanceTrigger>
			</GlowTourFooter>
		</GlowTourPopover>
	</GlowTourRoot>
</template>

<style>
:where([data-glow-tour-root]) {
	--glow-tour-color-accent: rgb(var(--v-theme-primary));
	--glow-tour-color-accent-hover: color-mix(in srgb, rgb(var(--v-theme-primary)) 80%, white 20%);
	--glow-tour-color-accent-active: color-mix(in srgb, rgb(var(--v-theme-primary) 80%, white 20%));
	--glow-tour-color-surface: rgb(var(--v-theme-surface));
	--glow-tour-color-text: rgb(var(--v-theme-on-surface));
	--glow-tour-color-text-muted: color-mix(in srgb, rgb(var(--v-theme-on-surface)) 50%, black 50%);
	--glow-tour-color-border: rgb(var(--v-border-color), var(--v-border-opacity));
	--glow-tour-radius: 12px;
	--glow-tour-spacing: 12px;
}
</style>
