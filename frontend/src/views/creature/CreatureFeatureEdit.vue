<script setup lang="ts">
import type { AttackModel, AutomationModel, BestiaryResponse, CreatureResponse, FeatureEntity, Features, Statblock } from "~/shared";
import { useLocalStorage } from "@vueuse/core";
import { computed, nextTick, onMounted, onUnmounted, provide, reactive, ref, useTemplateRef, watch } from "vue";
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from "vue-router";
import { useHotkey } from "vuetify";
import { useRules } from "vuetify/labs/rules";
import EditAutomation from "@/components/Automations/EditAutomation.vue";
import ImportAutomationUtil from "@/components/Automations/ImportAutomationUtil.vue";
import Editor from "@/components/StatblockEditor/Editor.vue";
import { testCasterKey } from "@/components/TestAutomation/data";
import { activation_type } from "@/components/VisualEditor/util";
import { useToast } from "@/utils/app/toast";
import { useRecentPages } from "@/utils/app/useRecentPages";
import { featureGenerator } from "@/utils/constants";
import { store } from "@/utils/store";
import { useFetch } from "@/utils/utils";
import { capitalizeFirstLetter, globalLimits, parseDescIntoAutomation } from "~/shared";

const $router = useRouter();
const $route = useRoute();
// where the feature is on the creature. Moving it to another type changes these
const type = ref($route.params.type as keyof Features);
const aid = ref(Number($route.params.aid));
const data = ref<Statblock>();
const rawInfo = ref<CreatureResponse | null>(null);
provide(testCasterKey, computed(() => data.value ? { type: "creature", id: $route.params.id.toString(), statblock: data.value } : null));
let hasImported = false;

const { addToast, updateToast, removeToast } = useToast();
const { trackVisit } = useRecentPages();
const EditAutomationRef = useTemplateRef("EditAutomationRef");

// load creature data
onMounted(async () => {
	const toastId = addToast("Loading...", { loading: true });
	const { success, data: cData, error, status } = await useFetch<CreatureResponse>(`/api/creature/${$route.params.id.toString()}`);
	if (success) {
		data.value = (cData).stats;
		await nextTick(() => madeChanges.value = false);
		rawInfo.value = cData;
		if (!await loadRawInfo()) {
			removeToast(toastId);
			return;
		}
		await getBestiary();
		trackVisit($route.path, data.value.description.name);
		removeToast(toastId);
		hasImported = true;
	}
	else {
		addToast(error, { color: "error" });
		madeChanges.value = false;
		await $router.push(status === 401 || status === 404 ? "/404" : "/error");
		removeToast(toastId);
	}
});

const madeChanges = ref(false);

// ownership
const isOwner = ref(false);
const isEditor = ref(false);
const loadRawInfo = async () => {
	const { success, data, error, status } = await useFetch<BestiaryResponse>(`/api/bestiary/${rawInfo.value?.bestiaryId}`);
	if (success) {
		bestiary.value = data;
		isOwner.value = bestiary.value.permissionLevel === "owner";
		isEditor.value = bestiary.value.permissionLevel === "editor";

		if (!isOwner.value && !isEditor.value)
			await $router.push(`/creature/view/${rawInfo.value?.id}`);
		return true;
	}
	else {
		addToast(error, { color: "error" });
		if (status === 401 || status === 404)
			await $router.replace("/404");
		return false;
	}
};

const unwatch = watch(() => data.value, () => {
	if (rawInfo.value == null)
		return;
	madeChanges.value = true;
	unwatch();
}, { deep: true });

const setTitle = () => {
	document.title = `${data.value?.features[type.value][aid.value].name} | Bestiary Builder`;
};
watch(() => data.value?.features[type.value][aid.value].name, setTitle, { immediate: true });

onBeforeRouteUpdate(() => {
	if (madeChanges.value && (isOwner.value || isEditor.value)) {
		const answer = window.confirm("Do you really want to leave? you have unsaved changes!");
		if (!answer)
			return false;
	}
});
onBeforeRouteLeave(() => {
	;
	if (madeChanges.value && (isOwner.value || isEditor.value)) {
		const answer = window.confirm("Do you really want to leave? you have unsaved changes!");
		if (!answer)
			return false;
	}
});

