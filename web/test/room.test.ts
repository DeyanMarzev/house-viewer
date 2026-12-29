import { describe, expect, it } from 'vitest';
import type { Room } from '../src/api';
import { readRoom } from '../src/viewer/room';
import type { Manifest } from '../src/viewer/types';

const house: Manifest = {
  version: 1, origin: [10, 20, 0], layers: [], materials: [], elements: [],
  levels: [{ id: 'ground', name: 'Ground', elevation: 0.07, to: 2.6 }, { id: 'first', name: 'First', elevation: 2.88, to: 5.4 }],
};
const room: Room = {
  id: 'r', name: 'Bedroom', file: 'f', size: 1, updated_at: '2027-01-01T00:00:00+00:00', updated_by: 'a',
  objects: [{ uid: 'bed', name: 'Bed, large', category: 'Furniture' }],
};

/** A triangle drawn with two materials, the way tools/export_room.py writes it. */
function glb(origin: number[]): ArrayBuffer {
  const bin = new Uint8Array(36 + 12 + 24 + 12);
  bin.set(new Uint8Array(new Float32Array([1, 3, 1, 2, 3, 1, 1, 4, 1]).buffer), 0);
  bin.set(new Uint8Array(new Int8Array([0, 0, 127, 0, 0, 0, 127, 0, 0, 0, 127, 0]).buffer), 36);
  bin.set(new Uint8Array(new Uint16Array([65535, 0, 0, 65535, 65535, 0, 0, 65535, 65535, 0, 0, 65535]).buffer), 48);
  bin.set(new Uint8Array(new Uint32Array([0, 1, 2]).buffer), 72);
  const primitive = (material: number) => ({ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material });
  const json = new TextEncoder().encode(JSON.stringify({
    asset: { version: '2.0' }, extensionsUsed: ['KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'],
    scene: 0, scenes: [{ nodes: [0, 1], extras: { room: { id: 'r', name: 'Bedroom', origin } } }],
    nodes: [
      { name: 'Bed, large', mesh: 0, extras: { id: 'bed', closed: false, color: '#ff0000' } },
      { name: 'Unknown', mesh: 0, extras: { id: 'other' } },
    ],
    meshes: [{ primitives: [primitive(0), primitive(1)] }],
    materials: [{ pbrMetallicRoughness: { metallicFactor: 1, roughnessFactor: 0.1 } }, { alphaMode: 'BLEND', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 0.4], metallicFactor: 0, roughnessFactor: 0.5 } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [1, 3, 1], max: [2, 4, 1] },
      { bufferView: 1, componentType: 5120, normalized: true, count: 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, normalized: true, count: 3, type: 'VEC4' },
      { bufferView: 3, componentType: 5125, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 12, byteStride: 4 },
      { buffer: 0, byteOffset: 48, byteLength: 24 }, { buffer: 0, byteOffset: 72, byteLength: 12 },
    ],
    buffers: [{ byteLength: bin.length }],
  }).replace(/$/, '   ')).slice();
  const head = json.slice(0, json.length - (json.length % 4));
  const out = new Uint8Array(28 + head.length + bin.length);
  const d = new DataView(out.buffer);
  [0x46546c67, 2, out.length, head.length, 0x4e4f534a].forEach((n, i) => d.setUint32(i * 4, n, true));
  out.set(head, 20);
  d.setUint32(20 + head.length, bin.length, true);
  d.setUint32(24 + head.length, 0x004e4942, true);
  out.set(bin, 28 + head.length);
  return out.buffer;
}

describe('scanned rooms', () => {
  it('become ordinary objects, with their full names and floor', async () => {
    const { parts, layer } = await readRoom(glb([10, 20, 0]), room, 'room:r', house);
    expect(layer).toMatchObject({ id: 'room:r', name: 'Bedroom', hideWhenCut: false });
    expect(parts.map((p) => p.el)).toEqual([expect.objectContaining({
      uid: 'bed', type: 'Bed, large', category: 'Furniture', level: 'first', revitId: null, closed: false,
      min: [1, 3, 1], max: [2, 4, 1], vertices: [0, 6], indices: [0, 6], groups: [[0, 0, 3], [1, 3, 3]],
    })]);
    const [part] = parts;
    expect(part!.color).toBe('#ff0000');
    expect(part!.materials.map((m) => [m.transparent, m.opacity])).toEqual([[false, 1], [true, 0.4]]);
    expect([...part!.geometry.getAttribute('normal').array.slice(0, 4)]).toEqual([0, 0, 127, 0]);
    expect([...part!.geometry.getAttribute('color').array.slice(0, 4)]).toEqual([65535, 0, 0, 65535]);
  });
  it('look like the house, but remember how shiny they really are', async () => {
    const { parts } = await readRoom(glb([10, 20, 0]), room, 'room:r', house);
    const { materials } = parts[0]!;
    expect(materials.map((m) => [m.roughness, m.metalness])).toEqual([[0.85, 0], [0.85, 0]]);
    expect(materials.map((m) => m.userData.shine)).toEqual([
      { roughness: 0.1, metalness: 1, opacity: 1 }, { roughness: 0.5, metalness: 0, opacity: 0.4 },
    ]);
  });
  it('stay in place when the house’s middle has moved', async () => {
    const { parts } = await readRoom(glb([11, 22, 0]), room, 'room:r', house);
    expect(parts[0]!.el.min).toEqual([2, 3, -1]);
  });
  it('refuse a file with none of the listed objects', async () => {
    await expect(readRoom(glb([10, 20, 0]), { ...room, objects: [] }, 'room:r', house)).rejects.toThrow('nothing');
  });
});
