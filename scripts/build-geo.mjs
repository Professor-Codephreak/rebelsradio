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

const LAYERS = [
  { src: 'ne_50m_land.geojson', dest: 'land.bin' },
  { src: 'ne_50m_lakes.geojson', dest: 'lakes.bin', keep: (f) => (f.properties?.scalerank ?? 0) <= 3 },
  { src: 'ne_50m_admin_0_boundary_lines_land.geojson', dest: 'borders.bin' },
];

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

async function main() {
  await fs.mkdir(out, { recursive: true });
  for (const layer of LAYERS) {
    const res = await fetch(BASE + layer.src, { headers: { 'User-Agent': 'globe-radio-build/0.1' }, signal: AbortSignal.timeout(120000) });
    if (!res.ok) throw new Error(`${layer.src}: ${res.status}`);
    const geo = await res.json();
    const features = layer.keep ? geo.features.filter(layer.keep) : geo.features;
    const { buf, rings: n, points } = encode(features.flatMap((f) => rings(f.geometry)));
    await fs.writeFile(path.join(out, layer.dest), buf);
    console.log(`${layer.dest}: ${n} rings, ${points} points, ${(buf.length / 1024).toFixed(0)} KB`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error('geo build failed:', err.message); process.exit(1); });
}
