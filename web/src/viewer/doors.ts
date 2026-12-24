import type * as THREE from 'three';
import type { HouseElement } from './types';

const WIDE_OPEN = (86 * Math.PI) / 180;
const SECONDS = 0.6;
/** How close someone walks up before it opens, and how far they are when it closes again. */
const NEAR = 1.1;
const FAR = 1.7;

/** The part that moves. `along` is the way the closed door runs (0 for x, 2 for z), `across` the way through it. */
export interface Leaf { vertices: number[]; along: 0 | 2; lo: number; hi: number; faces: [number, number]; /** Hinged at `hi` rather than `lo`; null when nothing in the model tells. */ hingeHigh: boolean | null }

interface Piece { vertices: Set<number>; min: number[]; max: number[] }

/** Vertices that belong together because triangles connect them. */
function pieces(position: ArrayLike<number>, index: ArrayLike<number>): Piece[] {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let at = k;
    while (parent.get(at) !== at) at = parent.get(at)!;
    parent.set(k, at);
    return at;
  };
  const keys = Array.from({ length: position.length / 3 }, (_, i) =>
    [0, 1, 2].map((k) => Math.round(position[i * 3 + k]! * 2000)).join());
  for (const k of keys) parent.set(k, k);
  for (let i = 0; i < index.length; i += 3)
    for (const j of [1, 2]) parent.set(find(keys[index[i + j]!]!), find(keys[index[i]!]!));
  const found = new Map<string, Piece>();
  for (let i = 0; i < index.length; i++) {
    const v = index[i]!;
    const root = find(keys[v]!);
    let p = found.get(root);
    if (!p) found.set(root, p = { vertices: new Set(), min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
    p.vertices.add(v);
    for (let k = 0; k < 3; k++) {
      p.min[k] = Math.min(p.min[k]!, position[v * 3 + k]!);
      p.max[k] = Math.max(p.max[k]!, position[v * 3 + k]!);
    }
  }
  return [...found.values()];
}

/** Takes a door apart: Revit has frame, leaves and handles as loose pieces of one object. */
export function findLeaves(position: ArrayLike<number>, index: ArrayLike<number>): Leaf[] {
  const all = pieces(position, index);
  const size = (p: Piece, k: number) => p.max[k]! - p.min[k]!;
  const wide = (p: Piece) => Math.max(size(p, 0), size(p, 2));
  const frame = all.reduce((a, b) => (wide(b) * size(b, 1) > wide(a) * size(a, 1) ? b : a));
  const along = size(frame, 0) > size(frame, 2) ? 0 : 2;
  const across = along === 0 ? 2 : 0;
  const slabs = all.filter((p) => p !== frame && size(p, 1) > size(frame, 1) * 0.85 && size(p, along) > 0.25 && size(p, across) < 0.1);
  return slabs.map((slab) => {
    const middle = (slab.min[along]! + slab.max[along]!) / 2;
    const fittings = all.filter((p) => {
      const at = (p.min[along]! + p.max[along]!) / 2;
      return p !== frame && !slabs.includes(p) && at > slab.min[along]! && at < slab.max[along]!;
    });
    // Handles are small and near an edge; the hinges are on the other side.
    const handle = fittings.find((p) => size(p, along) < 0.15);
    return {
      vertices: [slab, ...fittings].flatMap((p) => [...p.vertices]), along,
      lo: slab.min[along]!, hi: slab.max[along]!, faces: [slab.min[across]!, slab.max[across]!],
      hingeHigh: slabs.length === 2 ? slab === slabs.reduce((a, b) => (b.min[along]! > a.min[along]! ? b : a))
        : handle ? (handle.min[along]! + handle.max[along]!) / 2 < middle : null,
    };
  });
}

interface Moving { uid: string; geometry: THREE.BufferGeometry; leaves: (Leaf & { rest: Float32Array; facing: Float32Array })[] }
/** Doors that open together: usually one, but a thick wall can have one on each side. */
interface Doorway { doors: Moving[]; along: 0 | 2; lo: number; hi: number; at: number; floor: number; side: 1 | -1; wanted: boolean; open: number }

/** Opens the doors someone walks up to, away from them, and closes them again behind them. */
export class Doors {
  private readonly ways: Doorway[] = [];

  /** `hingeHigh` settles where the hinges go when the model does not tell. */
  add(el: HouseElement, geometry: THREE.BufferGeometry, hingeHigh: (leaf: Leaf, floor: number) => boolean): boolean {
    const position = geometry.getAttribute('position').array;
    const normal = geometry.getAttribute('normal');
    const found = findLeaves(position, geometry.index!.array);
    if (!found.length) return false;
    const { along } = found[0]!;
    const lo = Math.min(...found.map((l) => l.lo));
    const hi = Math.max(...found.map((l) => l.hi));
    const at = (found[0]!.faces[0] + found[0]!.faces[1]) / 2;
    const floor = el.min[1];
    const twin = this.ways.find((w) => w.along === along && Math.abs(w.at - at) < 0.35 && Math.abs(w.floor - floor) < 0.2
      && Math.abs(w.lo + w.hi - lo - hi) < 0.2);
    const leaves = found.map((leaf, i) => ({
      ...leaf,
      hingeHigh: leaf.hingeHigh ?? twin?.doors[0]!.leaves[i]?.hingeHigh ?? hingeHigh(leaf, floor),
      rest: Float32Array.from(leaf.vertices.flatMap((v) => [0, 1, 2].map((k) => position[v * 3 + k]!))),
      facing: Float32Array.from(leaf.vertices.flatMap((v) => [normal.getX(v), normal.getY(v), normal.getZ(v)])),
    }));
    // Big enough for the door however it stands, so it never drops out of view or can't be clicked.
    geometry.computeBoundingSphere();
    geometry.boundingSphere!.radius += hi - lo;
    const door = { uid: el.uid, geometry, leaves };
    if (twin) twin.doors.push(door);
    else this.ways.push({ doors: [door], along, lo, hi, at, floor, side: 1, wanted: false, open: 0 });
    return true;
  }

  /** `going` is the direction they walk in, or zero. Returns the doors that moved. */
  update(delta: number, feet: { x: number; y: number; z: number }, going: { x: number; z: number }): string[] {
    const moved: string[] = [];
    for (const w of this.ways) {
      const [u, n, toward] = w.along === 0 ? [feet.x, feet.z, going.z] : [feet.z, feet.x, going.x];
      const away = n - w.at;
      const infront = Math.abs(feet.y - w.floor) < 0.5 && u > w.lo - 0.2 && u < w.hi + 0.2;
      // Walking past a door doesn't open it; walking at it does.
      if (infront && Math.abs(away) < NEAR && toward * -Math.sign(away) > 0.6) {
        if (!w.open && !w.wanted) w.side = away > 0 ? -1 : 1;
        w.wanted = true;
      } else if (Math.hypot(Math.max(w.lo - u, 0, u - w.hi), away) > FAR || Math.abs(feet.y - w.floor) > 1) w.wanted = false;
      const open = w.wanted ? Math.min(1, w.open + delta / SECONDS) : Math.max(0, w.open - delta / SECONDS);
      if (open === w.open) continue;
      this.swing(w, open);
      moved.push(...w.doors.map((d) => d.uid));
    }
    return moved;
  }

  /** Whether any door is on its way. */
  get busy(): boolean { return this.ways.some((w) => w.open !== (w.wanted ? 1 : 0)); }

  /** Everything shut. Returns whether anything was open. */
  shut(): boolean {
    let any = false;
    for (const w of this.ways) {
      w.wanted = false;
      if (w.open) { this.swing(w, 0); any = true; }
    }
    return any;
  }

  private swing(w: Doorway, open: number): void {
    w.open = open;
    const angle = WIDE_OPEN * open * open * (3 - 2 * open);
    const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
    const across = w.along === 0 ? 2 : 0;
    for (const { geometry, leaves } of w.doors) {
      const position = geometry.getAttribute('position');
      const normal = geometry.getAttribute('normal');
      for (const { vertices, rest, facing, hingeHigh, lo, hi, faces } of leaves) {
        const from = hingeHigh ? hi : lo;
        const out = hingeHigh ? -1 : 1;
        // It turns on the edge it swings towards, so it doesn't cut into its frame.
        const pivot = w.side > 0 ? faces[1] : faces[0];
        const spot = [0, 0, 0];
        vertices.forEach((v, i) => {
          const u = (rest[i * 3 + w.along]! - from) * out;
          const n = (rest[i * 3 + across]! - pivot) * w.side;
          spot[1] = rest[i * 3 + 1]!;
          spot[w.along] = from + (u * cos - n * sin) * out;
          spot[across] = pivot + (u * sin + n * cos) * w.side;
          position.setXYZ(v, spot[0]!, spot[1]!, spot[2]!);
          const nu = facing[i * 3 + w.along]! * out;
          const nn = facing[i * 3 + across]! * w.side;
          spot[1] = facing[i * 3 + 1]!;
          spot[w.along] = (nu * cos - nn * sin) * out;
          spot[across] = (nu * sin + nn * cos) * w.side;
          normal.setXYZ(v, spot[0]!, spot[1]!, spot[2]!);
        });
      }
      position.needsUpdate = normal.needsUpdate = true;
    }
  }
}
