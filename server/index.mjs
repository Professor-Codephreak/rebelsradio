// RebelsRadio server: static files plus a small JSON API. Node built-ins only.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.mjs';
import { StationStore } from './stations.mjs';
import { runIngest, discoverMirrors } from './ingest.mjs';
import { nowPlaying } from './nowplaying.mjs';
import { relay, relayStats } from './relay.mjs';
import { wikiFor } from './wiki.mjs';
import { homePage, stationPage, robots, sitemap } from './pages.mjs';

const gzip = promisify(zlib.gzip);
const brotli = promisify(zlib.brotliCompress);
const store = new StationStore();

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.bin': 'application/octet-stream', '.png': 'image/png', '.ico': 'image/x-icon', '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
};
const COMPRESSIBLE = new Set(['.html', '.css', '.mjs', '.js', '.json', '.svg', '.bin', '.txt', '.webmanifest']);

const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': [
    "default-src 'self'", "script-src 'self'", "style-src 'self'",
    "img-src 'self' https: data:", "media-src 'self' https:", "connect-src 'self'",
    "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join('; '),
};

function clientIp(req) {
  if (config.trustProxy) {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress || 'unknown';
}

// Fixed-window limiter for routes that make the server call out.
const windows = new Map();
function allow(ip, bucket, max, windowMs = 60000) {
  const key = `${bucket}|${ip}`;
  const now = Date.now();
  let w = windows.get(key);
  if (!w || now > w.reset) { w = { n: 0, reset: now + windowMs }; windows.set(key, w); }
  return ++w.n <= max;
}
setInterval(() => { const now = Date.now(); for (const [k, w] of windows) if (now > w.reset) windows.delete(k); }, 60000).unref();

function pick(req, variants) {
  const accept = String(req.headers['accept-encoding'] || '');
  if (variants.br && /\bbr\b/.test(accept)) return ['br', variants.br];
  if (variants.gz && /\bgzip\b/.test(accept)) return ['gzip', variants.gz];
  return [null, variants.raw];
}

function send(req, res, status, headers, variants) {
  const [encoding, body] = pick(req, variants);
  const h = { ...SECURITY, ...headers, Vary: 'Accept-Encoding', 'Content-Length': body.length };
  if (encoding) h['Content-Encoding'] = encoding;
  if (headers.ETag && req.headers['if-none-match'] === headers.ETag) {
    delete h['Content-Length']; delete h['Content-Encoding'];
    res.writeHead(304, h);
    return res.end();
  }
  res.writeHead(status, h);
  res.end(req.method === 'HEAD' ? undefined : body);
}

function json(req, res, status, data, cache = 'no-store') {
  const raw = Buffer.from(JSON.stringify(data));
  send(req, res, status, { 'Content-Type': TYPES['.json'], 'Cache-Control': cache }, { raw });
}

const staticCache = new Map(); // path -> { key, raw, gz, br }
const staticLoading = new Map(); // path -> promise, so a file is compressed once however many ask
function loadStatic(file, stat) {
  const key = `${stat.mtimeMs}-${stat.size}`;
  const have = staticCache.get(file);
  if (have?.key === key) return have;
  const pending = staticLoading.get(file);
  if (pending?.key === key) return pending.promise;
  const promise = (async () => {
    const raw = await fs.readFile(file);
    const entry = { key, raw };
    if (COMPRESSIBLE.has(path.extname(file).toLowerCase()) && raw.length > 512) {
      entry.gz = await gzip(raw);
      // Top brotli quality takes seconds on the larger map files.
      entry.br = await brotli(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: raw.length > 300000 ? 6 : raw.length > 60000 ? 9 : 11 } });
    }
    staticCache.set(file, entry);
    return entry;
  })().finally(() => staticLoading.delete(file));
  staticLoading.set(file, { key, promise });
  return promise;
}

