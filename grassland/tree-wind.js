// Trees move as structures, unlike the grass (a field of quick springs following the gust picture). Three levels of
// damped springs, each riding the one below and thrown by its acceleration, each pushed by the air where its own
// leaves are: the trunk takes the gusts in slow pulses (about 0.3 Hz) and barely leans; each limb (about 1 Hz) is
// buffeted by the air at its end, so limbs move against each other and against the trunk, later and livelier; each
// branch (about 1.5-2 Hz) the same on its limb. The leaves flutter in the shader by how much their branch moves (stir),
// dying away slowly, so they are still stirring after the wood has settled. The push is read from the grass's gust
// picture, lanes and mood (raw push, channel B). Few trees: the springs run here on the CPU and reach the shader as
// uniforms.
import { gustUVs, sampleChan, lane, mood } from './gust.js';
import { sampleWind } from './field-math.js';

export const TRUNK_F0 = 0.3, TRUNK_ZETA = 0.1;    // Hz; a broadleaf tree's own sway (about 0.2-0.5 Hz), lightly damped
export const LIMB_ZETA = 0.12, BRANCH_ZETA = 0.14;
const LEAF_TAU = 2.5;     // s: how long the leaves keep stirring after their branch's motion stops
const PULSE = 1.9;        // how much more the trunk feels a change of push than the push itself (a gust front hits)
const SLOW_TAU = 4;       // s: the push the trunk has got used to
// How hard the air's own unsteadiness shakes a limb or branch, for a full push (metres at the tip); the share of it
// that goes up and down; how far the steady push bends it.
const LIMB_BUFFET = 0.26, BRANCH_BUFFET = 0.14, BOB = 0.55, LIMB_BEND = 0.3, BRANCH_BEND = 0.12;
// limb natural frequency from its length (Habel, Kusternig & Wimmer 2009, eq. 17, from field data): f = 2.55 L^-0.59
export const limbF0 = (len) => 2.55 * Math.pow(len, -0.59);
const SUB = 1 / 120;      // spring time step, s

// Push as the grass reads it but from the unfiltered channel (0..~1.3); style 0 is the old sliding picture.
export function pushAt(env, x, z) {
  if (env.style === 0) return sampleWind(env.windData, x, z, env.t, env.dir, env.windTravel);
  const [[u1, v1], [u2, v2]] = gustUVs(x, z, env.t, env.dir, env.travel);
  const raw = sampleChan(env.gust, u1, v1, 2) * 0.65 + sampleChan(env.gust, u2, v2, 2) * 0.35;
  const m = env.style >= 2 ? mood(x, z, env.t, env.dir) : 0.8;
  return Math.max(0.45 + (raw - 0.45) * 1.5, 0) * (0.45 + 0.9 * lane(x, z, env.dir, env.travel)) * m;
}

// Drag grows with the square of the air speed; push ~ speed.
const lean = (p) => p * (0.35 + 0.65 * p);
// A tree bends only so far: the lean eases into a cap (metres), so a strong wind setting cannot fold it.
const capped = (v, cap) => cap * Math.tanh(v / cap);
// The air's unsteadiness at a point, as three irregular components about the spring's own rate (-1..1 each): the
// eddies that buffet a limb are about its own size, so they come at about its own rate.
function eddy(t, f0, seed, out) {
  // each element's own spread of rates, so neighbours drift in and out of step
  const k = 0.8 + 0.45 * ((seed * 7.31) % 1);
  for (let c = 0; c < 3; c++) {
    const s = seed * (c + 1.7);
    out[c] = 0.5 * Math.sin(6.2832 * f0 * k * 0.71 * t + s * 3.1) + 0.35 * Math.sin(6.2832 * f0 * k * 1.13 * t + s * 5.3) + 0.25 * Math.sin(6.2832 * f0 * k * 1.71 * t + s * 7.9);
  }
  return out;
}

