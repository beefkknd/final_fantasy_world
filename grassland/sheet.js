// Copied from wind-study/plastic-sheet.js; the floor follows the terrain. A loose plastic sheet (a flattened bag) as a small cloth: 10 x 12 points, Verlet steps, length constraints, and air
// drag on each triangle taken along its normal: F = 1/2 rho Cd A (n.w)|n.w| n, w = air minus sheet velocity
// (the three.js cloth example pushes along the normal the same way). Mass and size are a real bag film's, so it
// catches up with the air within a few hundredths of a second and settles at about 0.45 m/s face-on: that, and the
// tumbling that comes out of the drag on a bending sheet, is the floating look. About 120 points: cheap on the CPU.
import * as THREE from 'three';

const NX = 10, NY = 12, W = 0.38, H = 0.48;
const MASS = 0.0028 / (NX * NY);          // kg per point: 0.18 m^2 of 15 um polyethylene
const RHO = 1.2, CD = 1.2, SUB = 4, ITER = 3;

export function createSheet(material, start, floorAt, windDir) {
  const geo = new THREE.PlaneGeometry(W, H, NX - 1, NY - 1);
  const pos = geo.attributes.position;
  const n = pos.count;
  const p = new Float32Array(n * 3), q = new Float32Array(n * 3), f = new Float32Array(n * 3);
  const place = (c) => {
    for (let k = 0; k < n; k++) {
      p[3 * k] = c.x + pos.getX(k); p[3 * k + 1] = c.y + pos.getY(k) * 0.3; p[3 * k + 2] = c.z + pos.getY(k) * 0.9 + 0.02 * Math.sin(k);
    }
    q.set(p);
  };
  place(start);
  const links = [];
  const idx = (i, j) => j * NX + i;
  const link = (a, b) => links.push([a, b, Math.hypot(p[3 * a] - p[3 * b], p[3 * a + 1] - p[3 * b + 1], p[3 * a + 2] - p[3 * b + 2])]);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    if (i + 1 < NX) link(idx(i, j), idx(i + 1, j));
    if (j + 1 < NY) link(idx(i, j), idx(i, j + 1));
    if (i + 1 < NX && j + 1 < NY) { link(idx(i, j), idx(i + 1, j + 1)); link(idx(i + 1, j), idx(i, j + 1)); }
    if (i + 2 < NX) link(idx(i, j), idx(i + 2, j));   // a little bending stiffness so it crumples, not folds flat
    if (j + 2 < NY) link(idx(i, j), idx(i, j + 2));
  }
  const tris = geo.index.array;
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  const centre = new THREE.Vector3();

  function step(dt, airAt) {
    if (!(dt > 0)) return;
    const h = Math.min(dt, 1 / 20) / SUB;
    for (let s = 0; s < SUB; s++) {
      f.fill(0);
      // air on each triangle, shared to its three corners; air sampled once at the centre (the sheet is small)
      const [ax, ay, az] = airAt(centre.x, centre.y, centre.z);
      for (let t = 0; t < tris.length; t += 3) {
        const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
        const e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2];
        const e2x = p[c] - p[a], e2y = p[c + 1] - p[a + 1], e2z = p[c + 2] - p[a + 2];
        let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        const len = Math.hypot(nx, ny, nz) || 1e-9, area = len / 2;
        nx /= len; ny /= len; nz /= len;
        const vx = (p[a] - q[a] + p[b] - q[b] + p[c] - q[c]) / (3 * h), vy = (p[a + 1] - q[a + 1] + p[b + 1] - q[b + 1] + p[c + 1] - q[c + 1]) / (3 * h);
        const vz = (p[a + 2] - q[a + 2] + p[b + 2] - q[b + 2] + p[c + 2] - q[c + 2]) / (3 * h);
        const wn = (ax - vx) * nx + (ay - vy) * ny + (az - vz) * nz;
        const F = 0.5 * RHO * CD * area * wn * Math.abs(wn) / 3;
        const tx = (ax - vx) - wn * nx, ty = (ay - vy) - wn * ny, tz = (az - vz) - wn * nz;
        const Ft = 0.5 * RHO * 0.05 * area * Math.hypot(tx, ty, tz) / 3;   // skin friction, much weaker than the face drag
        for (const v of [a, b, c]) { f[v] += F * nx + Ft * tx; f[v + 1] += F * ny + Ft * ty; f[v + 2] += F * nz + Ft * tz; }
      }
      for (let k = 0; k < n * 3; k += 3) {
        for (let d = 0; d < 3; d++) {
          const acc = f[k + d] / MASS - (d === 1 ? 9.8 : 0);
          const cur = p[k + d];
          let v = (cur - q[k + d]) * 0.995;
          v = Math.max(-0.2, Math.min(0.2, v + acc * h * h));   // a guard: no point moves more than 0.2 m a substep
          q[k + d] = cur; p[k + d] = cur + v;
        }
        const fl = floorAt(p[k], p[k + 2]);
        if (p[k + 1] < fl) { p[k + 1] = fl; }          // rests on the grass tops
      }
      for (let it = 0; it < ITER; it++) for (const [a, b, L] of links) {
        const A = 3 * a, B = 3 * b;
        const dx = p[B] - p[A], dy = p[B + 1] - p[A + 1], dz = p[B + 2] - p[A + 2];
        const d = Math.hypot(dx, dy, dz) || 1e-9, k = (d - L) / d * 0.5;
        p[A] += dx * k; p[A + 1] += dy * k; p[A + 2] += dz * k;
        p[B] -= dx * k; p[B + 1] -= dy * k; p[B + 2] -= dz * k;
      }
    }
    centre.set(0, 0, 0);
    for (let k = 0; k < n; k++) centre.x += p[3 * k], centre.y += p[3 * k + 1], centre.z += p[3 * k + 2];
    centre.divideScalar(n);
    pos.array.set(p); pos.needsUpdate = true;
    geo.computeVertexNormals();
  }
  function moveTo(c) {
    const dx = c.x - centre.x, dy = c.y - centre.y, dz = c.z - centre.z;
    for (let k = 0; k < n * 3; k += 3) { p[k] += dx; p[k + 1] += dy; p[k + 2] += dz; q[k] = p[k] - windDir.x * 0.01; q[k + 1] = p[k + 1]; q[k + 2] = p[k + 2] - windDir.y * 0.01; }
    centre.copy(c);
  }
  return { mesh, step, centre, moveTo };
}
