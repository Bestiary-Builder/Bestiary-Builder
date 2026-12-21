<script setup lang="ts">
import type { CompletionSource } from "@codemirror/autocomplete";
import { computed, inject, ref, useTemplateRef } from "vue";
import { useRoute } from "vue-router";
import { annotatedStringLint } from "@/utils/codemirror/annotatedStringLint";
import CodeEditor from "./CodeEditor.vue";

type Variant = "outlined" | "filled" | "underlined" | "solo" | "solo-filled" | "solo-inverted" | "plain";
type Density = "default" | "comfortable" | "compact";

interface Props {
	modelValue?: string | number | null;
	label?: string;
	variant?: Variant;
	density?: Density;
	color?: string;
	error?: boolean;
	height?: number;
	isCharacterContext?: boolean;
	isAnnotatedString?: boolean;
	/** Defaults to the completions the surrounding editor provides as "codeCompletions" */
	completions?: CompletionSource;
	placeholder?: string;
}

const props = withDefaults(defineProps<Props>(), {
	variant: "solo",
	density: "default",
	height: 40,
	isCharacterContext: false,
	isAnnotatedString: false,
});
const emit = defineEmits<{
	"update:modelValue": [value: string];
}>();
const $route = useRoute();
const isFocused = ref(false);
const editor = useTemplateRef("editor");
const providedCompletions = inject<CompletionSource | null>("codeCompletions", null);

const isDisabled = computed(() => $route.path.startsWith("/automation/view") || $route.path.startsWith("/creature/view"));

const code = computed<string>({
	get: () => props.modelValue === undefined || props.modelValue === null ? "" : String(props.modelValue),
	set: value => emit("update:modelValue", value),
});

// Drives VField's floating-label state, same as VTextField does internally.
const isDirty = computed(() => code.value.length > 0);
const isActive = computed(() => isDirty.value || isFocused.value);

const usesCustomLabel = computed(() =>
	["filled", "solo", "solo-filled", "solo-inverted"].includes(props.variant)
);

const labelColor = computed(() => {
	if (props.error)
		return "rgb(var(--v-theme-error))";

	if (isActive.value && isFocused.value)
		return "rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity))";
	return "rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity))";
});

const onFocus = () => {
	isFocused.value = true;
	if (props.modelValue === undefined)
		emit("update:modelValue", "");
};

const focusEditor = () => {
	if (!editor.value?.view?.hasFocus)
		editor.value?.focus();
};
</script>

<template>
	<div class="w-100">
		<v-field
			:variant="variant" :density="density" :color="color" :label="usesCustomLabel ? undefined : label"
			:error="error"
			:disabled="isDisabled"
			:dirty="isDirty" :focused="isFocused" :active="isFocused" class="code-field"
			:append-inner-icon="isAnnotatedString ? 'tabler:braces' : 'tabler:braces-off'" @click="focusEditor"
		>
			<template #default="{ props: fieldSlotProps }">
				<label
					v-if="usesCustomLabel && label" class="code-field__label"
					:class="{ 'code-field__label--floating': isActive }" :style="{ color: labelColor }"
					:for="(fieldSlotProps.id as string)"
				>
					{{ label }}
				</label>
				<div v-bind="fieldSlotProps" class="code-field__editor" :style="{ height: `${height}px` }">
					<CodeEditor
						ref="editor" v-model="code" single-line :read-only="isDisabled"
						:completions="completions ?? providedCompletions" :placeholder
						:extensions="isAnnotatedString ? [annotatedStringLint] : []"
						@focus="onFocus" @blur="isFocused = false"
					/>
				</div>
			</template>
			<template #append-inner>
				<v-tooltip
					:text="isAnnotatedString ? 'AnnotatedString. Dice allowed, expressions in {}.' : 'IntExpression. Dice not allowed, expressions not in { }'"
					location="bottom"
				>
					<template #activator="{ props: activatorProps }">
						<v-icon :icon="isAnnotatedString ? 'tabler:braces' : 'tabler:braces-off'" v-bind="activatorProps" />
					</template>
				</v-tooltip>
			</template>
		</v-field>
	</div>
</template>

<style scoped>
.code-field {
	/* Positioning context for the custom label below. */
	position: relative;
}

.code-field :deep(.v-field__input) {
	/* Keep Vuetify's own padding/min-height - VField measures this box
     to position the floating label, so don't collapse it. */
	align-items: stretch;
}

.code-field__editor {
	width: 100%;
	min-width: 0;
}

.code-field__editor > .code-editor {
	flex: 1;
	min-width: 0;
}

.code-field__label {
	position: absolute;
	/* Fixed inset matching Vuetify's default field padding. Adjust if you
     override density/padding away from the default. */
	left: 16px;
	top: 50%;
	transform: translateY(-50%);
	transform-origin: left top;
	font-size: 1rem;
	pointer-events: none;
	white-space: nowrap;
	max-width: calc(100% - 32px);
	overflow: hidden;
	text-overflow: ellipsis;
	transition:
		top 0.15s ease,
		transform 0.15s ease,
		font-size 0.15s ease,
		color 0.15s ease;
}

.code-field__label--floating {
	top: 8px;
	transform: translateY(0) scale(0.75);
}

.code-field__editor :deep(.cm-editor) {
	height: 100%;
	font-size: 15px;
}

.code-field__editor :deep(.cm-scroller) {
	overflow: auto hidden;
	scrollbar-width: thin;
}

.code-field__editor :deep(.cm-content) {
	/* lines the text up with the other fields' values, under the floating label */
	padding: 24px 0 4px;
}

.code-field__editor :deep(.cm-lintRange-warning) {
	/* the default wavy line sits below the field's short line box */
	background-position: left bottom 2px;
}

.code-field__editor :deep(.cm-line) {
	padding: 0;
}
</style>
