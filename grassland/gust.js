// The springy wind (Mira's recipe, research/kb/tech-soft-wind-motion.md, adapted from wind-study/wind-field.js):
// a gust picture that slides downwind with each blade's damped-spring answer baked in, the bend table, and JS twins
// of the air for the things in the air and the probes. The GLSL side is in wind.js.
import * as THREE from 'three';
import { hash2u } from './field-math.js';
import { summoned, SUMMON } from './wish-gust.js';   // wish-study hook: a gust sent by the wish
SUMMON.inMood = true;

export const GUST_TILE = 48;        // metres one gust picture covers, along and across
export const GUST_SPEED = 3.2;      // m/s the picture slides at speed x1 (canopy-top wind ~2.5-5 m/s in field data)
export const GUST_SIZE = 256;       // texels: 0.19 m each
export const F0 = [0.85, 1.35];     // blade natural frequencies baked in R and G (Hz); each blade mixes the two
export const ZETA = 0.18;           // damping ratio (plants measured ~0.09; a little more reads calmer)
// The second read is the same picture at 0.78 of the size sliding at 0.78 of the speed, so the baked spring keeps
// its timing in both and the two periods (48 m, 37 m along; 48 m, 30 m across) never line up into a visible repeat.
export const B_ALONG = 0.78, B_ACROSS = 0.63;
export const LANE_LEN = 150, LANE_WID = 60;   // metres per noise period (gnoise P=4: lanes ~38 m long, ~15 m wide)
export const MOOD_FRONT = 4.5;      // m/s a lull or a gusty spell travels across the field
export const BEND_GAIN = 1.7, BEND_MAX = 2.1;  // tip angle = |tilt| x gain, radians, capped

function gnoise(u, v, P, salt) {
  const x = u * P, y = v * P;
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const q = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const ux = q(fx), uy = q(fy);
  const m = (a) => ((a % P) + P) % P;
  const i0 = m(i), j0 = m(j), i1 = (i0 + 1) % P, j1 = (j0 + 1) % P;
  const g = (a, b, dx, dy) => { const ang = hash2u(a + salt, b) * (6.2831853 / 4294967296); return Math.cos(ang) * dx + Math.sin(ang) * dy; };
  const a = g(i0, j0, fx, fy), b = g(i1, j0, fx - 1, fy), c = g(i0, j1, fx, fy - 1), d = g(i1, j1, fx - 1, fy - 1);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

// Gust push: puffs about 12 m across with 6 m and 3 m detail; octave weights 1 : 0.8 : 0.63 (turbulence spectrum).
const gustRaw = (u, v) => Math.max(0, 0.45 + 0.8 * (gnoise(u, v, 4, 101) + 0.8 * gnoise(u, v, 8, 202) + 0.63 * gnoise(u, v, 16, 303)));

// Damped spring impulse response, scaled so a steady push gives a steady bend of the same size.
function kernel(f0, zeta, dt, n) {
  const w0 = 2 * Math.PI * f0, wd = w0 * Math.sqrt(1 - zeta * zeta);
  const h = new Float32Array(n);
  let sum = 0;
  for (let k = 0; k < n; k++) { const t = (k + 0.5) * dt; h[k] = Math.exp(-zeta * w0 * t) * Math.sin(wd * t); sum += h[k]; }
  for (let k = 0; k < n; k++) h[k] /= sum;
  return h;
}

// Box-filtered levels down to 1x1 (repeat wrap), so the far meadow and the ground read averaged gusts.
function mipChain(out, n) {
  const levels = [{ data: out, width: n, height: n }];
  let src = out, s = n;
  while (s > 1) {
    const h = s >> 1, dst = new Float32Array(h * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) for (let c = 0; c < 4; c++) {
      const at = (a, b) => src[(b * s + a) * 4 + c];
      dst[(y * h + x) * 4 + c] = 0.25 * (at(2 * x, 2 * y) + at(2 * x + 1, 2 * y) + at(2 * x, 2 * y + 1) + at(2 * x + 1, 2 * y + 1));
    }
    levels.push({ data: dst, width: h, height: h });
    src = dst; s = h;
  }
  return levels;
}
const toHalf = (f) => { const a = new Uint16Array(f.length); for (let k = 0; k < f.length; k++) a[k] = THREE.DataUtils.toHalfFloat(f[k]); return a; };

// RGBA half float: R, G = spring answer at F0[0], F0[1]; B = raw push (things in the air); A = 1.
// speed: the m/s the picture will slide at, so a texel's worth of slide is the right number of seconds.
export function bakeGust(speed = GUST_SPEED, tex = null) {
  const t0 = performance.now();
  const n = GUST_SIZE, raw = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) raw[y * n + x] = gustRaw((x + 0.5) / n, (y + 0.5) / n);
  const dt = (GUST_TILE / n) / speed;
  const kernels = F0.map((f) => kernel(f, ZETA, dt, Math.ceil(5 / (ZETA * 2 * Math.PI * f) / dt)));
  const out = new Float32Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    const row = y * n;
    for (let x = 0; x < n; x++) {
      const o = (row + x) * 4;
      for (let c = 0; c < 2; c++) {
        const h = kernels[c]; let s = 0;
        // texel x + k passed this spot k texels' worth of time ago (the picture slides toward lower x)
        for (let k = 0; k < h.length; k++) s += h[k] * raw[row + ((x + k) % n)];
        out[o + c] = s;
      }
      out[o + 2] = raw[row + x]; out[o + 3] = 1;
    }
  }
  const mips = mipChain(out, n).map((l) => ({ data: toHalf(l.data), width: l.width, height: l.height }));
  if (!tex) {
    tex = new THREE.DataTexture(mips[0].data, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = false;
  }
  tex.image = { data: mips[0].data, width: n, height: n };
  tex.mipmaps = mips;
  tex.needsUpdate = true;
  return { tex, raw, out, speed, bakeMs: +(performance.now() - t0).toFixed(1), taps: kernels.map((h) => h.length) };
}

