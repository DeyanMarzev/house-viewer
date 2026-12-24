// Works out which parts of a wall are inside a room, so they can be painted while the outside stays brick.
import { BufferGeometry, DoubleSide, Float32BufferAttribute, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

const OFF = 0.05; // how far in front of the wall to look around from
const COARSE = 1; // triangles are checked in pieces at most this long…
const FINE = 0.05; // …and split where indoors meets outdoors, down to this
const ROOM = 0.3; // less headroom than this is a gap, not a room
const SPACE = 0.5;

/** Evenly spread directions. */
const WAYS = Array.from({ length: 40 }, (_, i) => {
  const y = 1 - (2 * i + 1) / 40;
  const a = i * Math.PI * (3 - Math.sqrt(5));
  return new Vector3(Math.cos(a) * Math.sqrt(1 - y * y), y, Math.sin(a) * Math.sqrt(1 - y * y));
});

/** `positions`: every triangle of the house itself, three corners each, Y up. */
export function indoorFinder(positions) {
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  const bvh = new MeshBVH(geo);
  const ray = new Ray();
  const distance = (p, way) => {
    ray.origin.copy(p);
    ray.direction.copy(way);
    return bvh.raycastFirst(ray, DoubleSide)?.distance ?? Infinity;
  };
  const up = new Vector3(0, 1, 0);
  const down = new Vector3(0, -1, 0);

  /** 'in' a room, 'out' in the open, or 'hidden': inside another wall or a floor, or in a crack. */
  function place(p, normal) {
    const at = p.clone().addScaledVector(normal, OFF);
    const height = distance(at, up) + distance(at, down);
    if (height === Infinity) return 'out';
    if (height < ROOM) return 'hidden';
    // Outdoors, much of the view is open. A room is closed in by walls, windows and doors.
    let open = 0;
    let ahead = 0;
    let space = 0;
    for (const w of WAYS) {
      if (w.dot(normal) < 0.05) continue;
      const d = distance(at, w);
      if (d === Infinity && ++open > 2) return 'out';
      ahead++;
      if (d > SPACE) space++;
    }
    return space >= ahead / 8 ? 'in' : 'hidden';
  }

  /** Calls `emit(a, b, c, indoors)` with the triangle, in as few pieces as possible. */
  return function split(a, b, c, emit) {
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    if (normal.lengthSq() < 1e-12) { emit(a, b, c, false); return; }
    normal.normalize();
    const look = (p, q, r) => {
      const edges = [p.distanceTo(q), q.distanceTo(r), r.distanceTo(p)];
      const long = Math.max(...edges);
      const mid = p.clone().add(q).add(r).divideScalar(3);
      if (long <= COARSE) {
        const seen = new Set([mid, ...[p, q, r].map((k) => k.clone().lerp(mid, 0.04))].map((k) => place(k, normal)));
        // Paint may run on where nobody can see it, but not into the open.
        const mixed = seen.has('in') && seen.has('out');
        const unsure = seen.has('in') && seen.size > 1 && long > COARSE / 2;
        if (long <= FINE || (!mixed && !unsure)) {
          const here = mixed ? place(mid, normal) === 'in' : seen.has('in');
          return { all: here, parts: [[p, q, r, here]] };
        }
      }
      // Halve the longest side.
      const [s, t, u] = long === edges[0] ? [p, q, r] : long === edges[1] ? [q, r, p] : [r, p, q];
      const m = s.clone().lerp(t, 0.5);
      const one = look(s, m, u);
      const two = look(m, t, u);
      if (one.all !== null && one.all === two.all) return { all: one.all, parts: [[p, q, r, one.all]] };
      return { all: null, parts: [...one.parts, ...two.parts] };
    };
    for (const part of look(a, b, c).parts) emit(...part);
  };
}
