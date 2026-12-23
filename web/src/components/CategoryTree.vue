<script setup lang="ts">
import { ref } from 'vue';
import type { Docs } from '../useDocs';
import { elementName, type Category } from '../viewer/types';
import type { Viewer } from '../viewer/useViewer';

const props = defineProps<{ cats: Category[]; viewer: Viewer; docs: Docs }>();
const v = props.viewer;
const open = ref(new Set<string>());
function toggle(key: string) {
  const next = new Set(open.value);
  if (!next.delete(key)) next.add(key);
  open.value = next;
}
const add = (e: MouseEvent) => e.ctrlKey || e.metaKey || v.multi.value;
</script>

<template>
  <template v-for="c in cats" :key="c.key">
    <div class="row cat">
      <button class="fold" :aria-expanded="open.has(c.key)" @click="toggle(c.key)">
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1.5 7 5 3 8.5" /></svg>
        <span class="name">{{ c.name }}</span><span class="id">{{ c.items.length }}</span>
      </button>
      <button class="link" :aria-label="`Select all ${c.name}`" @click="v.selectMany(c.items)">Select</button>
    </div>
    <template v-if="open.has(c.key)">
      <button
        v-for="e in c.items" :key="e.uid" class="row item" :class="{ on: v.selection.value.has(e.uid) }"
        @click="v.goTo(e.uid, add($event))"
      ><span class="name">{{ elementName(e) }}</span><span v-if="docs.count(e)" class="has" :title="`${docs.count(e)} attached`">{{ docs.count(e) }}</span><span class="id">{{ e.revitId }}</span></button>
    </template>
  </template>
</template>

<style scoped>
.row { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 34px; padding: 0 8px; border-radius: 7px; text-align: left; }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.id { color: var(--text-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.cat { padding: 0 8px 0 0; }
.fold { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; min-height: 34px; padding: 0 4px 0 12px; border-radius: 7px; text-align: left; color: var(--text-secondary); }
.fold svg { width: 10px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.6; }
.fold[aria-expanded='true'] svg { transform: rotate(90deg); }
.has { flex: none; min-width: 18px; padding: 0 5px; border-radius: 9px; background: var(--nav-bg); color: var(--text); font-size: 12px; text-align: center; }
.item { padding-left: 34px; color: var(--text-secondary); }
.fold:hover, .item:hover { background: var(--nav-bg); }
.item.on { background: var(--accent); color: var(--on-accent); }
.item.on .id { color: inherit; }
@media (pointer: coarse) { .row, .fold { min-height: 44px; } }
</style>
