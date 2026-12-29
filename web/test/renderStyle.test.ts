import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function storage(start: Record<string, string> = {}) {
  const kept = new Map(Object.entries(start));
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
}
const load = () => import('../src/renderStyle');

describe('render style', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  it('starts simple', async () => {
    vi.stubGlobal('localStorage', storage());
    expect((await load()).renderStyle.value).toBe('simple');
  });

  it('is remembered', async () => {
    vi.stubGlobal('localStorage', storage());
    (await load()).setRenderStyle('realistic');
    vi.resetModules();
    expect((await load()).renderStyle.value).toBe('realistic');
  });

  it('ignores a saved style that no longer exists', async () => {
    vi.stubGlobal('localStorage', storage({ 'render-style': 'sketch' }));
    expect((await load()).renderStyle.value).toBe('simple');
  });

  it('still switches when storage is off', async () => {
    const off = () => { throw new Error('off'); };
    vi.stubGlobal('localStorage', { getItem: off, setItem: off });
    const { renderStyle, setRenderStyle } = await load();
    setRenderStyle('realistic');
    expect(renderStyle.value).toBe('realistic');
  });
});
