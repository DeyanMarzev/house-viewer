import { onBeforeUnmount, onMounted, watch } from 'vue';
import type { Viewer } from './viewer/useViewer';

const KEYS: Record<string, [x: number, y: number]> = {
  KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};

/** W A S D and the arrow keys while walking. By position, so other keyboard layouts work too. */
export function useWalkKeys(viewer: Viewer) {
  const held = new Set<string>();
  const steer = (hurry: boolean) => {
    const keys = [...held].map((k) => KEYS[k]!);
    const sum = (i: 0 | 1) => Math.sign(keys.reduce((n, k) => n + k[i], 0));
    viewer.steer({ x: sum(0), y: sum(1), hurry });
  };
  const typing = (t: EventTarget | null) =>
    t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLInputElement && t.type !== 'checkbox');

  function onKey(e: KeyboardEvent) {
    if (viewer.walk.value !== 'on') return;
    if (e.type === 'keyup') held.delete(e.code);
    else if (KEYS[e.code] && !typing(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      held.add(e.code);
      e.preventDefault();
    } else if (e.key !== 'Shift') return;
    steer(e.shiftKey);
  }
  // A key let go while another window is in front is never reported.
  const letGo = () => { held.clear(); viewer.steer({ x: 0, y: 0, hurry: false }); };

  watch(viewer.walk, letGo);
  onMounted(() => {
    addEventListener('keydown', onKey);
    addEventListener('keyup', onKey);
    addEventListener('blur', letGo);
  });
  onBeforeUnmount(() => {
    removeEventListener('keydown', onKey);
    removeEventListener('keyup', onKey);
    removeEventListener('blur', letGo);
  });
}
