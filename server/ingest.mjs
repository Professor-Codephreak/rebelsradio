// Pulls geo-located stations from the Radio Browser community directory,
// cleans them and writes data/stations.json. Run directly (`npm run ingest`)
// or called by the server on a timer.
import fs from 'node:fs/promises';
import path from 'node:path';
import dns from 'node:dns/promises';
import { fileURLToPath } from 'node:url';
import { config } from './config.mjs';

const FALLBACK_MIRRORS = ['de1.api.radio-browser.info', 'de2.api.radio-browser.info', 'fi1.api.radio-browser.info'];

export async function discoverMirrors() {
  try {
    const srv = await dns.resolveSrv('_api._tcp.radio-browser.info');
    const names = srv.map((s) => s.name).filter((n) => n.endsWith('.radio-browser.info'));
    if (names.length) return [...new Set([...names.sort(() => Math.random() - 0.5), ...FALLBACK_MIRRORS])];
  } catch { /* fall through */ }
  return FALLBACK_MIRRORS;
}

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

function httpUrl(s) {
  try {
    const u = new URL(String(s || '').trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch { return ''; }
}

/** Directory record -> our record, or null when unusable. */
export function normalise(raw) {
  if (!raw || raw.lastcheckok !== 1) return null;
  const id = String(raw.stationuuid || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const name = clean(raw.name, 80);
  const url = httpUrl(raw.url_resolved || raw.url);
  if (!name || !url) return null;
  const lat = Number(raw.geo_lat);
  const lon = Number(raw.geo_long);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (raw.geo_lat === null || raw.geo_long === null) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  if (Math.abs(lat) < 0.01 && Math.abs(lon) < 0.01) return null; // "null island"
  const tags = [...new Set(String(raw.tags || '').split(',').map((t) => clean(t, 24).toLowerCase()).filter(Boolean))].slice(0, 6);
  return {
    id: id.toLowerCase(),
    name,
    url,
    home: httpUrl(raw.homepage),
    icon: httpUrl(raw.favicon),
    tags,
    cc: clean(raw.countrycode, 2).toUpperCase(),
    place: clean(raw.state, 48),
    lang: clean(raw.language, 48),
    codec: clean(raw.codec, 8).toUpperCase(),
    br: Math.max(0, Math.min(9999, Math.round(Number(raw.bitrate) || 0))),
    hls: raw.hls === 1 ? 1 : 0,
    lat: Math.round(lat * 1e4) / 1e4,
    lon: Math.round(lon * 1e4) / 1e4,
    votes: Number(raw.votes) || 0,
    clicks: Number(raw.clickcount) || 0,
  };
}

/** Most-listened first; one entry per stream URL and per station id. */
export function dedupe(records) {
  const sorted = [...records].sort((a, b) => b.clicks - a.clicks || b.votes - a.votes || a.name.localeCompare(b.name));
  const seenUrl = new Set();
  const seenId = new Set();
  const out = [];
  for (const r of sorted) {
    const key = r.url.replace(/^https?:\/\//, '').replace(/\/+$/, '').toLowerCase();
    if (seenUrl.has(key) || seenId.has(r.id)) continue;
    seenUrl.add(key);
    seenId.add(r.id);
    out.push(r);
  }
  return out;
}

export const FLAG_HTTPS = 1;
export const FLAG_HLS = 2;

/** Column-oriented payload for the globe: small, and compresses well. */
export function toCompact(list, v) {
  return {
    v,
    n: list.length,
    name: list.map((s) => s.name),
    lat: list.map((s) => s.lat),
    lon: list.map((s) => s.lon),
    cc: list.map((s) => s.cc),
    place: list.map((s) => s.place),
    tags: list.map((s) => s.tags.slice(0, 3).join(',')),
    codec: list.map((s) => s.codec),
    br: list.map((s) => s.br),
    fl: list.map((s) => (s.url.startsWith('https:') ? FLAG_HTTPS : 0) | (s.hls ? FLAG_HLS : 0)),
  };
}

/**
 * The whole list as one JSON document keyed by station id: the published
 * "map of all stations" (stations.json in the repo, /stations.json live).
 * One station per line so changes between snapshots read well in a diff.
 */
export function toMapJson(list, v) {
  const head = {
    generated: new Date(v).toISOString(),
    source: 'Radio Browser community directory (radio-browser.info)',
    count: list.length,
  };
  const rows = list.map((s) => `${JSON.stringify(s.id)}:${JSON.stringify({
    name: s.name, lat: s.lat, lon: s.lon, country: s.cc, place: s.place, tags: s.tags,
    language: s.lang, codec: s.codec, bitrate: s.br, hls: !!s.hls,
    stream: s.url, homepage: s.home, icon: s.icon,
  })}`);
  return `${JSON.stringify(head).slice(0, -1)},"stations":{\n${rows.join(',\n')}\n}}\n`;
}

export async function exportMap({ dataDir = config.dataDir, file = path.join(config.root, 'stations.json') } = {}) {
  const { v, list } = JSON.parse(await fs.readFile(path.join(dataDir, 'stations.json'), 'utf8'));
  await fs.writeFile(file, toMapJson(list, v));
  return { count: list.length, file };
}

export async function fetchDirectory(ua = config.userAgent) {
  const mirrors = await discoverMirrors();
  let lastErr;
  for (const host of mirrors.slice(0, 4)) {
    try {
      const url = `https://${host}/json/stations/search?has_geo_info=true&hidebroken=true&limit=200000&order=clickcount&reverse=true`;
      const res = await fetch(url, { headers: { 'User-Agent': ua }, signal: AbortSignal.timeout(180000) });
      if (!res.ok) throw new Error(`${host} answered ${res.status}`);
      const rows = await res.json();
      if (!Array.isArray(rows) || rows.length < 1000) throw new Error(`${host} returned too few stations`);
      return { rows, host };
    } catch (err) { lastErr = err; }
  }
  throw lastErr || new Error('no directory mirror reachable');
}

export async function runIngest({ dataDir = config.dataDir, ua = config.userAgent } = {}) {
  const { rows, host } = await fetchDirectory(ua);
  const list = dedupe(rows.map(normalise).filter(Boolean));
  if (list.length < 1000) throw new Error(`only ${list.length} usable stations; keeping the previous file`);
  await fs.mkdir(dataDir, { recursive: true });
  const file = path.join(dataDir, 'stations.json');
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify({ v: Date.now(), source: host, list }));
  await fs.rename(tmp, file); // atomic: readers see the old or the new file, never half
  return { count: list.length, fetched: rows.length, host, file };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const job = process.argv.includes('--export')
    ? exportMap().then((r) => `export: ${r.count} stations -> ${r.file}`)
    : runIngest().then((r) => `ingest: kept ${r.count} of ${r.fetched} stations from ${r.host} -> ${r.file}`);
  job.then((line) => console.log(line), (err) => { console.error('failed:', err.message); process.exit(1); });
}