const beforeUnLoad = (event: Event) => {
	if (madeChanges.value && (isOwner.value || isEditor.value)) {
		event.preventDefault();
		event.returnValue = true;
	}
};

window.addEventListener("beforeunload", beforeUnLoad);
onUnmounted(() => {
	window.removeEventListener("beforeunload", beforeUnLoad);
});

const bestiary = ref<BestiaryResponse | null>(null);

const getBestiary = async () => {
	const { success, data, error, status } = await useFetch<BestiaryResponse>(`/api/bestiary/${rawInfo.value?.bestiaryId}`);
	if (!success) {
		bestiary.value = null;
		addToast(error, { color: "error" });
		if (status === 401 || status === 404)
			await $router.replace("/404");
		return;
	}
	bestiary.value = data;
};

// saving
const isSaved = ref(false);
const isSavingCreature = ref(false);

const saveStatblock2 = async (shouldNotify: boolean): Promise<boolean> => {
	if (!rawInfo.value || !data.value)
		return false;

	if (!isVisualEditor.value && EditAutomationRef.value?.yamlError) {
		const message = `Error parsing automation YAML. ${EditAutomationRef.value.yamlError}`;
		if (shouldNotify)
			addToast(message, { color: "error", timeout: -1 });
		return false;
	}

	rawInfo.value.stats = data.value;
	const toastId = shouldNotify ? addToast("Saving...", { loading: true }) : undefined;
	isSavingCreature.value = true;

	try {
		const { permissionLevel: _, ...creature } = rawInfo.value;
		const { success, error } = await useFetch<CreatureResponse>(`/api/creature/${creature.id}/update`, "POST", creature);
		if (!success) {
			if (toastId) {
				updateToast(toastId, {
					text: `Error saving statblock. ${error}`,
					color: "error",
					timeout: -1,
					isHtml: true
				});
			}
			else {
				addToast(`Error saving statblock. ${error}`, {
					color: "error",
					timeout: -1,
					isHtml: true

				});
			}
			isSavingCreature.value = false;
			return false;
		}

		isSaved.value = true;
		madeChanges.value = false;

		const unwatch = watch(
			() => data.value,
			() => {
				madeChanges.value = true;
				unwatch();
			},
			{ deep: true },
		);

		if (toastId)
			setTimeout(updateToast, 500, toastId, { text: "Saved action!", prependIcon: "mdi-check" });
		isSavingCreature.value = false;
		trackVisit($route.path, data.value.description.name);
		return true;
	}
	catch (err) {
		if (toastId) {
			updateToast(toastId, {
				text: err instanceof Error ? err.message : "An unexpected error occurred.",
				color: "error",
			});
		}
		isSavingCreature.value = false;
		return false;
	}
};
useHotkey("cmd+s", async () => saveStatblock2(true), { inputs: true });

const loadFeature = async (feature: FeatureEntity) => {
	if (!data.value)
		return;

	feature.description = feature.description.replaceAll("$NAMECAPITALNOUN$", `${data.value.description.isProperNoun ? "" : "The "}${data.value.description.isProperNoun ? data.value.description.name : data.value.description.name.toLowerCase()}`);
	feature.description = feature.description.replaceAll("$NAMELOWERNOUN$", `${data.value.description.isProperNoun ? "" : "the "}${data.value.description.isProperNoun ? data.value.description.name : data.value.description.name.toLowerCase()}`);

	data.value.features[type.value][aid.value] = feature;

	EditAutomationRef.value?.resetVisualEditorState();
	addToast(`Successfully loaded ${feature.name}!`);
	await saveStatblock2(false);
};

const generateAutomation = async () => {
	if (!data.value)
		return;

	const activationType = activation_type[type.value] ?? 0;
	const result = parseDescIntoAutomation(data.value.features[type.value][aid.value].description, data.value.features[type.value][aid.value].name, activationType)[0];
	if (result) {
		try {
			data.value.features[type.value][aid.value].automation = result;
			addToast("Generated automation!", { color: "success" });
		}
		catch {
			addToast("Something went wrong when generation automation", { color: "error" });
		}
	}
	else {
		addToast("Your text could not be parsed into Automation.");
	}
};

