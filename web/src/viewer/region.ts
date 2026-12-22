import type { Vec3 } from './types';

/** The part of the house left after cutting: an axis-aligned box whose sides may be open (infinite). */
export interface Region { min: Vec3; max: Vec3 }

export const everything = (): Region => ({
  min: [-Infinity, -Infinity, -Infinity],
  max: [Infinity, Infinity, Infinity],
});

/** A floor view: cut across at one height, with the whole house below it still there. */
export const floorRegion = (cut: number): Region => ({
  min: [-Infinity, -Infinity, -Infinity],
  max: [Infinity, cut, Infinity],
});

export function intersect(a: Region, b: Region): Region {
  const pick = (f: (x: number, y: number) => number, p: Vec3, q: Vec3): Vec3 => [f(p[0], q[0]), f(p[1], q[1]), f(p[2], q[2])];
  return { min: pick(Math.max, a.min, b.min), max: pick(Math.min, a.max, b.max) };
}

export const contains = (r: Region, p: Vec3): boolean =>
  p.every((v, i) => v >= r.min[i]! - 1e-6 && v <= r.max[i]! + 1e-6);

/** Whether any part of a box could show inside the region. */
export const overlaps = (r: Region, min: Vec3, max: Vec3): boolean =>
  min.every((v, i) => v < r.max[i]! && max[i]! > r.min[i]!);

export const grow = (r: Region, by: number): Region => ({
  min: r.min.map((v) => v - by) as Vec3,
  max: r.max.map((v) => v + by) as Vec3,
});

export function union(boxes: Region[]): Region | null {
  if (!boxes.length) return null;
  const out: Region = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const b of boxes)
    for (let i = 0; i < 3; i++) {
      out.min[i] = Math.min(out.min[i]!, b.min[i]!);
      out.max[i] = Math.max(out.max[i]!, b.max[i]!);
    }
  return out;
}

/** Moves one side, never past the opposite side. */
export function moveSide(r: Region, axis: number, side: 'min' | 'max', value: number, smallest = 0.2): Region {
  const next: Region = { min: [...r.min], max: [...r.max] };
  if (side === 'min') next.min[axis] = Math.min(value, r.max[axis]! - smallest);
  else next.max[axis] = Math.max(value, r.min[axis]! + smallest);
  return next;
}
