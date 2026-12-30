<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { elementName } from '../viewer/types';
import type { Viewer } from '../viewer/useViewer';

/** How many objects are hidden, and the list to bring them back from, without changing the view. */
const props = defineProps<{ viewer: Viewer }>();
const { hiddenNow, show } = props.viewer;
const LIMIT = 80;
const id = useId();
const button = ref<HTMLButtonElement>();
const open = ref(false);
const place = ref({ bottom: '0px', left: '0px' });
const listed = computed(() => (open.value ? hiddenNow.value.slice(0, LIMIT) : []));

function onToggle(e: Event) {
  open.value = (e as ToggleEvent).newState === 'open';
  const r = button.value!.getBoundingClientRect();
  const left = (r.left + r.right) / 2 - 150;
  place.value = { bottom: `${innerHeight - r.top + 10}px`, left: `${Math.max(8, Math.min(left, innerWidth - 308))}px` };
}
</script>

<template>
  <button v-if="hiddenNow.length" ref="button" title="See what is hidden" :aria-expanded="open" :popovertarget="id">{{ hiddenNow.length }} hidden</button>
  <div v-if="hiddenNow.length" :id="id" popover class="menu hidden-list" :style="place" @beforetoggle="onToggle">
    <div class="ends"><span>Hidden objects</span><button v-if="hiddenNow.length > 1" class="link" @click="show(hiddenNow)">Show all {{ hiddenNow.length }}</button></div>
    <ul>
      <li v-for="e in listed" :key="e.uid">
        <span class="name" :title="elementName(e)">{{ elementName(e) }}</span>
        <button class="link" :aria-label="`Show ${elementName(e)}`" @click="show([e])">Show</button>
      </li>
    </ul>
    <p v-if="hiddenNow.length > LIMIT">Showing the last {{ LIMIT }} hidden.</p>
  </div>
</template>

<style scoped>
.hidden-list { width: 300px; max-height: min(360px, 50dvh); overflow-y: auto; white-space: normal; }
.ends { min-height: 36px; padding: 0 8px; font-weight: 600; }
ul { margin: 0; padding: 0; list-style: none; }
li { display: flex; align-items: center; gap: 8px; min-height: 36px; padding-left: 8px; border-radius: 7px; }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.menu .link { min-height: 36px; padding: 0 8px; }
.ends .link { margin-right: -8px; }
p { margin: 6px 8px 0; color: var(--text-muted); font-size: 13px; }
@media (pointer: coarse) { .menu .link { min-height: 44px; } }
</style>
