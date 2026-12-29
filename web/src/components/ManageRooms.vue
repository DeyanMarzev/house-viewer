<script setup lang="ts">
import { nextTick, ref } from 'vue';
import type { Room } from '../api';
import type { Docs } from '../useDocs';
import type { Viewer } from '../viewer/useViewer';
import { fold, isOpen } from './folds';

const props = defineProps<{ viewer: Viewer; docs: Docs }>();
const v = props.viewer;
const busy = ref(false);
const error = ref('');
const sure = ref<string | null>(null);
const showEarlier = ref(false);
const picker = ref<HTMLInputElement>();

async function run(job: () => Promise<unknown>) {
  error.value = '';
  sure.value = null;
  busy.value = true;
  try {
    await job();
    if (showEarlier.value) await props.docs.loadEarlier();
  } catch (e) { error.value = (e as Error).message; }
  busy.value = false;
}
async function show(room: Room) {
  await nextTick();
  await v.showRoom(room);
}
function add(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void run(async () => show(await props.docs.addRoom(file)));
}
const remove = (r: Room) => run(() => props.docs.removeRoom(r));

const current = (r: Room) => v.rooms.value.some((x) => x.id === r.id);
const goBack = (r: Room) => run(async () => show(await props.docs.restoreRoom(r)));
const purge = (r: Room) => run(() => props.docs.purgeRoom(r));
function toggleEarlier() {
  showEarlier.value = !showEarlier.value;
  void run(async () => {});
}
const when = (s: string) => new Date(s).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
</script>

<template>
  <section class="rooms">
    <button class="link more" :aria-expanded="isOpen('manage')" @click="fold('manage')">{{ isOpen('manage') ? 'Close room settings' : 'Manage rooms' }}</button>
    <template v-if="isOpen('manage')">
      <button class="btn add" :disabled="busy" @click="picker?.click()">{{ busy ? 'Working' : 'Add room' }}</button>
      <input ref="picker" type="file" accept=".glb" hidden aria-label="Room file" @change="add" />
      <p class="hint">A .glb file made from Blender. Adding a room again replaces it and keeps its documents.</p>
      <ul v-if="v.rooms.value.length">
        <li v-for="r in v.rooms.value" :key="r.id">
          <span class="title">{{ r.name }}</span>
          <div class="acts">
            <button v-if="sure !== r.id" class="link" :disabled="busy" @click="sure = r.id">Remove this room</button>
            <template v-else>
              <button class="link danger" :disabled="busy" @click="remove(r)">Yes, remove it</button>
              <button class="link" @click="sure = null">Keep it</button>
            </template>
          </div>
        </li>
      </ul>
      <button class="link more" :aria-expanded="showEarlier" @click="toggleEarlier">{{ showEarlier ? 'Hide earlier versions' : 'Earlier versions and removed rooms' }}</button>
      <template v-if="showEarlier">
        <ul v-if="docs.earlier.value.length">
          <li v-for="r in docs.earlier.value" :key="r.file">
            <span class="title">{{ r.name }}</span>
            <small>Added {{ when(r.updated_at) }}, {{ r.objects.length }} objects{{ current(r) ? '' : '. Removed' }}</small>
            <div class="acts">
              <button class="link" :disabled="busy" @click="goBack(r)">{{ current(r) ? 'Go back to this' : 'Put back' }}</button>
              <button v-if="sure !== r.file" class="link danger" :disabled="busy" @click="sure = r.file">Delete for good</button>
              <button v-else class="link danger" :disabled="busy" @click="purge(r)">Yes, delete it</button>
            </div>
          </li>
        </ul>
        <p v-else-if="!busy && !error" class="hint">None yet. When a room is replaced or removed, it is kept here.</p>
      </template>
    </template>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.rooms { margin-top: 14px; padding-top: 6px; border-top: 1px solid var(--row-border); }
.acts { display: flex; gap: 16px; }
.acts .link { min-height: 34px; }
.add { margin: 10px 8px 0; }
.hint { margin: 6px 8px 0; color: var(--text-muted); font-size: 13px; }
.more { min-height: 34px; margin: 4px 8px 0; }
ul { margin: 0; padding: 0; list-style: none; }
li { padding: 8px 8px 2px; }
li .title { font-weight: 500; overflow-wrap: anywhere; }
li .acts { flex-wrap: wrap; gap: 0 16px; padding: 0; }
li .link { white-space: nowrap; }
small { display: block; color: var(--text-muted); font-size: 13px; }
.error { margin: 6px 8px; }
@media (pointer: coarse) { .more, .acts .link { min-height: 44px; } }
</style>
