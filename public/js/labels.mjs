// Place names over the globe, drawn on a 2D canvas that sits above the WebGL
// one. Seas and landforms always show; country and city names belong to the
// geopolitical overlay and follow its switch. More names appear as you come
// closer, and a name is skipped rather than drawn over another.
import { lonLatToXyz } from './globe.mjs';

const DISPLAY = '"Avenir Next Condensed", "Roboto Condensed", "Liberation Sans Narrow", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
const TEXT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const tidy = (name) => {
  const s = String(name).replace(/\s+/g, ' ').trim();
  // Some source names are in capitals; set them like the rest.
  return s === s.toUpperCase() && s.length > 3 ? s.toLowerCase().replace(/(^|[\s\-(])\p{L}/gu, (m) => m.toUpperCase()) : s;
};

// Highest rank shown at eye height h, per kind. Lower rank = more important.
const steps = (table) => (h) => { for (const [below, rank] of table) if (h < below) return rank; return -1; };
const KINDS = {
  countries: { political: true, max: steps([[0.4, 99], [0.7, 6], [1.2, 5], [2, 4], [3, 3], [99, 2]]), font: (r) => `600 ${r <= 2 ? 14 : r <= 4 ? 13 : 12}px ${DISPLAY}`, color: '233, 238, 247', alpha: 0.82, spacing: '0.06em' },
  seas: { political: false, max: steps([[0.5, 99], [1, 4], [2, 2], [99, 0]]), font: () => `italic 400 12px ${TEXT}`, color: '132, 160, 255', alpha: 0.7, spacing: '0.04em' },
  cities: { political: true, max: steps([[0.1, 99], [0.2, 8], [0.4, 6], [0.7, 4], [1.1, 2], [1.7, 0]]), font: (r, cap) => `${cap ? 600 : 400} 11.5px ${TEXT}`, color: '233, 238, 247', alpha: 0.86, spacing: '0px', dot: true },
  regions: { political: false, max: steps([[0.35, 99], [0.8, 4], [1.5, 2]]), font: () => `italic 400 11.5px ${TEXT}`, color: '176, 190, 235', alpha: 0.55, spacing: '0.04em' },
};
const ORDER = ['countries', 'seas', 'cities', 'regions'];

export class Labels {
  #key = '';
  #items = [];

  constructor(canvas, data) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    for (const kind of ORDER) {
      for (const [name, lon, lat, rank, cap] of data[kind] || []) {
        const [x, y, z] = lonLatToXyz(lon, lat, [0, 0, 0]);
        this.#items.push({ kind, name: tidy(name), x, y, z, rank, cap: !!cap, w: 0, font: KINDS[kind].font(rank, !!cap) });
      }
    }
  }

  resize(cssW, cssH) {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(cssW * this.dpr);
    this.canvas.height = Math.round(cssH * this.dpr);
    this.#key = '';
  }

  /** Redraws only when the view or the switch has changed. */
  draw(cam, political) {
    const key = `${cam.lon.toFixed(5)},${cam.lat.toFixed(5)},${cam.h.toFixed(4)},${cam.width},${cam.height},${political}`;
    if (key === this.#key) return;
    this.#key = key;

    const ctx = this.ctx, r = cam.rot, d = cam.dist;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, cam.width, cam.height);
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const placed = [];
    const limits = Object.fromEntries(ORDER.map((k) => [k, KINDS[k].max(cam.h)]));
    const fadeOver = 0.3 * cam.h + 0.04;

    for (const it of this.#items) {
      const kind = KINDS[it.kind];
      if (it.rank > limits[it.kind] || (kind.political && !political)) continue;
      const vis = (r[2] * it.x + r[5] * it.y + r[8] * it.z) * d - 1;
      if (vis <= 0.02) continue;
      const p = cam.project(it.x, it.y, it.z);
      if (!p || p[0] < -60 || p[0] > cam.width + 60 || p[1] < -20 || p[1] > cam.height + 20) continue;

      ctx.font = it.font;
      if ('letterSpacing' in ctx) ctx.letterSpacing = kind.spacing;
      if (!it.w) it.w = ctx.measureText(it.name).width;
      const left = kind.dot ? p[0] + 7 : p[0] - it.w / 2;
      const box = [left - 4, p[1] - 9, left + it.w + 4, p[1] + 9];
      if (placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      placed.push(kind.dot ? [p[0] - 5, box[1], box[2], box[3]] : box);
      if (placed.length > 140) break;

      const alpha = kind.alpha * Math.min(1, vis / fadeOver);
      ctx.strokeStyle = `rgba(7, 9, 23, ${alpha * 0.85})`;
      ctx.lineWidth = 3;
      ctx.strokeText(it.name, left, p[1]);
      ctx.fillStyle = `rgba(${kind.color}, ${alpha})`;
      ctx.fillText(it.name, left, p[1]);
      if (kind.dot) { // an open ring, so a town never reads as a station light
        ctx.beginPath();
        ctx.arc(p[0], p[1], it.cap ? 3 : 2.3, 0, Math.PI * 2);
        ctx.lineWidth = it.cap ? 1.6 : 1.2;
        ctx.strokeStyle = `rgba(${kind.color}, ${alpha})`;
        ctx.stroke();
      }
    }
  }
}