// Bend table: where a point at height fraction t sits on a blade of unit length whose bend angle grows as
// theta * s^1.5 (stiff root, length kept). RG = (out along the bend, up). 64 angles x 33 heights.
export const ARC_TH = 64, ARC_T = 33;
export function makeArcTable() {
  const data = new Float32Array(ARC_TH * ARC_T * 4);
  for (let j = 0; j < ARC_T; j++) for (let i = 0; i < ARC_TH; i++) {
    const th = (i / (ARC_TH - 1)) * BEND_MAX, t = j / (ARC_T - 1);
    let x = 0, y = 0;
    const N = 200, ds = t / N;
    for (let k = 0; k < N; k++) { const a = th * Math.pow((k + 0.5) * ds, 1.5); x += Math.sin(a) * ds; y += Math.cos(a) * ds; }
    data.set([x, y, 0, 1], (j * ARC_TH + i) * 4);
  }
  const tex = new THREE.DataTexture(toHalf(data), ARC_TH, ARC_T, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// The slow parts of the air as one small picture, so the shader reads them instead of working three noises out per
// vertex: R lanes (0..1), G direction wander (noise -1..1 as 0..1), B the bend of a gust front (same). Each channel
// is periodic over one unit of its own coordinates, like the noise it replaces (wind.js reads them at their own uv).
export const SLOW_SIZE = 128;
export function makeSlowAir() {
  const n = SLOW_SIZE, data = new Uint8Array(n * n * 4);
  const b = (v) => Math.round(255 * Math.min(1, Math.max(0, v)));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x + 0.5) / n, v = (y + 0.5) / n;
    data.set([b(0.5 + 1.2 * gnoise(u, v, 4, 303)), b(0.5 + 0.5 * gnoise(u, v, 4, 404)), b(0.5 + 0.5 * gnoise(u, v, 4, 505)), 255], (y * n + x) * 4);
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// ---- JS twins of the air (wind.js GLSL), for the things in the air, the overlay and the probes ----
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function gustUVs(x, z, t, dir, travel) {
  const along = x * dir.x + z * dir.y, across = -x * dir.y + z * dir.x;
  return [
    [(along - travel) / GUST_TILE, across / GUST_TILE + t * 0.004],
    [(along / B_ALONG - travel) / GUST_TILE + 0.37, across / (GUST_TILE * B_ACROSS) + 0.61 - t * 0.004],
  ];
}
export function sampleChan(out, u, v, c) {
  const n = GUST_SIZE, fx = u * n - 0.5, fy = v * n - 0.5;
  const i = Math.floor(fx), j = Math.floor(fy), ax = fx - i, ay = fy - j;
  const at = (a, b) => out[((((b % n) + n) % n) * n + (((a % n) + n) % n)) * 4 + c];
  return (at(i, j) * (1 - ax) + at(i + 1, j) * ax) * (1 - ay) + (at(i, j + 1) * (1 - ax) + at(i + 1, j + 1) * ax) * ay;
}
export function lane(x, z, dir, travel) {
  const along = x * dir.x + z * dir.y, across = -x * dir.y + z * dir.x;
  const u = (along - 0.9 * travel) / LANE_LEN, v = across / LANE_WID;
  return Math.min(1, Math.max(0, 0.5 + 1.2 * gnoise(((u % 1) + 1) % 1, ((v % 1) + 1) % 1, 4, 303)));
}
// Lulls and gusty spells: three slow sines (23, 37, 61 s) read at a time delayed by distance upwind, with the front
// bent by a slow noise across the wind so a spell arrives as a ragged edge, not a straight band. MOOD_LO .. MOOD_HI.
// The sum is shaped so that about a quarter of the time is a real lull (the field nearly still for 8 to 15 s) rather
// than a slightly weaker wind (the spells' top is held near the old typical gust, so the gust light keeps its tone): the field settles over about 6 s as the sum falls (MOOD_FALL) and a gust front
// arrives over about 3.5 s as it rises (MOOD_RISE). MOOD_T0 starts the clock in a windy spell, first deep lull ~50 s.
export const MOOD_LO = 0.02, MOOD_HI = 1.1, MOOD_FALL = [0.24, 0.7], MOOD_RISE = [0.36, 0.6], MOOD_T0 = 330;
export function mood(x, z, t, dir) {
  const along = x * dir.x + z * dir.y, across = -x * dir.y + z * dir.x;
  const bend = 40 * gnoise((((across / 400) % 1) + 1) % 1, 0.5, 4, 505);
  const s = t + MOOD_T0 - (along + bend) / MOOD_FRONT;
  const e = 0.5 + 0.22 * Math.sin(s * 0.2732 + 1) + 0.17 * Math.sin(s * 0.1698 + 2) + 0.11 * Math.sin(s * 0.103 + 4);
  const de = 0.0601 * Math.cos(s * 0.2732 + 1) + 0.02887 * Math.cos(s * 0.1698 + 2) + 0.01133 * Math.cos(s * 0.103 + 4);
  const k = smooth(-0.006, 0.006, de);
  return Math.max(MOOD_LO + (MOOD_HI - MOOD_LO) * (k * smooth(MOOD_RISE[0], MOOD_RISE[1], e) + (1 - k) * smooth(MOOD_FALL[0], MOOD_FALL[1], e)),
    summoned(x, z, t, dir));   // wish-study hook: a gust sent by the wish (wish-gust.js)
}

// Push at a root as the near blades feel it (the blade's own spring mix fmix 0..1). style 1 steady, 2/3 varying.
export function pushAt(out, x, z, t, dir, travel, style, fmix = 0.5) {
  const [[u1, v1], [u2, v2]] = gustUVs(x, z, t, dir, travel);
  const sA = sampleChan(out, u1, v1, 0) * (1 - fmix) + sampleChan(out, u1, v1, 1) * fmix;
  const sB = sampleChan(out, u2, v2, 0) * (1 - fmix) + sampleChan(out, u2, v2, 1) * fmix;
  const spring = sA * 0.65 + sB * 0.35;
  const m = style >= 2 ? mood(x, z, t, dir) : 0.8;
  return Math.max(0.45 + (spring - 0.45) * 1.5, 0) * (0.45 + 0.9 * lane(x, z, dir, travel)) * m;
}

// Swirl: the curl of a stream function made of four travelling sine waves (curl noise with sines), riding the wind.
export const SWIRL_WAVES = [
  [0.0, 1.0, 5.5, 0.0, 0.31], [0.72, 0.69, 7.0, 1.3, -0.23], [-0.81, 0.59, 4.3, 2.1, 0.17], [0.34, -0.94, 9.0, 4.0, -0.11],
]; // direction x, z, wavelength m, phase, own drift rad/s
export function swirlVel(x, z, t, dir, travel) {
  const qx = x - dir.x * travel, qz = z - dir.y * travel;
  let gx = 0, gz = 0;
  for (const [dx, dz, L, ph, w] of SWIRL_WAVES) {
    const k = 2 * Math.PI / L, kx = dx * k, kz = dz * k;
    const c = Math.cos(qx * kx + qz * kz + ph + t * w) * (L / 6.3);
    gx += kx * c; gz += kz * c;
  }
  return [gz * 0.5, -gx * 0.5];
}
export { smooth };
