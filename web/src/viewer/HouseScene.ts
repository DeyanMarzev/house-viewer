import CameraControls from 'camera-controls';
import * as THREE from 'three';
import { Daylight } from './daylight';
import { Doors, type Leaf } from './doors';
import { Outline } from './Outline';
import { Realistic } from './Realistic';
import { takeReflection, type Reflection } from './Reflections';
import { contains, everything, moveSide, overlaps, type Region } from './region';
import type { RoomPart, Shine } from './room';
import type { HouseElement, Manifest, Vec3 } from './types';
import type { RenderStyle } from '../renderStyle';
import type { Look } from './visibility';
import { touch, Walker, type WalkInput } from './Walker';

CameraControls.install({ THREE });

interface Item { el: HouseElement; mesh: THREE.Mesh; full: THREE.Material[]; look: Look; cut: number }
interface Cap { plane: THREE.Plane; material: number; back: THREE.Mesh; front: THREE.Mesh; fill: THREE.Mesh }
interface Handle { mesh: THREE.Mesh; axis: number; side: 'min' | 'max' }

export interface SceneEvents {
  pick(uid: string | null, add: boolean, x: number, y: number): void;
  hover(uid: string | null, x: number, y: number): void;
  box(region: Region): void;
  /** Walking ended because something else moved the camera. */
  walkEnded(): void;
  /** Pixels covered by panels lying over the model. Only zooming to something takes them into account. */
  covered(): { left: number; right: number; bottom: number };
}

const CAP_SIZE = 200;
/** Phones and tablets get by with less detail. */
const COARSE = matchMedia('(pointer: coarse)');
const SKY = '#cfe0ea';
/** General light. Indoors the eye gets used to less of it, so a walker sees everything a little brighter. */
const LIGHT = 2.5;
const LIGHT_WALKING = 3.1;
const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

function boxLines(color: string): THREE.LineSegments {
  const line = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
    new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }),
  );
  line.renderOrder = 50;
  line.visible = false;
  return line;
}

function placeBox(o: THREE.Object3D, r: Region | null): void {
  o.visible = !!r;
  if (!r) return;
  o.position.set((r.min[0] + r.max[0]) / 2, (r.min[1] + r.max[1]) / 2, (r.min[2] + r.max[2]) / 2);
  o.scale.set(r.max[0] - r.min[0], r.max[1] - r.min[1], r.max[2] - r.min[2]);
}

