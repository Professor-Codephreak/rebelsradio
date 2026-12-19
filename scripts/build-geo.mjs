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
  // Ice sheets, glaciers and the Antarctic ice shelves, tinted on the globe.
  { src: ['ne_50m_glaciated_areas.geojson', 'ne_50m_antarctic_ice_shelves_polys.geojson'], dest: 'ice.bin' },
  { src: ['ne_10m_land.geojson', 'ne_10m_minor_islands.geojson'], dest: 'land10.bin', detail: true, closed: true },
  { src: 'ne_10m_lakes.geojson', dest: 'lakes10.bin', detail: true, closed: true },
  { src: 'ne_10m_admin_0_boundary_lines_land.geojson', dest: 'borders10.bin', detail: true },
  { src: 'ne_10m_admin_1_states_provinces_lines.geojson', dest: 'states10.bin', detail: true },
  { src: 'ne_10m_rivers_lake_centerlines.geojson', dest: 'rivers10.bin', detail: true, keep: (f) => (prop(f, 'scalerank') ?? 9) <= 8 },
];

const prop = (f, name) => f.properties?.[name] ?? f.properties?.[name.toUpperCase()] ?? f.properties?.[name.toLowerCase()];
const round = (v) => Math.round(v * 1000) / 1000;

/** Area-weighted centre of a feature's largest ring: where its name goes. */
export function labelPoint(geometry) {
  const polys = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
  let best = null;
  for (const poly of polys) {
    const ring = poly[0];
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      const [x0, y0] = ring[i], [x1, y1] = ring[i + 1];
      const k = x0 * y1 - x1 * y0;
      a += k; cx += (x0 + x1) * k; cy += (y0 + y1) * k;
    }
    if (a && (!best || Math.abs(a) > best.area)) best = { area: Math.abs(a), lon: cx / (3 * a), lat: cy / (3 * a) };
  }
  return best;
}

// Names for the map: [name, lon, lat, rank] rows; lower rank = shown from further away.
async function buildLabels() {
  const [countries, places, marine, regions] = await Promise.all([
    'ne_50m_admin_0_countries.geojson', 'ne_10m_populated_places_simple.geojson',
    'ne_50m_geography_marine_polys.geojson', 'ne_50m_geography_regions_polys.geojson',
  ].map(download));
  const named = (rows) => rows.filter((r) => r && r[0] && Number.isFinite(r[1]) && Number.isFinite(r[2]));
  const fromPoly = (f, rank) => { const c = labelPoint(f.geometry); return c && [prop(f, 'name'), round(c.lon), round(c.lat), rank]; };
  const out = {
    countries: named(countries.map((f) => {
      const x = Number(prop(f, 'label_x')), y = Number(prop(f, 'label_y'));
      const c = Number.isFinite(x) && Number.isFinite(y) && (x || y) ? { lon: x, lat: y } : labelPoint(f.geometry);
      return c && [prop(f, 'name'), round(c.lon), round(c.lat), Number(prop(f, 'labelrank')) || 6];
    })),
    cities: named(places.map((f) => [prop(f, 'name'), round(Number(prop(f, 'longitude'))), round(Number(prop(f, 'latitude'))),
      Number(prop(f, 'scalerank')) || 0, Number(prop(f, 'adm0cap')) ? 1 : 0])),
    seas: named(marine.map((f) => fromPoly(f, Number(prop(f, 'scalerank')) || 0))),
    regions: named(regions.filter((f) => /range|desert|plateau|plain|basin|peninsula|tundra|delta/i.test(prop(f, 'featurecla') || ''))
      .map((f) => fromPoly(f, Number(prop(f, 'scalerank')) || 0))),
  };
  for (const list of Object.values(out)) list.sort((a, b) => a[3] - b[3]);
  await fs.writeFile(path.join(out_dir(), 'labels.json'), JSON.stringify(out));
  console.log(`labels.json: ${Object.entries(out).map(([k, v]) => `${v.length} ${k}`).join(', ')}`);
}
const out_dir = () => out;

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
    if (process.argv.includes('--missing') && await fs.access(path.join(out, layer.dest)).then(() => true, () => false)) continue;
    let features = (await Promise.all([layer.src].flat().map(download))).flat();
    if (layer.keep) features = features.filter(layer.keep);
    let list = features.flatMap((f) => rings(f.geometry));
    const before = list.reduce((n, r) => n + r.length, 0);
    if (layer.detail) list = list.map((r) => simplify(r, TOLERANCE_DEG, layer.closed ? 4 : 2));
    const { buf, rings: n, points } = layer.detail ? encodeDelta(list) : encode(list);
    await fs.writeFile(path.join(out, layer.dest), buf);
    console.log(`${layer.dest}: ${n} rings, ${points} points (from ${before}), ${(buf.length / 1024).toFixed(0)} KB`);
  }
  await buildLabels();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error('geo build failed:', err.message); process.exit(1); });
}
