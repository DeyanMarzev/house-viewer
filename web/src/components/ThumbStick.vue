<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';

const emit = defineEmits<{ steer: [{ x: number; y: number; hurry: boolean }] }>();
const REACH = 44;
const knob = ref({ x: 0, y: 0 });
let from: { id: number; x: number; y: number } | null = null;

function down(e: PointerEvent) {
  if (from) return;
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  from = { id: e.pointerId, x: r.left + r.width / 2, y: r.top + r.height / 2 };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  move(e);
}
function move(e: PointerEvent) {
  if (from?.id !== e.pointerId) return;
  const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
  const k = Math.min(1, REACH / Math.max(1, Math.hypot(dx, dy)));
  knob.value = { x: dx * k, y: dy * k };
  emit('steer', { x: (dx * k) / REACH, y: (-dy * k) / REACH, hurry: false });
}
function up(e: PointerEvent) {
  if (from?.id !== e.pointerId) return;
  stop();
}
function stop() {
  from = null;
  knob.value = { x: 0, y: 0 };
  emit('steer', { x: 0, y: 0, hurry: false });
}
onBeforeUnmount(stop);
</script>

<template>
  <div class="stick" aria-hidden="true" @pointerdown.prevent="down" @pointermove="move" @pointerup="up" @pointercancel="up">
    <div class="knob" :style="{ transform: `translate(${knob.x}px, ${knob.y}px)` }" />
  </div>
</template>

<style scoped>
.stick { position: absolute; left: 18px; bottom: calc(74px + env(safe-area-inset-bottom)); width: 124px; height: 124px; border-radius: 50%; background: color-mix(in srgb, var(--surface) 55%, transparent); border: 1px solid var(--border-strong); touch-action: none; user-select: none; -webkit-user-select: none; }
.knob { position: absolute; inset: 35px; border-radius: 50%; background: var(--accent); }
</style>
