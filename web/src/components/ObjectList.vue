<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Docs } from '../useDocs';
import type { Room } from '../api';
import { shortName, shownOf, together } from '../viewer/groups';
import { byCategory, elementName } from '../viewer/types';
import type { Viewer } from '../viewer/useViewer';
import CategoryTree from './CategoryTree.vue';
import { fold, isOpen } from './folds';
import ManageRooms from './ManageRooms.vue';
import TreeRow from './TreeRow.vue';

const props = defineProps<{ viewer: Viewer; docs: Docs }>();
const v = props.viewer;
const query = ref('');
const LIMIT = 80;

const layers = computed(() =>
  (v.manifest.value?.layers ?? []).filter((l) => !l.id.startsWith('room:')).map((layer) => ({
    layer, items: v.layerItems(layer.id), cats: byCategory(v.manifest.value!.elements, layer.id),
  })),
);
const house = computed(() => layers.value.flatMap((l) => l.items));

const floors = computed(() => {
  const groups = [...(v.manifest.value?.levels ?? []).map((l) => ({ id: l.id as string | null, name: l.name })), { id: null, name: 'Other' }];
  const known = v.rooms.value.map((room) => ({ room, level: v.roomLevel(room) }));
  return groups.map((g) => ({ ...g, key: `rooms/${g.id}`, rooms: known.filter((k) => k.level === g.id).map((k) => k.room) })).filter((g) => g.rooms.length);
});
const objects = (rooms: Room[]) => rooms.reduce((n, r) => n + r.objects.length, 0);
const shown = (rooms: Room[]) => together(rooms.map(v.roomShown));
const failed = (r: Room) => { const s = v.roomState.get(r.id); return s && s !== 'loading' ? s : ''; };
const roomCats = (r: Room) => byCategory(v.manifest.value!.elements, v.roomLayer(r));

const results = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  return (v.manifest.value?.elements ?? []).filter((e) => {
    const text = [e.type, e.family, e.category, e.level, e.revitId, ...e.materials].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
});

/** What is in a room is only known once it has loaded, so unfolding one also shows it. */
function openRoom(r: Room) {
  if (v.roomLoaded(r) || !isOpen(`room/${r.id}`)) fold(`room/${r.id}`);
  if (v.roomShown(r) === 'off' && !v.roomLoaded(r)) v.toggleRooms([r]);
}

const add = (e: MouseEvent) => e.ctrlKey || e.metaKey || v.multi.value;
</script>

<template>
  <div class="list">
    <input v-model="query" class="search" type="search" placeholder="Search type, material or Revit ID" aria-label="Search objects" />

    <template v-if="results">
      <div class="found">
        <span>{{ results.length }} found</span>
        <button v-if="results.length && v.selecting.value" class="link" @click="v.selectMany(results)">Select all</button>
      </div>
      <button
        v-for="e in results.slice(0, LIMIT)" :key="e.uid" class="row item" :class="{ on: v.selection.value.has(e.uid) }"
        @click="v.goTo(e.uid, add($event))"
      ><span class="name">{{ elementName(e) }}</span><span v-if="docs.count(e)" class="has" :title="`${docs.count(e)} attached`">{{ docs.count(e) }}</span><span class="id">{{ e.revitId }}</span></button>
      <p v-if="results.length > LIMIT" class="more">Showing the first {{ LIMIT }}. Add a word to narrow it down.</p>
      <p v-if="!results.length" class="more">Nothing matches. Try a material such as “plasterboard”.</p>
    </template>

    <template v-else-if="v.manifest.value">
      <TreeRow name="House" :depth="0" :count="house.length" :open="isOpen('house')" :shown="shownOf(house, v.view.hidden)" @name="fold('house')" @tick="v.toggleShown(house)" />
      <template v-if="isOpen('house')">
        <template v-for="l in layers" :key="l.layer.id">
          <TreeRow
            :name="l.layer.name" :depth="1" :count="l.items.length" :open="isOpen(l.layer.id)" :shown="shownOf(l.items, v.view.hidden)"
            @name="fold(l.layer.id)" @tick="v.toggleShown(l.items)"
          />
          <CategoryTree v-if="isOpen(l.layer.id)" :cats="l.cats" :depth="2" :viewer="viewer" :docs="docs" />
        </template>
      </template>

      <template v-if="v.rooms.value.length">
        <TreeRow
          name="Scanned rooms" :depth="0" :count="objects(v.rooms.value)" :open="isOpen('rooms')" :shown="shown(v.rooms.value)"
          @name="fold('rooms')" @tick="v.toggleRooms(v.rooms.value)"
        />
        <template v-if="isOpen('rooms')">
          <template v-for="f in floors" :key="f.key">
            <TreeRow :name="f.name" :depth="1" :count="objects(f.rooms)" :open="isOpen(f.key)" :shown="shown(f.rooms)" @name="fold(f.key)" @tick="v.toggleRooms(f.rooms)" />
            <template v-if="isOpen(f.key)">
              <template v-for="r in f.rooms" :key="r.id">
                <TreeRow
                  :name="shortName(r.name, f.name)" :depth="2" :count="v.roomState.get(r.id) === 'loading' ? 'Loading' : ''" :open="v.roomLoaded(r) ? isOpen(`room/${r.id}`) : false"
                  :shown="v.roomShown(r)" @name="openRoom(r)" @tick="v.toggleRooms([r])"
                >
                  <button class="link" :aria-label="`Go to ${r.name}`" @click="v.showRoom(r)">Go to</button>
                </TreeRow>
                <p v-if="failed(r)" class="error" role="alert">{{ failed(r) }}</p>
                <CategoryTree v-if="v.roomLoaded(r) && isOpen(`room/${r.id}`)" :cats="roomCats(r)" :depth="3" :viewer="viewer" :docs="docs" />
              </template>
            </template>
          </template>
        </template>
      </template>
      <ManageRooms v-if="docs.rooms.value && docs.isAdmin.value" :viewer="viewer" :docs="docs" />
    </template>
  </div>
</template>

<style scoped>
.list { padding: 12px 10px 20px; }
.row { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 34px; padding: 0 8px; border-radius: 7px; text-align: left; }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.id { color: var(--text-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.error { margin: 2px 8px 6px 40px; }
.has { flex: none; min-width: 18px; padding: 0 5px; border-radius: 9px; background: var(--nav-bg); color: var(--text); font-size: 12px; text-align: center; }
.item { padding-left: 34px; color: var(--text-secondary); }
.item:hover { background: var(--nav-bg); }
.item.on { background: var(--accent); color: var(--on-accent); }
.item.on .id { color: inherit; }
.found { display: flex; justify-content: space-between; padding: 4px 8px 8px; color: var(--text-muted); font-size: 13px; }
.more { padding: 8px; color: var(--text-muted); font-size: 13px; margin: 0; }
@media (pointer: coarse) { .row { min-height: 44px; } }
</style>
