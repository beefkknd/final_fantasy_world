// JS twins of the GLSL in glsl.js (terrain, hash, wind), plus the baked wind picture.
import * as THREE from 'three';

export const WIND_SIZE = 256;

export function hash2u(x, y) {
  let h = (Math.imul(x >>> 0, 0x8da6b343) ^ Math.imul(y >>> 0, 0xd8163841)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The land (GLSL twin terrainHG in glsl.js): low waves scaled by `waves`, then hills, each
// [centre x, z, along x, z, spread across, spread along (m, one sigma), height m], then the far ring of low hills
// (centre x, z, where it starts and is full, base height, swing). One big hill fills the home view (round 6).
export const TERRAIN = {
  waves: 0.25,
  swells: [[40, -150, 1, 0.22, 60, 105, 24], [-230, -380, 1, -0.2, 90, 160, 30]],
  far: [0, -60, 260, 700, 10, 9],
};
export function terrainH(x, z) {
  let h = TERRAIN.waves * (1.6 * Math.sin(x * 0.021 + 0.7) * Math.cos(z * 0.017 - 0.3)
        + 0.9 * Math.sin(x * 0.047 - z * 0.031 + 1.9)
        + 0.35 * Math.sin(x * 0.11 + z * 0.083));
  for (const [cx, cz, ax, az, sa, sb, a] of TERRAIN.swells) {
    const L = Math.hypot(ax, az), dx = x - cx, dz = z - cz;
    const v = (dx * ax + dz * az) / L, u = (-dx * az + dz * ax) / L;
    h += a * Math.exp(-0.5 * (u * u / (sa * sa) + v * v / (sb * sb)));
  }
  const [fx, fz, r0, r1, base, amp] = TERRAIN.far;
  const far = smooth(r0, r1, Math.hypot(x - fx, z - fz));
  h += far * (base + amp * Math.sin(x * 0.006 + 1.3) * Math.cos(z * 0.0045));
  return h;
}

// The land baked for the blades: height and slope (dh/dx, dh/dz) every TERRAIN_PIC.step metres over a square of
// TERRAIN_PIC.size metres centred on the origin, read bilinearly in the blade shader instead of the full sum per
// vertex (about 0.9 ms from 35 m up). Within 1.5 cm of terrainH; outside the square the shader uses the sum.
export const TERRAIN_PIC = { n: 512, size: 2048 };
export function makeTerrainPicture() {
  const { n, size } = TERRAIN_PIC, step = size / n, e = 0.25;
  const data = new Float32Array(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * step - size / 2, z = (j + 0.5) * step - size / 2, k = (j * n + i) * 4;
    data[k] = terrainH(x, z);
    data[k + 1] = (terrainH(x + e, z) - terrainH(x - e, z)) / (2 * e);
    data[k + 2] = (terrainH(x, z + e) - terrainH(x, z - e)) / (2 * e);
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.FloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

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
export function windMathRaw(u, v) {
  return 0.5 + 0.62 * gnoise(u, v, 4, 11) + 0.3 * gnoise(u, v, 8, 23) + 0.14 * gnoise(u, v, 16, 37) + 0.07 * gnoise(u, v, 32, 53);
}

// The one black-and-white noise picture: windMathRaw baked at pixel centres.
export function makeWindPicture() {
  const n = WIND_SIZE, data = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    data[y * n + x] = Math.round(255 * Math.min(1, Math.max(0, windMathRaw((x + 0.5) / n, (y + 0.5) / n))));
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return { tex, data };
}

export const WIND_LO = 0.33, WIND_HI = 0.7;

// travel: metres the picture has slid along the wind (the speed summed over time).
export function windUV(x, z, t, dir, travel) {
  const along = x * dir.x + z * dir.y, across = -x * dir.y + z * dir.x;
  return [(along - travel) / 34, across / 90 + t * 0.003];
}

// Bilinear read of the picture, as the GPU does (repeat wrap). Returns the shaped wind 0..1.
export function sampleWind(data, x, z, t, dir, travel) {
  const n = WIND_SIZE;
  const [u, v] = windUV(x, z, t, dir, travel);
  const fx = u * n - 0.5, fy = v * n - 0.5;
  const i = Math.floor(fx), j = Math.floor(fy), ax = fx - i, ay = fy - j;
  const at = (a, b) => data[(((b % n) + n) % n) * n + (((a % n) + n) % n)] / 255;
  const raw = (at(i, j) * (1 - ax) + at(i + 1, j) * ax) * (1 - ay) + (at(i, j + 1) * (1 - ax) + at(i + 1, j + 1) * ax) * ay;
  return smooth(WIND_LO, WIND_HI, raw);
}

// Share of blades drawn at distance d: all of them within fullDist (where a blade is still about a pixel wide),
// then 1/d, while the shader widens each kept blade by the same factor (widthAt). Past half the radius the blades
// have taken on the ground's far colour and only add texture, so most of them are dropped without widening the rest.
// Same formulas in grass.js GLSL.
export const widthAt = (d, fullDist) => Math.max(1, d / fullDist);
export const densAt = (d, fullDist, radius) => (1 / widthAt(d, fullDist)) * (1 - 0.9 * smooth(radius * 0.5, radius * 0.9, d));
