<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import DocumentList from './components/DocumentList.vue';
import FurnitureButton from './components/FurnitureButton.vue';
import HiddenButton from './components/HiddenButton.vue';
import ObjectDetails from './components/ObjectDetails.vue';
import ObjectList from './components/ObjectList.vue';
import SettingsButton from './components/SettingsButton.vue';
import ThemeButton from './components/ThemeButton.vue';
import ThumbStick from './components/ThumbStick.vue';
import { useWalkKeys } from './useWalkKeys';
import { useDocs } from './useDocs';
import { elementName } from './viewer/types';
import { useViewer } from './viewer/useViewer';

const viewer = useViewer();
const { status, error, progress, hovered, floor, cut, level, box, changed, selection, selecting, multi, furniture, view, manifest, listOpen, walk, walkHint, justHid } = viewer;
useWalkKeys(viewer);
const canvas = ref<HTMLCanvasElement>();
const docs = useDocs();
const { me, items, rooms } = docs;
watch([rooms, () => status.value === 'ready'], ([list, ready]) => { if (ready) viewer.setRooms(list ?? []); });
const tab = ref<'objects' | 'documents'>('objects');
const summary = computed(() => {
  if (!view.isolated) return '';
  return `Showing ${view.isolated.size} isolated ${view.isolated.size === 1 ? 'object' : 'objects'}`;
});

function onKey(e: KeyboardEvent) {
  if (e.target instanceof HTMLTextAreaElement) return;
  if (e.target instanceof HTMLInputElement && e.target.type !== 'range' && e.target.type !== 'checkbox' && e.target.type !== 'radio') return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    viewer.undoHide();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // Escape closes the settings, nothing else.
  if (document.querySelector('[popover]:popover-open')) return;
  if (e.key === 'Escape') {
    if (selection.value.size) viewer.pick(null);
    else if (selecting.value) viewer.setSelecting(false);
    else if (walk.value !== 'off') viewer.stopWalk();
  } else if (walk.value !== 'off') {
    if (e.key === 'f' && !e.repeat && rooms.value?.length) viewer.toggleFurniture();
  } else if (e.key === 'i' && selecting.value) viewer.isolate();
  else if (e.key === 'h' && selecting.value && selection.value.size) viewer.hide();
  else if (e.key === 'a') viewer.showAll();
  else if (e.key === 'f' && selection.value.size) viewer.fitSelection();
}

onMounted(() => {
  addEventListener('keydown', onKey);
  void viewer.start(canvas.value!);
  void docs.load();
});
onBeforeUnmount(() => { removeEventListener('keydown', onKey); viewer.dispose(); });
const reload = () => location.reload();
</script>

