<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import type { Room } from '../api';
import type { Docs } from '../useDocs';
import { byCategory } from '../viewer/types';
import type { Viewer } from '../viewer/useViewer';
import CategoryTree from './CategoryTree.vue';

const props = defineProps<{ viewer: Viewer; docs: Docs }>();
const v = props.viewer;
const busy = ref(false);
const error = ref('');
const sure = ref<string | null>(null);
const picker = ref<HTMLInputElement>();

const list = computed(() => v.rooms.value.map((room) => {
  const loaded = v.roomLoaded(room);
  const state = v.roomState.get(room.id);
  return {
    room, loaded,
    on: loaded && !v.view.layersOff.has(v.roomLayer(room)),
    loading: state === 'loading',
    failed: state && state !== 'loading' ? state : '',
    cats: loaded ? byCategory(v.manifest.value!.elements, v.roomLayer(room)) : [],
  };
}));

async function run(job: () => Promise<unknown>) {
  error.value = '';
  sure.value = null;
  busy.value = true;
  try { await job(); } catch (e) { error.value = (e as Error).message; }
  busy.value = false;
}
function add(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void run(async () => {
    const room = await props.docs.addRoom(file);
    await nextTick();
    await v.showRoom(room);
  });
}
const remove = (r: Room) => run(() => props.docs.removeRoom(r));
</script>

<template>
  <section v-if="list.length || docs.isAdmin.value" class="rooms">
    <h3>Scanned rooms</h3>
    <div v-for="r in list" :key="r.room.id">
      <label class="row">
        <input type="checkbox" :checked="r.on" :disabled="r.loading" @change="v.toggleRoom(r.room)" />
        <span class="name">{{ r.room.name }}</span><span class="id">{{ r.loading ? 'Loading' : r.room.objects.length }}</span>
      </label>
      <p v-if="r.failed" class="error" role="alert">{{ r.failed }}</p>
      <CategoryTree :cats="r.cats" :viewer="viewer" :docs="docs" />
      <div v-if="r.loaded && docs.isAdmin.value" class="acts">
        <button v-if="sure !== r.room.id" class="link" :disabled="busy" @click="sure = r.room.id">Remove this room</button>
        <template v-else>
          <button class="link danger" :disabled="busy" @click="remove(r.room)">Yes, remove it</button>
          <button class="link" @click="sure = null">Keep it</button>
        </template>
      </div>
    </div>
    <template v-if="docs.isAdmin.value">
      <button class="btn add" :disabled="busy" @click="picker?.click()">{{ busy ? 'Working' : 'Add room' }}</button>
      <input ref="picker" type="file" accept=".glb" hidden aria-label="Room file" @change="add" />
      <p class="hint">A .glb file made from Blender. Adding a room again replaces it and keeps its documents.</p>
    </template>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.rooms { margin-top: 14px; padding-top: 6px; border-top: 1px solid var(--row-border); }
h3 { margin: 6px 8px 0; font-size: 13px; font-weight: 500; color: var(--text-muted); }
.row { display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 0 8px; border-radius: 7px; font-weight: 600; cursor: pointer; }
.row input { width: 17px; height: 17px; accent-color: var(--accent); margin: 0; }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.id { color: var(--text-muted); font-size: 12px; font-weight: 400; font-variant-numeric: tabular-nums; }
.acts { display: flex; gap: 16px; padding: 0 8px 0 12px; }
.acts .link { min-height: 34px; }
.add { margin: 10px 8px 0; }
.hint { margin: 6px 8px 0; color: var(--text-muted); font-size: 13px; }
.error { margin: 6px 8px; }
@media (pointer: coarse) { .row { min-height: 44px; } }
</style>
