// Globe camera: which point faces the viewer (lon/lat, north always up),
// how high the eye is, and the pointer/touch/keyboard handling that moves it.
const RAD = Math.PI / 180;
const F = 1 / Math.tan((30 * RAD) / 2); // 30 degree field of view
const MIN_H = 0.012;
const MAX_H = 4.2;
const MAX_LAT = 85 * RAD;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

export class Camera {
  lon = 12 * RAD;
  lat = 28 * RAD;
  h = 3.6; // eye height above the surface, in globe radii
  width = 1;
  height = 1;
  rot = new Float32Array(9); // column-major, model -> view
  scale = [1, 1];
  spinning = true;

  #vLon = 0; #vLat = 0;
  #fly = null;
  #pointers = new Map();
  #drag = null;
  #lastInput = 0;
  #lastTap = null;
  #reduced = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(el, { onTap, onHover, onInteract }) {
    this.el = el;
    this.onTap = onTap;
    this.onHover = onHover;
    this.onInteract = onInteract;
    if (this.#reduced.matches) this.spinning = false;
    this.#bind();
    this.update(0);
  }

  get dist() { return 1 + this.h; }

  resize(w, h) {
    this.width = w; this.height = h;
    const a = w / h;
    // Fit the globe to the shorter side of the window.
    this.scale = [F / Math.max(a, 1), F * Math.min(a, 1)];
  }

  /** Screen pixels per radian of surface, at the centre of the view. */
  get pxPerRad() { return (this.height / 2) * this.scale[1] / this.h; }