// Description parity helpers
const updateFeatureDescFromAutomationDesc = () => {
	const auto = data.value?.features[type.value][aid.value].automation;
	if (!auto || Array.isArray(auto))
		return;
	for (let i = (auto.automation || []).length - 1; i >= 0; i--) {
		const field = auto.automation[i];
		if (field.type === "text" && data.value) {
			data.value.features[type.value][aid.value].description = field.text as string;
			return;
		}
	}
};

const updateAutomationDescFromFeatureDesc = () => {
	const auto = data.value?.features[type.value][aid.value].automation;
	if (!auto || Array.isArray(auto))
		return;
	for (let i = (auto.automation || []).length - 1; i >= 0; i--) {
		const field = auto.automation[i];
		if (field.type === "text") {
			field.text = data.value?.features[type.value][aid.value].description ?? "";
			return;
		}
	}
};

const getAutomationDescription = (): string | boolean => {
	const auto = data.value?.features[type.value][aid.value].automation;
	if (!auto || Array.isArray(auto) || !auto.automation || auto.automation.length === 0)
		return false;
	for (let i = auto.automation.length - 1; i >= 0; i--) {
		const field = auto.automation[i];
		if (field?.type === "text" && typeof (field.text) === "string") {
			return field.text;
		}
	}
	return "";
};

const showDescriptionButtons = computed(() => {
	if (!data.value)
		return;
	const desc = data.value.features[type.value][aid.value].description;
	const autoDesc = getAutomationDescription();
	if (Array.isArray(data.value.features[type.value][aid.value].automation) || !desc || !autoDesc)
		return false;
	if (desc !== autoDesc)
		return true;
	return false;
});

const isVisualEditor = ref(store.user?.preferredEditor === "Visual");

// options for creating a new action
const toNavigateTo = ref<null | [string, number]>(null);

watch(toNavigateTo, async () => {
	if (!toNavigateTo.value)
		return;
	const didSave = await saveStatblock2(false);

	if (didSave)
		await $router.push(`/creature/edit/${rawInfo.value?.id}/${toNavigateTo.value[0]}/${toNavigateTo.value[1]}`);
	else
		addToast("Could not open other action because this did not save correctly.", { color: "error" });
	toNavigateTo.value = null;
});

watch(() => [$route.params.type, $route.params.aid], ([newType, newAid]) => {
	if (!data.value || !newType || (newType === type.value && Number(newAid) === aid.value))
		return;
	type.value = newType as keyof Features;
	aid.value = Number(newAid);
	setTitle();
	trackVisit($route.path, data.value.description.name);
});

const CREATE_NEW = "__create_new__";

type NavigateItem
	= | { type: "subheader"; title: string }
		| { type: "divider" }
		| { title: string; value: [string, number] | typeof CREATE_NEW; props?: Record<string, any> };

const navigateItems = computed((): NavigateItem[] => {
	if (!data.value)
		return [];
	const items: NavigateItem[] = [
		{ title: "Create new action…", value: CREATE_NEW, props: { prependIcon: "mdi-plus" } },
	];
	Object.entries(data.value.features).forEach(([name, actions]) => {
		if (!actions.length)
			return;
		items.push({ type: "divider" });
		items.push({ type: "subheader", title: featureGenerator[name] || capitalizeFirstLetter(name) });
		actions.forEach((action: FeatureEntity, index: number) => {
			items.push({ title: action.name, value: [name, index] });
		});
	});
	return items;
});

const createDialog = ref(false);
const newAction = reactive<{ name: string; type: keyof Features }>({ name: "", type: "actions" });

const canCreate = computed(() => !!newAction.name.trim() && !!newAction.type);

