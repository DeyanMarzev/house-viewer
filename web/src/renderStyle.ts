import { ref } from 'vue';

export type RenderStyle = 'simple' | 'realistic';

/** Everything the settings offer, in the order shown. */
export const RENDER_STYLES: { id: RenderStyle; name: string; about: string }[] = [
  { id: 'simple', name: 'Simple', about: 'Plain colours. Quickest to draw.' },
  { id: 'realistic', name: 'Realistic', about: 'Shine, reflections and soft shading.' },
];

function saved(): RenderStyle {
  try {
    const s = localStorage.getItem('render-style');
    return RENDER_STYLES.find((r) => r.id === s)?.id ?? 'simple';
  } catch { return 'simple'; }
}

/** How the house is drawn. Remembered per device: a phone may want the quicker one. */
export const renderStyle = ref<RenderStyle>(saved());

export function setRenderStyle(style: RenderStyle): void {
  renderStyle.value = style;
  try { localStorage.setItem('render-style', style); } catch { /* storage is switched off: lasts until the page closes */ }
}