// Compress everything once at startup, one file at a time, so the first
// visitor after a restart is not kept waiting for it.
async function warmStatic(dir = config.publicDir) {
  for (const item of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    if (item.isDirectory()) await warmStatic(file);
    else if (item.isFile()) await loadStatic(file, await fs.stat(file)).catch(() => {});
  }
}
async function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return json(req, res, 400, { error: 'Bad path.' }); }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.join(config.publicDir, path.normalize(rel));
  if (!file.startsWith(config.publicDir + path.sep) || rel.includes('\0')) return json(req, res, 404, { error: 'Not found.' });
  let stat;
  try { stat = await fs.stat(file); } catch { return json(req, res, 404, { error: 'Not found.' }); }
  if (!stat.isFile()) return json(req, res, 404, { error: 'Not found.' });

  const ext = path.extname(file).toLowerCase();
  const entry = await loadStatic(file, stat);
  const { key } = entry;
  send(req, res, 200, {
    'Content-Type': TYPES[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.bin' ? 'public, max-age=604800' : 'no-cache',
    ETag: `"${crypto.createHash('sha1').update(key + file).digest('base64url').slice(0, 16)}"`,
  }, entry);
}

// ---- pages for search engines and link previews ------------------------------
let template = null; // { key, text }: public/index.html
async function indexTemplate() {
  const file = path.join(config.publicDir, 'index.html');
  const stat = await fs.stat(file);
  const key = `${stat.mtimeMs}-${stat.size}`;
  if (template?.key !== key) template = { key, text: await fs.readFile(file, 'utf8') };
  return template.text;
}
async function page(req, res, status, html, type = TYPES['.html'], cache = 'no-cache') {
  const raw = Buffer.from(html);
  return send(req, res, status, { 'Content-Type': type, 'Cache-Control': cache }, { raw, gz: await gzip(raw) });
}
let sitemapCache = null; // { v, raw, gz }
async function serveSitemap(req, res) {
  if (sitemapCache?.v !== store.v) {
    const raw = Buffer.from(sitemap(store.list, config.siteUrl, store.v));
    sitemapCache = { v: store.v, raw, gz: await gzip(raw) };
  }
  return send(req, res, 200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600', ETag: `"x-${store.v}"` }, sitemapCache);
}
async function pages(req, res, pathname) {
  if (pathname === '/' || pathname === '/index.html') {
    return page(req, res, 200, homePage(await indexTemplate(), config.siteUrl, store.list.length));
  }
  if (pathname === '/robots.txt') return page(req, res, 200, robots(config.siteUrl), TYPES['.txt'], 'public, max-age=3600');
  if (pathname === '/sitemap.xml') return serveSitemap(req, res);
  const id = /^\/station\/([0-9a-f-]{36})\/?$/i.exec(pathname)?.[1];
  if (id) {
    const station = store.byId.get(id.toLowerCase());
    if (station) return page(req, res, 200, stationPage(await indexTemplate(), station, config.siteUrl));
    // Unknown or delisted: the globe still loads, and says so; engines drop the address.
    return page(req, res, store.ready ? 404 : 503, homePage(await indexTemplate(), config.siteUrl, store.list.length, { missing: true }));
  }
  return null;
}

/** What the popup needs. `play` is where the browser should point its player. */
function publicStation(s) {
  const secure = s.url.startsWith('https:');
  return {
    id: s.id, i: s.i, v: store.v, name: s.name, lat: s.lat, lon: s.lon, cc: s.cc, place: s.place,
    tags: s.tags, lang: s.lang, codec: s.codec, br: s.br, hls: !!s.hls,
    home: s.home, icon: s.icon.startsWith('https:') ? s.icon : '',
    play: secure ? s.url : `/api/stream/${s.id}`,
    relayed: !secure, votes: s.votes,
    schedule: null, // reserved: programme schedule, when a source for one is added
  };
}

let mirrors = null;
async function forwardClick(station) {
  mirrors ||= await discoverMirrors();
  await fetch(`https://${mirrors[0]}/json/url/${station.id}`, {
    headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(8000),
  }).then((r) => r.arrayBuffer());
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', name, arg]
  const [, name, arg] = parts;
  const ip = clientIp(req);

  if (name === 'health') return json(req, res, 200, { ok: true, stations: store.list.length, v: store.v, relay: relayStats() });
  if (!store.ready) return json(req, res, 503, { error: 'The station list is still loading. Try again in a minute.' });

  if (name === 'stations' && !arg) {
    return send(req, res, 200, {
      'Content-Type': TYPES['.json'], 'Cache-Control': 'public, max-age=300', ETag: store.compact.etag,
    }, store.compact);
  }
  if (name === 'search') {
    const q = String(url.searchParams.get('q') || '').slice(0, 80);
    return json(req, res, 200, { results: store.search(q).map(publicStation) });
  }

  if (!arg || parts.length !== 3) return json(req, res, 404, { error: 'Not found.' });
  const { station, stale } = store.get(arg, url.searchParams.get('v') ?? undefined);
  if (stale) return json(req, res, 409, { error: 'The station list has been updated.', v: store.v });
  if (!station) return json(req, res, 404, { error: 'That station is no longer listed.' });

  switch (name) {
    case 'station':
      return json(req, res, 200, publicStation(station));
    case 'nowplaying':
      if (!allow(ip, 'np', 60)) return json(req, res, 429, { error: 'Too many requests.' });
      return json(req, res, 200, await nowPlaying(station));
    case 'wiki':
      if (!allow(ip, 'wiki', 30)) return json(req, res, 429, { error: 'Too many requests.' });
      try { return json(req, res, 200, await wikiFor(station)); }
      catch { return json(req, res, 502, { error: 'Background information is unavailable right now.' }); }
    case 'stream':
      if (station.url.startsWith('https:')) { res.writeHead(302, { Location: station.url, 'Cache-Control': 'no-store' }); return res.end(); }
      if (!allow(ip, 'stream', 30)) return json(req, res, 429, { error: 'Too many requests.' });
      return relay(req, res, station, ip);
    case 'click':
      if (req.method !== 'POST') return json(req, res, 405, { error: 'Use POST.' });
      if (allow(ip, 'click', 20)) forwardClick(station).catch(() => {});
      return json(req, res, 202, { ok: true });
    default:
      return json(req, res, 404, { error: 'Not found.' });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const isApi = url.pathname.startsWith('/api/');
    if (req.method !== 'GET' && req.method !== 'HEAD' && !(isApi && req.method === 'POST')) {
      return json(req, res, 405, { error: 'Method not allowed.' });
    }
    if (isApi) return await api(req, res, url);
    if (url.pathname === '/stations.json' && store.ready) {
      const map = await store.mapJson();
      return send(req, res, 200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'public, max-age=3600', ETag: map.etag, 'Access-Control-Allow-Origin': '*' }, map);
    }
    if (await pages(req, res, url.pathname) !== null) return;
    return await serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error('request failed:', req.url, err);
    if (!res.headersSent) json(req, res, 500, { error: 'Something went wrong on the server.' });
    else res.destroy();
  }
});

async function refresh(reason) {
  try {
    const r = await runIngest();
    console.log(`ingest (${reason}): kept ${r.count} of ${r.fetched} stations from ${r.host}`);
    await store.load(config.dataDir);
  } catch (err) {
    console.error(`ingest (${reason}) failed, keeping current list:`, err.message);
  }
}

async function main() {
  server.listen(config.port, config.host, () => console.log(`rebelsradio listening on http://${config.host}:${config.port}`));
  let age = Infinity;
  try {
    const n = await store.load(config.dataDir);
    age = Date.now() - store.v;
    console.log(`loaded ${n} stations`);
  } catch { console.log('no station list yet, fetching one'); }
  warmStatic().then(() => console.log('static files ready'), () => {});
  if (age > config.ingestEveryMs) await refresh('startup');
  setInterval(() => refresh('daily'), config.ingestEveryMs);
}

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(); process.exit(0); });
main();
