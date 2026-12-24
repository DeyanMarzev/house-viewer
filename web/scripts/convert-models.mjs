// Turns the Revit JSON exports into small files the browser can load:
//   public/models/manifest.json  layers, levels, materials and every object's data
//   public/models/<layer>.bin    positions (f32), normals (i8 x4), indices (u32)
// Objects are keyed by Revit UniqueId, which survives a re-export.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BufferGeometry, Float32BufferAttribute, Vector3 } from 'three';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { indoorFinder } from './indoors.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const out = join(root, 'web/public/models');
const cfg = JSON.parse(readFileSync(join(root, 'models/model.config.json'), 'utf8'));
mkdirSync(out, { recursive: true });

/** The repository is public, and Revit puts the project's name (an address, a user) in every export. */
function withoutPersonalDetails(path) {
  const text = readFileSync(path, 'utf8');
  const clean = text.replace(/("DocumentTitle"\s*:\s*)"(?:[^"\\]|\\.)*"/g, '$1"House"').replaceAll('"AKT_', '"');
  if (clean !== text) writeFileSync(path, clean);
  return JSON.parse(clean);
}

const sources = cfg.layers.map((l) => ({ ...l, data: withoutPersonalDetails(join(root, 'models/revit-json', l.file)) }));

// One shared origin, so separately exported layers always line up.
let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
for (const e of sources.find((s) => s.id === 'structure').data.Elements) {
  const v = e.Geometry.Vertices;
  for (let i = 0; i < v.length; i += 3) {
    x0 = Math.min(x0, v[i]); x1 = Math.max(x1, v[i]);
    y0 = Math.min(y0, v[i + 1]); y1 = Math.max(y1, v[i + 1]);
  }
}
const origin = [(x0 + x1) / 2, (y0 + y1) / 2, 0];

const materials = [];
const materialIndex = new Map();
function material(name, layer, revit) {
  const key = name || `layer:${layer.id}`;
  if (!materialIndex.has(key)) {
    const m = revit.find((r) => r.Name === name);
    const hex = m && '#' + [m.Color.Red, m.Color.Green, m.Color.Blue].map((c) => c.toString(16).padStart(2, '0')).join('');
    materialIndex.set(key, materials.length);
    materials.push({
      name: name || null,
      color: cfg.colors[name] ?? (name ? hex : layer.color) ?? '#c9ccc6',
      opacity: m?.Transparency ? Math.max(0.3, 1 - m.Transparency / 100) : 1,
    });
  }
  return materialIndex.get(key);
}

/** Every edge must be used equally in both directions; only then can a cut be filled solid. */
function isClosed(v, ix) {
  const key = (i) => `${Math.round(v[i * 3] * 1e4)},${Math.round(v[i * 3 + 1] * 1e4)},${Math.round(v[i * 3 + 2] * 1e4)}`;
  const edges = new Map();
  for (let t = 0; t < ix.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = key(ix[t + k]);
      const b = key(ix[t + ((k + 1) % 3)]);
      if (a === b) continue;
      const id = a < b ? `${a}|${b}` : `${b}|${a}`;
      edges.set(id, (edges.get(id) ?? 0) + (a < b ? 1 : -1));
    }
  return [...edges.values()].every((n) => n === 0);
}

// Revit's export has no level per object, so it is worked out from the object's underside.
const levels = [...cfg.levels].sort((a, b) => a.elevation - b.elevation);
const levelOf = (bottom) => (levels.findLast((l) => bottom >= l.elevation - 0.4) ?? levels[0]).id;

// Revit's walls are bare brick or studs. Inside the rooms they are painted; a cut through them isn't.
const corner = (g, i) => new Vector3(g.Vertices[i * 3] - origin[0], g.Vertices[i * 3 + 2], -(g.Vertices[i * 3 + 1] - origin[1]));
const splitIndoors = indoorFinder(sources.filter((l) => !l.context).flatMap((l) => l.data.Elements).flatMap(({ Geometry: g }) =>
  (g?.Indices ?? []).flatMap((i) => corner(g, i).toArray())));
const paint = materials.push({ name: 'Paint', color: cfg.paint.color, opacity: 1, finish: true }) - 1;
const painted = (e) => cfg.paint.types.includes(e.Category) || cfg.paint.types.includes(e.TypeName);

const round = (n) => Math.round(n * 1000) / 1000;
const elements = [];
const seen = new Set();
const layers = [];

for (const layer of sources) {
  const pos = [];
  const nor = [];
  const idx = [];
  let vertexBase = 0;
  for (const e of layer.data.Elements) {
    const g = e.Geometry;
    if (!g?.Indices?.length) { console.warn(`skipped ${e.Id}: no geometry`); continue; }
    if (seen.has(e.UniqueId)) throw new Error(`${e.UniqueId} is in more than one layer`);
    seen.add(e.UniqueId);

    // Triangles sorted by material; Revit Z-up becomes three.js Y-up.
    const byMat = new Map();
    for (let t = 0; t < g.Indices.length / 3; t++) {
      const m = material(g.TriangleMaterialNames[t], layer, layer.data.Materials);
      const corners = [0, 1, 2].map((k) => corner(g, g.Indices[t * 3 + k]));
      const add = (a, b, c, inside) => {
        const use = inside ? paint : m;
        if (!byMat.has(use)) byMat.set(use, []);
        byMat.get(use).push(a, b, c);
      };
      if (painted(e)) splitIndoors(...corners, add);
      else add(...corners, false);
    }
    const flat = [];
    const counts = [];
    for (const [m, corners] of byMat) {
      counts.push([m, corners.length]);
      for (const p of corners) flat.push(p.x, p.y, p.z);
    }
    let geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(flat, 3));
    geo = mergeVertices(toCreasedNormals(geo, Math.PI / 5), 1e-4);
    geo.computeBoundingBox();
    const { min, max } = geo.boundingBox;

    const start = idx.length;
    const p = geo.getAttribute('position');
    const n = geo.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(Math.round(n.getX(i) * 127), Math.round(n.getY(i) * 127), Math.round(n.getZ(i) * 127), 0);
    }
    idx.push(...geo.index.array);
    let at = 0;
    elements.push({
      uid: e.UniqueId,
      revitId: e.Id,
      layer: layer.id,
      category: e.Category,
      family: e.FamilyName || null,
      type: e.TypeName || null,
      materials: e.Materials,
      level: layer.context ? null : levelOf(min.y),
      min: min.toArray().map(round),
      max: max.toArray().map(round),
      closed: isClosed(g.Vertices, g.Indices),
      vertices: [vertexBase, p.count],
      indices: [start, geo.index.count],
      groups: counts.map(([m, c]) => { const s = at; at += c; return [m, s, c]; }),
    });
    vertexBase += p.count;
  }
  const bin = Buffer.concat([
    Buffer.from(new Float32Array(pos).buffer),
    Buffer.from(new Int8Array(nor).buffer),
    Buffer.from(new Uint32Array(idx).buffer),
  ]);
  writeFileSync(join(out, `${layer.id}.bin`), bin);
  layers.push({
    id: layer.id, name: layer.name, context: !!layer.context, hideWhenCut: !!layer.hideWhenCut, exported: layer.data.ExportedAtUtc,
    vertexCount: vertexBase, indexCount: idx.length,
  });
  console.log(`${layer.id}: ${layer.data.Elements.length} objects, ${idx.length / 3} triangles, ${(bin.length / 1024).toFixed(0)} KB`);
}
writeFileSync(join(out, 'manifest.json'), JSON.stringify({ version: 1, origin, levels, layers, materials, elements }));
console.log(`${elements.length} objects, ${materials.length} materials`);
