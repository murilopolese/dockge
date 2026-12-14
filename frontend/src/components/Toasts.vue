<template>
    <div class="toast-wrap">
        <div
            v-for="toastItem in store.toasts"
            :key="toastItem.id"
            class="toast"
            :class="'toast-' + toastItem.type"
            @click="dismiss(toastItem.id)"
        >
            {{ toastItem.msg }}
        </div>
    </div>
</template>

<script setup lang="ts">
import { store } from "../store";

function dismiss(id : number) {
    const index = store.toasts.findIndex((t) => t.id === id);
    if (index >= 0) {
        store.toasts.splice(index, 1);
    }
}
</script>