  flyTo(lonDeg, latDeg, h) {
    const to = { lon: lonDeg * RAD, lat: clamp(latDeg * RAD, -MAX_LAT, MAX_LAT), h: h ?? Math.min(this.h, 0.9) };
    this.spinning = false;
    this.#vLon = this.#vLat = 0;
    if (this.#reduced.matches) { Object.assign(this, to); return; }
    this.#fly = { from: { lon: this.lon, lat: this.lat, h: this.h }, to, dLon: wrap(to.lon - this.lon), t: 0 };
  }

  zoomBy(factor) {
    this.#fly = null;
    this.h = clamp(this.h * factor, MIN_H, MAX_H);
  }

  /** Advance animation by dt milliseconds and refresh the matrices. */
  update(dt) {
    if (this.#fly) {
      const f = this.#fly;
      f.t = Math.min(1, f.t + dt / 1100);
      const e = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2;
      this.lon = f.from.lon + f.dLon * e;
      this.lat = f.from.lat + (f.to.lat - f.from.lat) * e;
      // Lift a little mid-flight on long hops so the journey reads.
      const lift = Math.sin(Math.PI * f.t) * Math.min(1.2, Math.abs(f.dLon) + Math.abs(f.to.lat - f.from.lat)) * 0.6;
      this.h = clamp(Math.exp(Math.log(f.from.h) + (Math.log(f.to.h) - Math.log(f.from.h)) * e) + lift, MIN_H, MAX_H);
      if (f.t >= 1) this.#fly = null;
    } else if (!this.#drag) {
      if (this.#vLon || this.#vLat) {
        this.lon += this.#vLon * dt;
        this.lat = clamp(this.lat + this.#vLat * dt, -MAX_LAT, MAX_LAT);
        const decay = Math.exp(-dt / 260);
        this.#vLon *= decay; this.#vLat *= decay;
        if (Math.hypot(this.#vLon, this.#vLat) * this.pxPerRad < 0.004) this.#vLon = this.#vLat = 0;
      } else if (this.spinning) {
        this.lon += dt * 0.000035;
      }
    }
    this.lon = wrap(this.lon);

    const c = Math.cos(this.lon), s = Math.sin(this.lon);
    const C = Math.cos(this.lat), S = Math.sin(this.lat);
    const r = this.rot; // rows: [c,0,-s] [-S*s,C,-S*c] [C*s,S,C*c]
    r[0] = c; r[3] = 0; r[6] = -s;
    r[1] = -S * s; r[4] = C; r[7] = -S * c;
    r[2] = C * s; r[5] = S; r[8] = C * c;
  }

  /** Model-space unit vector -> [x, y] in CSS pixels, or null when hidden. */
  project(x, y, z) {
    const r = this.rot, d = this.dist;
    const vz = r[2] * x + r[5] * y + r[8] * z;
    if (vz * d <= 1) return null;
    const k = 1 / (d - vz);
    return [
      ((r[0] * x + r[3] * y + r[6] * z) * this.scale[0] * k * 0.5 + 0.5) * this.width,
      (0.5 - (r[1] * x + r[4] * y + r[7] * z) * this.scale[1] * k * 0.5) * this.height,
    ];
  }

  /** Screen point -> [lon, lat] in degrees on the globe, or null over space. */
  unproject(px, py) {
    const dx = (px / this.width * 2 - 1) / this.scale[0], dy = (1 - py / this.height * 2) / this.scale[1];
    const n = 1 / Math.hypot(dx, dy, 1), d = this.dist;
    const b = -d * n; // ray origin (0, 0, d) dotted with its direction
    const disc = b * b - (d * d - 1);
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    const vx = dx * n * t, vy = dy * n * t, vz = d - n * t, r = this.rot;
    const x = r[0] * vx + r[1] * vy + r[2] * vz, y = r[3] * vx + r[4] * vy + r[5] * vz, z = r[6] * vx + r[7] * vy + r[8] * vz;
    return [Math.atan2(x, z) / RAD, Math.asin(clamp(y, -1, 1)) / RAD];
  }

  #touched() {
    this.spinning = false;
    this.#fly = null;
    this.#lastInput = performance.now();
    this.onInteract?.();
  }

  #bind() {
    const el = this.el;
    const pos = (e) => { const b = el.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };

    el.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      const [x, y] = pos(e);
      this.#pointers.set(e.pointerId, { x, y });
      this.#touched();
      this.#vLon = this.#vLat = 0;
      if (this.#pointers.size === 1) {
        this.#drag = { x0: x, y0: y, x, y, t0: e.timeStamp, t: e.timeStamp, moved: false };
      } else if (this.#pointers.size === 2) {
        // Two fingers: spread or pinch to zoom, move both to carry the globe along.
        const [a, b] = [...this.#pointers.values()];
        this.#drag = { pinch: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), h: this.h, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, moved: true };
      }
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault()); // a long press is not a menu request here

    const pan = (dx, dy) => {
      const k = this.pxPerRad;
      const dLon = -dx / k / Math.max(0.25, Math.cos(this.lat)), dLat = dy / k;
      this.lon += dLon;
      this.lat = clamp(this.lat + dLat, -MAX_LAT, MAX_LAT);
      return [dLon, dLat, k];
    };

    el.addEventListener('pointermove', (e) => {
      const [x, y] = pos(e);
      const p = this.#pointers.get(e.pointerId);
      if (!p) { this.onHover?.(x, y); return; }
      p.x = x; p.y = y;
      const g = this.#drag;
      if (!g) return;
      if (g.pinch) {
        const [a, b] = [...this.#pointers.values()];
        if (!b) return;
        this.h = clamp(g.h * g.pinch / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), MIN_H, MAX_H);
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        pan(mx - g.mx, my - g.my);
        g.mx = mx; g.my = my;
        return;
      }
      const dx = x - g.x, dy = y - g.y;
      if (!g.moved && Math.hypot(x - g.x0, y - g.y0) < 5) return;
      g.moved = true;
      const [dLon, dLat, k] = pan(dx, dy);
      const gap = e.timeStamp - g.t;
      const dt = Math.max(8, gap);
      if (gap > 80) this.#vLon = this.#vLat = 0; // paused mid-drag: forget the earlier speed
      // Smoothed release velocity, in radians per millisecond, capped so a
      // hard flick turns the globe rather than flinging it.
      const cap = 1.2 / k;
      this.#vLon = clamp(this.#vLon * 0.5 + (dLon / dt) * 0.5, -cap * 1.5, cap * 1.5);
      this.#vLat = clamp(this.#vLat * 0.5 + (dLat / dt) * 0.5, -cap, cap);
      g.x = x; g.y = y; g.t = e.timeStamp;
    });

    const end = (e) => {
      const g = this.#drag;
      if (!this.#pointers.delete(e.pointerId)) return;
      if (this.#pointers.size > 0) {
        this.#vLon = this.#vLat = 0;
        // One finger of two lifted: the one still down carries on dragging.
        const [p] = [...this.#pointers.values()];
        this.#drag = this.#pointers.size === 1 ? { x0: p.x, y0: p.y, x: p.x, y: p.y, t0: e.timeStamp, t: e.timeStamp, moved: true } : null;
        return;
      }
      this.#drag = null;
      if (!g) return;
      if (!g.moved && e.type === 'pointerup' && e.timeStamp - g.t0 < 600) {
        this.#vLon = this.#vLat = 0;
        const prev = this.#lastTap;
        if (prev && e.timeStamp - prev.t < 340 && Math.hypot(g.x0 - prev.x, g.y0 - prev.y) < 30) {
          // Double tap or double click: come closer to that spot.
          this.#lastTap = null;
          const at = this.unproject(g.x0, g.y0);
          if (at) this.flyTo(at[0], at[1], clamp(this.h * 0.4, MIN_H, MAX_H));
          return;
        }
        this.#lastTap = { x: g.x0, y: g.y0, t: e.timeStamp };
        this.onTap?.(g.x0, g.y0, e.pointerType);
      } else if (e.timeStamp - g.t > 80 || this.#reduced.matches) {
        this.#vLon = this.#vLat = 0; // held still before letting go: no throw
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => this.onHover?.(-1, -1));

    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.#touched();
      const delta = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
      this.zoomBy(Math.exp(clamp(delta, -300, 300) * 0.0016));
    }, { passive: false });

    el.addEventListener('keydown', (e) => {
      const step = 40 / this.pxPerRad;
      const moves = {
        ArrowLeft: () => { this.lon -= step / Math.max(0.25, Math.cos(this.lat)); },
        ArrowRight: () => { this.lon += step / Math.max(0.25, Math.cos(this.lat)); },
        ArrowUp: () => { this.lat = clamp(this.lat + step, -MAX_LAT, MAX_LAT); },
        ArrowDown: () => { this.lat = clamp(this.lat - step, -MAX_LAT, MAX_LAT); },
        '+': () => this.zoomBy(0.8), '=': () => this.zoomBy(0.8), '-': () => this.zoomBy(1.25),
      };
      const move = moves[e.key];
      if (!move) return;
      e.preventDefault();
      this.#touched();
      move();
    });
  }
}
