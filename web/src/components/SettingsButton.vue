<script setup lang="ts">
import { ref, useId } from 'vue';
import { RENDER_STYLES, renderStyle, setRenderStyle } from '../renderStyle';

const id = useId();
const button = ref<HTMLButtonElement>();
const open = ref(false);
const place = ref({ top: '0px', right: '0px' });

function onToggle(e: Event) {
  open.value = (e as ToggleEvent).newState === 'open';
  const r = button.value!.getBoundingClientRect();
  // The button can be near the left edge, where the panel would otherwise stick out.
  place.value = { top: `${r.bottom + 6}px`, right: `${Math.max(8, Math.min(innerWidth - r.right, innerWidth - 268))}px` };
}
</script>

<template>
  <button ref="button" class="btn icon settings" aria-label="Settings" title="Settings" :aria-expanded="open" :popovertarget="id">
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 7h9M19 7h1M4 17h1M11 17h9" />
      <circle cx="16" cy="7" r="3" />
      <circle cx="8" cy="17" r="3" />
    </svg>
  </button>
  <div :id="id" popover class="menu" :style="place" @beforetoggle="onToggle">
    <fieldset>
      <legend>Render style</legend>
      <label v-for="s in RENDER_STYLES" :key="s.id">
        <input type="radio" :name="id" :value="s.id" :checked="renderStyle === s.id" @change="setRenderStyle(s.id)" />
        <span>{{ s.name }}<small>{{ s.about }}</small></span>
      </label>
    </fieldset>
  </div>
</template>
