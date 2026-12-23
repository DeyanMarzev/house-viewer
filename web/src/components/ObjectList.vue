<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Docs } from '../useDocs';
import { byCategory, elementName } from '../viewer/types';
import type { Viewer } from '../viewer/useViewer';
import CategoryTree from './CategoryTree.vue';
import RoomList from './RoomList.vue';

const props = defineProps<{ viewer: Viewer; docs: Docs }>();
const v = props.viewer;
const query = ref('');
const LIMIT = 80;

const groups = computed(() =>
  (v.manifest.value?.layers ?? []).filter((l) => !l.id.startsWith('room:')).map((layer) => {
    const cats = byCategory(v.manifest.value!.elements, layer.id);
    return { layer, count: cats.reduce((n, c) => n + c.items.length, 0), cats };
  }),
);

const results = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  return (v.manifest.value?.elements ?? []).filter((e) => {
    const text = [e.type, e.family, e.category, e.level, e.revitId, ...e.materials].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
});

const add = (e: MouseEvent) => e.ctrlKey || e.metaKey || v.multi.value;
</script>

<template>
  <div class="list">
    <input v-model="query" class="search" type="search" placeholder="Search type, material or Revit ID" aria-label="Search objects" />

    <template v-if="results">
      <div class="found">
        <span>{{ results.length }} found</span>
        <button v-if="results.length" class="link" @click="v.selectMany(results)">Select all</button>
      </div>
      <button
        v-for="e in results.slice(0, LIMIT)" :key="e.uid" class="row item" :class="{ on: v.selection.value.has(e.uid) }"
        @click="v.goTo(e.uid, add($event))"
      ><span class="name">{{ elementName(e) }}</span><span v-if="docs.count(e)" class="has" :title="`${docs.count(e)} attached`">{{ docs.count(e) }}</span><span class="id">{{ e.revitId }}</span></button>
      <p v-if="results.length > LIMIT" class="more">Showing the first {{ LIMIT }}. Add a word to narrow it down.</p>
      <p v-if="!results.length" class="more">Nothing matches. Try a material such as “plasterboard”.</p>
    </template>

    <section v-for="g in groups" v-else :key="g.layer.id">
      <label class="row layer">
        <input type="checkbox" :checked="!v.view.layersOff.has(g.layer.id)" @change="v.toggleLayer(g.layer.id)" />
        <span class="name">{{ g.layer.name }}</span><span class="id">{{ g.count }}</span>
      </label>
      <CategoryTree :cats="g.cats" :viewer="viewer" :docs="docs" />
    </section>
    <RoomList v-if="!results && docs.rooms.value" :viewer="viewer" :docs="docs" />
  </div>
</template>

<style scoped>
.list { padding: 12px 10px 20px; }
.row { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 34px; padding: 0 8px; border-radius: 7px; text-align: left; }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.id { color: var(--text-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.layer { font-weight: 600; margin-top: 8px; cursor: pointer; }
.layer input { width: 17px; height: 17px; accent-color: var(--accent); margin: 0; }
.has { flex: none; min-width: 18px; padding: 0 5px; border-radius: 9px; background: var(--nav-bg); color: var(--text); font-size: 12px; text-align: center; }
.item { padding-left: 34px; color: var(--text-secondary); }
.item:hover { background: var(--nav-bg); }
.item.on { background: var(--accent); color: var(--on-accent); }
.item.on .id { color: inherit; }
.found { display: flex; justify-content: space-between; padding: 4px 8px 8px; color: var(--text-muted); font-size: 13px; }
.more { padding: 8px; color: var(--text-muted); font-size: 13px; margin: 0; }
@media (pointer: coarse) { .row { min-height: 44px; } }
</style>
