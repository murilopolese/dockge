<template>
    <span class="pill" :class="pillClass">
        <span class="dot"></span>
        {{ label }}
    </span>
</template>

<script setup lang="ts">
import { computed } from "vue";
import {
    CREATED_FILE,
    CREATED_STACK,
    EXITED,
    RUNNING,
    UNKNOWN,
} from "../../../common/util-common";

const props = defineProps<{
    status: number;
}>();

const label = computed(() => {
    switch (props.status) {
        case RUNNING:
            return "Running";
        case EXITED:
            return "Exited";
        case CREATED_FILE:
        case CREATED_STACK:
            return "Inactive";
        case UNKNOWN:
            return "Unknown";
        default:
            return "?";
    }
});

const pillClass = computed(() => {
    switch (props.status) {
        case RUNNING:
            return "pill-running";
        case EXITED:
            return "pill-exited";
        case CREATED_FILE:
        case CREATED_STACK:
            return "pill-inactive";
        default:
            return "pill-unknown";
    }
});
</script>