// trees: [{ x, z, r, gain, cap }]; limbs: [{ tree, x, z, f0, len, atTrunk, seed }]; branches: [{ tree, limb, x, z, f0,
// len, atLimb, atTrunk, seed }] (x, z: where the leaves are; at*: the share of the lower level's tip sway at the root)
export function createTreeWind(trees, limbs, branches = []) {
  const T = trees.length, L = limbs.length, B = branches.length;
  const tp = new Float32Array(T * 2), tv = new Float32Array(T * 2), ta = new Float32Array(T * 2), tf = new Float32Array(T * 2);
  const slow = new Float32Array(T), tw = new Float32Array(T);
  const lp = new Float32Array(L * 3), lv = new Float32Array(L * 3), la = new Float32Array(L * 3), lf = new Float32Array(L * 3);
  const bp = new Float32Array(B * 3), bv = new Float32Array(B * 3), bf = new Float32Array(B * 3), stir = new Float32Array(B);
  const lpush = new Float32Array(L), bpush = new Float32Array(B);
  // shader side: per tree (lean x, z at the crown top; push; mean stir), per limb (tip x, y, z; push), per branch (tip
  // x, y, z; stir)
  const treeOut = new Float32Array(T * 4), limbOut = new Float32Array(L * 4), branchOut = new Float32Array(Math.max(1, B) * 4);
  const e3 = [0, 0, 0];
  let primed = false;

  function forces(env, dt) {
    const dx = env.dir.x, dz = env.dir.y, sx = -dz, sz = dx, k = env.strength, t = env.t;
    trees.forEach((tr, i) => {
      // five reads across the canopy: the mean pushes along the wind, the difference across it twists the tree a little
      const a = tr.r * 0.7;
      const c = pushAt(env, tr.x, tr.z), up = pushAt(env, tr.x - dx * a, tr.z - dz * a), dn = pushAt(env, tr.x + dx * a, tr.z + dz * a);
      const lf_ = pushAt(env, tr.x + sx * a, tr.z + sz * a), rt = pushAt(env, tr.x - sx * a, tr.z - sz * a);
      const p = (c * 2 + up + dn + lf_ + rt) / 6;
      slow[i] = primed ? slow[i] + (p - slow[i]) * Math.min(1, dt / SLOW_TAU) : p;
      // a gust arriving pushes harder than its steady value, a lull lets go below it: pulses the trunk swings to
      const pulse = lean(slow[i]) + PULSE * (lean(p) - lean(slow[i]));
      const along = capped(pulse * tr.gain * k, tr.cap), across = capped((lf_ - rt) * 0.25 * tr.gain * k, tr.cap * 0.4);
      tf[i * 2] = dx * along + sx * across; tf[i * 2 + 1] = dz * along + sz * across; tw[i] = p;
    });
    primed = true;
    // a limb or branch: bent along the wind by the push where its leaves are, beyond what the trunk already takes, and
    // buffeted by the eddies there in proportion to that push
    const drive = (out, j, x, z, f0, seed, len, bend, buffet, tree) => {
      const p = pushAt(env, x, z), g = k * Math.min(1.6, len / 5);
      eddy(t, f0, seed, e3);
      const steady = (lean(p) - lean(slow[tree]) * 0.6) * bend * g;
      const shake = lean(p) * buffet * g;
      out[j * 3] = dx * steady + e3[0] * shake; out[j * 3 + 2] = dz * steady + e3[2] * shake;
      out[j * 3 + 1] = e3[1] * shake * BOB - Math.abs(steady) * 0.25;
      return p;
    };
    limbs.forEach((lb, j) => { lpush[j] = drive(lf, j, lb.x, lb.z, lb.f0, lb.seed, lb.len, LIMB_BEND, LIMB_BUFFET, lb.tree); });
    branches.forEach((br, j) => { bpush[j] = drive(bf, j, br.x, br.z, br.f0, br.seed, Math.max(2.2, br.len * 1.6), BRANCH_BEND, BRANCH_BUFFET, br.tree); });
  }
  function substep(h) {
    const w0 = 2 * Math.PI * TRUNK_F0;
    for (let k = 0; k < T * 2; k++) {
      ta[k] = w0 * w0 * (tf[k] - tp[k]) - 2 * TRUNK_ZETA * w0 * tv[k];
      tv[k] += ta[k] * h; tp[k] += tv[k] * h;
    }
    // the trunk's acceleration where a limb grows (horizontal only)
    const trunkAcc = (tree, at, c) => (c === 1 ? 0 : ta[tree * 2 + (c ? 1 : 0)] * at);
    for (let j = 0; j < L; j++) {
      const lb = limbs[j], wl = 2 * Math.PI * lb.f0;
      for (let c = 0; c < 3; c++) {
        const k = j * 3 + c;
        // in the frame of the trunk where it grows, the limb is thrown back by the trunk's acceleration
        la[k] = wl * wl * (lf[k] - lp[k]) - 2 * LIMB_ZETA * wl * lv[k] - trunkAcc(lb.tree, lb.atTrunk, c);
        lv[k] += la[k] * h; lp[k] += lv[k] * h;
      }
    }
    const fade = Math.exp(-h / LEAF_TAU);
    for (let j = 0; j < B; j++) {
      const br = branches[j], wb = 2 * Math.PI * br.f0;
      let move = 0;
      for (let c = 0; c < 3; c++) {
        const k = j * 3 + c;
        const base = trunkAcc(br.tree, br.atTrunk, c) + (br.limb >= 0 ? la[br.limb * 3 + c] * br.atLimb : 0);
        const a = wb * wb * (bf[k] - bp[k]) - 2 * BRANCH_ZETA * wb * bv[k] - base;
        bv[k] += a * h; bp[k] += bv[k] * h;
        // how fast the leaves on it are carried: the branch's own motion and its limb's where it grows
        const carry = bv[k] + (br.limb >= 0 ? lv[br.limb * 3 + c] * br.atLimb : 0);
        move += carry * carry;
      }
      stir[j] = Math.max(Math.sqrt(move), stir[j] * fade);
    }
  }
  let carry = 0;
  // env: { t, dir, travel, windTravel, style, strength, gust (baked out array), windData }
  function step(dt, env) {
    forces(env, dt);
    carry += dt;
    while (carry >= SUB) { substep(SUB); carry -= SUB; }
    const stirSum = new Float32Array(T), stirN = new Float32Array(T);
    for (let j = 0; j < L; j++) {
      limbOut.set([lp[j * 3], lp[j * 3 + 1], lp[j * 3 + 2], lpush[j]], j * 4);
    }
    for (let j = 0; j < B; j++) {
      branchOut.set([bp[j * 3], bp[j * 3 + 1], bp[j * 3 + 2], stir[j]], j * 4);
      stirSum[branches[j].tree] += stir[j]; stirN[branches[j].tree]++;
    }
    for (let i = 0; i < T; i++) {
      treeOut[i * 4] = tp[i * 2]; treeOut[i * 4 + 1] = tp[i * 2 + 1]; treeOut[i * 4 + 2] = tw[i];
      treeOut[i * 4 + 3] = stirN[i] ? stirSum[i] / stirN[i] : 0;
    }
  }
  function reset() { [tp, tv, ta, lp, lv, la, bp, bv, stir, slow].forEach((a) => a.fill(0)); carry = 0; primed = false; }
  return { step, reset, treeOut, limbOut, branchOut, limbs, branches, state: { tp, tv, ta, lp, lv, bp, bv, stir, tf } };
}
