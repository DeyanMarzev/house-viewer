import type { HouseElement } from './types';

export type Look = 'shown' | 'ghost' | 'hidden';

export interface Visibility {
  hidden: ReadonlySet<string>;
  /** Only these are shown; null when nothing is isolated. */
  isolated: ReadonlySet<string> | null;
  /** Keep the rest faintly visible while isolating. Ghosts can't be clicked. */
  ghost: boolean;
  /** Layers that would only be in the way of a cut view, such as the house next door. */
  cutAway: ReadonlySet<string>;
  /** The house's own fixtures that a scanned room shows as they really are. */
  replaced: ReadonlySet<string>;
}

/** The house's fixtures, such as a toilet, standing where a scanned room that is switched on has its own. */
export function replacedBy(all: HouseElement[], hidden: ReadonlySet<string>): Set<string> {
  // Hiding just the scanned toilet must not bring the other one back.
  const on = new Set(all.filter((e) => e.layer.startsWith('room:') && !hidden.has(e.uid)).map((e) => e.layer));
  const scanned = all.filter((e) => e.category === 'Plumbing' && on.has(e.layer));
  const inside = (e: HouseElement, by: HouseElement) =>
    e.min.every((low, k) => { const middle = (low + e.max[k]!) / 2; return middle > by.min[k]! && middle < by.max[k]!; });
  return new Set(all.filter((e) => e.category === 'Plumbing Fixtures' && scanned.some((s) => inside(e, s))).map((e) => e.uid));
}

export function lookOf(e: Pick<HouseElement, 'uid' | 'layer'>, v: Visibility): Look {
  if (v.hidden.has(e.uid)) return 'hidden';
  // Something isolated on purpose shows even if a cut view would leave it out.
  if (v.isolated?.has(e.uid)) return 'shown';
  if (v.cutAway.has(e.layer) || v.replaced.has(e.uid)) return 'hidden';
  if (v.isolated) return v.ghost ? 'ghost' : 'hidden';
  return 'shown';
}
