// Builds the globe's geography from Natural Earth (public domain,
// naturalearthdata.com): land and lake polygons and country border lines,
// written as compact binaries the browser reads directly.
//
// File format (little-endian):
//   uint32 ringCount, uint32 pointCount[ringCount],
//   int16 (lon, lat) pairs, lon scaled by 32767/180, lat by 32767/90.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/';
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'geo');

// Overview layers (1:50m) load first and draw the whole globe. Detail layers
// (1:10m, the most precise Natural Earth publishes) load in the background
// and take over when the view comes close.
const LAYERS = [
  { src: 'ne_50m_land.geojson', dest: 'land.bin' },
  { src: 'ne_50m_lakes.geojson', dest: 'lakes.bin', keep: (f) => (f.properties?.scalerank ?? 0) <= 3 },
  { src: 'ne_50m_admin_0_boundary_lines_land.geojson', dest: 'borders.bin' },
  { src: ['ne_10m_land.geojson', 'ne_10m_minor_islands.geojson'], dest: 'land10.bin', detail: true, closed: true },
  { src: 'ne_10m_lakes.geojson', dest: 'lakes10.bin', detail: true, closed: true },
  { src: 'ne_10m_admin_0_boundary_lines_land.geojson', dest: 'borders10.bin', detail: true },
  { src: 'ne_10m_admin_1_states_provinces_lines.geojson', dest: 'states10.bin', detail: true },
];

// About 150 m on the ground: below one screen pixel at the closest zoom.
const TOLERANCE_DEG = 0.0015;

/** Douglas-Peucker line simplification (iterative; rings can be very long). */
export function simplify(pts, tol = TOLERANCE_DEG, min = 2) {
  const n = pts.length;
  if (n <= Math.max(min, 2)) return pts;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  const tol2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let worst = -1, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - ax, py = pts[i][1] - ay;
      const t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      const ex = px - t * dx, ey = py - t * dy, d2 = ex * ex + ey * ey;
      if (d2 > worst) { worst = d2; at = i; }
    }
    if (worst > tol2) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  const out = pts.filter((_, i) => keep[i]);
  return out.length >= min ? out : pts;
}

/**
 * Detail format: uint32 ringCount, uint32 pointCount[ringCount],
 * int32 first (lon, lat) per ring, then int16 steps to each following point.
 * Units are 1/10000 degree (about 11 m). Small steps compress very well.
 */
export function encodeDelta(ringList) {
  const SCALE = 1e4, MAX = 32000;
  const kept = ringList.filter((r) => r.length >= 2).map((r) => {
    const q = [];
    for (const [lon, lat] of r) {
      const x = Math.round(lon * SCALE), y = Math.round(lat * SCALE);
      if (q.length) { // split the rare step too long for an int16
        const [px, py] = q[q.length - 1];
        const parts = Math.ceil(Math.max(Math.abs(x - px), Math.abs(y - py)) / MAX);
        for (let k = 1; k < parts; k++) q.push([Math.round(px + (x - px) * k / parts), Math.round(py + (y - py) * k / parts)]);
      }
      q.push([x, y]);
    }
    return q;
  });
  const points = kept.reduce((n, r) => n + r.length, 0);
  const buf = Buffer.alloc(4 + kept.length * 12 + (points - kept.length) * 4);
  let o = buf.writeUInt32LE(kept.length, 0);
  for (const r of kept) o = buf.writeUInt32LE(r.length, o);
  for (const r of kept) { o = buf.writeInt32LE(r[0][0], o); o = buf.writeInt32LE(r[0][1], o); }
  for (const r of kept) {
    for (let i = 1; i < r.length; i++) {
      o = buf.writeInt16LE(r[i][0] - r[i - 1][0], o);
      o = buf.writeInt16LE(r[i][1] - r[i - 1][1], o);
    }
  }
  return { buf, rings: kept.length, points };
}

function rings(geometry) {
  if (!geometry) return [];
  switch (geometry.type) {
    case 'Polygon': return geometry.coordinates;
    case 'MultiPolygon': return geometry.coordinates.flat();
    case 'LineString': return [geometry.coordinates];
    case 'MultiLineString': return geometry.coordinates;
    default: return [];
  }
}

export function encode(ringList) {
  const kept = ringList.filter((r) => r.length >= 2);
  const points = kept.reduce((n, r) => n + r.length, 0);
  const buf = Buffer.alloc(4 + kept.length * 4 + points * 4);
  let o = buf.writeUInt32LE(kept.length, 0);
  for (const r of kept) o = buf.writeUInt32LE(r.length, o);
  for (const r of kept) {
    for (const [lon, lat] of r) {
      o = buf.writeInt16LE(Math.round(Math.max(-180, Math.min(180, lon)) / 180 * 32767), o);
      o = buf.writeInt16LE(Math.round(Math.max(-90, Math.min(90, lat)) / 90 * 32767), o);
    }
  }
  return { buf, rings: kept.length, points };
}

async function download(name) {
  const res = await fetch(BASE + name, { headers: { 'User-Agent': 'globe-radio-build/0.1' }, signal: AbortSignal.timeout(300000) });
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  return (await res.json()).features;
}

async function main() {
  await fs.mkdir(out, { recursive: true });
  for (const layer of LAYERS) {
    let features = (await Promise.all([layer.src].flat().map(download))).flat();
    if (layer.keep) features = features.filter(layer.keep);
    let list = features.flatMap((f) => rings(f.geometry));
    const before = list.reduce((n, r) => n + r.length, 0);
    if (layer.detail) list = list.map((r) => simplify(r, TOLERANCE_DEG, layer.closed ? 4 : 2));
    const { buf, rings: n, points } = layer.detail ? encodeDelta(list) : encode(list);
    await fs.writeFile(path.join(out, layer.dest), buf);
    console.log(`${layer.dest}: ${n} rings, ${points} points (from ${before}), ${(buf.length / 1024).toFixed(0)} KB`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error('geo build failed:', err.message); process.exit(1); });
}