const onSelect = (value: [string, number] | typeof CREATE_NEW | null) => {
	if (!data.value)
		return;
	if (value === CREATE_NEW) {
		newAction.name = "";
		newAction.type = type.value;
		createDialog.value = true;
		return;
	}
	toNavigateTo.value = value;
};

const createAction = async () => {
	if (!canCreate.value || !data.value) {
		addToast("No name or type given", { color: "error" });
		return;
	}
	const list = data.value.features[newAction.type];
	list.push({ name: newAction.name.trim(), description: "", automation: null });
	createDialog.value = false;
	await saveStatblock2(false);
	toNavigateTo.value = [newAction.type, list.length - 1];
};

const createOptions: Array<{ name: string; value: keyof Features }> = [
	{ name: "Trait", value: "features" },
	{ name: "Action", value: "actions" },
	{ name: "Bonus Action", value: "bonus" },
	{ name: "Reaction", value: "reactions" },
	{ name: "Legendary Action", value: "legendary" },
	{ name: "Lair Action", value: "lair" },
	{ name: "Mythic Action", value: "mythic" },
	{ name: "Regional Effect", value: "regional" },
];

// moving to another type
const isMoving = ref(false);

const relocateFeature = (features: Features, newType: keyof Features, index: number) => {
	const [feature] = features[type.value].splice(aid.value, 1);
	features[newType].splice(index, 0, feature);
	type.value = newType;
	aid.value = index;
};

const moveFeature = async (newType: keyof Features) => {
	if (!data.value || isMoving.value || newType === type.value)
		return;
	if (!isVisualEditor.value && EditAutomationRef.value?.yamlError) {
		addToast("Fix the error in the automation YAML before changing the type.", { color: "error" });
		return;
	}

	const { features } = data.value;
	const [oldType, oldIndex] = [type.value, aid.value];
	const { automation } = features[oldType][oldIndex];
	// automation with the old type's own action type follows along, a different one was chosen on purpose
	const matchingAttacks = [automation].flat().filter(attack => attack?.activation_type === activation_type[oldType]) as AttackModel[];
	const setActivationType = (newValue: keyof Features) => matchingAttacks.forEach(attack => attack.activation_type = activation_type[newValue]);

	isMoving.value = true;
	relocateFeature(features, newType, features[newType].length);
	setActivationType(newType);

	// the page's URL holds the type, so the move has to be saved to survive a refresh
	if (await saveStatblock2(false)) {
		await $router.replace(`/creature/edit/${rawInfo.value?.id}/${type.value}/${aid.value}`);
		setTitle();
		addToast(`Moved to ${createOptions.find(option => option.value === newType)?.name}!`, { color: "success" });
	}
	else {
		relocateFeature(features, oldType, oldIndex);
		setActivationType(oldType);
	}
	isMoving.value = false;
};

// Parity settings between feature and automation
const parityOptions = useLocalStorage("featureEditParityOptionsForCreatures", {
	updateName: true,
	updateDescription: true,
});

watch(() => data.value?.features[type.value][aid.value].name, (newName) => {
	if (!hasImported)
		return;
	if (isVisualEditor.value && parityOptions.value.updateName) {
		const automation = data.value?.features[type.value][aid.value].automation as AttackModel | AttackModel[] | null;
		if (!automation)
			return;
		if (Array.isArray(automation))
			automation[0].name = newName || "";
		else
			automation.name = newName || "";
	}
});

watch(() => data.value?.features[type.value][aid.value].description, (newDesc) => {
	if (!hasImported)
		return;
	if (isVisualEditor.value && parityOptions.value.updateDescription) {
		const automation = data.value?.features[type.value][aid.value].automation as AttackModel | AttackModel[] | null;
		if (!automation)
			return;
		let auto = automation;
		if (Array.isArray(automation))
			auto = automation[0];

		const toTraverse = (auto as AttackModel)?.automation || [];
		for (let i = toTraverse.length - 1; i >= 0; i--) {
			const field = toTraverse[i];
			if (field.type === "text" && typeof (field.text) === "string") {
				field.text = newDesc || "";
				break;
			}
		}
	}
});

const setName = (newName: string) => {
	if (!data.value || newName === null)
		return;
	data.value.features[type.value][aid.value].name = newName;
};

