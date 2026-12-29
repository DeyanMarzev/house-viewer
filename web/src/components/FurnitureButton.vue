<script setup lang="ts">
import { computed } from 'vue';
import type { Viewer } from '../viewer/useViewer';

const props = defineProps<{ viewer: Viewer }>();
const { furniture, rooms, toggleFurniture } = props.viewer;
const title = computed(() => (furniture.value.on ? 'Hide the scanned rooms' : 'Show the scanned rooms'));
</script>

<template>
  <button v-if="rooms.length" :aria-pressed="furniture.on" :title="title" @click="toggleFurniture()">
    Furniture<template v-if="furniture.waiting">, {{ furniture.waiting }} to load</template>
  </button>
</template>
