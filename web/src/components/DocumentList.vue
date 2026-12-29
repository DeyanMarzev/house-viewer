<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Item } from '../api';
import { objectTarget, typeKey, type Docs } from '../useDocs';
import { elementName, type HouseElement } from '../viewer/types';
import type { Viewer } from '../viewer/useViewer';

const props = defineProps<{ viewer: Viewer; docs: Docs }>();
const { docs, viewer } = props;
const query = ref('');
const showBin = ref(false);
const error = ref('');
const sure = ref<string | null>(null);

const byType = computed(() => {
  const m = new Map<string, HouseElement[]>();
  for (const e of viewer.manifest.value?.elements ?? []) m.set(typeKey(e), [...(m.get(typeKey(e)) ?? []), e]);
  return m;
});
const targets = (i: Item): HouseElement[] =>
  i.target_kind === 'type' ? byType.value.get(i.target_key) ?? [] : [viewer.byUid.value.get(i.target_key)].filter((e) => !!e);
const away = (i: Item) => (i.target_kind === 'object' && !targets(i).length ? viewer.roomOf(i.target_key) : undefined);
const where = (i: Item) => {
  const t = targets(i);
  // In a scanned room that hasn't been opened yet.
  const room = away(i);
  if (room) return `${room.objects.find((o) => o.uid === i.target_key)!.name}, ${room.name}`;
  if (!t.length) return 'Its object is no longer in the model';
  return i.target_kind === 'type' ? `${elementName(t[0]!)}, all ${t.length}` : elementName(t[0]!);
};
const list = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean);
  return (showBin.value ? docs.binned.value : docs.items.value)
    .map((i) => ({ i, lost: !targets(i).length && !away(i), where: where(i) }))
    .filter(({ i, where: w }) => words.every((q) => `${i.title} ${i.body ?? ''} ${i.url ?? ''} ${w}`.toLowerCase().includes(q)))
    .sort((a, b) => Number(b.lost) - Number(a.lost) || (showBin.value ? 0 : a.i.title.localeCompare(b.i.title)));
});
const only = computed(() => (viewer.selected.value.length === 1 ? viewer.selected.value[0]! : null));

function go(i: Item) {
  const t = targets(i);
  if (i.target_kind === 'type') viewer.selectMany(t);
  else void viewer.goTo(i.target_key);
}
async function run(job: () => Promise<unknown>) {
  error.value = '';
  sure.value = null;
  try { await job(); } catch (e) { error.value = (e as Error).message; }
}
function toggleBin() {
  showBin.value = !showBin.value;
  if (showBin.value) void run(docs.loadBin);
}
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
</script>

<template>
  <div class="docs">
    <input v-model="query" class="search" type="search" placeholder="Search documents and notes" aria-label="Search documents and notes" />
    <p v-if="docs.state.value !== 'ready'" class="quiet">
      {{ docs.state.value === 'loading' ? 'Loading' : 'The Pi can’t be reached, so documents can’t be shown.' }}
      <button v-if="docs.state.value !== 'loading'" class="link" @click="docs.load()">Try again</button>
    </p>
    <template v-else>
      <div class="head">
        <span>{{ showBin ? 'In the bin' : `${list.length} attached` }}</span>
        <button v-if="docs.canEdit.value" class="link" @click="toggleBin">{{ showBin ? 'Back to documents' : 'Open bin' }}</button>
      </div>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <ul>
        <li v-for="{ i, lost, where: w } in list" :key="i.id" :class="{ lost }">
          <template v-if="showBin">
            <div class="main"><span class="title">{{ i.title }}</span><small>{{ w }}. Binned {{ day(i.deleted_at) }}</small></div>
            <div class="acts">
              <button class="link" @click="run(() => docs.restore(i))">Restore</button>
              <template v-if="docs.isAdmin.value">
                <button v-if="sure !== i.id" class="link danger" @click="sure = i.id">Delete for good</button>
                <button v-else class="link danger" @click="run(() => docs.purge(i))">Yes, delete it</button>
              </template>
            </div>
          </template>
          <template v-else>
            <button class="main" :disabled="lost" @click="go(i)"><span class="title">{{ i.title }}</span><small>{{ w }}</small></button>
            <div v-if="lost && docs.canEdit.value" class="acts">
              <button v-if="only" class="link" @click="run(() => docs.change(i, objectTarget(only!)))">Attach to selected object</button>
              <small v-else>Select an object to attach it to.</small>
            </div>
          </template>
        </li>
      </ul>
      <p v-if="!list.length" class="quiet">
        {{ query ? 'Nothing matches.' : showBin ? 'The bin is empty.' : 'Nothing attached yet. Press Select, then an object in the model, to add a link, file or note.' }}
      </p>
    </template>
  </div>
</template>

<style scoped>
.docs { padding: 12px 10px 20px; }
.head { display: flex; justify-content: space-between; padding: 2px 8px 6px; color: var(--text-muted); font-size: 13px; }
ul { margin: 0; padding: 0; list-style: none; }
.main { display: block; width: 100%; padding: 8px; border-radius: 7px; text-align: left; overflow-wrap: anywhere; }
button.main:hover:not(:disabled) { background: var(--nav-bg); }
button.main:disabled { opacity: 1; }
.title { font-weight: 500; }
small { display: block; color: var(--text-muted); font-size: 13px; }
.lost .main small { color: var(--heat); }
.acts { display: flex; gap: 16px; padding: 0 8px 8px; }
.acts .link { min-height: 30px; }
.quiet { padding: 0 8px; color: var(--text-muted); }
.error { margin: 0 8px 8px; }
</style>
