// One blade as a triangle strip: pairs of vertices up the blade and one tip vertex.
// position.x = t (0 root .. 1 tip), position.y = side (-1 left, +1 right, 0 tip). The shader bends it.
import * as THREE from 'three';

// Rows sit closer near the tip, where most of the bend is.
export const LOD_ROWS = [
  [0, 0.25, 0.47, 0.65, 0.8, 0.91], // 6 pairs + tip = 13 vertices, 11 triangles (the video's blade)
  [0, 0.6],                         // 2 pairs + tip = 5 vertices, 3 triangles
  [0],                              // 1 pair + tip = 3 vertices, 1 triangle
  [0, 0.42, 0.72],                  // 3 pairs + tip = 7 vertices, 5 triangles: 5 to 10 m when the detail is lowered
];
// Which detail a tile group draws, by its nearest edge (tiles.js BAND). The cost is mostly triangles to set up and
// rasterise, not shader maths: a blade a few pixels tall gains nothing from 11 triangles.
// near13: how far the full 13-vertex blade reaches (10 m; the lowered detail takes it to 5 m, the 7-vertex blade after)
export const lodAt = (nearEdge, near13 = 10) => (nearEdge < near13 ? 0 : nearEdge < 10 ? 3 : nearEdge < 60 ? 1 : 2);
// What each detail is used for, in plain words (the One blade view).
export const LOD_USE = ['near, to 10 m: the blade in the video', '10 to 60 m', 'past 60 m, drawn about a pixel wide'];

// pack > 1 puts several blades in one instance (position.z = which one). A 3-vertex blade alone wastes most of a
// GPU vertex batch, so far blades go in tens; the shader turns (instance, z) back into one blade number.
export const PACK = [2, 6, 10, 4];

// The shader's width profile is (1 - t)^0.6, whose true area is 1 / 1.6. Fewer rows cut corners off it (the
// 3-vertex blade has 20% less area), and that lost cover showed as a stepped line where tile groups change LOD, so
// each geometry carries a width factor that gives back the area.
const TRUE_AREA = 1 / 1.6;
function outlineArea(rows) {
  const t = [...rows, 1];
  let a = 0;
  for (let i = 0; i < t.length - 1; i++) {
    const w0 = Math.pow(1 - t[i], 0.6), w1 = i + 1 === t.length - 1 ? 0 : Math.pow(1 - t[i + 1], 0.6);
    a += ((w0 + w1) / 2) * (t[i + 1] - t[i]);
  }
  return a;
}

export function bladeGeometry(rows, pack = 1) {
  const one = [];
  for (const t of rows) one.push(t, -1, 0, t, 1, 0);
  one.push(1, 0, 0);
  const nv = one.length / 3;
  const tri = [];
  for (let r = 0; r < rows.length - 1; r++) {
    const a = 2 * r, b = a + 1, c = a + 2, d = a + 3;
    tri.push(a, b, d, a, d, c);
  }
  const last = 2 * (rows.length - 1);
  tri.push(last, last + 1, nv - 1);
  const pos = [], idx = [];
  for (let k = 0; k < pack; k++) {
    for (let v = 0; v < nv; v++) pos.push(one[3 * v], one[3 * v + 1], k);
    for (const i of tri) idx.push(i + k * nv);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.instanceCount = 0;
  Object.assign(g, { pack, bladeTris: tri.length / 3, bladeVerts: nv, widthMul: TRUE_AREA / outlineArea(rows) });
  return g;
}

export const bladeStats = (g) => ({ vertices: g.attributes.position.count, triangles: g.index.count / 3 });
