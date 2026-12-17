<template>
    <v-card class="pa-4" color="surface-light" rounded title="Test automation"
        subtitle="Test your automation against real Avrae, directly in your browser.">
        <v-btn @click="initialize()" :loading="loading"> Initialize Avrae </v-btn>
        <v-btn @click="runAutomation()" class="ml-10"> Run Automation </v-btn>
        <v-select v-if="Array.isArray(automation)" v-model="selectedAutomation" />
    </v-card>

    <DiscordEmbed v-for="embed in output" :embed="embed" class="mt-4" />
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { createAvraeClient } from '~/avrae-pyodide/src/avraeClient';
import type { EmbedData } from '~/avrae-pyodide/src/avraeRunner';
import DiscordEmbed from '../TestAutomation/DiscordEmbed.vue';
import type { AttackModel, Automation } from '~/shared/index.js';

type AutomationValue = AttackModel | AttackModel[] | null;
const selectedAutomation = ref<AttackModel | null>(null);

const props = defineProps<{automation: AutomationValue}>()

watch(() => props.automation, () => {
    if (props.automation !== null && !Array.isArray(props.automation))
        selectedAutomation.value = props.automation
}, { immediate: true})

let avrae: null | Awaited<ReturnType<typeof createAvraeClient>> = null;
const loading = ref(false)
const initialized = ref(false)

const output = ref<EmbedData[]>([])

const initialize = async () => {
    if (!avrae) {
        try {
            loading.value = true
            avrae = await createAvraeClient();
            await avrae.ready
            loading.value = false
            initialized.value = true
            console.log(initialized.value)
        } catch {
            console.log("Avrae was not initialized");
        }
    }
}

const runAutomation = async () => {
    if (!avrae) {
        console.log("Avrae was not initialized");
        return
    };

    await avrae.ready;
    if (!selectedAutomation.value) {
        console.log("No automation given.");
        return
    }

    console.log(selectedAutomation.value.automation)
    const out = await avrae.run({
        title: selectedAutomation.value.name,
        caster: {
            name: "Thorn", ac: 16, max_hp: 30, stats: {
                prof_bonus: 2, strength: 16, dexterity: 12,
                constitution: 14, intelligence: 10, wisdom: 10, charisma: 10
            }
        },
        targets: [{ name: "Goblin", ac: 12, max_hp: 7, stats: { prof_bonus: 2, strength: 10, dexterity: 10, constitution: 10, wisdom: 10, charisma: 10, intelligence: 10 } }],
        args: "adv -d 1d4 -t goblin",
        automation: JSON.parse(JSON.stringify(selectedAutomation.value?.automation)),
        options: undefined
    });

    if (out.ok) {
        console.log(out);      // same fields Discord users would see
        output.value.push(out.embed)
    } else {
        console.error(out.error.message);   // user_facing: true for bad automation/args
    }
}



</script>