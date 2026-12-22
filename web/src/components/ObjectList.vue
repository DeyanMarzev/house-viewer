<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Docs } from '../useDocs';
import { elementName, type HouseElement } from '../viewer/types';
import type { Viewer } from '../viewer/useViewer';

const props = defineProps<{ viewer: Viewer; docs: Docs }>();
const v = props.viewer;
const query = ref('');
const open = ref(new Set<string>());
const LIMIT = 80;

const groups = computed(() =>
  (v.manifest.value?.layers ?? []).map((layer) => {
    const cats = new Map<string, HouseElement[]>();
    for (const e of v.manifest.value!.elements)
      if (e.layer === layer.id) cats.set(e.category, [...(cats.get(e.category) ?? []), e]);
    return {
      layer,
      count: [...cats.values()].reduce((n, c) => n + c.length, 0),
      cats: [...cats].map(([name, items]) => ({ name, items, key: `${layer.id}/${name}` })).sort((a, b) => b.items.length - a.items.length),
    };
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

function toggle(key: string) {
  const next = new Set(open.value);
  if (!next.delete(key)) next.add(key);
  open.value = next;
}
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
      <template v-for="c in g.cats" :key="c.key">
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
    </section>
  </div>
</template>

<style scoped>
.list { padding: 12px 10px 20px; }
.row { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 34px; padding: 0 8px; border-radius: 7px; text-align: left; }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.id { color: var(--text-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.layer { font-weight: 600; margin-top: 8px; cursor: pointer; }
.layer input { width: 17px; height: 17px; accent-color: var(--accent); margin: 0; }
.cat { padding: 0 8px 0 0; }
.fold { display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px; min-height: 34px; padding: 0 4px 0 12px; border-radius: 7px; text-align: left; color: var(--text-secondary); }
.fold svg { width: 10px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.6; }
.fold[aria-expanded='true'] svg { transform: rotate(90deg); }
.has { flex: none; min-width: 18px; padding: 0 5px; border-radius: 9px; background: var(--nav-bg); color: var(--text); font-size: 12px; text-align: center; }
.item { padding-left: 34px; color: var(--text-secondary); }
.fold:hover, .item:hover { background: var(--nav-bg); }
.item.on { background: var(--accent); color: var(--on-accent); }
.item.on .id { color: inherit; }
.found { display: flex; justify-content: space-between; padding: 4px 8px 8px; color: var(--text-muted); font-size: 13px; }
.more { padding: 8px; color: var(--text-muted); font-size: 13px; margin: 0; }
@media (pointer: coarse) { .row, .fold { min-height: 44px; } }
</style>
