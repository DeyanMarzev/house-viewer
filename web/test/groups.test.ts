import { afterEach, describe, expect, it, vi } from 'vitest';
import { rememberFurniture, wantsFurniture } from '../src/furniture';
import { levelFromName, levelOf, shortName, shownOf, together } from '../src/viewer/groups';
import type { HouseElement, Level } from '../src/viewer/types';

const levels: Level[] = [['ground', 'Ground'], ['first', 'First'], ['top', 'Top']].map(([id, name]) => ({ id: id!, name: name!, elevation: 0, to: 2 }));

describe('ticks in the list', () => {
  const items = [{ uid: 'a' }, { uid: 'b' }];
  it('tell all, some and none apart', () => {
    expect(shownOf(items, new Set())).toBe('on');
    expect(shownOf(items, new Set(['a']))).toBe('some');
    expect(shownOf(items, new Set(['a', 'b', 'c']))).toBe('off');
  });
  it('add up for a group of groups', () => {
    expect(together(['on', 'on'])).toBe('on');
    expect(together(['on', 'off'])).toBe('some');
    expect(together(['some'])).toBe('some');
    expect(together(['off', 'off'])).toBe('off');
    expect(together([])).toBe('off');
  });
});

describe('the floor of a scanned room', () => {
  it('comes from its name until it is loaded', () => {
    const at = (name: string) => levelFromName(name, levels);
    expect(at('Top floor bathroom (SB)')).toBe('top');
    expect(at('First floor bathroom (B1)')).toBe('first');
    expect(at('Kitchen (G3)')).toBe('ground');
    expect(at('Shed')).toBeNull();
  });
  it('is left out of names listed under it', () => {
    expect(shortName('Top floor back room (S2)', 'Top')).toBe('Back room (S2)');
    expect(shortName('Kitchen (G3)', 'Ground')).toBe('Kitchen (G3)');
  });
  it('comes from where most things stand once it is', () => {
    const on = (level: string) => ({ level }) as HouseElement;
    expect(levelOf([on('top'), on('first'), on('first')])).toBe('first');
    expect(levelOf([])).toBeNull();
  });
});

describe('furniture', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('is off until someone turns it on, and then remembered', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
    expect(wantsFurniture()).toBe(false);
    rememberFurniture(true);
    expect(wantsFurniture()).toBe(true);
    rememberFurniture(false);
    expect(wantsFurniture()).toBe(false);
  });
});
