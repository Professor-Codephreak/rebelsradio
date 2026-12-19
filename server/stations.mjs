// In-memory station store: full records by id and by index, plus the
// precompressed compact payload the globe downloads.
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { toCompact, toMapJson } from './ingest.mjs';

const gzip = promisify(zlib.gzip);
const brotli = promisify(zlib.brotliCompress);

const fold = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export class StationStore {
  v = 0;
  list = [];
  byId = new Map();
  compact = null; // { raw, gz, br, etag }
  #hay = [];
  #map = null;

  get ready() { return this.list.length > 0; }

  async load(dataDir) {
    const text = await fs.readFile(path.join(dataDir, 'stations.json'), 'utf8');
    const { v, list } = JSON.parse(text);
    if (!Array.isArray(list) || !list.length) throw new Error('stations.json is empty');
    const raw = Buffer.from(JSON.stringify(toCompact(list, v)));
    const compact = { raw, gz: await gzip(raw, { level: 6 }), br: null, etag: `"s-${v}"` };
    const byId = new Map();
    list.forEach((s, i) => { s.i = i; byId.set(s.id, s); });
    this.v = v;
    this.list = list;
    this.byId = byId;
    this.compact = compact;
    this.#hay = list.map((s) => fold(`${s.name} ${s.place} ${s.cc} ${s.tags.join(' ')}`));
    // Brotli at high quality takes a few seconds; gzip serves until it lands.
    brotli(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } })
      .then((br) => { if (this.compact === compact) compact.br = br; }, () => {});
    return list.length;
  }

  /** The full station map document, built on first request per list version. */
  async mapJson() {
    if (this.#map?.v !== this.v) {
      const raw = Buffer.from(toMapJson(this.list, this.v));
      this.#map = { v: this.v, raw, gz: await gzip(raw, { level: 6 }), etag: `"m-${this.v}"` };
    }
    return this.#map;
  }

  /** Accepts a station uuid, or "n<index>" as used by the globe. */
  get(ref, v) {
    if (/^n\d+$/.test(ref)) {
      if (v !== undefined && Number(v) !== this.v) return { stale: true };
      return { station: this.list[Number(ref.slice(1))] };
    }
    return { station: this.byId.get(String(ref).toLowerCase()) };
  }

  search(q, limit = 30) {
    const terms = fold(q).split(/\s+/).filter(Boolean).slice(0, 6);
    if (!terms.length) return [];
    const out = [];
    for (let i = 0; i < this.#hay.length && out.length < limit; i++) {
      const h = this.#hay[i];
      if (terms.every((t) => h.includes(t))) out.push(this.list[i]);
    }
    return out;
  }
}
