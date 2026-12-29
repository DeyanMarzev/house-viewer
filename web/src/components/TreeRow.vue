<script setup lang="ts">
import type { Shown } from '../viewer/groups';

/** One line in the list: an arrow if it opens, a tick to show or hide it, and its name. */
defineProps<{ name: string; depth: number; shown: Shown; count?: number | string; open?: boolean | null; busy?: boolean; picked?: boolean }>();
defineEmits<{ name: [e: MouseEvent]; tick: [] }>();
</script>

<template>
  <div class="row" :class="{ picked, top: !depth }" :style="{ paddingLeft: `${4 + depth * 14}px` }">
    <input
      type="checkbox" :checked="shown === 'on'" :indeterminate="shown === 'some'" :disabled="busy" :aria-label="`Show ${name}`" :title="shown === 'on' ? 'Hide' : 'Show'"
      @change="$emit('tick')"
    />
    <button class="fold" :aria-expanded="open ?? undefined" @click="$emit('name', $event)">
      <svg v-if="open !== null" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1.5 7 5 3 8.5" /></svg>
      <span class="name" :title="name">{{ name }}</span><slot name="mark" /><span v-if="count !== ''" class="id">{{ count }}</span>
    </button>
    <slot />
  </div>
</template>

<style scoped>
.row { display: flex; align-items: center; gap: 4px; min-height: 34px; padding-right: 8px; border-radius: 7px; color: var(--text-secondary); }
.top { font-weight: 600; color: var(--text); }
input { width: 17px; height: 17px; flex: none; margin: 0; accent-color: var(--accent); cursor: pointer; }
.fold { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; min-height: 34px; padding: 0 6px; border-radius: 7px; text-align: left; font-weight: inherit; }
.fold:hover { background: var(--nav-bg); }
.fold svg { width: 10px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.6; }
.fold[aria-expanded='true'] svg { transform: rotate(90deg); }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.id { color: var(--text-muted); font-size: 12px; font-weight: 400; font-variant-numeric: tabular-nums; }
.picked .fold { background: var(--accent); color: var(--on-accent); }
.picked .id { color: inherit; }
@media (pointer: coarse) { .row, .fold { min-height: 44px; } input { width: 22px; height: 22px; } }
</style>
