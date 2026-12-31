import * as THREE from 'three';
import { ExtendedTriangle, MeshBVH } from 'three-mesh-bvh';
import type { HouseElement } from './types';

export const EYES = 1.6;
const RADIUS = 0.2;
/** As low as they can duck, for the stairs and under the roof. */
const DUCKED = 1.25;
/** The highest step taken without jumping. A bit much for real legs, but the model's stairs have gaps this big. */
const STEP = 0.47;
const SPEED = 1.5;
const HURRY = 3;
const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);

export interface WalkInput { /** Right, -1 to 1. */ x: number; /** Forward, -1 to 1. */ y: number; hurry: boolean }

/** `solid` can be stood on and stepped onto; `obstacle` only stops you; the rest is walked straight through. */
export function touch(e: Pick<HouseElement, 'layer' | 'category' | 'type'>): 'solid' | 'obstacle' | null {
  if (e.layer.startsWith('room:') && e.category === 'Ground') return 'solid';
  if (e.layer.startsWith('room:'))
    return ['Furniture', 'Heating', 'Joinery', 'Fences and walls'].includes(e.category) && !/door/i.test(e.type ?? '') ? 'obstacle' : null;
  if (e.category === 'Doors' || e.layer === 'sensors') return null;
  return e.layer === 'plumbing' ? 'obstacle' : 'solid';
}

/** A person in the house: what stops them, what they stand on, and where that leaves their eyes. */
export class Walker {
  readonly feet = new THREE.Vector3();
  private eye = 0;
  private fall = 0;
  private readonly safe = new THREE.Vector3();
  private readonly line = new THREE.Line3();
  private readonly around = new THREE.Box3();
  private readonly onTriangle = new THREE.Vector3();
  private readonly onLine = new THREE.Vector3();
  private readonly ray = new THREE.Ray();
  private solid: MeshBVH | null = null;
  private obstacle: MeshBVH | null = null;

  /** Takes over both shapes and reorders them. */
  setWorld(solid: THREE.BufferGeometry | null, obstacle: THREE.BufferGeometry | null): void {
    const tree = (g: THREE.BufferGeometry | null) => (g?.index?.count ? new MeshBVH(g) : null);
    this.solid = tree(solid);
    this.obstacle = tree(obstacle);
  }

  /** The floor at or below a height, if there is one. */
  floorBelow(x: number, y: number, z: number): number | null {
    this.ray.origin.set(x, y, z);
    this.ray.direction.copy(DOWN);
    return this.solid?.raycastFirst(this.ray, THREE.DoubleSide)?.point.y ?? null;
  }

  /** Puts them down where someone pointed. False if there is nothing to stand on. */
  place(p: THREE.Vector3): boolean {
    const y = this.floorBelow(p.x, p.y + 0.1, p.z);
    if (y === null) return false;
    this.feet.set(p.x, y, p.z);
    for (let i = 0; i < 8; i++) this.keepOut();
    this.feet.y = this.floorBelow(this.feet.x, y + STEP, this.feet.z) ?? y;
    this.safe.copy(this.feet);
    this.eye = this.eyeHeight();
    this.fall = 0;
    return true;
  }

  get eyes(): THREE.Vector3 { return new THREE.Vector3(this.feet.x, this.eye, this.feet.z); }

  /** `heading` is where they look, as an angle around the house. True if anything moved. */
  update(delta: number, input: WalkInput, heading: number): boolean {
    const before = this.feet.clone();
    const eye = this.eye;
    const size = Math.hypot(input.x, input.y);
    if (size > 0.05) {
      const speed = (input.hurry ? HURRY : SPEED) / Math.max(1, size);
      const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
      const dx = (input.x * cos - input.y * sin) * speed * delta;
      const dz = (-input.x * sin - input.y * cos) * speed * delta;
      // Small steps, so nobody ends up on the far side of a thin wall.
      const steps = Math.ceil(Math.hypot(dx, dz) / 0.05);
      for (let i = 0; i < steps; i++) {
        this.feet.x += dx / steps;
        this.feet.z += dz / steps;
        this.keepOut();
        this.stand();
      }
    }
    const ground = this.stand();
    if (!ground) {
      this.fall += 9.8 * delta;
      const floor = this.floorBelow(this.feet.x, this.feet.y + 0.05, this.feet.z);
      this.feet.y = Math.max(this.feet.y - this.fall * delta, floor ?? -Infinity);
      // Off the edge of the world: back to the last place with a floor.
      if (floor === null) { this.feet.copy(this.safe); this.fall = 0; }
    } else {
      this.fall = 0;
      this.safe.copy(this.feet);
    }
    // Eyes glide over the steps the feet jump up.
    const want = this.eyeHeight();
    this.eye += (want - this.eye) * (1 - Math.exp(-delta * 10));
    if (Math.abs(want - this.eye) < 0.001) this.eye = want;
    return !before.equals(this.feet) || eye !== this.eye;
  }

  /** Standing, or ducked under whatever is above. */
  private eyeHeight(): number {
    this.ray.origin.set(this.feet.x, this.feet.y + 1, this.feet.z);
    this.ray.direction.copy(UP);
    const above = this.solid?.raycastFirst(this.ray, THREE.DoubleSide)?.distance ?? Infinity;
    return this.feet.y + Math.min(EYES, 1 + above - 0.12);
  }

  private stand(): boolean {
    const y = this.floorBelow(this.feet.x, this.feet.y + STEP, this.feet.z);
    if (y === null || y < this.feet.y - STEP) return false;
    this.feet.y = y;
    return true;
  }

  /** Slides them sideways out of anything they are touching. */
  private keepOut(): void {
    this.push(this.solid, STEP);
    this.push(this.obstacle, 0.1);
  }

  private push(tree: MeshBVH | null, from: number): void {
    if (!tree) return;
    const { line, around, onTriangle, onLine, feet } = this;
    line.start.set(feet.x, feet.y + from + RADIUS, feet.z);
    line.end.set(feet.x, feet.y + DUCKED - RADIUS, feet.z);
    const measure = () => { around.setFromPoints([line.start, line.end]).expandByScalar(RADIUS); };
    measure();
    tree.shapecast({
      intersectsBounds: (b) => b.intersectsBox(around),
      intersectsTriangle: (t: ExtendedTriangle) => {
        const d = t.closestPointToSegment(line, onTriangle, onLine);
        if (d >= RADIUS) return false;
        const out = onLine.sub(onTriangle);
        const flat = Math.hypot(out.x, out.z);
        // Straight above or below: nothing to slide away from.
        if (flat < 1e-4 || flat < Math.abs(out.y) * 0.2) return false;
        const need = Math.sqrt(RADIUS ** 2 - out.y ** 2) - flat;
        for (const p of [line.start, line.end]) {
          p.x += (out.x / flat) * need;
          p.z += (out.z / flat) * need;
        }
        measure();
        return false;
      },
    });
    feet.x = line.start.x;
    feet.z = line.start.z;
  }
}
