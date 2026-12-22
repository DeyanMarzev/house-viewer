import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contains, everything, floorRegion, intersect, moveSide, overlaps, union, type Region } from '../src/viewer/region';
import { elementName, type Manifest } from '../src/viewer/types';
import { lookOf, type Visibility } from '../src/viewer/visibility';

const box: Region = { min: [0, 0, 0], max: [4, 3, 5] };

describe('region', () => {
  it('keeps the whole house below the cut and nothing above it', () => {
    const first = floorRegion(4.08);
    expect(contains(first, [1, -0.5, 1])).toBe(true);
    expect(contains(first, [1, 3, 1])).toBe(true);
    expect(contains(first, [1, 6, 1])).toBe(false);
  });
  it('combines a floor with a section box', () => {
    const r = intersect(floorRegion(2), box);
    expect(r).toEqual({ min: [0, 0, 0], max: [4, 2, 5] });
    expect(overlaps(r, [1, 2.5, 1], [2, 2.8, 2])).toBe(false);
  });
  it('never lets a dragged side cross the opposite one', () => {
    expect(moveSide(box, 0, 'min', 99).min[0]).toBeCloseTo(3.8);
    expect(moveSide(box, 0, 'max', -99).max[0]).toBeCloseTo(0.2);
    expect(box.min[0]).toBe(0);
  });
  it('has no bounds for nothing', () => expect(union([])).toBeNull());
  it('keeps everything by default', () => expect(contains(everything(), [1e6, -1e6, 0])).toBe(true));
});

describe('visibility', () => {
  const none: Visibility = { layersOff: new Set(), hidden: new Set(), isolated: null, ghost: false, cutAway: new Set() };
  const wall = { uid: 'w', layer: 'structure' };
  const door = { uid: 'd', layer: 'finishes' };
  it('isolates one object and hides or ghosts the rest', () => {
    const v = { ...none, isolated: new Set(['d']) };
    expect([lookOf(door, v), lookOf(wall, v)]).toEqual(['shown', 'hidden']);
    expect(lookOf(wall, { ...v, ghost: true })).toBe('ghost');
  });
  it('shows an isolated object even when its layer is off', () =>
    expect(lookOf(door, { ...none, isolated: new Set(['d']), layersOff: new Set(['finishes']) })).toBe('shown'));
  it('lets hide win over isolate', () =>
    expect(lookOf(door, { ...none, isolated: new Set(['d']), hidden: new Set(['d']) })).toBe('hidden'));
});

describe('converted models', () => {
  const m = JSON.parse(readFileSync('public/models/manifest.json', 'utf8')) as Manifest;
  it('keeps every object from Revit, each with its own ID', () => {
    const source = m.layers.length && ['structure', 'Finishes', 'Plumbing', 'Sensors', 'Landscape', 'AdjacentBuildings']
      .flatMap((f) => JSON.parse(readFileSync(`../models/revit-json/House_${f}.json`, 'utf8')).Elements as { UniqueId: string }[]);
    expect(new Set(m.elements.map((e) => e.uid))).toEqual(new Set((source || []).map((e) => e.UniqueId)));
    expect(new Set(m.elements.map((e) => e.uid)).size).toBe(m.elements.length);
  });
  it('has no project name in the Revit exports: the repository is public', () => {
    for (const f of readdirSync('../models/revit-json'))
      expect(JSON.parse(readFileSync(`../models/revit-json/${f}`, 'utf8')).DocumentTitle, `${f}: run npm run models`).toBe('House');
  });
  it('writes files of exactly the size the viewer expects', () => {
    for (const l of m.layers)
      expect(readFileSync(`public/models/${l.id}.bin`).length).toBe(l.vertexCount * 16 + l.indexCount * 4);
  });
  it('puts something on every floor', () => {
    for (const l of m.levels) expect(m.elements.some((e) => e.level === l.id)).toBe(true);
  });
});

describe('names', () => {
  const name = (type: string | null, family: string | null) => elementName({ type, family, category: 'Doors' });
  it('adds the family when the type is only a size', () => {
    expect(name('540x360x820mm', 'WC_w-Cistern')).toBe('WC w-Cistern 540x360x820mm');
    expect(name('12.5mm THK PLASTER BOARD', 'Floors')).toBe('12.5mm THK PLASTER BOARD');
    expect(name(null, null)).toBe('Doors');
  });
});
