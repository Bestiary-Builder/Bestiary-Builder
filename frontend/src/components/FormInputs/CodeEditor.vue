<script setup lang="ts">
import type { CompletionSource } from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import type { CodeLanguage } from "@/utils/codemirror/setup";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from "vue";
import { useTheme } from "vuetify";
import { createExtensions, loadLanguage } from "@/utils/codemirror/setup";

const props = withDefaults(defineProps<{
	modelValue?: string | number | null;
	language?: CodeLanguage;
	singleLine?: boolean;
	readOnly?: boolean;
	completions?: CompletionSource | null;
	placeholder?: string;
	/** Fixed height in pixels. Without it the editor grows with its content. */
	height?: number;
	/** Extra extensions such as keymaps. Read once, when the editor is created. */
	extensions?: Extension[];
}>(), {
	language: "expression",
	singleLine: false,
	readOnly: false,
	completions: null,
});

const emit = defineEmits<{
	"update:modelValue": [value: string];
	"focus": [];
	"blur": [];
	"cursor": [offset: number];
}>();

const container = useTemplateRef("container");
const view = shallowRef<EditorView>();
const languageCompartment = new Compartment();
const readOnlyCompartment = new Compartment();
const darkCompartment = new Compartment();
const vuetifyTheme = useTheme();

const text = (value: typeof props.modelValue) => value === undefined || value === null ? "" : String(value);
const readOnlyExtension = (readOnly: boolean) => [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)];

const setLanguage = async (language: CodeLanguage) => {
	const support = await loadLanguage(language);
	view.value?.dispatch({ effects: languageCompartment.reconfigure(support) });
};

onMounted(() => {
	view.value = new EditorView({
		parent: container.value!,
		state: EditorState.create({
			doc: text(props.modelValue),
			extensions: [
				createExtensions({ singleLine: props.singleLine, completions: props.completions, placeholder: props.placeholder, language: props.language }),
				languageCompartment.of([]),
				readOnlyCompartment.of(readOnlyExtension(props.readOnly)),
				// picks Monaco's dark or light colors, following the site theme
				darkCompartment.of(EditorView.darkTheme.of(vuetifyTheme.current.value.dark)),
				EditorView.updateListener.of((update) => {
					if (update.docChanged) {
						const value = update.state.doc.toString();
						if (value !== text(props.modelValue))
							emit("update:modelValue", value);
					}
					if (update.selectionSet || update.docChanged)
						emit("cursor", update.state.selection.main.head);
					if (update.focusChanged && update.view.hasFocus)
						emit("focus");
					else if (update.focusChanged)
						emit("blur");
				}),
				props.extensions ?? [],
			],
		}),
	});
	void setLanguage(props.language);
});

onBeforeUnmount(() => view.value?.destroy());

watch(() => props.modelValue, (value) => {
	const current = view.value;
	if (!current)
		return;
	const newText = text(value);
	if (newText === current.state.doc.toString())
		return;
	const head = Math.min(current.state.selection.main.head, newText.length);
	current.dispatch({ changes: { from: 0, to: current.state.doc.length, insert: newText }, selection: { anchor: head } });
});

watch(() => props.language, language => void setLanguage(language));
watch(() => vuetifyTheme.current.value.dark, dark => view.value?.dispatch({ effects: darkCompartment.reconfigure(EditorView.darkTheme.of(dark)) }));
watch(() => props.readOnly, readOnly => view.value?.dispatch({ effects: readOnlyCompartment.reconfigure(readOnlyExtension(readOnly)) }));

defineExpose({ view, focus: () => view.value?.focus() });
</script>

<template>
	<div ref="container" class="code-editor" :style="height ? { height: `${height}px` } : {}" />
</template>

<style scoped>
.code-editor :deep(.cm-editor) {
	height: 100%;
}
</style>
