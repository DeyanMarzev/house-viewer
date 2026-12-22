import type { HouseElement } from './types';

export type Look = 'shown' | 'ghost' | 'hidden';

export interface Visibility {
  layersOff: ReadonlySet<string>;
  hidden: ReadonlySet<string>;
  /** Only these are shown; null when nothing is isolated. */
  isolated: ReadonlySet<string> | null;
  /** Keep the rest faintly visible while isolating. Ghosts can't be clicked. */
  ghost: boolean;
  /** Layers that would only be in the way of a cut view, such as the house next door. */
  cutAway: ReadonlySet<string>;
}

export function lookOf(e: Pick<HouseElement, 'uid' | 'layer'>, v: Visibility): Look {
  if (v.hidden.has(e.uid)) return 'hidden';
  // Something isolated on purpose shows even if its layer is switched off.
  if (v.isolated?.has(e.uid)) return 'shown';
  if (v.layersOff.has(e.layer) || v.cutAway.has(e.layer)) return 'hidden';
  if (v.isolated) return v.ghost ? 'ghost' : 'hidden';
  return 'shown';
}
