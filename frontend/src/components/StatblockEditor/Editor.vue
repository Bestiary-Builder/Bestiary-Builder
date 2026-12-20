<script setup lang="ts">
import type { EditorView } from "@codemirror/view";
import { Prec } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { computed, useTemplateRef } from "vue";
import { useRoute } from "vue-router";
import CodeEditor from "@/components/FormInputs/CodeEditor.vue";
import { replaceNewlinesWithSpaces, toggleHeading, toggleLinePrefix, toggleLineSuffix, toggleMarkdown, toggleOrderedList } from "@/utils/codemirror/markdownCommands";

interface Props {
	modelValue?: string | number | null;
	height?: number;
}
const props = withDefaults(defineProps<Props>(), {
	height: 150,
});

const emit = defineEmits<{
	"update:modelValue": [value: string];
}>();

const code = computed<string>({
	get: () => props.modelValue === undefined || props.modelValue === null ? "" : String(props.modelValue),
	set: value => emit("update:modelValue", value),
});

const editor = useTemplateRef("editor");
/** Runs a toolbar action on the editor, once it exists */
const onView = (action: (view: EditorView) => unknown) => {
	if (editor.value?.view)
		action(editor.value.view);
};

const shortcuts = [Prec.high(keymap.of([
	{ key: "Mod-b", run: view => toggleMarkdown(view, "**") },
	{ key: "Mod-i", run: view => toggleMarkdown(view, "*") },
	{ key: "Mod-u", run: view => toggleMarkdown(view, "__") },
]))];

const $route = useRoute();
</script>

<template>
	<div
		class="description-wrapper elevation-2"
		:style="$route.path.startsWith('/automation/view') || $route.path.startsWith('/creature/view') ? { opacity: 'var(--v-disabled-opacity)' } : {}"
	>
		<div class="button-container">
			<b> Description</b>
			<v-divider vertical />
			<slot name="parity-button" />
			<v-icon-btn size="20" icon="mdi:format-bold" text="Bold" @click="onView(view => toggleMarkdown(view, '**'))" />
			<v-icon-btn size="20" icon="mdi:format-italic" text="Italic" @click="onView(view => toggleMarkdown(view, '*'))" />
			<v-divider vertical />

			<v-icon-btn
				size="20" icon="mdi:format-list-bulleted" text="List"
				@click="onView(view => toggleLinePrefix(view, '* '))"
			/>
			<v-icon-btn
				size="20" icon="mdi:format-list-numbered" text="Ordered list"
				@click="onView(view => toggleOrderedList(view))"
			/>
			<v-icon-btn
				v-tooltip="'Makes everything but the first line indented as a \'hanging\' list.'" size="20"
				icon="mdi-format-indent-increase" text="Ordered list"
				@click="onView(view => toggleLineSuffix(view, ' {.hanging}'))"
			/>
			<v-divider vertical />
			<v-icon-btn size="20" icon="mdi:format-header-1" text="Heading 1" @click="onView(view => toggleHeading(view, 1))" />
			<v-icon-btn size="20" icon="mdi:format-header-2" text="Heading 2" @click="onView(view => toggleHeading(view, 2))" />
			<v-icon-btn size="20" icon="mdi:format-header-3" text="Heading 3" @click="onView(view => toggleHeading(view, 3))" />
			<v-icon-btn size="20" icon="mdi:format-header-4" text="Heading 4" @click="onView(view => toggleHeading(view, 4))" />
			<v-divider vertical />
			<v-icon-btn
				v-tooltip="'Replace all new lines with spaces. Helpful when copying from PDFs!'" size="20" icon="octicon:no-newline"
				text="Remove newlines"
				@click="onView(view => replaceNewlinesWithSpaces(view))"
			/>
		</div>
		<v-divider />
		<div class="wrapper">
			<CodeEditor
				ref="editor" v-model="code" language="markdown" :height
				class="description-editor" :extensions="shortcuts"
			/>
		</div>
	</div>
</template>

<style scoped>
@import url("https://fonts.googleapis.com/css2?family=Roboto+Mono:ital,wght@0,100..700;1,100..700&display=swap");

.button-container {
	display: flex;
	gap: 1rem;
	background-color: rgb(var(--v-theme-surface));
	border-top-left-radius: 4px;
	border-top-right-radius: 4px;
	font-size: smaller;
	padding: 0.4rem;
	overflow-x: auto;
	max-width: 90vw;
}

.button-container b {
	display: flex;
	justify-content: center;
	align-items: center;
}

.description-editor {
	min-height: 100px;
	background-color: rgb(var(--v-theme-surface));
	font-family: "Roboto Mono", monospace;
	font-size: 12px;
}

/* like the old Monaco editor here, the description keeps the site's surface and text colors */
.description-editor :deep(.cm-editor) {
	background-color: rgb(var(--v-theme-surface));
	color: rgb(var(--v-theme-on-surface));
}

.description-editor :deep(.cm-scroller) {
	padding: 4px 0;
}
</style>

<style lang="less">
.description-wrapper .description-editor {
	border: 1px solid rgb(var(--v-theme-surface));
	border-radius: 0 0 4px 4px;
}
</style>
