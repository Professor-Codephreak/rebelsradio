// The globe, drawn with plain WebGL2. The sphere itself is ray-cast in a
// fragment shader (perfectly round at any zoom); coastlines, borders and
// station dots are drawn on top with the same projection.
const TAU = Math.PI * 2;
const RAD = Math.PI / 180;

const QUAD_VS = `#version 300 es
in vec2 aPos; out vec2 vNdc;
void main(){ vNdc = aPos; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const QUAD_FS = `#version 300 es
precision highp float;
in vec2 vNdc; out vec4 o;
uniform mat3 uRot; uniform float uDist; uniform vec2 uScale;
uniform sampler2D uLand; uniform vec3 uSun;
const float PI = 3.141592653589793;
void main(){
  vec3 ro = vec3(0.0, 0.0, uDist);
  vec3 rd = normalize(vec3(vNdc.x / uScale.x, vNdc.y / uScale.y, -1.0));
  float b = dot(ro, rd);
  float disc = b * b - (uDist * uDist - 1.0);
  float r = length(ro - rd * b);                 // closest the ray gets to the centre
  vec3 p = normalize(ro + rd * (-b - sqrt(max(disc, 0.0))));
  vec3 m = transpose(uRot) * p;                  // back to globe coordinates

  float lon = atan(m.x, m.z);
  float lat = asin(clamp(m.y, -1.0, 1.0));
  float u1 = lon / (2.0 * PI) + 0.5;
  float u2 = fract(u1 + 0.5);                    // same longitude, seam on the other side
  float v = 0.5 - lat / PI;
  // Take derivatives from whichever copy is continuous here, so the
  // date line does not show up as a seam.
  float ax = dFdx(u1), bx = dFdx(u2), ay = dFdy(u1), by = dFdy(u2);
  vec2 gx = vec2(abs(ax) < abs(bx) ? ax : bx, dFdx(v));
  vec2 gy = vec2(abs(ay) < abs(by) ? ay : by, dFdy(v));
  float land = smoothstep(0.38, 0.62, textureGrad(uLand, vec2(u1, v), gx, gy).r);

  float day = smoothstep(-0.14, 0.22, dot(m, uSun));
  vec3 sea = mix(vec3(0.036, 0.050, 0.145), vec3(0.082, 0.130, 0.360), day);
  vec3 soil = mix(vec3(0.118, 0.150, 0.330), vec3(0.330, 0.390, 0.660), day);
  vec3 col = mix(sea, soil, land);

  // Graticule every 30 degrees.
  float fu = max(abs(gx.x) + abs(gy.x), 1e-7) * 12.0;
  float fv = max(abs(gx.y) + abs(gy.y), 1e-7) * 6.0;
  float gLon = 1.0 - smoothstep(0.0, 1.3, abs(fract(u1 * 12.0 + 0.5) - 0.5) / fu);
  float gLat = 1.0 - smoothstep(0.0, 1.3, abs(fract(v * 6.0 + 0.5) - 0.5) / fv);
  col += vec3(0.35, 0.45, 0.9) * 0.075 * max(gLon * cos(lat), gLat);

  float facing = clamp(dot(p, normalize(ro - p)), 0.0, 1.0);
  col *= mix(0.62, 1.0, pow(facing, 0.55));
  col += vec3(0.40, 0.52, 1.0) * pow(1.0 - facing, 3.5) * 0.55;

  vec3 space = vec3(0.027, 0.035, 0.090);
  vec3 halo = space + vec3(0.36, 0.46, 1.0) * exp(-max(r - 1.0, 0.0) * 11.0) * 0.42;
  float inside = smoothstep(0.0, max(fwidth(r), 1e-6) * 1.5, 1.0 - r);
  o = vec4(mix(halo, col, inside), 1.0);
}`;

const SURF_VS = `#version 300 es
in vec3 aPos; out float vVis;
uniform mat3 uRot; uniform float uDist; uniform vec2 uScale; uniform float uSize;
void main(){
  vec3 p = uRot * aPos;
  vVis = p.z * uDist - 1.0;                      // > 0 on the near side
  gl_Position = vec4(p.x * uScale.x, p.y * uScale.y, 0.0, uDist - p.z);
  gl_PointSize = uSize;
  if (uSize > 0.0 && vVis <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

const LINE_FS = `#version 300 es
precision highp float;
in float vVis; out vec4 o;
uniform vec4 uColor; uniform float uDist;
void main(){
  if (vVis <= 0.0) discard;
  o = vec4(uColor.rgb, uColor.a * smoothstep(0.0, 0.25 * (uDist - 1.0) + 0.02, vVis));
}`;

const POINT_FS = `#version 300 es
precision highp float;
in float vVis; out vec4 o;
uniform vec4 uColor; uniform float uRing;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a;
  if (uRing > 0.0) {                             // expanding ring around the chosen station
    float w = 0.16;
    a = smoothstep(uRing - w, uRing, d) * (1.0 - smoothstep(uRing, uRing + w * 0.5, d)) * (1.0 - uRing * 0.85);
  } else {
    a = 1.0 - smoothstep(0.62, 1.0, d);
  }
  if (a <= 0.003) discard;
  vec3 c = uRing > 0.0 ? uColor.rgb : mix(uColor.rgb, vec3(1.0, 0.97, 0.9), (1.0 - smoothstep(0.0, 0.55, d)) * 0.55);
  o = vec4(c, a * uColor.a);
}`;

function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const uniforms = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(p, i).name;
    uniforms[name] = gl.getUniformLocation(p, name);
  }
  return { p, u: uniforms, aPos: gl.getAttribLocation(p, 'aPos') };
}

