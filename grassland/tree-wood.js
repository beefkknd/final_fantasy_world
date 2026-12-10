// The wood as one surface: every branch thicker than THICK is a chain of tapered segments, joined to its parent with
// a smooth minimum (so a fork is one piece of wood dividing, and the roots flare into the trunk), meshed by surface
// nets in sparse bricks. Thinner wood (twigs, branch ends) is plain tubes. Each vertex carries what the wind needs
// (aBranch, aSway) and what the bark needs (aBarkO, aBarkD): a point on the axis it grows round, the axis direction,
// how far along the tree it is and the local radius, blended between branches near a fork so the bark runs through.
import * as THREE from 'three';
import { lineage } from './tree-form.js';

const THICK = 0.075;     // m: wood thinner than this is a tube
const BRICK = 8;         // cells per brick side

// Smooth minimum (polynomial): k is how far the join fills out.
const smin = (a, b, k) => {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

// Segments of one branch's thick part: {ax..bz, ra, rb, g (group), s0, s1 (distance along the tree at the ends)}.
function segmentsOf(t, b, g, sStart) {
  const out = [];
  let s = sStart;
  for (let i = 0; i < b.pts.length - 1; i++) {
    const a = b.pts[i], c = b.pts[i + 1], l = a.distanceTo(c);
    if (b.rad[i] < THICK * t.s) break;
    out.push({ ax: a.x, ay: a.y, az: a.z, bx: c.x, by: c.y, bz: c.z, ra: b.rad[i], rb: b.rad[i + 1], g, s0: s, s1: s + l, i });
    s += l;
  }
  return out;
}

// Distance from p to a tapered segment's surface, the share along it, and the axis point.
function segDist(sg, px, py, pz, out) {
  const bx = sg.bx - sg.ax, by = sg.by - sg.ay, bz = sg.bz - sg.az;
  const qx = px - sg.ax, qy = py - sg.ay, qz = pz - sg.az;
  const l2 = bx * bx + by * by + bz * bz;
  const u = Math.max(0, Math.min(1, (qx * bx + qy * by + qz * bz) / l2));
  const dx = qx - bx * u, dy = qy - by * u, dz = qz - bz * u;
  if (out) out.u = u;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - (sg.ra + (sg.rb - sg.ra) * u);
}

// The tree's wood field at p from the segments in list (grouped by branch, groups joined in order with their k).
function field(list, groups, px, py, pz, gd) {
  for (const g of list.gs) gd[g] = Infinity;
  for (const sg of list.segs) { const d = segDist(sg, px, py, pz); if (d < gd[sg.g]) gd[sg.g] = d; }
  let d = Infinity;
  for (const g of list.gs) d = smin(d, gd[g], groups[g].k);
  return d;
}

export function woodGeometry(trees, h0 = 0.045) {
  return trees.map((t, ti) => woodOf(t, ti, h0));
}
// one tree's wood; woodSteps pauses (yields) about every 8 ms so the page can draw frames between (same result)
export const woodOf = (t, ti, h0 = 0.045) => { const it = woodSteps(t, ti, h0); for (;;) { const r = it.next(); if (r.done) return r.value; } };
export const woodSteps = (t, ti, h0 = 0.045) => treeWood(t, ti, h0 * Math.max(0.8, t.s));
const SLICE_MS = 8;

function* treeWood(t, ti, h) {
  let t0 = performance.now();
  // groups: one per branch with a thick part, in parent-before-child order (the branch list already is)
  const groups = [], segs = [], sAt = new Map();
  for (const b of t.branches) {
    const s0 = b.parent >= 0 ? sAt.get(b.parent)(b.at) : 0;
    let acc = 0;
    const cum = b.pts.map((p, i) => (i ? (acc += p.distanceTo(b.pts[i - 1])) : 0));
    sAt.set(b.id, (u) => s0 + cum.at(-1) * u);
    b.sCum = cum.map((c) => s0 + c);
    const sgs = segmentsOf(t, b, groups.length, s0);
    if (!sgs.length) { b.thickTo = 0; continue; }
    b.thickTo = sgs.at(-1).i + 1;
    // the join's fill: a share of the child's radius at its base (roots spread wider into the foot)
    groups.push({ b, k: b.parent < 0 ? 0 : b.rad[0] * (b.root ? 1.3 : b.level === 1 ? 1.1 : 0.9) });
    segs.push(...sgs);
  }
  // bricks touched by each segment's box (grown by the join fill and two cells)
  let lo = [Infinity, Infinity, Infinity];
  for (const sg of segs) lo = [Math.min(lo[0], sg.ax - 1, sg.bx - 1), Math.min(lo[1], sg.ay - 1, sg.by - 1), Math.min(lo[2], sg.az - 1, sg.bz - 1)];
  const B = BRICK * h, bricks = new Map();
  const bkey = (i, j, k) => (i * 1024 + j) * 1024 + k;
  for (const sg of segs) {
    const m = Math.max(sg.ra, sg.rb) + groups[sg.g].k * 0.3 + 2 * h;
    const i0 = Math.floor((Math.min(sg.ax, sg.bx) - m - lo[0]) / B), i1 = Math.floor((Math.max(sg.ax, sg.bx) + m - lo[0]) / B);
    const j0 = Math.floor((Math.min(sg.ay, sg.by) - m - lo[1]) / B), j1 = Math.floor((Math.max(sg.ay, sg.by) + m - lo[1]) / B);
    const k0 = Math.floor((Math.min(sg.az, sg.bz) - m - lo[2]) / B), k1 = Math.floor((Math.max(sg.az, sg.bz) + m - lo[2]) / B);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) {
      const key = bkey(i, j, k);
      let br = bricks.get(key);
      if (!br) bricks.set(key, (br = { i, j, k, segs: [], gs: new Set() }));
      br.segs.push(sg); br.gs.add(sg.g);
    }
  }
  // the field at each brick's (BRICK+1)^3 points
  const N1 = BRICK + 1, gd = new Float64Array(groups.length);
  for (const br of bricks.values()) {
    br.gs = [...br.gs].sort((a, b) => a - b);
    const v = (br.v = new Float32Array(N1 * N1 * N1));
    for (let a = 0; a < N1; a++) for (let b = 0; b < N1; b++) for (let c = 0; c < N1; c++) {
      v[(a * N1 + b) * N1 + c] = field(br, groups, lo[0] + (br.i * BRICK + a) * h, lo[1] + (br.j * BRICK + b) * h, lo[2] + (br.k * BRICK + c) * h, gd);
    }
    if (performance.now() - t0 > SLICE_MS) { yield; t0 = performance.now(); }
  }
  // surface nets: one vertex per cell the surface crosses, at the mean of its edge crossings, pulled onto the surface
  const cellKey = (i, j, k) => (i * 16384 + j) * 16384 + k;
  const cellVert = new Map(), pos = [], cellOf = [];
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const val = new Float32Array(8);
  for (const br of bricks.values()) {
    const v = br.v;
    for (let a = 0; a < BRICK; a++) for (let b = 0; b < BRICK; b++) for (let c = 0; c < BRICK; c++) {
      let neg = 0;
      for (let q = 0; q < 8; q++) { val[q] = v[((a + (q >> 2)) * N1 + b + ((q >> 1) & 1)) * N1 + c + (q & 1)]; if (val[q] < 0) neg++; }
      if (neg === 0 || neg === 8) continue;
      let sx = 0, sy = 0, sz = 0, n = 0;
      for (const [p, q] of E) {
        if ((val[p] < 0) === (val[q] < 0)) continue;
        const u = val[p] / (val[p] - val[q]);
        const px = (p >> 2) + (((q >> 2) - (p >> 2)) * u), py = ((p >> 1) & 1) + ((((q >> 1) & 1) - ((p >> 1) & 1)) * u), pz = (p & 1) + (((q & 1) - (p & 1)) * u);
        sx += px; sy += py; sz += pz; n++;
      }
      const I = br.i * BRICK + a, J = br.j * BRICK + b, K = br.k * BRICK + c;
      cellVert.set(cellKey(I, J, K), pos.length / 3);
      pos.push(lo[0] + (I + sx / n) * h, lo[1] + (J + sy / n) * h, lo[2] + (K + sz / n) * h);
      cellOf.push(br);
    }
  }
  // quads: each grid edge whose ends differ joins the four cells round it
  const idx = [];
  for (const br of bricks.values()) {
    const v = br.v;
    for (let a = 0; a < BRICK; a++) for (let b = 0; b < BRICK; b++) for (let c = 0; c < BRICK; c++) {
      const v0 = v[(a * N1 + b) * N1 + c];
      const I = br.i * BRICK + a, J = br.j * BRICK + b, K = br.k * BRICK + c;
      for (let ax = 0; ax < 3; ax++) {
        const v1 = ax === 0 ? v[((a + 1) * N1 + b) * N1 + c] : ax === 1 ? v[(a * N1 + b + 1) * N1 + c] : v[(a * N1 + b) * N1 + c + 1];
        if ((v0 < 0) === (v1 < 0)) continue;
        // the four cells sharing this edge
        const cs = ax === 0 ? [[I, J - 1, K - 1], [I, J, K - 1], [I, J, K], [I, J - 1, K]]
          : ax === 1 ? [[I - 1, J, K - 1], [I - 1, J, K], [I, J, K], [I, J, K - 1]]
          : [[I - 1, J - 1, K], [I, J - 1, K], [I, J, K], [I - 1, J, K]];
        const q = cs.map(([x, y, z]) => cellVert.get(cellKey(x, y, z)));
        if (q.some((x) => x === undefined)) continue;
        if (v0 < 0) idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
        else idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
      }
    }
  }
  // per vertex: pull onto the surface, normal from the field, owner branch and the bark frame
  const nv = pos.length / 3, nor = new Float32Array(nv * 3), branchA = new Float32Array(nv * 4), swayA = new Float32Array(nv * 2);
  const barkO = new Float32Array(nv * 4), barkD = new Float32Array(nv * 4);
  const e = h * 0.5, tmp = { u: 0 };
  yield; t0 = performance.now();
  for (let vi = 0; vi < nv; vi++) {
    if ((vi & 255) === 0 && performance.now() - t0 > SLICE_MS) { yield; t0 = performance.now(); }
    const br = cellOf[vi];
    let x = pos[vi * 3], y = pos[vi * 3 + 1], z = pos[vi * 3 + 2];
    const F = (px, py, pz) => field(br, groups, px, py, pz, gd);
    for (let it = 0; it < 2; it++) {
      const d = F(x, y, z), gx = F(x + e, y, z) - F(x - e, y, z), gy = F(x, y + e, z) - F(x, y - e, z), gz = F(x, y, z + e) - F(x, y, z - e);
      const gl = Math.hypot(gx, gy, gz) / (2 * e) || 1;
      const step = Math.max(-h, Math.min(h, d / gl));
      x -= (gx / (2 * e) / gl) * step; y -= (gy / (2 * e) / gl) * step; z -= (gz / (2 * e) / gl) * step;
      if (it === 1) { nor[vi * 3] = gx; nor[vi * 3 + 1] = gy; nor[vi * 3 + 2] = gz; }
    }
    const nl = Math.hypot(nor[vi * 3], nor[vi * 3 + 1], nor[vi * 3 + 2]) || 1;
    for (let c = 0; c < 3; c++) nor[vi * 3 + c] /= nl;
    pos[vi * 3] = x; pos[vi * 3 + 1] = y; pos[vi * 3 + 2] = z;
    // nearest segment of each group here, and the blend of their frames
    field(br, groups, x, y, z, gd);
    let dmin = Infinity, own = null;
    const near = [];
    for (const sg of br.segs) {
      const d = segDist(sg, x, y, z, tmp);
      if (d < dmin) { dmin = d; own = { sg, u: tmp.u }; }
      near.push({ sg, d, u: tmp.u });
    }
    let W = 0, ox = 0, oy = 0, oz = 0, dx = 0, dy = 0, dz = 0, s = 0, rr = 0;
    const best = new Map();
    for (const c of near) { const o = best.get(c.sg.g); if (!o || c.d < o.d) best.set(c.sg.g, c); }
    for (const c of best.values()) {
      const w = Math.exp(-Math.max(0, c.d - dmin) / 0.05);
      if (w < 0.01) continue;
      const sg = c.sg, u = c.u, L = Math.hypot(sg.bx - sg.ax, sg.by - sg.ay, sg.bz - sg.az);
      ox += w * (sg.ax + (sg.bx - sg.ax) * u); oy += w * (sg.ay + (sg.by - sg.ay) * u); oz += w * (sg.az + (sg.bz - sg.az) * u);
      dx += w * (sg.bx - sg.ax) / L; dy += w * (sg.by - sg.ay) / L; dz += w * (sg.bz - sg.az) / L;
      s += w * (sg.s0 + (sg.s1 - sg.s0) * u); rr += w * (sg.ra + (sg.rb - sg.ra) * u); W += w;
    }
    const dl = Math.hypot(dx, dy, dz) || 1;
    barkO.set([ox / W, oy / W, oz / W, s / W], vi * 4);
    barkD.set([dx / dl, dy / dl, dz / dl, rr / W], vi * 4);
    const b = groups[own.sg.g].b, tb = (own.sg.i + own.u) / (b.pts.length - 1);
    windFor(t, ti, b, tb, branchA, swayA, vi);
  }
  // tubes for the thin wood: twigs whole, and each branch's thin end from where its thick part stops
  const tubes = [];
  for (const b of t.branches) {
    const from = Math.max(0, (b.thickTo ?? 0) - 1);
    if (from >= b.pts.length - 1) continue;
    const sides = b.level >= 3 ? 4 : b.rad[from] > 0.05 ? 7 : 5;
    tubes.push(tube(t, ti, b, from, sides, b.thickTo ? 0.97 : 1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('aBranch', new THREE.BufferAttribute(branchA, 4));
  g.setAttribute('aSway', new THREE.BufferAttribute(swayA, 2));
  g.setAttribute('aBarkO', new THREE.BufferAttribute(barkO, 4));
  g.setAttribute('aBarkD', new THREE.BufferAttribute(barkD, 4));
  g.setIndex(idx);
  return { surface: g, tubes, stats: { bricks: bricks.size, verts: nv, tris: idx.length / 3, h } };
}

// The wind's hold on a point of branch b a share tb along it: which tree, limb and branch it rides and how much of
// each one's sway it takes (none at the base, all at the tip, bending as a beam does).
export function windFor(t, ti, b, tb, branchA, swayA, vi) {
  const { limb, branch } = lineage(t, b);
  const bend = (u) => Math.pow(Math.max(0, Math.min(1, u)), 1.5);
  let wl = 0, wb = 0, wt = 0;
  if (b.level === 1 && !b.root) wl = bend(tb);
  else if (b.level === 2) { wb = bend(tb); wl = bend(b.at); }
  else if (b.level === 3) { const p = t.branches[b.parent]; wt = bend(tb); wb = bend(b.at); wl = bend(p.at); }
  branchA.set([ti, limb >= 0 ? t.limbIndex.get(limb) : -1, wl, branch >= 0 ? t.branchIndex.get(branch) : -1], vi * 4);
  swayA[vi * 2] = wb; swayA[vi * 2 + 1] = wt;
}

// A tapered tube along branch b from point index i0 (radius scale rs).
function tube(t, ti, b, i0, sides, rs) {
  const n = b.pts.length - i0, nv = n * (sides + 1);
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), branchA = new Float32Array(nv * 4), swayA = new Float32Array(nv * 2);
  const barkO = new Float32Array(nv * 4), barkD = new Float32Array(nv * 4), idx = [];
  let vi = 0;
  for (let k = i0; k < b.pts.length; k++) {
    const p = b.pts[k], d = (k < b.pts.length - 1 ? b.pts[k + 1].clone().sub(p) : p.clone().sub(b.pts[k - 1])).normalize();
    const a = Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = a.clone().cross(d).normalize(), w = d.clone().cross(u), rad = b.rad[k] * rs;
    const tb = k / (b.pts.length - 1);
    for (let j = 0; j <= sides; j++) {
      const ang = (j / sides) * 6.2832, nx = u.x * Math.cos(ang) + w.x * Math.sin(ang), ny = u.y * Math.cos(ang) + w.y * Math.sin(ang), nz = u.z * Math.cos(ang) + w.z * Math.sin(ang);
      pos.set([p.x + nx * rad, p.y + ny * rad, p.z + nz * rad], vi * 3); nor.set([nx, ny, nz], vi * 3);
      barkO.set([p.x, p.y, p.z, b.sCum[k]], vi * 4); barkD.set([d.x, d.y, d.z, rad], vi * 4);
      windFor(t, ti, b, tb, branchA, swayA, vi);
      vi++;
    }
  }
  for (let k = 0; k < n - 1; k++) for (let j = 0; j < sides; j++) {
    const a = k * (sides + 1) + j, c = a + sides + 1;
    idx.push(a, c, a + 1, a + 1, c, c + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('aBranch', new THREE.BufferAttribute(branchA, 4));
  g.setAttribute('aSway', new THREE.BufferAttribute(swayA, 2));
  g.setAttribute('aBarkO', new THREE.BufferAttribute(barkO, 4));
  g.setAttribute('aBarkD', new THREE.BufferAttribute(barkD, 4));
  g.setIndex(idx);
  return g;
}