<template>
  <div class="app" :class="{ 'with-list': listOpen, 'with-details': selection.size }">
    <header class="bar">
      <button class="btn" :aria-pressed="listOpen" @click="listOpen = !listOpen">Browse</button>
      <h1>House</h1>
      <div class="seg" role="group" aria-label="Floor">
        <button :aria-pressed="!floor" @click="viewer.showFloor(null)">All<span class="wide-only">&nbsp;floors</span></button>
        <button v-for="l in manifest?.levels ?? []" :key="l.id" :aria-pressed="floor === l.id" @click="viewer.showFloor(l.id)">{{ l.name }}</button>
      </div>
      <SettingsButton />
      <ThemeButton />
      <span v-if="me" class="who" :title="me.email">{{ me.email.split('@')[0] }} · {{ me.role }}</span>
    </header>

    <aside v-if="listOpen" class="panel left" aria-label="Browse">
      <div class="panel-head">
        <div class="seg" role="group" aria-label="Show">
          <button :aria-pressed="tab === 'objects'" @click="tab = 'objects'">Objects</button>
          <button :aria-pressed="tab === 'documents'" @click="tab = 'documents'">Documents<span v-if="items.length">&nbsp;{{ items.length }}</span></button>
        </div>
        <SettingsButton />
        <ThemeButton />
      </div>
      <ObjectList v-show="tab === 'objects'" :viewer="viewer" :docs="docs" />
      <DocumentList v-if="tab === 'documents'" :viewer="viewer" :docs="docs" />
    </aside>

    <main class="stage" :class="{ selecting }">
      <canvas ref="canvas" aria-label="3D model of the house" />

      <div v-if="status === 'loading'" class="cover" role="status">
        <p>Loading the house</p>
        <div class="track"><div :style="{ transform: `scaleX(${progress})` }" /></div>
      </div>
      <div v-else-if="status === 'failed'" class="cover" role="alert">
        <p>The model didn’t load</p>
        <p class="why">{{ error }}</p>
        <button class="btn primary" @click="reload">Try again</button>
      </div>

      <template v-else>
        <label v-if="level" :key="level.id" class="cut">
          <span>Cut height</span>
          <input v-model.number="cut" type="range" :min="level.elevation + 0.3" :max="level.to" step="0.05" />
          <output>{{ (cut - level.elevation).toFixed(2) }} m</output>
        </label>
        <p v-if="walk !== 'off'" class="note walk" role="status">
          <span v-if="walk === 'placing'">{{ walkHint }}<span class="mouse-only">Click</span><span class="touch-only">Tap</span> the floor where you want to stand</span>
          <template v-else><span class="mouse-only">W A S D to walk, Shift to hurry, drag to look, F for furniture</span><span class="touch-only">Left thumb walks, right thumb looks</span></template>
        </p>
        <ThumbStick v-if="walk === 'on'" class="touch-only" @steer="viewer.steer" />
        <p v-if="justHid" class="note hid" role="status"><span>{{ justHid }}</span> hidden <button class="link" title="Ctrl+Z" @click="viewer.undoHide()">Undo</button></p>
        <p v-else-if="summary && walk === 'off'" class="note">
          {{ summary }}
          <label><input v-model="view.ghost" type="checkbox" /> Keep the rest faint</label>
        </p>
        <p v-else-if="furniture.failed" class="note" role="alert">{{ furniture.failed === 1 ? 'One room' : `${furniture.failed} rooms` }} didn’t load</p>
        <p v-else-if="selecting && !selection.size" class="note"><span><span class="mouse-only">Click</span><span class="touch-only">Tap</span> an object to see what it is</span></p>
        <div v-if="walk !== 'off'" class="tools" role="toolbar" aria-label="Walk">
          <template v-if="walk === 'on'">
            <FurnitureButton :viewer="viewer" />
            <button :aria-pressed="selecting" @click="viewer.setSelecting(!selecting)">Select</button>
            <HiddenButton :viewer="viewer" />
          </template>
          <button @click="viewer.stopWalk()">{{ walk === 'on' ? 'Stop walking' : 'Cancel' }}</button>
        </div>
        <div v-else class="tools" role="toolbar" aria-label="View">
          <button @click="viewer.startWalk()">Walk</button>
          <FurnitureButton :viewer="viewer" />
          <button :aria-pressed="selecting" @click="viewer.setSelecting(!selecting)">Select</button>
          <button v-if="selecting" :aria-pressed="multi" @click="multi = !multi">Select several</button>
          <button @click="viewer.home()">Whole house</button>
          <button @click="viewer.top()">From above</button>
          <button :aria-pressed="!!box" @click="viewer.toggleBox()">Section box</button>
          <HiddenButton :viewer="viewer" />
          <button :disabled="!changed" @click="viewer.showAll()">Show all</button>
        </div>
      </template>

      <div v-if="hovered" class="tip" :style="{ left: `${hovered.x}px`, top: `${hovered.y}px` }">
        {{ elementName(hovered.el) }}
        <small>{{ hovered.el.max.map((n, i) => (n - hovered!.el.min[i]!).toFixed(2)).join(' × ') }} m</small>
      </div>
    </main>

    <aside v-if="selection.size" class="panel right" aria-label="Selected object"><ObjectDetails :viewer="viewer" :docs="docs" /></aside>
  </div>
</template>
