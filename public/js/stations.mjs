// The station list as the globe uses it: column data from /api/stations,
// positions on the sphere, picking under the pointer and text search.
import { lonLatToXyz } from './globe.mjs';

export const FLAG_HTTPS = 1;
export const FLAG_HLS = 2;

export const fold = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
let regionNames = null;
try { regionNames = new Intl.DisplayNames(undefined, { type: 'region' }); } catch { /* older browsers */ }

export function countryName(cc) {
  if (!cc) return '';
  try { return regionNames?.of(cc) || cc; } catch { return cc; }
}

export function whereText(place, cc) {
  const country = countryName(cc);
  return place && fold(place) !== fold(country) ? `${place}, ${country}` : country || place || '';
}

export class Stations {
  #hay = null;
  hidden = new Uint8Array(0); // 1 = not shown or offered (cannot play here, or failed)
  shown = 0;

  constructor(data) {
    this.v = data.v;
    this.n = data.n;
    this.cols = data;
    this.xyz = new Float32Array(this.n * 3);
    for (let i = 0; i < this.n; i++) lonLatToXyz(data.lon[i], data.lat[i], this.xyz, i * 3);
    this.hidden = new Uint8Array(this.n);
    this.shown = this.n;
  }

  /** Take a station off the globe. A zero position is culled by the renderer and by pick(). */
  hide(i) {
    if (i < 0 || i >= this.n || this.hidden[i]) return false;
    this.hidden[i] = 1;
    this.shown--;
    this.xyz.fill(0, i * 3, i * 3 + 3);
    return true;
  }

  static async load() {
    const res = await fetch('/api/stations');
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The station list could not be loaded.');
    return new Stations(await res.json());
  }

  /** Light record from the columns; enough to show before details arrive. */
  brief(i) {
    const c = this.cols;
    return {
      i, name: c.name[i], lat: c.lat[i], lon: c.lon[i], cc: c.cc[i], place: c.place[i],
      tags: c.tags[i] ? c.tags[i].split(',') : [], codec: c.codec[i], br: c.br[i],
      hls: !!(c.fl[i] & FLAG_HLS),
    };
  }

  subset(indices) {
    const out = new Float32Array(indices.length * 3);
    indices.forEach((i, k) => out.set(this.xyz.subarray(i * 3, i * 3 + 3), k * 3));
    return out;
  }

  /**
   * Stations under a screen point. Where dots overlap, the most listened-to
   * wins (the list is ordered by popularity); `near` are its neighbours.
   */
  pick(cam, px, py, reach = 16) {
    const { xyz } = this;
    const r = cam.rot, d = cam.dist, sx = cam.scale[0] * 0.5 * cam.width, sy = cam.scale[1] * 0.5 * cam.height;
    const cx = cam.width / 2, cy = cam.height / 2;
    const hits = [];
    for (let i = 0, o = 0; i < this.n; i++, o += 3) {
      const x = xyz[o], y = xyz[o + 1], z = xyz[o + 2];
      const vz = r[2] * x + r[5] * y + r[8] * z;
      if (vz * d <= 1) continue;
      const k = 1 / (d - vz);
      const dx = cx + (r[0] * x + r[3] * y + r[6] * z) * sx * k - px;
      if (dx > reach || dx < -reach) continue;
      const dy = cy - (r[1] * x + r[4] * y + r[7] * z) * sy * k - py;
      const d2 = dx * dx + dy * dy;
      if (d2 <= reach * reach) hits.push({ i, d2 });
    }
    if (!hits.length) return null;
    const close = hits.filter((h) => h.d2 <= 64);
    const best = close.length
      ? close.reduce((a, b) => (b.i < a.i ? b : a))
      : hits.reduce((a, b) => (b.d2 < a.d2 ? b : a));
    const near = hits.filter((h) => h.i !== best.i).sort((a, b) => a.i - b.i).slice(0, 12).map((h) => h.i);
    return { i: best.i, near, count: hits.length };
  }

  /** Stations within `km` of station i, most listened-to first. */
  around(i, km = 25, limit = 12) {
    const { xyz } = this;
    const [x, y, z] = lonLatToXyz(this.cols.lon[i], this.cols.lat[i], [0, 0, 0]);
    const minDot = Math.cos(km / 6371);
    const out = [];
    for (let j = 0, p = 0; j < this.n && out.length < limit; j++, p += 3) {
      if (j !== i && !this.hidden[j] && x * xyz[p] + y * xyz[p + 1] + z * xyz[p + 2] >= minDot) out.push(j);
    }
    return out;
  }

  /** Indices matching every word of the query, most listened-to first. */
  search(query, limit = Infinity) {
    const terms = fold(query).split(/\s+/).filter(Boolean).slice(0, 6);
    if (!terms.length) return [];
    if (!this.#hay) {
      const c = this.cols;
      this.#hay = c.name.map((name, i) => fold(`${name} ${c.place[i]} ${countryName(c.cc[i])} ${c.cc[i]} ${c.tags[i]}`));
    }
    const out = [];
    for (let i = 0; i < this.n && out.length < limit; i++) {
      const h = this.#hay[i];
      if (!this.hidden[i] && terms.every((t) => h.includes(t))) out.push(i);
    }
    return out;
  }
}
