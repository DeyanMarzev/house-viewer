import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Doors, findLeaves } from '../src/viewer/doors';
import type { HouseElement, Manifest } from '../src/viewer/types';

const m = JSON.parse(readFileSync('public/models/manifest.json', 'utf8')) as Manifest;
const doors = m.elements.filter((e) => e.category === 'Doors');

function shape(e: HouseElement): THREE.BufferGeometry {
  const layer = m.layers.find((l) => l.id === e.layer)!;
  const file = readFileSync(`public/models/${layer.id}.bin`);
  const data = file.buffer.slice(file.byteOffset, file.byteOffset + file.length);
  const g = new THREE.BufferGeometry();
  const [vs, vc] = e.vertices;
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data, vs * 12, vc * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(data, layer.vertexCount * 12 + vs * 4, vc * 4), 4, true));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(data, layer.vertexCount * 16 + e.indices[0] * 4, e.indices[1]), 1));
  return g;
}
const leavesOf = (e: HouseElement) => { const g = shape(e); return findLeaves(g.getAttribute('position').array, g.index!.array); };

describe('doors', () => {
  it('finds the moving part of every door, and both of a double one', () => {
    expect(doors.length).toBeGreaterThan(10);
    for (const e of doors) expect(leavesOf(e).length, e.family!).toBe(/Dbl/.test(e.family!) ? 2 : 1);
  });

  it('hinges double doors on the outside', () => {
    for (const e of doors.filter((d) => /Dbl/.test(d.family!))) {
      const [a, b] = leavesOf(e).sort((p, q) => p.lo - q.lo);
      expect([a!.hingeHigh, b!.hingeHigh]).toEqual([false, true]);
    }
  });

  const e = doors.find((d) => d.family === 'Doors_IntSgl_6')!;
  const setup = () => {
    const g = shape(e);
    const all = new Doors();
    all.add(e, g, () => false);
    const [leaf] = findLeaves(g.getAttribute('position').array, g.index!.array);
    const across = leaf!.along === 0 ? 'z' : 'x';
    const at = (leaf!.faces[0] + leaf!.faces[1]) / 2;
    const feet = new THREE.Vector3(0, e.min[1], 0).setComponent(leaf!.along, (leaf!.lo + leaf!.hi) / 2);
    const reach = () => { g.computeBoundingBox(); return [g.boundingBox!.min[across] - at, g.boundingBox!.max[across] - at] as const; };
    const run = (from: number, going: number, along = 0) => {
      feet[across] = at + from;
      const way = { x: across === 'x' ? going : along, z: across === 'z' ? going : along };
      for (let i = 0; i < 60; i++) all.update(1 / 60, feet, way);
    };
    return { g, all, run, reach };
  };

  it('opens away from someone walking up, from either side', () => {
    for (const side of [1, -1]) {
      const { run, reach } = setup();
      run(side, -side);
      const [low, high] = reach();
      expect(side > 0 ? -low : high).toBeGreaterThan(0.6);
      expect(side > 0 ? high : -low).toBeLessThan(0.2);
    }
  });

  it('stays shut for someone walking past or away', () => {
    const { run, reach } = setup();
    run(0.6, 0, 1);
    run(0.6, 1);
    expect(reach()[1] - reach()[0]).toBeLessThan(0.3);
  });

  it('closes behind them exactly as it was', () => {
    const { g, run, all } = setup();
    const before = g.getAttribute('position').array.slice();
    run(1, -1);
    expect(g.getAttribute('position').array).not.toEqual(before);
    run(-2, -1);
    expect(all.busy).toBe(false);
    g.getAttribute('position').array.forEach((v, i) => expect(v).toBeCloseTo(before[i]!, 5));
  });
});
