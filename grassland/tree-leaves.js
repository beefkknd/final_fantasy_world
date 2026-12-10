// The crown: cards of painted leaves, fixed in space (each turned its own way, not toward the eye), filling the
// leaf clusters at the branches' ends. The crown's light is worked out once per card from the clusters as soft balls:
// how much leaf lies between the card and the sun (sunT), how much sky it sees (ao), and a normal that is the
// crown's lobes' rather than the card's own, so the mass shades as rounded lobes on a rounded crown.
import * as THREE from 'three';
import { rng } from './tree-form.js';
import { windFor } from './tree-wood.js';

const SIGMA_SUN = 0.55;   // per metre of cluster the sun crosses: a ray through one cluster's middle keeps about 20%
const SIGMA_SKY = 0.3;

// Length of the ray p + t d (t > 0) inside a ball.
function chord(p, d, c, r) {
  const ox = p.x - c.x, oy = p.y - c.y, oz = p.z - c.z;
  const b = ox * d.x + oy * d.y + oz * d.z, cc = ox * ox + oy * oy + oz * oz - r * r, disc = b * b - cc;
  if (disc <= 0) return 0;
  const s = Math.sqrt(disc);
  return Math.max(0, -b + s - Math.max(0, -b - s));
}
const depth = (p, d, blobs) => blobs.reduce((a, bl) => a + chord(p, d, bl.c, bl.r), 0);

// Directions the sky light comes from (the upper half and the horizon), for ao.
const SKY = [];
for (let k = 0; k < 10; k++) {
  const el = k < 1 ? 0 : k < 5 ? 0.55 : 1.2, az = k * 2.4;
  SKY.push(new THREE.Vector3(Math.cos(az) * Math.sin(el), Math.cos(el), Math.sin(az) * Math.sin(el)));
}

export function leafGeometry(trees, sunDir, perM2 = 85) {
  const it = leafSteps(trees, sunDir, perM2);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}
// the same, pausing (yielding) about every 8 ms so the page can draw frames between
export function* leafSteps(trees, sunDir, perM2 = 85) {
  const out = { centre: [], u: [], v: [], n: [], card: [], branch: [], sway: [], pos: [], idx: [] };
  let vtx = 0, cards = 0, t0 = performance.now();
  for (let ti = 0; ti < trees.length; ti++) {
    const t = trees[ti];
    const r = rng(t.seed * 31 + 7), s = t.s;
    const blobs = t.clusters.map((c) => ({ c: c.c, r: c.r }));
    const branchA = new Float32Array(4), swayA = new Float32Array(2);
    for (const cl of t.clusters) {
      if (performance.now() - t0 > 8) { yield; t0 = performance.now(); }
      const b = t.branches[cl.branch];
      const n = Math.round(perM2 * cl.r * cl.r);
      for (let k = 0; k < n; k++) {
        // more cards toward the cluster's surface, the cluster a little flatter underneath
        const z = r() * 2 - 1, a = r() * 6.2832, q = Math.sqrt(1 - z * z), rr = cl.r * Math.pow(r(), 0.18);
        const p = new THREE.Vector3(Math.cos(a) * q * rr, z * rr * (z > 0 ? 0.85 : 0.65), Math.sin(a) * q * rr).add(cl.c);
        const e = t.env.f(p);
        if (e > 1.12 || e < 0.45) continue;
        // lobe normal (soft union of the clusters) and the crown's
        const nb = new THREE.Vector3();
        for (const bl of blobs) {
          const d = p.clone().sub(bl.c), l = d.length() / bl.r;
          nb.addScaledVector(d.normalize(), Math.exp(-2 * l * l));
        }
        const ne = new THREE.Vector3(t.env.f(p.clone().add(new THREE.Vector3(0.05, 0, 0))) - e, t.env.f(p.clone().add(new THREE.Vector3(0, 0.05, 0))) - e, t.env.f(p.clone().add(new THREE.Vector3(0, 0, 0.05))) - e).normalize();
        const N = nb.normalize().multiplyScalar(0.6).addScaledVector(ne, 0.4).normalize();
        // read a little outside the card along its lobe, so neighbouring cards share their light (smooth lobes, not
        // a speckle of lit and unlit cards)
        const ps = p.clone().addScaledVector(N, 0.4 * s), pa = p.clone().addScaledVector(N, 0.25 * s);
        const sunT = Math.exp(-SIGMA_SUN * depth(ps, sunDir, blobs));
        const ao = SKY.reduce((acc, d) => acc + Math.exp(-SIGMA_SKY * depth(pa, d, blobs)), 0) / SKY.length;
        // the card itself: facing out of its cluster, turned at random
        const face = p.clone().sub(cl.c).normalize().addScaledVector(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5), 1.6).normalize();
        const t0 = Math.abs(face.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        const U = t0.cross(face).normalize(), W = face.clone().cross(U), rot = r() * 6.2832;
        const size = (0.2 + r() * 0.1) * s;
        const u = U.clone().multiplyScalar(Math.cos(rot)).addScaledVector(W, Math.sin(rot)).multiplyScalar(size);
        const v = face.clone().cross(u);
        // rides its branch at the nearest point, as a twig's leaves do
        let best = 0, bd = Infinity;
        for (let i = 0; i < b.pts.length; i++) { const d = b.pts[i].distanceToSquared(p); if (d < bd) { bd = d; best = i; } }
        windFor(t, ti, b, best / (b.pts.length - 1), branchA, swayA, 0);
        swayA[1] = 1;
        const rnd = r();
        for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          out.pos.push(cx, cy, 0); out.centre.push(p.x, p.y, p.z);
          out.u.push(u.x, u.y, u.z); out.v.push(v.x, v.y, v.z); out.n.push(N.x, N.y, N.z);
          out.card.push(rnd, ao, sunT, ti + 0.5 * cl.branch / t.branches.length);
          out.branch.push(...branchA); out.sway.push(...swayA);
        }
        out.idx.push(vtx, vtx + 1, vtx + 2, vtx, vtx + 2, vtx + 3); vtx += 4; cards++;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute('aCentre', new THREE.Float32BufferAttribute(out.centre, 3));
  g.setAttribute('aU', new THREE.Float32BufferAttribute(out.u, 3));
  g.setAttribute('aV', new THREE.Float32BufferAttribute(out.v, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(out.n, 3));
  g.setAttribute('aCard', new THREE.Float32BufferAttribute(out.card, 4));
  g.setAttribute('aBranch', new THREE.Float32BufferAttribute(out.branch, 4));
  g.setAttribute('aSway', new THREE.Float32BufferAttribute(out.sway, 2));
  g.setIndex(out.idx);
  g.userData.cards = cards;
  return g;
}