/** Draws the house. Knows nothing about Vue: it is told what to show, and reports clicks back. */
export class HouseScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(45, 1, 0.1, 400);
  private readonly controls: CameraControls;
  private readonly clock = new THREE.Timer();
  private readonly items = new Map<string, Item>();
  private readonly house = new THREE.Group();
  private readonly caps = new THREE.Group();
  private capList: Cap[] = [];
  /** Every visible solid of one material in one piece, by material. */
  private readonly capGeometry = new Map<number, THREE.BufferGeometry>();
  private materialColors: string[] = [];
  private readonly ghostMaterial = new THREE.MeshBasicMaterial({ color: '#7d8a83', transparent: true, opacity: 0.07, depthWrite: false });
  private readonly outline = new Outline();
  private readonly daylight = new Daylight();
  private readonly sun = new THREE.DirectionalLight('#fff1dc', 1.7);
  /** Everything that isn't glass, in one piece. It casts the shadows, and is drawn first without colour
   *  so that no time goes into shading walls behind other walls. */
  private readonly caster = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide, colorWrite: false, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: 12,
  }));
  private readonly doorCaster = new THREE.Mesh(new THREE.BufferGeometry(), this.caster.material);
  private readonly doors = new Doors();
  private readonly doorIds = new Set<string>();
  private readonly general = new THREE.HemisphereLight('#f7faff', '#e2dace', LIGHT);
  private readonly backdrop = new THREE.Color('#000000');
  private shadowsDirty = true;
  /** Only there while the realistic style is on. */
  private realistic: Realistic | null = null;
  /** What shiny things reflect, by room. */
  private readonly reflections = new Map<string, Reflection>();
  private shineDirty = false;
  private selection: string[] = [];
  private hovered: string | null = null;
  private picking = false;
  private solidDirty = true;
  private readonly sectionBox = boxLines('#c2410c');
  private readonly handles: Handle[] = [];
  private planes: THREE.Plane[] = [];
  private region: Region = everything();
  private box: Region | null = null;
  private readonly shift = new THREE.Vector2();
  private readonly shiftTo = new THREE.Vector2();
  private dirty = true;
  private capsDirty = true;
  private frame = 0;
  private readonly ray = new THREE.Raycaster();
  private down: { x: number; y: number; id: number } | null = null;
  private dragging: { handle: Handle; offset: number; id: number } | null = null;
  private walker: Walker | null = null;
  private worldDirty = true;
  private readonly walkInput: WalkInput = { x: 0, y: 0, hurry: false };
  /** Where a walker looks: around the house, and up or down. */
  private readonly gaze = { heading: 0, pitch: 0 };
  /** Typical time between frames while walking, in seconds. */
  private pace = 0;
  private looking: { id: number; x: number; y: number } | null = null;
  private readonly abort = new AbortController();
  private readonly resize: ResizeObserver;
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(private readonly canvas: HTMLCanvasElement, private readonly events: SceneEvents) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.localClippingEnabled = true;
    this.renderer.setClearColor('#000000', 0);

    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    const { shadow } = this.sun;
    this.sun.castShadow = true;
    shadow.mapSize.setScalar(COARSE.matches ? 2048 : 4096);
    shadow.bias = -0.0004;
    shadow.normalBias = 0.02;
    shadow.radius = 2.5;
    this.caster.material.clipShadows = true;
    for (const c of [this.caster, this.doorCaster]) {
      c.castShadow = true;
      c.renderOrder = -1;
      c.frustumCulled = false;
    }
    this.scene.add(this.general, this.sun, this.sun.target, this.caster, this.doorCaster, this.house, this.caps, this.sectionBox);

    for (let axis = 0; axis < 3; axis++)
      for (const side of ['min', 'max'] as const) {
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(1, 20, 14),
          new THREE.MeshBasicMaterial({ color: '#c2410c', depthTest: false, transparent: true }),
        );
        mesh.renderOrder = 60;
        mesh.visible = false;
        this.handles.push({ mesh, axis, side });
        this.scene.add(mesh);
      }

    this.controls = new CameraControls(this.camera, canvas);
    this.controls.smoothTime = 0.18;
    this.controls.draggingSmoothTime = 0.06;
    this.controls.dollyToCursor = true;
    this.controls.minDistance = 0.4;
    this.controls.maxDistance = 120;
    this.controls.maxPolarAngle = Math.PI * 0.95;

    const on = { signal: this.abort.signal };
    // Capture: a grab on a box handle must stop the camera from moving too.
    canvas.addEventListener('pointerdown', this.onDown, { ...on, capture: true });
    canvas.addEventListener('pointermove', this.onMove, on);
    canvas.addEventListener('pointerup', this.onUp, on);
    canvas.addEventListener('pointercancel', this.onCancel, on);
    canvas.addEventListener('pointerleave', () => this.events.hover(null, 0, 0), on);
    canvas.addEventListener('dblclick', (e) => {
      if (this.walker) return;
      const uid = this.pickAt(e.clientX, e.clientY);
      if (uid) this.fit([uid]);
    }, on);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), on);

    this.resize = new ResizeObserver(() => this.fitCanvas());
    this.resize.observe(canvas.parentElement!);
    this.fitCanvas();
    this.frame = requestAnimationFrame(this.tick);
  }

  // ---- Loading ------------------------------------------------------------------

  async load(manifest: Manifest, base: string, progress: (done: number, total: number) => void): Promise<void> {
    // Walls and joists often end exactly level with a floor's surface; there the floor must win.
    const make = (behind: number) => manifest.materials.map((m) => this.daylight.apply(new THREE.MeshStandardMaterial({
      color: m.color, roughness: 0.85, metalness: 0, side: THREE.DoubleSide,
      transparent: m.opacity < 1, opacity: m.opacity, depthWrite: m.opacity >= 1,
      clippingPlanes: this.planes,
      polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: behind,
    })));
    const floors = make(0);
    const others = make(4);
    this.materialColors = manifest.materials.map((m) => m.color);
    if (manifest.light) {
      const res = await fetch(`${base}/light.bin`);
      const light = res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
      const [x, y, z] = manifest.light.size;
      // Without it everything is evenly lit, which is no reason to stop.
      if (light?.length === x * y * z * 4) this.daylight.set(light, manifest.light);
    }
    let done = 0;
    progress(0, manifest.layers.length);
    await Promise.all(manifest.layers.map(async (layer) => {
      const res = await fetch(`${base}/${layer.id}.bin`);
      if (!res.ok) throw new Error(`${layer.name} could not be loaded (${res.status})`);
      const buf = await res.arrayBuffer();
      const v = layer.vertexCount;
      if (buf.byteLength !== v * 16 + layer.indexCount * 4) throw new Error(`${layer.name} is incomplete`);
      const pos = new Float32Array(buf, 0, v * 3);
      const nor = new Int8Array(buf, v * 12, v * 4);
      const idx = new Uint32Array(buf, v * 16, layer.indexCount);
      for (const el of manifest.elements) {
        if (el.layer !== layer.id) continue;
        const [vs, vc] = el.vertices;
        const [is, ic] = el.indices;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos.subarray(vs * 3, (vs + vc) * 3), 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(nor.subarray(vs * 4, (vs + vc) * 4), 4, true));
        geo.setIndex(new THREE.BufferAttribute(idx.subarray(is, is + ic), 1));
        el.groups.forEach(([, start, count], i) => geo.addGroup(start, count, i));
        const full = el.groups.map(([m]) => (el.category === 'Floors' ? floors : others)[m]!);
        const mesh = new THREE.Mesh(geo, full);
        mesh.name = el.uid;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        this.house.add(mesh);
        // A window is cut in its frame's colour, not its glass, and a wall in brick, not paint.
        const solid = el.groups.filter(([m]) => manifest.materials[m]!.opacity >= 1 && !manifest.materials[m]!.finish);
        const cut = (solid.length ? solid : el.groups).reduce((a, b) => (b[2] > a[2] ? b : a))[0];
        this.items.set(el.uid, { el, mesh, full, look: 'shown', cut });
      }
      progress(++done, manifest.layers.length);
    }));
    this.aimSun(manifest);
    this.hangDoors();
    this.buildCaps();
    this.solidDirty = this.shadowsDirty = this.dirty = true;
  }

  private hangDoors(): void {
    const items = [...this.items.values()];
    const walls = items.filter((i) => i.el.category === 'Walls').map((i) => i.mesh);
    // Without a handle to go by, the hinges are taken to be next to the nearest side wall.
    const hingeHigh = (leaf: Leaf, floor: number) => {
      const space = (way: number) => Math.min(...[-0.4, 0.4].map((off) => {
        const from = new THREE.Vector3(0, floor + 1, 0).setComponent(leaf.along, (leaf.lo + leaf.hi) / 2)
          .setComponent(2 - leaf.along, (leaf.faces[0] + leaf.faces[1]) / 2 + off);
        this.ray.set(from, AXES[leaf.along]!.clone().multiplyScalar(way));
        return this.ray.intersectObjects(walls, false)[0]?.distance ?? Infinity;
      }));
      return space(1) < space(-1);
    };
    for (const { el, mesh } of items)
      if (el.category === 'Doors' && this.doors.add(el, mesh.geometry, hingeHigh)) this.doorIds.add(el.uid);
  }

  /** The sun always shines from the same side, over an area just big enough for the house. */
  private aimSun(manifest: Manifest): void {
    const context = new Set(manifest.layers.filter((l) => l.context).map((l) => l.id));
    const box = new THREE.Box3();
    for (const el of manifest.elements)
      if (!context.has(el.layer)) box.union(new THREE.Box3(new THREE.Vector3(...el.min), new THREE.Vector3(...el.max)));
    const { center, radius } = box.getBoundingSphere(new THREE.Sphere());
    this.sun.target.position.copy(center);
    this.sun.position.copy(center).add(new THREE.Vector3(14, 24, 18).setLength(radius + 30));
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -radius;
    c.right = c.top = radius;
    c.near = 1;
    c.far = radius * 2 + 60;
    c.updateProjectionMatrix();
  }

  /** Adds a scanned room's objects. They behave like any other object from then on. */
  addRoom(parts: RoomPart[]): void {
    for (const { el, geometry, materials, color } of parts) {
      let cut = this.materialColors.indexOf(color);
      if (cut < 0) cut = this.materialColors.push(color) - 1;
      for (const m of materials) this.daylight.apply(m).clippingPlanes = this.planes;
      const mesh = new THREE.Mesh(geometry, materials);
      mesh.name = el.uid;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.house.add(mesh);
      this.items.set(el.uid, { el, mesh, full: materials, look: 'shown', cut });
    }
    this.shineDirty = true;
    this.buildCaps();
    this.solidDirty = this.worldDirty = this.shadowsDirty = this.dirty = true;
  }

  removeLayer(id: string): void {
    for (const [uid, { el, mesh, full }] of this.items) {
      if (el.layer !== id) continue;
      this.house.remove(mesh);
      mesh.geometry.dispose();
      for (const m of full) {
        (m as THREE.MeshStandardMaterial).map?.dispose();
        m.dispose();
      }
      this.items.delete(uid);
    }
    this.reflections.get(id)?.map.dispose();
    this.reflections.delete(id);
    this.buildCaps();
    this.solidDirty = this.worldDirty = this.shadowsDirty = this.dirty = true;
  }

  // ---- Style ---------------------------------------------------------------------

  setStyle(style: RenderStyle): void {
    if ((style === 'realistic') === !!this.realistic) return;
    if (this.realistic) {
      this.realistic.dispose();
      this.realistic = null;
    } else this.realistic = new Realistic(COARSE.matches ? 10 : 20);
    this.shineDirty = true;
    this.fitCanvas();
    this.dirty = true;
  }

  /** Gives scanned objects their shine and something to reflect, or takes both away again. */
  private updateShine(): void {
    this.shineDirty = false;
    const rooms = new Map<string, Item[]>();
    for (const i of this.items.values())
      if (i.el.layer.startsWith('room:')) rooms.set(i.el.layer, [...(rooms.get(i.el.layer) ?? []), i]);
    if (this.realistic)
      for (const [id, items] of rooms) if (!this.reflections.has(id)) this.reflections.set(id, this.reflect(items));
    for (const [id, items] of rooms) {
      const reflection = this.realistic ? this.reflections.get(id) : undefined;
      for (const m of new Set(items.flatMap((i) => i.full)) as Set<THREE.MeshStandardMaterial>) {
        const shine = m.userData.shine as Shine;
        m.userData.reflection = reflection;
        m.envMap = reflection?.map.texture ?? null;
        m.roughness = reflection ? shine.roughness : 0.85;
        m.metalness = reflection ? shine.metalness : 0;
        // Glass shows by what it reflects, so it no longer needs a milky colour to be seen.
        m.opacity = m.transparent && reflection ? shine.opacity * 0.4 : shine.opacity;
        m.needsUpdate = true;
      }
    }
  }

  /** The picture is of the whole house, daylight and all, however it is cut open or hidden just now. */
  private reflect(room: Item[]): Reflection {
    const box = new THREE.Box3();
    for (const { el } of room) box.union(new THREE.Box3(new THREE.Vector3(...el.min), new THREE.Vector3(...el.max)));
    const items = [...this.items.values()];
    const cut = (planes: THREE.Plane[]) => {
      for (const m of [this.caster.material, ...items.flatMap((i) => i.full)]) m.clippingPlanes = planes;
      this.renderer.shadowMap.needsUpdate = true;
    };
    const extras = [this.caps, this.sectionBox, ...this.handles.map((h) => h.mesh)];
    const shown = [...items.map((i) => i.mesh), ...extras].map((o) => [o, o.visible] as const);
    const drawn = items.map(({ mesh }) => mesh.material);
    const { background } = this.scene;
    const { intensity } = this.general;
    for (const { mesh, full } of items) { mesh.visible = true; mesh.material = full; }
    for (const o of extras) o.visible = false;
    this.scene.background = new THREE.Color(SKY);
    this.general.intensity = LIGHT_WALKING;
    cut([]);
    const reflection = takeReflection(this.renderer, this.scene, box, COARSE.matches ? 256 : 512);
    cut(this.planes);
    this.scene.background = background;
    this.general.intensity = intensity;
    for (const [o, was] of shown) o.visible = was;
    items.forEach(({ mesh }, i) => { mesh.material = drawn[i]!; });
    this.shadowsDirty = true;
    return reflection;
  }

  // ---- What is shown ------------------------------------------------------------

  setLooks(look: (el: HouseElement) => Look): void {
    for (const item of this.items.values()) {
      item.look = look(item.el);
      item.mesh.visible = item.look !== 'hidden';
      item.mesh.material = item.look === 'ghost' ? this.ghostMaterial : item.full;
      item.mesh.renderOrder = item.look === 'ghost' ? 5 : 0;
    }
    this.capsDirty = this.solidDirty = this.worldDirty = this.shadowsDirty = this.dirty = true;
    this.updateTargets();
  }

  setSelection(uids: Iterable<string>): void {
    this.selection = [...uids];
    this.updateTargets();
  }

  /** Whether objects are pointed out under the mouse. */
  setPicking(on: boolean): void {
    this.picking = on;
    if (!on) this.events.hover(null, 0, 0);
  }

  setHover(uid: string | null): void {
    this.hovered = uid;
    this.updateTargets();
  }

  private updateTargets(): void {
    const shape = (uids: string[]) => {
      const items = uids.map((uid) => this.items.get(uid)).filter((i) => i?.look === 'shown') as Item[];
      return items.length ? { all: this.merge(items), closed: this.merge(items.filter((i) => i.el.closed)) } : null;
    };
    this.outline.setTargets(
      shape(this.selection),
      this.hovered ? shape([this.hovered]) : null,
    );
    this.dirty = true;
  }

  /** `region` is everything still visible; `box` is the section box when it can be dragged. */
  setSection(region: Region, box: Region | null): void {
    this.region = region;
    this.box = box;
    const planes: THREE.Plane[] = [];
    for (let a = 0; a < 3; a++) {
      if (Number.isFinite(region.min[a])) planes.push(new THREE.Plane(AXES[a]!.clone(), -region.min[a]!));
      if (Number.isFinite(region.max[a])) planes.push(new THREE.Plane(AXES[a]!.clone().negate(), region.max[a]!));
    }
    const sameCount = planes.length === this.planes.length;
    if (sameCount && planes.every((p, i) => p.normal.equals(this.planes[i]!.normal)))
      planes.forEach((p, i) => this.planes[i]!.copy(p));
    else {
      this.planes = planes;
      for (const item of this.items.values()) for (const m of item.full) m.clippingPlanes = planes;
      this.ghostMaterial.clippingPlanes = this.caster.material.clippingPlanes = planes;
      this.outline.setPlanes(planes ?? []);
      this.buildCaps();
    }
    placeBox(this.sectionBox, box);
    this.shadowsDirty = this.dirty = true;
  }

  /** Solid faces where the cut goes through walls and floors: one stencil pass per plane and material. */
  private buildCaps(): void {
    this.caps.clear();
    for (const c of this.capList) {
      for (const m of [c.back, c.front, c.fill]) (m.material as THREE.Material).dispose();
      c.fill.geometry.dispose();
    }
    const materials = [...new Set([...this.items.values()].filter((i) => i.el.closed).map((i) => i.cut))];
    let order = 1;
    this.capList = this.planes.flatMap((plane) => materials.map((material) => {
      const stencil = (side: THREE.Side, op: THREE.StencilOp) => {
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
          side, clippingPlanes: [plane], colorWrite: false, depthWrite: false, depthTest: false,
          stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op,
        }));
        mesh.renderOrder = order;
        mesh.frustumCulled = false;
        return mesh;
      };
      const fill = new THREE.Mesh(new THREE.PlaneGeometry(CAP_SIZE, CAP_SIZE), new THREE.MeshBasicMaterial({
        color: this.materialColors[material]!, side: THREE.DoubleSide, clippingPlanes: this.planes.filter((p) => p !== plane),
        stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
        stencilFail: THREE.ZeroStencilOp, stencilZFail: THREE.ZeroStencilOp, stencilZPass: THREE.ZeroStencilOp,
      }));
      fill.renderOrder = order + 0.005;
      fill.frustumCulled = false;
      fill.onAfterRender = (r) => r.clearStencil();
      const cap = {
        plane, material, fill,
        back: stencil(THREE.BackSide, THREE.IncrementWrapStencilOp),
        front: stencil(THREE.FrontSide, THREE.DecrementWrapStencilOp),
      };
      order += 0.01;
      this.caps.add(cap.back, cap.front, cap.fill);
      return cap;
    }));
    this.capsDirty = true;
  }

  private updateCaps(): void {
    if (this.capsDirty && this.capList.length) {
      for (const g of this.capGeometry.values()) g.dispose();
      this.capGeometry.clear();
      const byMaterial = new Map<number, Item[]>();
      for (const i of this.items.values())
        if (i.look === 'shown' && i.el.closed) byMaterial.set(i.cut, [...(byMaterial.get(i.cut) ?? []), i]);
      for (const [material, solid] of byMaterial) this.capGeometry.set(material, this.merge(solid));
      for (const c of this.capList) {
        const geo = this.capGeometry.get(c.material);
        for (const m of [c.back, c.front, c.fill]) m.visible = !!geo;
        if (geo) c.back.geometry = c.front.geometry = geo;
      }
      this.capsDirty = false;
    }
    for (const { plane, fill } of this.capList) {
      plane.coplanarPoint(fill.position);
      fill.quaternion.setFromUnitVectors(AXES[2]!, plane.normal);
    }
  }

  /** What can hide something else from view: everything shown, except glass. */
  private updateSolid(): void {
    this.solidDirty = false;
    const shown = [...this.items.values()].filter((i) => i.look === 'shown');
    const all = this.opaque(shown.filter((i) => !this.doorIds.has(i.el.uid)));
    this.caster.geometry = all;
    this.outline.setSolid({ all, closed: this.merge(shown.filter((i) => i.el.closed)) });
    this.updateDoors();
  }

  /** The doors are kept apart: they are few, so they can be redone while they move. */
  private updateDoors(): void {
    this.doorCaster.geometry.dispose();
    this.doorCaster.geometry = this.opaque([...this.items.values()].filter((i) => i.look === 'shown' && this.doorIds.has(i.el.uid)));
    this.outline.setDoors(this.doorCaster.geometry);
  }

  private opaque(items: Item[]): THREE.BufferGeometry {
    const parts = items.flatMap(({ mesh, full }) =>
      mesh.geometry.groups.filter((g) => !full[g.materialIndex!]!.transparent).map((g) => ({ mesh, ...g })));
    const pos: Float32Array[] = [];
    const idx = new Uint32Array(parts.reduce((n, p) => n + p.count, 0));
    const base = new Map<THREE.Mesh, number>();
    let v = 0;
    let n = 0;
    for (const { mesh, start, count } of parts) {
      if (!base.has(mesh)) {
        const p = mesh.geometry.getAttribute('position').array as Float32Array;
        base.set(mesh, v);
        pos.push(p);
        v += p.length / 3;
      }
      const from = base.get(mesh)!;
      const ix = mesh.geometry.index!.array;
      for (let k = start; k < start + count; k++) idx[n++] = ix[k]! + from;
    }
    const all = new Float32Array(v * 3);
    let at = 0;
    for (const p of pos) { all.set(p, at); at += p.length; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(all, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    return geo;
  }

  private merge(items: Item[]): THREE.BufferGeometry {
    const pos = new Float32Array(items.reduce((n, i) => n + i.el.vertices[1], 0) * 3);
    const idx = new Uint32Array(items.reduce((n, i) => n + i.el.indices[1], 0));
    let v = 0;
    let n = 0;
    for (const { mesh } of items) {
      const p = mesh.geometry.getAttribute('position').array;
      const ix = mesh.geometry.index!.array;
      pos.set(p, v * 3);
      for (let k = 0; k < ix.length; k++) idx[n++] = ix[k]! + v;
      v += p.length / 3;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    return geo;
  }

  setColors(background: string, accent: string, box: string): void {
    this.outline.setColor(accent);
    for (const o of [this.sectionBox, ...this.handles.map((h) => h.mesh)]) (o.material as THREE.MeshBasicMaterial).color.set(box);
    this.backdrop.set(background);
    if (!this.walker) this.scene.background = this.backdrop;
    this.dirty = true;
  }

  // ---- Walking ------------------------------------------------------------------

  /** What a walker can stand on or bump into: only what is shown. */
  private updateWorld(walker: Walker): void {
    this.worldDirty = false;
    const kind = (k: 'solid' | 'obstacle') => {
      const items = [...this.items.values()].filter((i) => i.look === 'shown' && touch(i.el) === k);
      return items.length ? this.merge(items) : null;
    };
    walker.setWorld(kind('solid'), kind('obstacle'));
  }

  /** The spot in the model under a point on the screen. */
  spotAt(x: number, y: number): THREE.Vector3 | null {
    return this.hitAt(x, y)?.point ?? null;
  }

  /** Puts someone down there. False if there is no floor to stand on. */
  startWalk(spot: THREE.Vector3): boolean {
    const walker = new Walker();
    this.updateWorld(walker);
    if (!walker.place(spot)) return false;
    // Face the way the camera was looking.
    const ahead = this.camera.getWorldDirection(new THREE.Vector3());
    this.gaze.heading = Math.atan2(-ahead.x, -ahead.z);
    this.gaze.pitch = 0;
    this.walker = walker;
    this.controls.enabled = false;
    this.shift.set(0, 0);
    this.shiftTo.set(0, 0);
    this.general.intensity = LIGHT_WALKING;
    this.scene.background = new THREE.Color(SKY);
    this.camera.fov = 70;
    this.camera.near = 0.04;
    this.camera.rotation.order = 'YXZ';
    this.applyShift();
    this.camera.updateProjectionMatrix();
    this.dirty = true;
    return true;
  }

  /** How high the walker stands. */
  get standing(): number | null { return this.walker?.feet.y ?? null; }

  /** Back to the normal view. Returns how high they were standing. */
  stopWalk(): number | null {
    const walker = this.walker;
    if (!walker) return null;
    this.walker = null;
    this.looking = null;
    if (this.doors.shut()) this.doorsMoved([...this.doorIds]);
    Object.assign(this.walkInput, { x: 0, y: 0, hurry: false });
    this.general.intensity = LIGHT;
    this.scene.background = this.backdrop;
    this.camera.fov = 45;
    this.camera.near = 0.1;
    this.camera.updateProjectionMatrix();
    this.controls.enabled = true;
    this.pace = 0;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.fitCanvas();
    const { x, y, z } = walker.feet;
    void this.controls.setLookAt(x + 4, y + 8, z + 6, x, y, z, false);
    this.dirty = true;
    return y;
  }

  /** A slightly softer picture beats a jerky one, so slow devices draw fewer pixels while walking. */
  private keepPace(delta: number): void {
    this.pace += (delta - this.pace) * 0.05;
    const now = this.renderer.getPixelRatio();
    if (this.pace < 0.03 || now <= 1) return;
    this.renderer.setPixelRatio(Math.max(1, now - 0.25));
    this.pace = 0;
    this.fitCanvas();
  }

  private moveDoors(delta: number, { feet }: Walker): void {
    const { x, y } = this.walkInput;
    const size = Math.hypot(x, y) || 1;
    const [sin, cos] = [Math.sin(this.gaze.heading), Math.cos(this.gaze.heading)];
    const moved = this.doors.update(delta, feet, { x: (x * cos - y * sin) / size, z: (-x * sin - y * cos) / size });
    if (moved.length) this.doorsMoved(moved);
  }

  private doorsMoved(uids: string[]): void {
    this.updateDoors();
    if (uids.some((uid) => uid === this.hovered || this.selection.includes(uid))) this.updateTargets();
    // Redrawing every shadow is the slow part, so they follow once the door stands still.
    if (!this.doors.busy) this.shadowsDirty = true;
    this.dirty = true;
  }

  /** From the keys or the thumb control. */
  steer(input: Partial<WalkInput>): void {
    Object.assign(this.walkInput, input);
  }

  private endWalk(): void {
    if (!this.walker) return;
    this.stopWalk();
    this.events.walkEnded();
  }

  // ---- Camera -------------------------------------------------------------------

  fitRegion(r: Region, animate = true): void {
    this.endWalk();
    const sphere = new THREE.Box3(new THREE.Vector3(...r.min), new THREE.Vector3(...r.max)).getBoundingSphere(new THREE.Sphere());
    sphere.radius = Math.max(sphere.radius * 1.12, 0.5);
    // Centre it in the part of the view no panel covers.
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const { left, right, bottom } = this.events.covered();
    sphere.radius *= Math.min(w, h) / Math.max(Math.min(w - left - right, h - bottom), 100);
    this.shiftTo.set((right - left) / 2, bottom / 2);
    const smooth = animate && !this.calm.matches;
    if (!smooth) this.shift.copy(this.shiftTo);
    this.applyShift();
    void this.controls.fitToSphere(sphere, smooth);
    this.dirty = true;
  }

  fit(uids: string[]): void {
    const box = new THREE.Box3();
    for (const uid of uids) {
      const el = this.items.get(uid)?.el;
      if (el) box.union(new THREE.Box3(new THREE.Vector3(...el.min), new THREE.Vector3(...el.max)));
    }
    if (!box.isEmpty()) this.fitRegion({ min: box.min.toArray(), max: box.max.toArray() });
  }

  turnTo(azimuth: number, polar: number, animate = true): void {
    this.endWalk();
    void this.controls.normalizeRotations().rotateTo(azimuth, polar, animate && !this.calm.matches);
    this.dirty = true;
  }

  // ---- Pointer ------------------------------------------------------------------

  private aim(x: number, y: number): void {
    const r = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), this.camera);
  }

  /** The object actually seen at a point: hidden, ghosted and cut-away parts are ignored. */
  pickAt(x: number, y: number): string | null {
    return this.hitAt(x, y)?.object.name ?? null;
  }

  private hitAt(x: number, y: number): THREE.Intersection | null {
    this.aim(x, y);
    const meshes = [...this.items.values()]
      .filter((i) => i.look === 'shown' && overlaps(this.region, i.el.min, i.el.max))
      .map((i) => i.mesh);
    return this.ray.intersectObjects(meshes, false).find((h) => contains(this.region, h.point.toArray() as Vec3)) ?? null;
  }

  private handleAt(x: number, y: number, touch: boolean): Handle | null {
    if (!this.box) return null;
    const r = this.canvas.getBoundingClientRect();
    let best: Handle | null = null;
    let near = touch ? 26 : 14;
    for (const h of this.handles) {
      const p = h.mesh.position.clone().project(this.camera);
      if (p.z > 1) continue;
      const d = Math.hypot(r.left + ((p.x + 1) / 2) * r.width - x, r.top + ((1 - p.y) / 2) * r.height - y);
      if (d < near) { near = d; best = h; }
    }
    return best;
  }

  /** Where along the handle's axis the pointer is closest. */
  private along(handle: Handle, x: number, y: number): number {
    this.aim(x, y);
    const axis = AXES[handle.axis]!;
    const o = this.ray.ray.origin;
    const d = this.ray.ray.direction;
    const w = handle.mesh.position.clone().sub(o);
    const b = axis.dot(d);
    const denom = 1 - b * b;
    if (denom < 1e-3) return handle.mesh.position.getComponent(handle.axis);
    return handle.mesh.position.getComponent(handle.axis) + (b * d.dot(w) - axis.dot(w)) / denom;
  }

  private onDown = (e: PointerEvent): void => {
    const handle = e.button === 0 ? this.handleAt(e.clientX, e.clientY, e.pointerType === 'touch') : null;
    if (handle && this.box) {
      this.dragging = { handle, id: e.pointerId, offset: this.box[handle.side][handle.axis]! - this.along(handle, e.clientX, e.clientY) };
      this.controls.enabled = false;
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (this.walker && !this.looking && e.button === 0) {
      this.looking = { id: e.pointerId, x: e.clientX, y: e.clientY };
      this.canvas.setPointerCapture(e.pointerId);
    }
    // A second finger means pinch or pan, not a tap.
    this.down = this.down || e.button !== 0 ? null : { x: e.clientX, y: e.clientY, id: e.pointerId };
  };

  private onMove = (e: PointerEvent): void => {
    if (this.dragging?.id === e.pointerId && this.box) {
      const { handle, offset } = this.dragging;
      this.events.box(moveSide(this.box, handle.axis, handle.side, this.along(handle, e.clientX, e.clientY) + offset));
      return;
    }
    if (this.looking?.id === e.pointerId) {
      const turn = (e.pointerType === 'touch' ? 3.2 : 2.4) / this.canvas.clientHeight;
      this.gaze.heading += (e.clientX - this.looking.x) * turn;
      this.gaze.pitch = THREE.MathUtils.clamp(this.gaze.pitch + (e.clientY - this.looking.y) * turn, -1.4, 1.4);
      this.looking.x = e.clientX;
      this.looking.y = e.clientY;
      this.dirty = true;
    }
    if (e.pointerType !== 'mouse' || e.buttons) { this.events.hover(null, 0, 0); return; }
    const handle = this.handleAt(e.clientX, e.clientY, false);
    this.canvas.style.cursor = handle ? 'grab' : '';
    if (this.picking) this.events.hover(handle ? null : this.pickAt(e.clientX, e.clientY), e.clientX, e.clientY);
  };

  private onUp = (e: PointerEvent): void => {
    if (this.dragging) { this.onCancel(); return; }
    if (this.looking?.id === e.pointerId) this.looking = null;
    const d = this.down;
    this.down = null;
    if (!d || d.id !== e.pointerId || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return;
    this.events.pick(this.pickAt(e.clientX, e.clientY), (e.ctrlKey || e.metaKey || e.shiftKey) && !this.walker, e.clientX, e.clientY);
  };

  private onCancel = (): void => {
    this.dragging = null;
    this.down = null;
    this.looking = null;
    this.controls.enabled = !this.walker;
  };

  // ---- Drawing ------------------------------------------------------------------

  private fitCanvas(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas.parentElement!;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.outline.setSize(w, h, this.renderer.getPixelRatio());
    this.realistic?.setSize(w, h, this.renderer.getPixelRatio());
    this.camera.aspect = w / h;
    this.applyShift();
    this.dirty = true;
  }

  /** Slides the picture sideways or up without changing what the camera turns around. */
  private applyShift(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas.parentElement!;
    if (this.shift.lengthSq() > 0.01) this.camera.setViewOffset(w, h, this.shift.x, this.shift.y, w, h);
    else this.camera.clearViewOffset();
  }

  /** Only draws when something changed, so a phone left open doesn't run warm. */
  private tick = (time: number): void => {
    this.frame = requestAnimationFrame(this.tick);
    this.clock.update(time);
    const delta = Math.min(this.clock.getDelta(), 0.1);
    let moved = false;
    if (this.walker) {
      if (this.worldDirty) this.updateWorld(this.walker);
      moved = this.walker.update(delta, this.walkInput, this.gaze.heading);
      if (moved || this.dirty) {
        this.camera.position.copy(this.walker.eyes);
        this.camera.rotation.set(this.gaze.pitch, this.gaze.heading, 0);
      }
      if (moved) this.keepPace(delta);
      this.moveDoors(delta, this.walker);
    } else moved = this.controls.update(delta);
    if (!this.shift.equals(this.shiftTo)) {
      this.shift.lerp(this.shiftTo, 1 - Math.exp(-delta / 0.12));
      if (this.shift.distanceTo(this.shiftTo) < 0.5) this.shift.copy(this.shiftTo);
      this.applyShift();
      this.dirty = true;
    }
    if (!moved && !this.dirty) return;
    this.dirty = false;
    this.updateCaps();
    for (const h of this.handles) {
      h.mesh.visible = !!this.box;
      if (!this.box) continue;
      for (let a = 0; a < 3; a++)
        h.mesh.position.setComponent(a, a === h.axis ? this.box[h.side][a]! : (this.box.min[a]! + this.box.max[a]!) / 2);
      h.mesh.scale.setScalar(this.camera.position.distanceTo(h.mesh.position) * 0.009);
    }
    if (this.solidDirty) this.updateSolid();
    if (this.shineDirty) this.updateShine();
    if (this.shadowsDirty) this.renderer.shadowMap.needsUpdate = true;
    this.shadowsDirty = false;
    if (this.realistic) this.realistic.render(this.renderer, this.scene, this.camera);
    else this.renderer.render(this.scene, this.camera);
    if (this.outline.active) this.outline.render(this.renderer, this.camera);
  };

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.abort.abort();
    this.resize.disconnect();
    this.controls.dispose();
    for (const i of this.items.values()) i.mesh.geometry.dispose();
    for (const g of this.capGeometry.values()) g.dispose();
    this.outline.dispose();
    this.doorCaster.geometry.dispose();
    this.daylight.dispose();
    this.realistic?.dispose();
    for (const r of this.reflections.values()) r.map.dispose();
    this.sun.dispose();
    this.renderer.dispose();
  }
}
