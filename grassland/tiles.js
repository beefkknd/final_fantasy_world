// Which ground tiles get grass this frame, in which group, nearest first.
// Groups by distance to the camera (in 3D, so a high camera gets far-detail blades below it), nearest first; each
// group is one instanced draw with its own blade detail. With blend > 0 a group's edge is not a tile edge: tiles
// near it go into both groups and each blade keeps the one its own jittered distance picks (grass.js), so the
// change of detail is scattered blade by blade instead of following 4 m squares. Off by default: since each detail
// carries the same blade area, stills show no step either way, and sharing tiles cost about 1 ms (home, Retina).
import * as THREE from 'three';
import { terrainH, densAt } from './field-math.js';

export const TILE = 4;              // metres
// Group edges, metres. A group draws as many blades per tile as its nearest edge needs, and blades beyond the falloff
// stop early in the shader but still cost their vertices, so narrow groups waste less: 5 m to 60 m, then 10 m (the
// home view's instances went from 5.2 M to 4.1 M, the same blades drawn). 10 and 60 must stay edges: the blade
// detail changes there (blade.js lodAt), and 5 where lowered detail moves it. ?bands=10,30,60,90,120 gives the old groups back.
const BAND_Q = new URLSearchParams(globalThis.location?.search || '').get('bands');
export const BAND = BAND_Q ? BAND_Q.split(',').map(Number)
  : [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 70, 80, 90, 100, 110, 120, 130, 140];
export const GROUPS = BAND.length + 1;
// each group's nearest edge (the blade detail it draws follows it)
export const groupNearEdge = (g) => (g === 0 ? 0 : BAND[g - 1]);
const FLOWER_REACH = 55;            // metres; flowers fade out by 50 m in their shader
const MARGIN = 1.0;                 // tile bounds padding (bent blades lean outside their tile)

const frustum = new THREE.Frustum();
const projView = new THREE.Matrix4();
const box = new THREE.Box3();
const bounds = new Map();

function tileBounds(i, j) {
  const key = i * 73856093 ^ j * 19349663;
  let b = bounds.get(key);
  if (!b) {
    const x0 = i * TILE, z0 = j * TILE;
    let lo = Infinity, hi = -Infinity;
    for (const [a, c] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]]) {
      const h = terrainH(x0 + a * TILE, z0 + c * TILE);
      lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    b = [lo - 0.3, hi + 1.3];
    bounds.set(key, b);
  }
  return b;
}

// Each group's distance range [near, far) as the shader tests it, before the per-blade jitter of +-BLEND/2.
export const groupRange = (g) => [g === 0 ? -1e9 : BAND[g - 1], g === BAND.length ? 1e9 : BAND[g]];

// Blades per tile in each group. With falloff, a group only needs as many blades as the density at its nearest edge.
export function groupCounts(full, falloff, fullDist, radius, blend) {
  return [0, ...BAND].map((edge) => (falloff ? Math.ceil(full * densAt(Math.max(edge - blend / 2 - MARGIN, 0), fullDist, radius)) : full));
}

export function buildTileList(camera, radius, cull, out, texW, blend) {
  camera.updateMatrixWorld();
  projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(projView);
  const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
  const i0 = Math.floor((cx - radius) / TILE), i1 = Math.floor((cx + radius) / TILE);
  const j0 = Math.floor((cz - radius) / TILE), j1 = Math.floor((cz + radius) / TILE);
  const groups = Array.from({ length: GROUPS }, () => []);
  const flowerTiles = [];
  let considered = 0;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x0 = i * TILE, z0 = j * TILE;
    const dx = Math.max(x0 - cx, 0, cx - x0 - TILE), dz = Math.max(z0 - cz, 0, cz - z0 - TILE);
    const dmin = Math.hypot(dx, dz);
    if (dmin > radius) continue;
    const [lo, hi] = tileBounds(i, j);
    const d3 = Math.hypot(dmin, Math.max(0, cy - hi, lo - cy));
    if (d3 > radius) continue;           // the reach is a true distance, as a blade's size on screen is
    considered++;
    if (cull) {
      box.min.set(x0 - MARGIN, lo, z0 - MARGIN); box.max.set(x0 + TILE + MARGIN, hi, z0 + TILE + MARGIN);
      if (!frustum.intersectsBox(box)) continue;
    }
    let g = 0;
    // farthest point of the tile, for the groups it reaches into
    const fx = Math.max(Math.abs(x0 - cx), Math.abs(x0 + TILE - cx)), fz = Math.max(Math.abs(z0 - cz), Math.abs(z0 + TILE - cz));
    const d3far = Math.hypot(fx, fz, Math.max(Math.abs(cy - hi), Math.abs(cy - lo)));
    if (blend > 0) {
      for (let g = 0; g < GROUPS; g++) {
        const [near, far] = groupRange(g);
        if (d3 - MARGIN < far + blend / 2 && d3far + MARGIN >= near - blend / 2) groups[g].push(d3, i, j);
      }
    } else {
      let g = 0;
      while (g < BAND.length && d3 >= BAND[g] - MARGIN) g++;
      groups[g].push(d3, i, j);
    }
    if (d3 < FLOWER_REACH) flowerTiles.push(i, j);
  }
  let slot = 0;
  const n = groups.map(() => 0);
  for (let g = 0; g < GROUPS; g++) {
    const list = groups[g];
    const order = [];
    for (let k = 0; k < list.length; k += 3) order.push(k);
    order.sort((a, b) => list[a] - list[b]);          // nearest first: hidden blades fail the depth test early
    for (const k of order) {
      if (slot >= out.length / 4) break;
      const o = slot * 4, i = list[k + 1], j = list[k + 2];
      out[o] = i * TILE; out[o + 1] = j * TILE; out[o + 2] = i; out[o + 3] = j;
      slot++; n[g]++;
    }
  }
  // flowers get each tile once, after the grass slots
  const flowerOffset = slot;
  for (let k = 0; k < flowerTiles.length && slot < out.length / 4; k += 2, slot++) {
    const o = slot * 4, i = flowerTiles[k], j = flowerTiles[k + 1];
    out[o] = i * TILE; out[o + 1] = j * TILE; out[o + 2] = i; out[o + 3] = j;
  }
  return { n, considered, texW, flowerOffset, flowerTiles: slot - flowerOffset };
}
