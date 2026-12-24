import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Manifest, Vec3 } from '../src/viewer/types';

describe('daylight', () => {
  const dir = join(__dirname, '../public/models');
  const { light, elements } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
  const data = readFileSync(join(dir, 'light.bin'));
  const { size, min, step } = light!;
  const at = (p: Vec3) => {
    const [x, y, z] = p.map((v, a) => Math.round((v - min[a]!) / step)) as Vec3;
    return data[(x + size[0] * (y + size[1] * z)) * 4 + 3]! / 255;
  };

  it('has a value for every point', () => {
    expect(data.length).toBe(size[0] * size[1] * size[2] * 4);
  });

  it('belongs to this version of the house', () => {
    for (const e of elements.filter((x) => x.layer === 'structure')) for (const a of [0, 2] as const) {
      expect(e.min[a]).toBeGreaterThan(min[a]);
      expect(e.max[a]).toBeLessThan(min[a] + (size[a] - 1) * step);
    }
  });

  it('is bright outdoors and dimmer, but not dark, in a room', () => {
    const outdoors = at([min[0] + 0.1, 1.2, min[2] + 0.1]);
    const windows = elements.filter((e) => e.category === 'Windows');
    expect(outdoors).toBeGreaterThan(0.8);
    expect(windows.length).toBeGreaterThan(0);
    const middle = at([min[0] + (size[0] * step) / 2, 1.2, min[2] + (size[2] * step) / 2]);
    expect(middle).toBeGreaterThan(0.05);
    expect(middle).toBeLessThan(0.7);
  });
});
