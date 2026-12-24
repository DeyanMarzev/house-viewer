import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a build script, without types
import { indoorFinder } from '../scripts/indoors.mjs';
import type { Manifest } from '../src/viewer/types';

/** Two triangles for each side of a box. */
function box([x0, y0, z0]: number[], [x1, y1, z1]: number[]): number[] {
  const c = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? x1! : x0!, i & 2 ? y1! : y0!, i & 4 ? z1! : z0!]);
  return [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
    .flatMap(([a, b, d, e]) => [a, b, d, a, d, e].flatMap((i) => c[i!]!));
}

describe('painting indoors', () => {
  // A 4 x 3 m room, 2.4 m high, with 0.2 m walls.
  const room = [
    box([-0.2, -0.2, -0.2], [4.2, 0, 3.2]), box([-0.2, 2.4, -0.2], [4.2, 2.6, 3.2]),
    box([-0.2, 0, -0.2], [0, 2.4, 3.2]), box([4, 0, -0.2], [4.2, 2.4, 3.2]),
    box([0, 0, -0.2], [4, 2.4, 0]), box([0, 0, 3], [4, 2.4, 3.2]),
  ].flat();
  const split = indoorFinder(room);
  const area = (a: number[], b: number[], c: number[]) => {
    const sum = { in: 0, out: 0 };
    split(new Vector3(...a), new Vector3(...b), new Vector3(...c), (p: Vector3, q: Vector3, r: Vector3, inside: boolean) => {
      sum[inside ? 'in' : 'out'] += q.clone().sub(p).cross(r.clone().sub(p)).length() / 2;
    });
    return sum;
  };

  it('paints the face towards the room and not the one outside', () => {
    const inner = area([0, 0, 0], [0, 2.4, 3], [0, 0, 3].map((v, i) => (i === 1 ? 0 : v)));
    const outer = area([-0.2, 0, 0], [-0.2, 0, 3], [-0.2, 2.4, 3]);
    expect(Math.max(inner.in, inner.out)).toBeCloseTo(3.6);
    expect(inner.out).toBe(0);
    expect(outer.in).toBe(0);
    expect(outer.out).toBeCloseTo(3.6);
  });

  it('gives the real walls paint inside, and keeps what they are made of', () => {
    const m = JSON.parse(readFileSync(join(__dirname, '../public/models/manifest.json'), 'utf8')) as Manifest;
    const paint = m.materials.findIndex((x) => x.finish);
    const brick = m.elements.filter((e) => e.category === 'Walls' && e.materials.includes('Brickwork'));
    expect(brick.filter((e) => e.groups.some(([g]) => g === paint)).length).toBeGreaterThan(40);
    // Never all paint: the cut through a wall still needs its brick.
    for (const e of m.elements) if (e.materials.length) expect(e.groups.some(([g]) => g !== paint)).toBe(true);
  });
});
