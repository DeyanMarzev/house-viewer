import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Manifest } from '../src/viewer/types';
import { EYES, touch, Walker } from '../src/viewer/Walker';

const m = JSON.parse(readFileSync('public/models/manifest.json', 'utf8')) as Manifest;

function shape(kind: 'solid' | 'obstacle'): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const layer of m.layers) {
    const file = readFileSync(`public/models/${layer.id}.bin`);
    const data = file.buffer.slice(file.byteOffset, file.byteOffset + file.length);
    const p = new Float32Array(data, 0, layer.vertexCount * 3);
    const ix = new Uint32Array(data, layer.vertexCount * 16, layer.indexCount);
    for (const e of m.elements) {
      if (e.layer !== layer.id || touch(e) !== kind) continue;
      const base = pos.length / 3;
      for (const v of p.subarray(e.vertices[0] * 3, (e.vertices[0] + e.vertices[1]) * 3)) pos.push(v);
      for (const i of ix.subarray(e.indices[0], e.indices[0] + e.indices[1])) idx.push(i + base);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

const walker = new Walker();
beforeAll(() => walker.setWorld(shape('solid'), shape('obstacle')));

/** Walks straight at each point in turn, as someone holding W would. False if they get stuck. */
function walk(...points: [number, number][]): boolean {
  for (const [x, z] of points) {
    let t = 0;
    while (Math.hypot(x - walker.feet.x, z - walker.feet.z) > 0.12) {
      if ((t += 1 / 60) > 15) return false;
      walker.update(1 / 60, { x: 0, y: 1, hurry: false }, Math.atan2(walker.feet.x - x, walker.feet.z - z));
    }
  }
  return true;
}
const put = (x: number, y: number, z: number) => walker.place(new THREE.Vector3(x, y, z));

describe('walking in the real house', () => {
  // The same way up as in real life: hall, first flight, landing, step up at the front, second flight.
  const up: [number, number][] = [[1.5, -2], [2.5, -1.7], [2.5, 1.25], [1.6, 1.3], [1.5, -2.8], [2.55, -2.8], [2.55, 0.9], [1.5, 0.9]];

  it('goes up both flights of stairs and back down', () => {
    expect(put(1.5, 0.07, -3)).toBe(true);
    expect(walk(...up.slice(0, 4))).toBe(true);
    expect(walker.feet.y).toBeCloseTo(2.88, 1);
    expect(walk(...up.slice(4))).toBe(true);
    expect(walker.feet.y).toBeCloseTo(5.83, 1);
    expect(walk(...up.toReversed())).toBe(true);
    expect(walker.feet.y).toBeCloseTo(0.07, 1);
  });
  it('ducks under the low ceiling over the stairs', () => {
    put(2.5, 1.12, -0.5);
    expect(walker.eyes.y).toBeLessThan(2.6);
    expect(walker.eyes.y - walker.feet.y).toBeGreaterThan(1);
  });
  it('goes through closed doors, inside and out', () => {
    put(-1, 0.07, -0.05);
    expect(walk([1.5, -0.05], [1.6, -3], [1.65, -6])).toBe(true);
    expect(walk([1.65, -3], [1.5, 1], [0, 1])).toBe(true);
  });
  it('is stopped by walls, even when hurrying on a slow computer', () => {
    put(-1, 0.07, -2);
    for (let i = 0; i < 40; i++) walker.update(0.1, { x: 0, y: 1, hurry: true }, Math.PI / 2);
    expect(walker.feet.x).toBeGreaterThan(-2.9);
    expect(walker.feet.x).toBeLessThan(-2);
  });
  it('slides along a wall instead of sticking to it', () => {
    put(-1, 0.07, 0.1);
    const x = walker.feet.x;
    for (let i = 0; i < 60; i++) walker.update(1 / 60, { x: 0, y: 1, hurry: false }, Math.PI * 0.75);
    expect(x - walker.feet.x).toBeGreaterThan(0.7);
  });
  it('moves the way the keys say', () => {
    put(-1, 0.07, -2);
    const from = walker.feet.clone();
    for (let i = 0; i < 20; i++) walker.update(1 / 60, { x: 0, y: 1, hurry: false }, 0);
    expect(walker.feet.z).toBeCloseTo(from.z - 0.5, 1);
    for (let i = 0; i < 20; i++) walker.update(1 / 60, { x: 1, y: 0, hurry: false }, 0);
    expect(walker.feet.x).toBeCloseTo(from.x + 0.5, 1);
  });
  it('lands on the floor below a drop, and comes back from the edge of the world', () => {
    put(1.5, 2.88, 0);
    walker.feet.y = 4.5;
    for (let i = 0; i < 120; i++) walker.update(1 / 60, { x: 0, y: 0, hurry: false }, 0);
    expect(walker.feet.y).toBeCloseTo(2.88, 1);
    expect(walker.eyes.y).toBeCloseTo(2.88 + EYES, 1);
    put(1.65, 0.07, -6);
    for (let i = 0; i < 600; i++) walker.update(1 / 60, { x: 0, y: 1, hurry: true }, 0);
    for (let i = 0; i < 120; i++) walker.update(1 / 60, { x: 0, y: 0, hurry: false }, 0);
    expect(walker.feet.y).toBeGreaterThan(-1);
    expect(put(500, 0, 500)).toBe(false);
  });
  it('knows what to walk through', () => {
    const is = (layer: string, category: string, type = '') => touch({ layer, category, type });
    expect([is('structure', 'Walls'), is('finishes', 'Doors'), is('plumbing', 'Pipes')]).toEqual(['solid', null, 'obstacle']);
    expect([is('room:1', 'Furniture', 'Sofa'), is('room:1', 'Joinery', 'Bifold doors'), is('room:1', 'Soft furnishings', 'Rug')]).toEqual(['obstacle', null, null]);
    expect([is('room:1', 'Ground', 'Lawn'), is('room:1', 'Fences and walls', 'Shed'), is('room:1', 'Plants', 'Vine')]).toEqual(['solid', 'obstacle', null]);
  });
});