export function lonLatToXyz(lonDeg, latDeg, out, o = 0) {
  const lon = lonDeg * RAD, lat = latDeg * RAD, c = Math.cos(lat);
  out[o] = c * Math.sin(lon); out[o + 1] = Math.sin(lat); out[o + 2] = c * Math.cos(lon);
  return out;
}

/** Decode a geo .bin file into rings of [lon, lat] typed pairs. */
export function decodeRings(buffer) {
  const view = new DataView(buffer);
  const count = view.getUint32(0, true);
  const lens = new Uint32Array(buffer, 4, count);
  const pts = new Int16Array(buffer, 4 + count * 4);
  const rings = [];
  let o = 0;
  for (let i = 0; i < count; i++) {
    const ring = new Float32Array(lens[i] * 2);
    for (let j = 0; j < lens[i]; j++) {
      ring[j * 2] = pts[o++] / 32767 * 180;
      ring[j * 2 + 1] = pts[o++] / 32767 * 90;
    }
    rings.push(ring);
  }
  return rings;
}

// Rings -> line segments on the sphere. Natural Earth cuts polygons at the
// date line and closes Antarctica along the pole; those edges are not coast.
function segments(rings, closed) {
  const out = [];
  const a = [0, 0, 0], b = [0, 0, 0];
  const artificial = (lon1, lat1, lon2, lat2) =>
    (Math.abs(lon1) > 179.98 && Math.abs(lon2) > 179.98) || (lat1 < -89.9 && lat2 < -89.9);
  for (const r of rings) {
    const n = r.length / 2;
    const last = closed ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const j = (i + 1) % n;
      if (artificial(r[i * 2], r[i * 2 + 1], r[j * 2], r[j * 2 + 1])) continue;
      lonLatToXyz(r[i * 2], r[i * 2 + 1], a);
      lonLatToXyz(r[j * 2], r[j * 2 + 1], b);
      out.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
  }
  return new Float32Array(out);
}

function landTexture(gl, land, lakes) {
  const max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const big = max >= 8192 && (navigator.deviceMemory ?? 4) >= 8 && !matchMedia('(pointer: coarse)').matches;
  const W = big ? 8192 : 4096, H = W / 2;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const trace = (rings) => {
    ctx.beginPath();
    for (const r of rings) {
      for (let i = 0; i < r.length; i += 2) {
        const x = (r[i] + 180) / 360 * W, y = (90 - r[i + 1]) / 180 * H;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
  };
  ctx.fillStyle = '#fff';
  trace(land); ctx.fill('evenodd');
  ctx.fillStyle = '#000';
  trace(lakes); ctx.fill('nonzero');

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, cv);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  return tex;
}

/** Where the sun is overhead right now, as a globe-space unit vector (approximate). */
export function sunVector(date = new Date()) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = (date.getTime() - start) / 86400000;
  const decl = -23.44 * Math.cos(TAU * (dayOfYear + 10) / 365);
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60;
  return lonLatToXyz(-15 * (hours - 12), decl, [0, 0, 0]);
}

export class Globe {
  #layers = new Map(); // name -> { buf, count }

