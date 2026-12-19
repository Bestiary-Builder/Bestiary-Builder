import type { TourState } from "@glowhop/vue-tour";
import type { TourName } from "./onboardingTours";
import { reactive, shallowRef } from "vue";

/** The tour to start: App.vue only loads the tour code once one is requested */
export const requestedTour = shallowRef<TourName | null>(null);

/** Mirrors the running tour from `useGlowTour` in `OnboardingTour` */
export const tourState = reactive<{ name: TourName | null; status: TourState["status"]; stepId: string | null }>({
	name: null,
	status: "idle",
	stepId: null
});

export const useOnboardingTour = () => ({
	startOnboardingWorkflow: () => {
		requestedTour.value = "welcome";
	},
	startAutomationEditorWorkflow: () => {
		requestedTour.value = "editor";
	}
});
