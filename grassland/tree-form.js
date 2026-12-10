// The wood of each tree as a skeleton: branches as polylines with radii, grown inside a crown envelope so the crown's
// overall shape is chosen (wider than tall) and the limbs carry it outward. Three forms (the round-10 trial):
//   oak    short thick trunk, four limbs spreading low and wide, a short leader (the owner's reference)
//   reach  a trunk that leans and sweeps back up, one long low limb reaching out to one side
//   twin   a trunk that splits low into two stems in a V, each with its own half of the crown
// Branch levels: 0 trunk, 1 limb (and the roots, which ride the trunk), 2 branch, 3 twig.
import * as THREE from 'three';
import { terrainH } from './field-math.js';

// [x, z, scale, seed, form]: the near tree on the home view's slope right of centre, a smaller one on the crest left
export const TREE_SPOTS = [
  [27, -40, 1.0, 1, 'oak'], [-62, -118, 0.8, 3, 'reach'],
];


export function rng(seed) {
  let s = (seed * 2654435761) >>> 0;
  return () => ((s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0) >>> 0) / 4294967296;
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

// A unit vector at azimuth az, angle el from vertical.
const dirAt = (az, el) => V(Math.cos(az) * Math.sin(el), Math.cos(el), Math.sin(az) * Math.sin(el));
// Any unit vector square to d.
function perp(d) { const a = Math.abs(d.y) < 0.9 ? UP : V(1, 0, 0); return a.clone().cross(d).normalize(); }

// The crown envelope: an egg around (cx, cy, cz), horizontal radii rx, rz, up to top above cy, down to bottom below.
// inside(p) < 1 inside; the distance a ray from p along d travels before leaving it.
function envelope(e) {
  const f = (p) => {
    const dy = p.y - e.cy, ry = dy > 0 ? e.up : e.down;
    return Math.hypot((p.x - e.cx) / e.rx, dy / ry, (p.z - e.cz) / e.rz);
  };
  const reach = (p, d, max = 20) => {
    let lo = 0, hi = max;
    if (f(p.clone().addScaledVector(d, hi)) < 1) return hi;
    for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (f(p.clone().addScaledVector(d, m)) < 1) lo = m; else hi = m; }
    return lo;
  };
  return { ...e, f, reach };
}

// A path from start along dir: each step the direction turns toward up (up > 0) or down (droop), and wanders.
function grow(start, dir, len, r0, r1, o, r) {
  const step = o.step ?? 0.35, n = Math.max(3, Math.ceil(len / step)), h = len / n;
  const pts = [start.clone()], rad = [r0];
  const d = dir.clone().normalize(), p = start.clone();
  const side = perp(d), side2 = d.clone().cross(side);
  let wa = (r() - 0.5) * 2, wb = (r() - 0.5) * 2;
  for (let k = 1; k <= n; k++) {
    const t = k / n;
    d.addScaledVector(UP, (o.up ?? 0) * h * (o.upLate ? t * 2 : 1));
    d.y -= (o.droop ?? 0) * h * Math.sin(Math.PI * Math.min(1, t * 1.2));
    wa += (r() - 0.5) * 0.8; wb += (r() - 0.5) * 0.8;
    d.addScaledVector(side, (o.wander ?? 0.1) * h * wa).addScaledVector(side2, (o.wander ?? 0.1) * h * wb);
    if (o.pull) d.addScaledVector(o.pull, o.pullK * h);
    d.normalize();
    p.addScaledVector(d, h);
    pts.push(p.clone());
    rad.push(r1 + (r0 - r1) * Math.pow(1 - t, o.taper ?? 1));
  }
  return { pts, rad, len };
}

// Point and radius a share t (0..1) along a branch.
function along(b, t) {
  const f = t * (b.pts.length - 1), i = Math.min(b.pts.length - 2, Math.floor(f)), u = f - i;
  return { p: b.pts[i].clone().lerp(b.pts[i + 1], u), r: b.rad[i] + (b.rad[i + 1] - b.rad[i]) * u, i, u,
    d: b.pts[i + 1].clone().sub(b.pts[i]).normalize() };
}

