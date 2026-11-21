<script setup lang="ts">
import type { PropType } from "vue";
import { computed, ref, useTemplateRef, watch } from "vue";

const props = defineProps({
	isClearable: {
		type: Boolean,
		required: false,
		default: false
	},
	min: {
		type: Number,
		default: 0
	},
	max: {
		type: Number,
		default: Number.POSITIVE_INFINITY
	},
	label: {
		type: String,
		required: true
	},
	modelValue: {
		type: Number as PropType<number | null>,
		default: Number.NaN
	},
	step: {
		type: Number,
		default: 1
	},
	labelId: {
		type: String,
		required: false,
		default: ""
	}
});
const emit = defineEmits(["update:modelValue"]);

const value = ref(Number.NaN as any);

watch(() => props.modelValue, (newValue, oldValue) => {
	if (
		// Avoid triggering change event when created
		!(Number.isNaN(newValue) && typeof oldValue === "undefined")
		// Avoid infinite loop
		&& newValue !== value.value
	) {
		setValue(newValue);
	}
}, { immediate: true });

const increasable = computed(() => {
	if (value.value == null)
		return true;
	return Number.isNaN(value.value) || value.value < props.max;
});

const decreasable = computed(() => {
	if (value.value == null)
		return true;
	return Number.isNaN(value.value) || value.value > props.min;
});

function change(event: any) {
	setValue(event?.target.value);
};
function decrease() {
	if (decreasable.value) {
		if (value.value == null) {
			setValue(0);
			return;
		}

		if (Number.isNaN(value))
			value.value = 0;

		setValue(value.value - props.step);
	}
};
function increase() {
	if (increasable.value) {
		if (value.value == null) {
			setValue(0);
			return;
		}
		if (Number.isNaN(value))
			value.value = 0;

		setValue(value.value + props.step);
	}
};
const inputRef = useTemplateRef("input");
function setValue(v: number | null) {
	if (v == null) {
		const oldValue = value.value;
		const newValue = null;
		value.value = newValue;
		emit("update:modelValue", newValue, oldValue);
		return;
	}

	const oldValue = value.value;
	let newValue = typeof v !== "number" ? Number.parseFloat(v) : v;

	if (!Number.isNaN(newValue)) {
		if (props.min <= props.max)
			newValue = Math.min(props.max, Math.max(props.min, newValue));
	}

	value.value = newValue;

	if (newValue === oldValue) {
		// Force to override the number in the input box (#13).
		inputRef.value!.value = String(newValue);
	}

	emit("update:modelValue", newValue, oldValue);
};
function clear() {
	setValue(null);
};
</script>

<template>
	<div class="simple-quantity" :class="{ clearable: isClearable }">
		<v-icon-btn
			icon="mdi:minus" :text="`Decrease ${label}`" size="small" variant="plain" color="on-surface"
			@click.prevent="decrease"
		/>
		<input
			:id="labelId" ref="input" :value="isNaN(value) ? '' : value" type="number" :name="label" :min="min"
			:max="max" inputmode="numeric" @change="change"
		>
		<v-icon-btn
			icon="mdi:plus" :text="`Increase ${label}`" size="small" variant="plain" color="on-surface"
			@click.prevent="increase"
		/>
		<v-icon v-if="isClearable" icon="mdi:delete" text="clear" color="primary" size="24" @click="clear" />
	</div>
</template>

<style scoped lang="less">
.simple-quantity {
	display: inline-grid;
	grid-template-columns: 1fr 2fr 1fr;

	&.clearable {
		grid-template-columns: 1fr 2fr 1fr 0.5fr;
	}

	button {
		margin: auto 0;
	}
}

.simple-quantity input {
	background-color: rgb(var(--v-theme-surface));
	height: 32px;
	line-height: 1.2;
	font-size: 0.9rem;
	display: block;
	text-align: center;
	padding: 0;
	margin: auto;
	border: 0px solid rgb(var(--v-theme-surface-light));
	border-color: white;
	max-width: 90vw;
	width: 3rem;
	cursor: pointer;
}

input[type="number"]::-webkit-inner-spin-button,
input[type="number"]::-webkit-outer-spin-button {
	appearance: none;
	margin: 0;
}

input[type="number"] {
	appearance: textfield;
}
</style>
