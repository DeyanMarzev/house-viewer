import { ref, watch } from 'vue';

export type Theme = 'light' | 'dark';

const device = matchMedia('(prefers-color-scheme: dark)');
const fromDevice = (): Theme => (device.matches ? 'dark' : 'light');

function saved(): Theme | null {
  try {
    const t = localStorage.getItem('theme');
    return t === 'light' || t === 'dark' ? t : null;
  } catch { return null; }
}

/** The colours in use. Follows the device until someone picks the other one here. */
export const theme = ref<Theme>(saved() ?? fromDevice());

device.addEventListener('change', () => { theme.value = saved() ?? fromDevice(); });

export function toggleTheme(): void {
  theme.value = theme.value === 'dark' ? 'light' : 'dark';
  try {
    // Back to what the device uses: follow it again.
    if (theme.value === fromDevice()) localStorage.removeItem('theme');
    else localStorage.setItem('theme', theme.value);
  } catch { /* storage is switched off: lasts until the page closes */ }
}

watch(theme, (t) => {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#181c1a' : '#ffffff');
}, { immediate: true, flush: 'sync' });
