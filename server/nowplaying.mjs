// Reads the "now playing" title a station embeds in its stream (ICY metadata):
// ask for metadata, read up to the first non-empty metadata block, hang up.
import { openStream } from './netguard.mjs';
import { config } from './config.mjs';

const utf8 = new TextDecoder('utf-8', { fatal: true });

export function decodeText(buf) {
  try { return utf8.decode(buf); } catch { return Buffer.from(buf).toString('latin1'); }
}

/** "StreamTitle='Artist - Song';StreamUrl='';" -> "Artist - Song" (or null). */
export function parseStreamTitle(meta) {
  const start = meta.indexOf("StreamTitle='");
  if (start < 0) return null;
  const from = start + 13;
  let end = meta.indexOf("';Stream", from);
  if (end < 0) end = meta.lastIndexOf("';");
  if (end < from) end = meta.lastIndexOf("'");
  if (end < from) return null;
  const title = meta.slice(from, end).replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();
  if (!title || /^[-–—\s.]*$/.test(title)) return null;
  return title.slice(0, 200);
}

/**
 * Incremental reader for an ICY stream: `metaint` audio bytes, one length
 * byte (x16), that many metadata bytes, repeat. push() returns each metadata
 * block as text ('' for an empty block) in the order they complete.
 */
export class IcyReader {
  #metaint; #audioLeft; #need = -1; #parts = [];
  constructor(metaint) { this.#metaint = metaint; this.#audioLeft = metaint; }
  push(chunk) {
    const blocks = [];
    let o = 0;
    while (o < chunk.length) {
      if (this.#audioLeft > 0) {
        const skip = Math.min(this.#audioLeft, chunk.length - o);
        this.#audioLeft -= skip; o += skip;
      } else if (this.#need < 0) {
        this.#need = chunk[o++] * 16;
        this.#parts = [];
        if (this.#need === 0) { blocks.push(''); this.#need = -1; this.#audioLeft = this.#metaint; }
      } else {
        const take = Math.min(this.#need, chunk.length - o);
        this.#parts.push(chunk.subarray(o, o + take));
        this.#need -= take; o += take;
        if (this.#need === 0) {
          blocks.push(decodeText(Buffer.concat(this.#parts)));
          this.#need = -1; this.#audioLeft = this.#metaint;
        }
      }
    }
    return blocks;
  }
}

const header = (h, k) => {
  const v = h[k];
  return v ? decodeText(Buffer.from(String(Array.isArray(v) ? v[0] : v), 'latin1')).trim().slice(0, 200) : '';
};

export async function probe(url, opts = {}) {
  const { res } = await openStream(url, {
    headers: { 'User-Agent': config.userAgent, 'Icy-MetaData': '1', Accept: '*/*' },
    timeoutMs: 8000,
    ...opts,
  });
  const info = {
    title: null,
    supported: false,
    name: header(res.headers, 'icy-name'),
    genre: header(res.headers, 'icy-genre'),
    description: header(res.headers, 'icy-description'),
  };
  const metaint = Number(res.headers['icy-metaint']);
  if (res.statusCode !== 200 || !Number.isInteger(metaint) || metaint <= 0 || metaint > 1 << 20) {
    res.destroy();
    return info;
  }
  info.supported = true;
  return new Promise((resolve) => {
    const reader = new IcyReader(metaint);
    let bytes = 0;
    let seen = 0;
    const done = () => { clearTimeout(timer); res.destroy(); resolve(info); };
    const timer = setTimeout(done, 10000);
    res.on('data', (chunk) => {
      bytes += chunk.length;
      for (const block of reader.push(chunk)) {
        seen++;
        const title = block && parseStreamTitle(block);
        if (title) { info.title = title; return done(); }
      }
      if (seen >= 3 || bytes > 1.5 * 1024 * 1024) done();
    });
    res.on('error', done);
    res.on('end', done);
    res.on('close', done);
  });
}

const cache = new Map(); // id -> { t, promise }
const TTL = 20000;

export function nowPlaying(station) {
  const hit = cache.get(station.id);
  if (hit && Date.now() - hit.t < TTL) return hit.promise;
  if (station.hls) return Promise.resolve({ title: null, supported: false, name: '', genre: '', description: '' });
  const promise = probe(station.url).catch(() => ({ title: null, supported: false, name: '', genre: '', description: '', error: true }));
  cache.set(station.id, { t: Date.now(), promise });
  if (cache.size > 4000) for (const k of cache.keys()) { cache.delete(k); if (cache.size <= 3000) break; }
  return promise;
}