const setDesc = (newDesc: string) => {
	if (!data.value || newDesc === null)
		return;
	data.value.features[type.value][aid.value].description = newDesc;
};

provide("setActionName", setName);
provide("setActionDescription", setDesc);

const rules = useRules();
const importUtilRef = useTemplateRef("import-util");
const nameFieldRef = useTemplateRef("name-field");
</script>

<template>
	<Breadcrumbs
		:routes="[
			{
				path: `/bestiary/edit/${rawInfo?.bestiaryId}`,
				text: bestiary?.name || 'Unnamed Bestiary',
				isCurrent: false
			},
			{
				path: `/creature/edit/${$route.params.id}?pane=5`,
				text: data?.description.name.substring(0, store.isMobile ? 30 : Infinity) || 'Creature',
				isCurrent: false
			},
			{
				path: '',
				text: data?.features[type][aid].name.substring(0, store.isMobile ? 30 : Infinity) || 'Action',
				isCurrent: true
			}
		]"
	>
		<v-icon-btn
			v-if="madeChanges && (isOwner || isEditor)" v-tooltip="'Save feature (CTRL+S)'"
			icon="mdi:content-save" text="Save creature" :class="{ inverted: !isSavingCreature }" size="24"
			:loading="isSavingCreature" @click="saveStatblock2(true)"
		/>
		<v-icon-btn
			v-tooltip="'Generate automation from description. May be incomplete or inaccurate.'"
			icon="fa7-solid:wand-sparkles" text="Generate automation from description. May be incomplete or inaccurate."
			size="24" @click="generateAutomation"
		/>
		<v-icon-btn
			v-tooltip="'Change editor'" size="24" icon="mdi:code-block-braces" text="Change editor"
			@click="EditAutomationRef?.toggleEditor()"
		/>
		<ImportAutomationUtil
			ref="import-util" :current-data="data?.features[type][aid] ?? null"
			current-data-type="fromCreature" @load-feature="feature => loadFeature(feature)"
		/>
		<v-icon-btn
			v-if="data && store.isMobile" v-tooltip="'Clear automation'" icon="mdi:delete"
			text="Clear automation" size="24" @click="data.features[type][aid].automation = {} as AutomationModel"
		/>
		<v-icon-btn
			v-if="data && store.isMobile" v-tooltip="'Copy automation'" icon="mdi:content-copy"
			text="Copy automation" size="24" @click="EditAutomationRef?.copyAutomation()"
		/>
	</Breadcrumbs>
	<div v-if="data" class="content">
		<v-sheet class="pa-4" color="surface-light" rounded>
			<v-row>
				<v-col cols="4">
					<v-text-field
						ref="name-field" v-model="data.features[type][aid].name" type="text" label="Feature name"
						:rules="[rules.required(), rules.minLength(globalLimits.nameMin), rules.maxLength(globalLimits.nameLength)]"
						hide-details
					>
						<template #append-inner>
							<v-menu :target="nameFieldRef?.$el" location="bottom" scrim>
								<template #activator="{ props }">
									<v-icon-btn
										v-bind="props" icon="mdi:swap-vertical" :loading="isMoving"
										title="Move to another type"
									/>
								</template>
								<v-list density="compact">
									<v-list-subheader>Move to</v-list-subheader>
									<v-list-item
										v-for="option in createOptions" :key="option.value" :title="option.name"
										:active="option.value === type" @click="moveFeature(option.value)"
									/>
								</v-list>
							</v-menu>
							<v-menu v-if="isVisualEditor" :close-on-content-click="false" location="bottom end">
								<template #activator="{ props }">
									<v-icon-btn
										v-bind="props"
										:icon="parityOptions.updateName ? 'mdi:link-variant' : 'mdi:link-variant-off'"
										:color="parityOptions.updateName ? 'primary' : 'grey'"
										title="Name sync options"
									/>
								</template>
								<v-card max-width="280">
									<v-card-text class="pa-3">
										<v-checkbox
											v-model="parityOptions.updateName"
											label="Sync name to automation"
											density="compact"
											hide-details
										/>
										<small class="text-medium-emphasis">
											<i>Updates the name of the first action in the automation structure to this text while enabled.</i>
										</small>
									</v-card-text>
								</v-card>
							</v-menu>
						</template>
					</v-text-field>
					<div class="mt-2">
						<v-select
							:model-value="toNavigateTo" :items="navigateItems" placeholder="Open another action"
							density="compact" hide-details
							:menu-props="{ scrim: true }"
							prepend-inner-icon="mdi:folder-open-outline"
							@update:model-value="onSelect"
						/>

						<v-dialog v-model="createDialog" max-width="500">
							<v-card title="Create new action">
								<v-card-text>
									<v-text-field
										v-model="newAction.name" label="Name"
										autofocus :rules="[rules.required(), rules.minLength(globalLimits.nameMin), rules.maxLength(globalLimits.nameLength)]"
										@keydown.enter="createAction"
									/>
									<v-select
										v-model="newAction.type" :items="createOptions" item-title="name" item-value="value" label="Type"
										hide-details class="mt-4"
									/>
								</v-card-text>
								<v-card-actions>
									<v-btn size="large" @click="createDialog = false">
										Cancel
									</v-btn>
									<v-btn color="primary" size="large" @click="createAction">
										Create
									</v-btn>
								</v-card-actions>
							</v-card>
						</v-dialog>
					</div>

					<v-select class="mt-2 text-medium-emphasis" prepend-inner-icon="mdi:database" density="compact" placeholder="Import Automation from SRD" readonly @click="importUtilRef!.isOpen = true" />

					<div v-if="!isVisualEditor && showDescriptionButtons" class="mt-4">
						<b> Descriptions: </b>
						<span style="color: rgb(var(--v-theme-error))"> Don't match. </span>
						<p
							style="text-decoration: underline; font-size: smaller; cursor: pointer;"
							@click="updateAutomationDescFromFeatureDesc"
						>
							Update from feature
						</p>
						<p
							style="text-decoration: underline; font-size: smaller; cursor: pointer"
							@click="updateFeatureDescFromAutomationDesc"
						>
							Update from automation
						</p>
					</div>
				</v-col>
				<v-col cols="8">
					<Editor v-model="data.features[type][aid].description" :height="118">
						<template #parity-button>
							<v-menu v-if="isVisualEditor" :close-on-content-click="false" location="bottom end">
								<template #activator="{ props }">
									<v-icon-btn
										v-bind="props"
										icon="mdi:link-variant"
										size="20"
										variant="text"
										:color="parityOptions.updateDescription ? 'primary' : 'grey'"
										title="Description sync options"
									/>
								</template>
								<v-card max-width="280">
									<v-card-text class="pa-3">
										<v-checkbox
											v-model="parityOptions.updateDescription"
											label="Sync description to automation"
											density="compact"
											hide-details
										/>
										<small class="text-medium-emphasis">
											<i>Updates the last text node of the first action in the automation structure to this text while enabled.</i>
										</small>
									</v-card-text>
								</v-card>
							</v-menu>
							<v-divider vertical />
						</template>
					</Editor>
				</v-col>
			</v-row>
		</v-sheet>
		<EditAutomation
			ref="EditAutomationRef" :key="`${type}-${aid}`" v-model="data.features[type][aid].automation"
			v-model:is-visual-editor="isVisualEditor" :name="data.features[type][aid].name" :no-list-attack="false"
		/>
	</div>
</template>

<style scoped lang="less">
.two-wide {
	display: grid;
	gap: 2rem;
	grid-template-columns: 1fr 1fr;

	&.uneven {
		grid-template-columns: 1fr 2fr;
		max-width: 100%;
	}
}

a {
	color: rgb(var(--v-theme-primary));
}

.sub-action {
	line-height: 0.7;

	small {
		font-size: x-small;
	}

	input[type="checkbox"] {
		scale: 0.7;
		translate: 0 4px;
	}
}

.btn-left .v-btn__content {
	justify-content: flex-start;
}
</style>