// One tree's skeleton. Returns branches (with parent, level, where on the parent they leave), leaf clusters, and the
// numbers the rest of the page reads (base, centre, R, height).
export function skeleton(x, z, s, seed, form) {
  const r = rng(seed * 7 + 11), gy = terrainH(x, z), base = V(x, gy, z);
  const branches = [];
  const add = (b) => { b.id = branches.length; branches.push(b); return b; };
  const az0 = r() * Math.PI * 2;
  let env, stems;

  // trunk: from below the ground up to the crown break, with a lean and a slight sweep
  const trunkOf = (len, r0, r1, leanEl, leanAz, o = {}) => {
    const start = base.clone().add(V(0, -0.5 * s, 0));
    const t = grow(start, dirAt(leanAz, leanEl), len + 0.5 * s, r0, r1, { step: 0.3 * s, up: o.up ?? 0.05 / s, wander: 0.04 / s, taper: 0.8, ...o }, r);
    // a flare at the foot: thicker over the first metre, as the roots spread
    t.rad = t.rad.map((v, k) => v * (1 + 0.45 * Math.exp(-Math.max(0, t.pts[k].y - gy) / (0.45 * s))));
    return add({ ...t, level: 0, parent: -1, at: 0 });
  };

  if (form === 'oak') {
    const trunk = trunkOf(2.5 * s, 0.46 * s, 0.36 * s, 0.1, az0);
    const top = trunk.pts.at(-1);
    env = envelope({ cx: top.x + 0.4 * s * Math.cos(az0), cy: top.y + 2.6 * s, cz: top.z + 0.4 * s * Math.sin(az0), rx: 8.2 * s, rz: 7.4 * s, up: 5.6 * s, down: 3.4 * s });
    stems = [];
    const nL = 4;
    for (let k = 0; k < nL; k++) {
      const at = 0.72 + 0.28 * (k / (nL - 1)) + (r() - 0.5) * 0.05;
      const o = along(trunk, Math.min(1, at));
      const az = az0 + k * 2.4 + (r() - 0.5) * 0.5, el = 1.0 - 0.28 * (k / (nL - 1)) + (r() - 0.5) * 0.15;
      const len = (5.8 + r() * 1.4) * s;
      stems.push(add({ ...grow(o.p, dirAt(az, el), len, 0.27 * s, 0.06 * s, { step: 0.35 * s, droop: 0.05 / s, up: 0.09 / s, upLate: true, wander: 0.12 / s }, r), level: 1, parent: trunk.id, at }));
    }
    // a short leader up the middle
    stems.push(add({ ...grow(top, dirAt(az0 + 2, 0.2), 4.2 * s, 0.22 * s, 0.05 * s, { step: 0.35 * s, wander: 0.1 / s }, r), level: 1, parent: trunk.id, at: 1 }));
  } else if (form === 'reach') {
    const leanAz = az0;
    const trunk = trunkOf(3.4 * s, 0.4 * s, 0.3 * s, 0.24, leanAz, { up: 0.12 / s });
    const top = trunk.pts.at(-1);
    // the long low limb reaches out opposite the lean, nearly level, its end turning up
    const reachAz = leanAz + Math.PI + (r() - 0.5) * 0.4;
    env = envelope({ cx: top.x + 1.6 * s * Math.cos(reachAz), cy: top.y + 2.8 * s, cz: top.z + 1.6 * s * Math.sin(reachAz), rx: 7.6 * s, rz: 6.2 * s, up: 5.4 * s, down: 3.8 * s });
    stems = [];
    const lo = along(trunk, 0.62);
    stems.push(add({ ...grow(lo.p, dirAt(reachAz, 1.25), 7.4 * s, 0.25 * s, 0.06 * s, { step: 0.35 * s, droop: 0.03 / s, up: 0.1 / s, upLate: true, wander: 0.1 / s }, r), level: 1, parent: trunk.id, at: 0.62 }));
    for (let k = 0; k < 3; k++) {
      const at = 0.85 + 0.15 * (k / 2);
      const o = along(trunk, at), az = reachAz + 1.9 + k * 2.1 + (r() - 0.5) * 0.4;
      stems.push(add({ ...grow(o.p, dirAt(az, 0.85 - 0.12 * k), (4.6 + r()) * s, 0.21 * s, 0.05 * s, { step: 0.35 * s, droop: 0.03 / s, up: 0.1 / s, upLate: true, wander: 0.12 / s }, r), level: 1, parent: trunk.id, at }));
    }
    stems.push(add({ ...grow(top, dirAt(reachAz, 0.3), 4.6 * s, 0.2 * s, 0.05 * s, { step: 0.35 * s, wander: 0.1 / s, up: 0.05 / s }, r), level: 1, parent: trunk.id, at: 1 }));
  } else { // twin
    const trunk = trunkOf(1.7 * s, 0.5 * s, 0.42 * s, 0.06, az0);
    const top = trunk.pts.at(-1);
    env = envelope({ cx: top.x, cy: top.y + 3.6 * s, cz: top.z, rx: 8.6 * s, rz: 7.0 * s, up: 5.6 * s, down: 3.9 * s });
    stems = [];
    for (const sgn of [-1, 1]) {
      const az = az0 + (sgn > 0 ? 0 : Math.PI) + (r() - 0.5) * 0.3;
      stems.push(add({ ...grow(top, dirAt(az, 0.45), 6.0 * s, 0.33 * s, 0.06 * s, { step: 0.35 * s, wander: 0.08 / s, up: 0.03 / s, droop: 0.02 / s }, r), level: 1, parent: trunk.id, at: 1 }));
      // a lower limb out to the side of the V
      const o = along(trunk, 0.86 + 0.08 * (sgn > 0 ? 0 : 1)), laz = az0 + sgn * Math.PI / 2 + (r() - 0.5) * 0.5;
      stems.push(add({ ...grow(o.p, dirAt(laz, 1.05), (5.0 + r()) * s, 0.22 * s, 0.05 * s, { step: 0.35 * s, droop: 0.04 / s, up: 0.1 / s, upLate: true, wander: 0.12 / s }, r), level: 1, parent: trunk.id, at: 0.9 }));
    }
  }

  // roots: four or five buttresses from the trunk's foot out and down into the ground (ride the trunk)
  const trunk = branches[0], nR = 5;
  for (let k = 0; k < nR; k++) {
    const az = az0 + (k / nR) * Math.PI * 2 + (r() - 0.5) * 0.6, o = along(trunk, 0.12 + r() * 0.04);
    const start = o.p.clone().add(V(0, 0.35 * s, 0));
    add({ ...grow(start, dirAt(az, 2.25 + r() * 0.25), (1.5 + r() * 0.6) * s, trunk.rad[2] * 0.5, 0.05 * s, { step: 0.25 * s, wander: 0.15 / s, droop: 0.15 / s }, r), level: 1, parent: 0, at: 0.12, root: true });
  }

  // branches along each limb (and stem), reaching to the envelope; twigs along those
  const clusters = [];
  const limbsNow = branches.filter((b) => b.level === 1 && !b.root);
  for (const L of limbsNow) {
    const n = Math.max(3, Math.round(L.len / (0.75 * s)));
    let rot = r() * 6.283;
    for (let k = 0; k < n; k++) {
      const at = 0.22 + 0.78 * (k + r() * 0.6) / n, o = along(L, at);
      rot += 2.4 + (r() - 0.5) * 0.6;
      const side = perp(o.d), side2 = o.d.clone().cross(side);
      const out = side.multiplyScalar(Math.cos(rot)).addScaledVector(side2, Math.sin(rot));
      if (out.y < -0.5) out.y = -out.y * 0.4;     // few branches point straight down
      const dir = o.d.clone().multiplyScalar(0.75).addScaledVector(out, 1).addScaledVector(UP, 0.35).normalize();
      const room = env.reach(o.p, dir);
      const len = Math.min(3.8 * s, Math.max(0.7 * s, room * (0.75 + r() * 0.3)));
      const b = add({ ...grow(o.p, dir, len, Math.max(0.035 * s, o.r * 0.5), 0.018 * s, { step: 0.3 * s, up: 0.12 / s, wander: 0.2 / s }, r),
        level: 2, parent: L.id, at });
      // the leaves gather round the branch's outer part: one cluster
      const c = along(b, 0.68).p.add(V(0, 0.25 * s, 0));
      clusters.push({ c, r: (0.95 + 0.36 * len / s) * s, branch: b.id });
      // twigs: two or three short ones out of the branch into its leaves
      const nt = 2 + (r() < 0.5 ? 1 : 0);
      for (let j = 0; j < nt; j++) {
        const ta = 0.35 + 0.55 * (j + r() * 0.5) / nt, q = along(b, ta);
        const tdir = q.d.clone().multiplyScalar(0.6).add(perp(q.d).applyAxisAngle(q.d, r() * 6.283)).addScaledVector(UP, 0.3).normalize();
        add({ ...grow(q.p, tdir, Math.min(env.reach(q.p, tdir) + 0.3 * s, (0.6 + r() * 0.6) * s), Math.max(0.014 * s, q.r * 0.6), 0.008 * s, { step: 0.25 * s, wander: 0.3 / s, up: 0.15 / s }, r), level: 3, parent: b.id, at: ta });
      }
    }
    // a cluster at the limb's own tip
    clusters.push({ c: L.pts.at(-1).clone().add(V(0, 0.4 * s, 0)), r: 1.6 * s, branch: L.id });
  }

  // fill the crown's dome: where no cluster reaches the envelope's upper part, one more, riding the nearest branch
  const twigsOf = branches.filter((b) => b.level === 2);
  for (let k = 0; k < 90; k++) {
    const u = 0.1 + 0.9 * Math.sqrt(r()), a = r() * Math.PI * 2, q = Math.sqrt(1 - u * u);
    const p = V(env.cx + Math.cos(a) * q * env.rx * 0.8, env.cy + u * env.up * 0.78, env.cz + Math.sin(a) * q * env.rz * 0.8);
    if (clusters.some((c) => c.c.distanceTo(p) < c.r * 0.9)) continue;
    let best = null, bd = Infinity;
    for (const b of twigsOf) { const d = b.pts.at(-1).distanceTo(p); if (d < bd) { bd = d; best = b; } }
    if (best && bd < 4 * s) clusters.push({ c: p, r: 1.3 * s, branch: best.id });
  }

  const all = clusters.reduce((a, c) => a.add(c.c), V(0, 0, 0)).multiplyScalar(1 / clusters.length);
  const R = Math.max(...clusters.map((c) => Math.hypot(c.c.x - all.x, c.c.z - all.z) + c.r));
  const topY = Math.max(...clusters.map((c) => c.c.y + c.r));
  return { base, branches, clusters, env, centre: all, R, height: topY - base.y, form, s, seed, tint: r() };
}

// The limb a branch hangs from (its level-1 ancestor, or -1 for the trunk), and its level-2 branch (or -1).
export function lineage(t, b) {
  let limb = -1, branch = -1, cur = b;
  while (cur && cur.level > 0) {
    if (cur.level === 2 && branch < 0) branch = cur.id;
    if (cur.level === 1 && !cur.root) limb = cur.id;
    cur = cur.parent >= 0 ? t.branches[cur.parent] : null;
  }
  return { limb, branch };
}

// All trees. Limbs and branches are numbered across the whole set (the sway uniforms are one array each).
export function makeTrees(spots = TREE_SPOTS, forms = []) {
  const trees = spots.map(([x, z, s, seed, form], i) => skeleton(x, z, s, seed, forms[i] || form));
  let li = 0, bi = 0;
  for (const t of trees) {
    t.limbIndex = new Map(); t.branchIndex = new Map();
    for (const b of t.branches) {
      if (b.level === 1 && !b.root) t.limbIndex.set(b.id, li++);
      if (b.level === 2) t.branchIndex.set(b.id, bi++);
    }
  }
  return trees;
}
