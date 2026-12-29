<script setup lang="ts">
import { computed } from 'vue';
import type { Docs } from '../useDocs';
import { typeKey } from '../useDocs';
import { elementName } from '../viewer/types';
import type { Viewer } from '../viewer/useViewer';
import ItemList from './ItemList.vue';

const props = defineProps<{ viewer: Viewer; docs: Docs }>();
const v = props.viewer;
const one = computed(() => (v.selected.value.length === 1 ? v.selected.value[0]! : null));
const m = (n: number) => `${n.toFixed(2)} m`;

const facts = computed(() => {
  const e = one.value;
  const man = v.manifest.value;
  if (!e || !man) return [];
  const layer = man.layers.find((l) => l.id === e.layer);
  return [
    ['Category', e.category],
    ['Layer', layer?.name],
    ['Floor', man.levels.find((l) => l.id === e.level)?.name],
    ['Material', e.materials.join(', ')],
    ['Revit ID', e.revitId === null ? undefined : String(e.revitId)],
    [e.revitId === null ? 'Added' : 'Exported', layer && new Date(layer.exported).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })],
  ].filter((f): f is [string, string] => !!f[1]);
});
const size = computed(() => {
  const e = one.value;
  return e && { w: e.max[0] - e.min[0], h: e.max[1] - e.min[1], d: e.max[2] - e.min[2] };
});
const same = computed(() => {
  const e = one.value;
  return e ? v.manifest.value!.elements.filter((x) => typeKey(x) === typeKey(e)) : [];
});
const summary = computed(() => {
  const n = new Map<string, number>();
  for (const e of v.selected.value) n.set(elementName(e), (n.get(elementName(e)) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]);
});
</script>

<template>
  <div class="details">
    <header>
      <h2>{{ one ? elementName(one) : `${v.selected.value.length} objects` }}</h2>
      <button class="close" aria-label="Clear selection" @click="v.pick(null)">
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m2 2 8 8M10 2l-8 8" /></svg>
      </button>
    </header>
    <div class="actions">
      <template v-if="v.selecting.value">
        <button class="btn primary" @click="v.isolate()">Isolate</button>
        <button class="btn" @click="v.hide()">Hide</button>
      </template>
      <button class="btn" @click="v.fitSelection()">Zoom</button>
    </div>
    <template v-if="one && size">
      <ItemList :element="one" :same-type="same.length" :docs="docs" />
      <dl>
        <template v-for="[k, val] in facts" :key="k"><dt>{{ k }}</dt><dd>{{ val }}</dd></template>
      </dl>
      <h3>Overall size</h3>
      <dl>
        <dt>Width</dt><dd>{{ m(size.w) }}</dd>
        <dt>Depth</dt><dd>{{ m(size.d) }}</dd>
        <dt>Height</dt><dd>{{ m(size.h) }}</dd>
      </dl>
      <button v-if="same.length > 1 && v.selecting.value" class="link wide" @click="v.selectMany(same)">Select all {{ same.length }} of this type</button>
    </template>
    <dl v-else class="sum">
      <template v-for="[k, n] in summary" :key="k"><dt>{{ k }}</dt><dd>{{ n }}</dd></template>
    </dl>
  </div>
</template>

<style scoped>
.details { padding: 16px; }
header { display: flex; align-items: flex-start; gap: 8px; }
h2 { flex: 1; min-width: 0; margin: 0; font: 600 19px/1.25 var(--font-display); overflow-wrap: anywhere; }
h3 { margin: 18px 0 4px; font-size: 14px; font-weight: 600; }
.close { width: 36px; height: 36px; margin: -6px -8px 0 0; border-radius: 8px; display: grid; place-items: center; }
.close:hover { background: var(--nav-bg); }
.close svg { width: 13px; stroke: currentColor; stroke-width: 1.7; }
.actions { display: flex; gap: 8px; margin: 14px 0; }
.actions .btn { flex: 1; padding: 0 8px; }
dl { display: grid; grid-template-columns: auto 1fr; margin: 0; }
dt, dd { padding: 7px 0; border-bottom: 1px solid var(--row-border); margin: 0; }
dt { color: var(--text-muted); }
dd { padding-left: 16px; text-align: right; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.sum { grid-template-columns: 1fr auto; }
.wide { margin-top: 14px; min-height: 36px; padding: 0; }
</style>