  constructor(canvas, geo) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.canvas = canvas;
    this.quad = program(gl, QUAD_VS, QUAD_FS);
    this.line = program(gl, SURF_VS, LINE_FS);
    this.point = program(gl, SURF_VS, POINT_FS);

    this.quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    this.tex = landTexture(gl, geo.land, geo.lakes);
    this.setLayer('coast', segments(geo.land, true));
    this.setLayer('lakes', segments(geo.lakes, true));
    this.setLayer('borders', segments(geo.borders, false));

    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
  }

  /** Upload a named set of xyz positions (lines or points). */
  setLayer(name, xyz) {
    const gl = this.gl;
    let layer = this.#layers.get(name);
    if (!layer) { layer = { buf: gl.createBuffer(), count: 0 }; this.#layers.set(name, layer); }
    gl.bindBuffer(gl.ARRAY_BUFFER, layer.buf);
    gl.bufferData(gl.ARRAY_BUFFER, xyz, gl.DYNAMIC_DRAW);
    layer.count = xyz.length / 3;
  }

  resize(cssW, cssH) {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(cssW * this.dpr)), h = Math.max(1, Math.round(cssH * this.dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.gl.viewport(0, 0, w, h);
  }

  #camera(prog, cam) {
    const gl = this.gl;
    gl.useProgram(prog.p);
    gl.uniformMatrix3fv(prog.u.uRot, false, cam.rot);
    gl.uniform1f(prog.u.uDist, cam.dist);
    gl.uniform2f(prog.u.uScale, cam.scale[0], cam.scale[1]);
  }

  #draw(prog, name, mode) {
    const gl = this.gl;
    const layer = this.#layers.get(name);
    if (!layer || !layer.count) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, layer.buf);
    gl.enableVertexAttribArray(prog.aPos);
    gl.vertexAttribPointer(prog.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(mode, 0, layer.count);
  }

  /** view: { dim, pulse, sun } */
  render(cam, view) {
    const gl = this.gl;

    this.#camera(this.quad, cam);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(this.quad.u.uLand, 0);
    gl.uniform3fv(this.quad.u.uSun, view.sun);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.enableVertexAttribArray(this.quad.aPos);
    gl.vertexAttribPointer(this.quad.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Borders and lake shores fade in as you come closer.
    const near = Math.max(0, Math.min(1, (2.6 - cam.h) / 1.8));
    this.#camera(this.line, cam);
    gl.uniform1f(this.line.u.uSize, 0);
    gl.uniform4f(this.line.u.uColor, 0.62, 0.70, 1.0, 0.10 + 0.30 * near);
    this.#draw(this.line, 'borders', gl.LINES);
    gl.uniform4f(this.line.u.uColor, 0.62, 0.72, 1.0, 0.25 * near);
    this.#draw(this.line, 'lakes', gl.LINES);
    gl.uniform4f(this.line.u.uColor, 0.70, 0.78, 1.0, 0.55);
    this.#draw(this.line, 'coast', gl.LINES);

    const size = Math.max(2.6, Math.min(10, 2.6 * (3.6 / cam.h) ** 0.36)) * this.dpr;
    this.#camera(this.point, cam);
    gl.uniform1f(this.point.u.uRing, 0);
    gl.uniform1f(this.point.u.uSize, size);
    gl.uniform4f(this.point.u.uColor, 1.0, 0.71, 0.33, view.dim ? 0.22 : 0.9);
    this.#draw(this.point, 'stations', gl.POINTS);
    if (view.dim) {
      gl.uniform1f(this.point.u.uSize, size * 1.25);
      gl.uniform4f(this.point.u.uColor, 1.0, 0.71, 0.33, 1);
      this.#draw(this.point, 'matches', gl.POINTS);
    }
    gl.uniform1f(this.point.u.uSize, size * 1.5);
    gl.uniform4f(this.point.u.uColor, 1.0, 0.42, 0.50, 1);
    this.#draw(this.point, 'saved', gl.POINTS);

    gl.uniform1f(this.point.u.uSize, size * 1.9);
    gl.uniform4f(this.point.u.uColor, 1, 1, 1, 1);
    this.#draw(this.point, 'chosen', gl.POINTS);
    gl.uniform1f(this.point.u.uSize, size * 9);
    gl.uniform1f(this.point.u.uRing, view.pulse);
    gl.uniform4f(this.point.u.uColor, 1.0, 0.78, 0.45, 1);
    this.#draw(this.point, 'chosen', gl.POINTS);
  }
}
