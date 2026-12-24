// Works out how much daylight reaches every spot in and around the house, so the browser only has to look it up.
// Run after convert-models. Writes public/models/light.bin: for each point of a grid, the brightness (cube root)
// and the direction most of it comes from, one byte each.
import { availableParallelism } from 'node:os';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

const STEP = 0.2;
const MARGIN = 0.8;
const BOUNCES = 6;
const REFLECTS = 0.7;
const RAYS = 64;
const SKY = -1;
const GROUND = -2;
const WAYS = Array.from({ length: RAYS }, (_, i) => {
  const y = 1 - (2 * i + 1) / RAYS;
  const a = i * Math.PI * (3 - Math.sqrt(5));
  return new Vector3(Math.cos(a) * Math.sqrt(1 - y * y), y, Math.sin(a) * Math.sqrt(1 - y * y));
});

/** For one slice of the grid: which grid point each ray ends at, and which points are inside something solid. */
function trace({ positions, size, min, from, to }) {
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  const bvh = new MeshBVH(geo);
  const [nx, ny, nz] = size;
  const ends = new Int32Array((to - from) * nx * ny * RAYS);
  const solid = new Uint8Array((to - from) * nx * ny);
  const ray = new Ray();
  const p = new Vector3();
  let v = 0;
  for (let z = from; z < to; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, v++) {
    ray.origin.set(min[0] + x * STEP, min[1] + y * STEP, min[2] + z * STEP);
    let behind = 0;
    WAYS.forEach((way, r) => {
      ray.direction.copy(way);
      const hit = bvh.raycastFirst(ray, DoubleSide);
      if (!hit) { ends[v * RAYS + r] = way.y > 0 ? SKY : GROUND; return; }
      if (hit.face.normal.dot(way) > 0) behind++;
      // Step back from the surface, to the air in front of it.
      p.copy(ray.origin).addScaledVector(way, Math.max(hit.distance - STEP * 0.6, 0));
      const at = [0, 1, 2].map((a) => Math.min(size[a] - 1, Math.max(0, Math.round((p.getComponent(a) - min[a]) / STEP))));
      ends[v * RAYS + r] = at[0] + nx * (at[1] + ny * at[2]);
    });
    solid[v] = behind > RAYS * 0.4 ? 1 : 0;
  }
  return { ends, solid };
}

async function main() {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '../public/models');
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const chunks = [];
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (const layer of manifest.layers) {
    if (layer.context) continue;
    const file = readFileSync(join(dir, `${layer.id}.bin`));
    const buf = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
    const pos = new Float32Array(buf, 0, layer.vertexCount * 3);
    const idx = new Uint32Array(buf, layer.vertexCount * 16, layer.indexCount);
    for (const el of manifest.elements) {
      if (el.layer !== layer.id) continue;
      if (layer.id === 'structure') for (let a = 0; a < 3; a++) {
        low[a] = Math.min(low[a], el.min[a]);
        high[a] = Math.max(high[a], el.max[a]);
      }
      for (const [m, start, count] of el.groups) {
        if (manifest.materials[m].opacity < 1) continue; // light comes through glass
        for (let i = start; i < start + count; i++) {
          const k = (el.vertices[0] + idx[el.indices[0] + i]) * 3;
          chunks.push(pos[k], pos[k + 1], pos[k + 2]);
        }
      }
    }
  }
  const positions = new Float32Array(new SharedArrayBuffer(chunks.length * 4));
  positions.set(chunks);
  low[1] = Math.max(low[1], -0.4);
  const min = low.map((v) => +(v - MARGIN).toFixed(3));
  const size = high.map((v, a) => Math.ceil((v + MARGIN - min[a]) / STEP) + 1);
  const [nx, ny, nz] = size;
  const total = nx * ny * nz;

  // Half the machine, so it stays usable.
  const crew = Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2)));
  const edges = Array.from({ length: crew + 1 }, (_, i) => Math.round((i * nz) / crew));
  const parts = await Promise.all(edges.slice(0, -1).map((from, i) => new Promise((resolve, reject) => {
    new Worker(fileURLToPath(import.meta.url), { workerData: { positions, size, min, from, to: edges[i + 1] } })
      .once('message', resolve).once('error', reject);
  })));
  const ends = new Int32Array(total * RAYS);
  const solid = new Uint8Array(total);
  parts.forEach((part, i) => {
    ends.set(part.ends, edges[i] * nx * ny * RAYS);
    solid.set(part.solid, edges[i] * nx * ny);
  });

  let light = new Float32Array(total);
  const seen = (end) => (end === SKY ? 1 : end === GROUND ? 0.45 : light[end] * REFLECTS);
  const spread = (values, width) => {
    // Points inside walls take the average of the air around them, so nothing dark leaks out.
    const known = solid.map((s) => 1 - s);
    for (let pass = 0; pass < 2; pass++) {
      const now = known.slice();
      for (let i = 0; i < total; i++) {
        if (now[i]) continue;
        const x = i % nx, y = Math.floor(i / nx) % ny, z = Math.floor(i / (nx * ny));
        let n = 0;
        const sum = new Array(width).fill(0);
        for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
          const [a, b, c] = [x + dx, y + dy, z + dz];
          if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) continue;
          const j = a + nx * (b + ny * c);
          if (!now[j]) continue;
          n++;
          for (let k = 0; k < width; k++) sum[k] += values[j * width + k];
        }
        if (!n) continue;
        for (let k = 0; k < width; k++) values[i * width + k] = sum[k] / n;
        known[i] = 1;
      }
    }
  };
  for (let b = 0; b < BOUNCES; b++) {
    const next = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      if (solid[i]) continue;
      let sum = 0;
      for (let r = 0; r < RAYS; r++) sum += seen(ends[i * RAYS + r]);
      next[i] = sum / RAYS;
    }
    spread(next, 1);
    light = next;
  }
  const out = new Float32Array(total * 4);
  for (let i = 0; i < total; i++) {
    if (solid[i]) continue;
    let sum = 0;
    const way = new Vector3();
    for (let r = 0; r < RAYS; r++) {
      const l = seen(ends[i * RAYS + r]);
      sum += l;
      way.addScaledVector(WAYS[r], l);
    }
    if (sum) way.divideScalar(sum);
    out.set([way.x, way.y, way.z, Math.cbrt(sum / RAYS)], i * 4);
  }
  spread(out, 4);
  // Even out the speckle from using a limited number of rays.
  const near = [1, -1, nx, -nx, nx * ny, -nx * ny];
  for (let pass = 0; pass < 3; pass++) {
    const rough = out.slice();
    for (let i = 0; i < total; i++) {
      if (solid[i]) continue;
      const air = near.map((d) => i + d).filter((k) => k >= 0 && k < total && !solid[k]);
      for (let k = 0; k < 4; k++)
        out[i * 4 + k] = air.reduce((sum, a) => sum + rough[a * 4 + k], rough[i * 4 + k] * 2) / (air.length + 2);
    }
  }
  const bytes = new Uint8Array(total * 4);
  for (let i = 0; i < total * 4; i++) bytes[i] = Math.round(255 * Math.min(1, Math.max(0, i % 4 === 3 ? out[i] : out[i] / 2 + 0.5)));
  writeFileSync(join(dir, 'light.bin'), bytes);
  manifest.light = { size, min, step: STEP };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  console.log(`light: ${size.join(' x ')} points, ${Math.round(bytes.length / 1024)} KB`);
}

if (isMainThread) await main();
else {
  const result = trace(workerData);
  parentPort.postMessage(result, [result.ends.buffer, result.solid.buffer]);
}
