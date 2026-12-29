import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Room } from '../api';
import { levelAt, type HouseElement, type Layer, type Manifest, type Vec3 } from './types';

export interface RoomPart { el: HouseElement; geometry: THREE.BufferGeometry; materials: THREE.MeshStandardMaterial[]; color: string }

export interface Shine { roughness: number; metalness: number; opacity: number }

/** One object as a single shape, with one group per material. */
function flatten(node: THREE.Object3D, shift: THREE.Vector3) {
  const meshes: THREE.Mesh[] = [];
  node.traverse((o) => { if (o instanceof THREE.Mesh) meshes.push(o); });
  const geometry = new THREE.BufferGeometry();
  const materials: THREE.MeshStandardMaterial[] = [];
  const total = meshes.reduce((n, m) => n + m.geometry.getAttribute('position').count, 0);
  const pos = new Float32Array(total * 3);
  const nor = new Int8Array(total * 4);
  const col = new Uint16Array(total * 4).fill(65535);
  const uv = new Float32Array(total * 2);
  const idx: number[] = [];
  const p = new THREE.Vector3();
  let v = 0;
  for (const mesh of meshes) {
    const g = mesh.geometry as THREE.BufferGeometry;
    const [ps, ns, cs, us] = ['position', 'normal', 'color', 'uv'].map((k) => g.getAttribute(k) as THREE.BufferAttribute | undefined);
    const turn = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
    for (let i = 0; i < ps!.count; i++) {
      p.fromBufferAttribute(ps!, i).applyMatrix4(mesh.matrixWorld).add(shift).toArray(pos, (v + i) * 3);
      if (ns) p.fromBufferAttribute(ns, i).applyMatrix3(turn).normalize().multiplyScalar(127).round().toArray(nor, (v + i) * 4);
      if (cs) for (const [k, c] of [cs.getX(i), cs.getY(i), cs.getZ(i)].entries()) col[(v + i) * 4 + k] = c * 65535;
      if (us) { uv[(v + i) * 2] = us.getX(i); uv[(v + i) * 2 + 1] = us.getY(i); }
    }
    const count = g.index?.count ?? ps!.count;
    geometry.addGroup(idx.length, count, materials.length);
    for (let i = 0; i < count; i++) idx.push((g.index ? g.index.getX(i) : i) + v);
    v += ps!.count;
    // Same settings as the house, so a room doesn't look like it came from somewhere else.
    const from = mesh.material as THREE.MeshStandardMaterial;
    const material = new THREE.MeshStandardMaterial({
      color: from.color, map: from.map, vertexColors: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide,
      transparent: from.transparent, opacity: from.opacity, depthWrite: !from.transparent,
    });
    // Only the realistic style uses how shiny it really is.
    material.userData.shine = { roughness: from.roughness, metalness: from.metalness, opacity: from.opacity } satisfies Shine;
    materials.push(material);
    g.dispose();
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
  geometry.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  geometry.computeBoundingBox();
  return { geometry, materials };
}

/** Turns a file made by tools/export_room.py into objects like the house's own. */
export async function readRoom(data: ArrayBuffer, room: Room, layerId: string, house: Manifest): Promise<{ parts: RoomPart[]; layer: Layer }> {
  const { scene } = await new GLTFLoader().parseAsync(data, '');
  scene.updateMatrixWorld(true);
  // The house may have been exported again since, with its middle in a slightly different place.
  const from = (scene.userData as { room?: { origin?: Vec3 } }).room?.origin ?? house.origin;
  const shift = new THREE.Vector3(from[0] - house.origin[0], from[2] - house.origin[2], house.origin[1] - from[1]);
  const about = new Map(room.objects.map((o) => [o.uid, o]));
  const parts = scene.children.flatMap((node): RoomPart[] => {
    const extra = node.userData as { id?: string; closed?: boolean; color?: string };
    const known = about.get(extra.id ?? '');
    if (!known) return [];
    const { geometry, materials } = flatten(node, shift);
    const { min, max } = geometry.boundingBox!;
    const el: HouseElement = {
      uid: known.uid, revitId: null, layer: layerId, category: known.category, family: null, type: known.name, materials: [],
      level: levelAt(min.y, house.levels), min: min.toArray(), max: max.toArray(), closed: extra.closed === true,
      vertices: [0, geometry.getAttribute('position').count], indices: [0, geometry.index!.count],
      groups: geometry.groups.map((g) => [g.materialIndex!, g.start, g.count]),
    };
    return [{ el, geometry, materials, color: /^#[0-9a-f]{6}$/.test(extra.color ?? '') ? extra.color! : '#c9ccc6' }];
  });
  if (!parts.length) throw new Error('There is nothing in this room file');
  return {
    parts,
    layer: { id: layerId, name: room.name, context: false, hideWhenCut: false, exported: room.updated_at, vertexCount: 0, indexCount: 0 },
  };
}
