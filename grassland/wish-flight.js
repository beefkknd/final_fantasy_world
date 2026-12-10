// A wish's moment, on the page's clock. The word is written in ink a little ahead of the eye and starts to rise as
// it is written; while it rises its strokes turn into petals laid along the strokes (first character to last), and
// the petals slowly loosen, so it reads as the word, then as a drifting shape, then as petals hanging in the air.
// Then a gust is sent from upwind (wish-gust.js): its front sweeps through the cloud and each petal goes as it is
// reached. In the wind the cloud opens: every petal takes the air in its own measure, at its own height, with its
// own wander, so the group thins into a long loose stream; and one by one petals fall out of it, flutter down, rest
// on the grass a moment moving with it, and slip down among the blades. Most never get far; the last few travel on
// alone. One petal near the middle of the last character is the one the eye follows (it never falls).
// Others' wishes: a few loose drifts of petals further off, shedding the same way.
// word: loadWord's result with its mask texture as word.mask and stroke directions as word.strokes.
import * as THREE from 'three';
import { terrainH } from './field-math.js';
import { createPetalMesh, createWordCard, turnAt, pickPetal, lookFromAddress, INK } from './wish-petal-look.js';
import { WORD_CHAR_M } from './wish-word.js';
import { SUMMON, summonSince } from './wish-gust.js';

let seed = 4242;
const rand = () => ((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0) >>> 0) / 4294967296;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const span = (a, b) => a + (b - a) * rand();

// seconds after the press
const WRITE = [0.3, 2.0];       // the brush writes the word, left to right
const TURN = [2.0, 5.0];        // the ink turns to petals as it rises, first character to last
const BLANCH = 1.1;             // a petal's ink pales to white
const SPREAD_AFTER = 0.8;       // a petal starts to drift from its place this long after it turned
const GUST_AT = 7.4;            // the gust is sent
const GUST_BACK = 16;           // metres upwind of the word its front starts
const GUST_SPEED = 4.5;         // m/s its front travels (it reaches the word about 3.5 s after it is sent)
const GUST_AMP = 1.05;          // the air's mood it brings (a gusty spell tops at 1.1, a lull 0.02)
const AHEAD = 3.6;              // metres ahead of the eye the word is written
const POOL = 1800;
const OTHERS_PER = 16;          // petals in one of the others' drifts
const HERO_SIZE = 1.6;

// how long a petal stays in the wind before it falls out (seconds after the gust took it): a third come down within
// a few seconds, most of the rest within ten, a few later, and about one in twenty travels on out of sight
function dropTime() {
  const r = rand();
  return r < 0.35 ? span(0.8, 3.5) : r < 0.65 ? span(3.5, 7) : r < 0.85 ? span(7, 12) : r < 0.95 ? span(12, 20) : Infinity;
}

const AIR = 0, FALL = 1, REST = 2, SINK = 3;

export function createFlight(airAt, word) {
  const look = lookFromAddress();
  const pm = createPetalMesh(POOL, look);
  const { mesh } = pm;
  const hm = createPetalMesh(1, look, true);
  const group = new THREE.Group();
  group.add(mesh, hm.mesh);
  const Hm = WORD_CHAR_M / word.heightPerChar, Wm = word.aspect * Hm;
  const pts = word.points;
  const nPts = pts.length / 3;
  const words = [], free = [], spareCards = [];
  const air = [0, 0, 0, 0, 0];
  const v3 = new THREE.Vector3(), m4 = new THREE.Matrix4(), dq = new THREE.Quaternion(), dq2 = new THREE.Quaternion(), e = new THREE.Euler();
  const fwd = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);

  // the hero: the petal nearest the middle of the last character
  const last = Math.max(...Array.from({ length: nPts }, (_, k) => pts[k * 3 + 2]));
  let cu = 0, cv = 0, cn = 0;
  for (let k = 0; k < nPts; k++) if (pts[k * 3 + 2] === last) { cu += pts[k * 3]; cv += pts[k * 3 + 1]; cn++; }
  cu /= cn; cv /= cn;
  let heroIndex = 0, best = Infinity;
  for (let k = 0; k < nPts; k++) { const d = Math.hypot((pts[k * 3] - cu) * word.aspect, pts[k * 3 + 1] - cv); if (d < best) { best = d; heroIndex = k; } }

  function newPetal() {
    const lk = pickPetal(look, rand);
    return { p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), axis: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
      spin: 1.2 + 3.5 * rand(), W: 3 + 4 * rand(), ph: rand() * 6.28, look: lk,
      // its own way in the wind: how much of the air it takes, how fast it takes it, how it sinks, the height it
      // keeps, a slow wander of its own, and when it falls out
      carry: span(0.5, 1.0), tau: span(0.25, 0.7), vt: span(0.2, 0.45), keep: span(1.0, 4.2),
      wan: [span(0.1, 0.4), span(0.15, 0.5), rand() * 6.28, span(0.06, 0.25), span(0.2, 0.6), rand() * 6.28, span(0.1, 0.4), span(0.15, 0.5), rand() * 6.28],
      dropAt: dropTime(), fallV: span(0.45, 0.8), swing: span(0.9, 1.5), rock: span(0.5, 1.0), restH: span(0.18, 0.5), restFor: rand() < 0.3 ? 0 : span(2, 6),
      state: AIR, sAge: 0, yaw: rand() * 6.28, rest: null,
      age: 0, life: 40, ink: 0, scale: 1, size: lk.size, hero: null };
  }

  // ---- the word ----
  // share: the part of the word's petals made, spread evenly through it (1 = every one; the followed one always)
  function release(camera, share = 1) {
    camera.getWorldDirection(fwd);
    const fl = Math.hypot(fwd.x, fwd.z) || 1, fx = fwd.x / fl, fz = fwd.z / fl;
    const x = camera.position.x + fx * AHEAD + fz * 0.35, z = camera.position.z + fz * AHEAD - fx * 0.35;
    const y = Math.max(terrainH(x, z) + 0.9 + Hm / 2, camera.position.y - 0.35);
    // a finished word's card is kept and reused: disposing it released its shader, and the next word then compiled it
    // again mid-flight (a stall, and once in a while a failed link on this GPU)
    const card = spareCards.pop() || createWordCard(word.mask, Wm, Hm);
    const right = new THREE.Vector3(-fz, 0, fx), n = new THREE.Vector3(-fx, 0, -fz);
    const basis = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, Y, n));
    const petals = [];
    const keep = (k) => share >= 1 || k === heroIndex || Math.floor((k + 1) * share) > Math.floor(k * share);
    let hero = null;
    for (let k = 0; k < nPts; k++) {
      if (!keep(k)) continue;
      const u = pts[k * 3], v = pts[k * 3 + 1];
      const o = newPetal();
      o.wu = u; o.wv = v;
      o.turnT = TURN[0] + (TURN[1] - TURN[0]) * Math.min(1, Math.max(0, (turnAt(u, v) + 0.03) / 1.03));
      o.react = rand() * 0.35;
      // the way it drifts from its place: outward from the word's middle, a little toward or away from the eye,
      // sagging slightly; slow (3 to 7 cm/s)
      const ox = (u - 0.5) * word.aspect, oy = 0.5 - v;
      o.sdir = [ox * 0.5 + (rand() - 0.5), oy * 0.5 + (rand() - 0.5) * 0.8 - 0.15, (rand() - 0.5) * 1.2];
      const sl = Math.hypot(...o.sdir) || 1; o.sdir = o.sdir.map((c) => (c / sl) * (0.03 + 0.04 * rand()));
      o.spr = new THREE.Vector3(); o.sv = new THREE.Vector3(); o.turnAng = 0;
      // laid along the stroke like a hair of the brush (either way round); at a blob or a crossing, any way
      const st = word.strokes, along = st && st.clear[k] > 0.35 ? st.angle[k] - Math.PI / 2 + (rand() - 0.5) * 0.35 + (rand() < 0.5 ? Math.PI : 0) : rand() * 6.28;
      o.local = new THREE.Quaternion().setFromEuler(e.set((rand() - 0.5) * 0.25, (rand() - 0.5) * 0.25, along));
      o.look.shape = [o.look.shape[0] * 0.6, o.look.shape[1] * 0.6, o.look.shape[2] * 0.5, o.look.shape[3] * 1.2];   // laid flatter on the word
      o.dz = (rand() - 0.5) * 0.02;
      o.on = false; o.loose = false;
      petals.push(o);
      if (k === heroIndex) hero = o;
    }
    hero.size = HERO_SIZE; hero.dropAt = Infinity;
    hero.look = { ...hero.look, tint: [0.95, 0.945, 0.92], shape: [0.18, 0.22, 0.45, 1.05] };
    hero.hero = { phi: rand() * 6.28, tumble: 0, turns: 0, nextTumble: 3, roll: 0, leaving: -1, dir: new THREE.Vector2(n.x * -1, n.z * -1) };
    const w = { age: 0, card, centre: new THREE.Vector3(x, y, z), drift: new THREE.Vector3(), basis, right, up: Y.clone(), n, petals, hero, sway: rand() * 6.28, sent: false };
    group.add(card.mesh);
    words.push(w);
    return w;
  }

  function stepWord(w, dt, t, wdir) {
    w.age += dt;
    const a = w.age;
    airAt(w.centre.x, w.centre.y, w.centre.z, t, air);
    // it rises from the moment it is written, slowly; the air moves it a little
    w.drift.x += (air[0] * 0.03 - w.drift.x) * Math.min(1, dt / 2);
    w.drift.z += (air[2] * 0.03 - w.drift.z) * Math.min(1, dt / 2);
    w.centre.x += w.drift.x * dt; w.centre.z += w.drift.z * dt;
    w.centre.y += (0.05 + 0.08 * smooth(0.5, 3, a) - 0.1 * smooth(5, 8, a)) * dt;
    // the gust is sent from upwind of the word, once
    if (!w.sent && a >= GUST_AT) {
      w.sent = true;
      SUMMON.value.set(t, w.centre.x * wdir.x + w.centre.z * wdir.y - GUST_BACK, GUST_SPEED, GUST_AMP);
    }
    const q = dq.setFromAxisAngle(Y, 0.035 * Math.sin(a * 0.5 + w.sway)).multiply(w.basis);
    w.card.mesh.position.copy(w.centre); w.card.mesh.quaternion.copy(q);
    w.card.u.uWrite.value = 1.1 * smooth(WRITE[0], WRITE[1], a) * 1.05;
    w.card.u.uTurn.value = -0.05 + 1.1 * Math.min(1, Math.max(0, (a - TURN[0]) / (TURN[1] - TURN[0])));
    const right = v3.set(1, 0, 0).applyQuaternion(q).clone(), up = new THREE.Vector3(0, 1, 0), n = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    let alive = false;
    for (const o of w.petals) {
      if (o.loose) continue;
      alive = true;
      if (a < o.turnT) continue;
      o.on = true;
      o.ink = 1 - smooth(0, BLANCH, a - o.turnT);
      // drifting apart: its own slow way, eased in, plus a little bob; it starts to turn as it loosens
      const sa = a - o.turnT - SPREAD_AFTER;
      if (sa > 0) {
        const kk = Math.min(1, dt / 1.5);
        o.sv.x += (o.sdir[0] - o.sv.x) * kk; o.sv.y += (o.sdir[1] - o.sv.y) * kk; o.sv.z += (o.sdir[2] - o.sv.z) * kk;
        o.spr.addScaledVector(o.sv, dt);
        o.turnAng += dt * o.spin * 0.12 * smooth(0, 3, sa);
      }
      const bob = 0.01 * smooth(0, 2, sa) * Math.sin(t * o.W * 0.4 + o.ph);
      o.p.copy(w.centre).addScaledVector(right, (o.wu - 0.5) * Wm + o.spr.x).addScaledVector(up, (0.5 - o.wv) * Hm + o.spr.y + bob)
        .addScaledVector(n, o.dz + o.spr.z);
      o.q.copy(q).multiply(o.local).multiply(dq2.setFromAxisAngle(o.axis, o.turnAng));
      // the gust's front reaches it: away it goes (all go if the front somehow never comes)
      const since = w.sent ? summonSince(o.p.x * wdir.x + o.p.z * wdir.y, t) - o.react : -1;
      if (since > 0 || a > GUST_AT + 14) {
        o.loose = true; o.age = 0;
        const vs = o.sv.clone().applyQuaternion(q);
        o.v.set(w.drift.x + vs.x + wdir.x * 0.8 * o.carry + (rand() - 0.5) * 0.5, vs.y + 0.2 + (rand() - 0.3) * 0.5, w.drift.z + vs.z + wdir.y * 0.8 * o.carry + (rand() - 0.5) * 0.5);
        free.push(o);
      }
    }
    if (!alive || a > 40) { group.remove(w.card.mesh); spareCards.push(w.card); return false; }
    return true;
  }

  // ---- a loose petal ----
  // In the wind: its speed relaxes toward its share of the air plus its own wander; it keeps toward its own height,
  // held up by the gusts bouncing off the meadow. Falling out: the gust no longer holds it; it sinks at a slow
  // fall speed, swinging from side to side (gliding down through the middle of each swing, rising a little at its
  // ends) and rocking with the swing, carried only by the slow air near the grass. On the grass: it rests on the
  // tops a few seconds, moving with them, then slips down among the blades.
  function stepFree(o, dt, t, wdir) {
    o.age += dt; o.sAge += dt;
    const above = o.p.y - terrainH(o.p.x, o.p.z);
    if (o.state === AIR) {
      airAt(o.p.x, o.p.y, o.p.z, t, air);
      const g = air[3], m = Math.min(1, air[4]);
      const wn = o.wan, k = Math.min(1, dt / o.tau);
      const wx = wn[0] * Math.sin(t * wn[1] + wn[2]), wy = wn[3] * Math.sin(t * wn[4] + wn[5]), wz = wn[6] * Math.sin(t * wn[7] + wn[8]);
      const up = 0.3 * (o.keep - above) * (0.25 + g * m) + (above < 0.9 ? (0.9 - above) * 1.2 : 0) + 0.45 * g * m;
      o.v.x += (air[0] * o.carry + wx - o.v.x) * k; o.v.z += (air[2] * o.carry + wz - o.v.z) * k;
      o.v.y += (air[1] + up + wy - o.vt - o.v.y) * k;
      o.p.addScaledVector(o.v, dt);
      if (above < 0.3) o.p.y = terrainH(o.p.x, o.p.z) + 0.3;
      dq.setFromAxisAngle(o.axis, o.spin * dt * (0.4 + g)); o.q.premultiply(dq);
      if (o.age > o.dropAt) { o.state = FALL; o.sAge = 0; o.yaw = Math.atan2(o.v.x, o.v.z); }
    } else if (o.state === FALL) {
      airAt(o.p.x, o.p.y, o.p.z, t, air);
      o.ph += dt * (2 * Math.PI / o.swing);
      const sw = Math.sin(o.ph), k = Math.min(1, dt / 0.5);
      // the side it swings toward, across its heading; the heading wanders slowly
      o.yaw += dt * 0.4 * Math.sin(o.ph * 0.23 + o.W);
      const sx = Math.cos(o.yaw), sz = -Math.sin(o.yaw);
      const ease = smooth(0, 1.2, o.sAge);
      o.v.x += (air[0] * 0.3 + sx * 0.45 * sw - o.v.x) * k;
      o.v.z += (air[2] * 0.3 + sz * 0.45 * sw - o.v.z) * k;
      o.v.y += (-o.fallV * ease + 0.22 * (Math.abs(sw) - 0.6) * ease - o.v.y) * k;
      o.p.addScaledVector(o.v, dt);
      // its attitude: lying nearly flat, rocking with the swing, heading slowly turning; eased in from its tumble
      e.set(-Math.PI / 2 + 0.25 * Math.sin(2 * o.ph), o.yaw, o.rock * Math.cos(o.ph), 'YZX');
      dq2.setFromEuler(e); o.q.slerp(dq2, Math.min(1, dt * (0.6 + 3 * ease)));
      if (above < o.restH) {
        o.state = o.restFor > 0 ? REST : SINK; o.sAge = 0;
        // it lies as the blade tips catch it: tipped this way or that, some nearly on edge
        o.rest = { x: o.p.x, y: o.p.y, z: o.p.z, q: o.q.clone().multiply(dq2.setFromEuler(e.set((rand() - 0.5) * 1.4, (rand() - 0.5) * 1.4, 0))) };
      }
    } else {
      // on (or in) the grass: the tops bow with the gusts and sway, and carry it a little
      airAt(o.p.x, terrainH(o.p.x, o.p.z) + 0.5, o.p.z, t, air);
      const g = air[3] * Math.min(1, air[4] / 0.6);
      const bow = 0.05 * g + 0.025 * Math.sin(t * 1.8 + o.W) * (0.4 + g);
      const sink = o.state === SINK ? 0.07 * o.sAge : 0;
      o.p.set(o.rest.x + wdir.x * bow, o.rest.y - sink - 0.02 * g, o.rest.z + wdir.y * bow);
      dq2.setFromEuler(e.set(0.12 * Math.sin(t * 1.8 + o.W) * (0.4 + g), 0, 0.1 * Math.cos(t * 1.3 + o.ph)));
      o.q.copy(o.rest.q).multiply(dq2);
      if (o.state === REST && o.sAge > o.restFor) { o.state = SINK; o.sAge = 0; }
      if (o.state === SINK) o.scale = 1 - smooth(1.2, 3.2, o.sAge);
      return !(o.state === SINK && o.sAge > 3.2);
    }
    o.scale = smooth(0, o.fadeIn || 0.001, o.age) * (o.dropAt === Infinity ? 1 - smooth(o.life - 3, o.life, o.age) : 1);
    return o.age < o.life || o.dropAt !== Infinity;
  }

  // ---- the hero: the feather. The same air, with the feather's ways on top: a slow side-slip swing (about 2.8 s),
  // gliding down through the middle of each swing and lifting at its ends, rocking about its length with the
  // swing; every few seconds it tumbles over and over along its length for a turn or two; it pauses in the lulls;
  // held between the grass tops and a few metres by the gusts bouncing off the meadow. After LEAVE seconds of its
  // own flight a rising gust takes it up and away. ----
  const LEAVE = 27;
  function stepHero(o, dt, t) {
    const h = o.hero;
    o.age += dt;
    airAt(o.p.x, o.p.y, o.p.z, t, air);
    const g = air[3], m = Math.min(1, air[4]);
    const above = o.p.y - terrainH(o.p.x, o.p.z);
    if (h.leaving < 0 && o.age > LEAVE) h.leaving = 0;
    if (h.leaving >= 0) h.leaving += dt;
    // it keeps near head height at first, then the gusts carry it a little higher, so the view opens to the sky
    const low = 2.0 + 1.6 * smooth(12, 24, o.age);
    const ah = Math.hypot(air[0], air[2]);
    if (ah > 0.05) { h.dir.x += (air[0] / ah - h.dir.x) * Math.min(1, dt / 2); h.dir.y += (air[2] / ah - h.dir.y) * Math.min(1, dt / 2); h.dir.normalize(); }
    h.phi += dt * (2 * Math.PI / 2.8) * (0.8 + 0.4 * (1 - g));
    const slip = 0.5 * Math.sin(h.phi) * (0.45 + 0.55 * (1 - g));
    const sx = -h.dir.y, sz = h.dir.x;
    let up = -0.3 + 0.55 * g * m + 0.3 * (Math.abs(Math.sin(h.phi)) - 0.6)
      + (above < low ? (low - above) * 1.2 : 0) - (above > low + 2.2 ? 0.3 * (above - low - 2.2) : 0);
    if (h.leaving >= 0) up += 1.6 * smooth(0, 3, h.leaving);
    const kh = Math.min(1, dt / 0.6), kv = Math.min(1, dt / 0.5);
    const carry = 0.95 * (h.leaving >= 0 ? 1.2 : 1);
    // it never waits in a lull: at least a walking drift along its way
    const lift = Math.max(1, 1.1 / Math.max(0.05, ah * carry));
    o.v.x += (air[0] * carry * lift + sx * slip - o.v.x) * kh; o.v.z += (air[2] * carry * lift + sz * slip - o.v.z) * kh;
    o.v.y += (up + air[1] - o.v.y) * kv;
    o.p.addScaledVector(o.v, dt);
    const floor = terrainH(o.p.x, o.p.z) + 1.3;
    if (o.p.y < floor) { o.p.y = floor; o.v.y = Math.max(0, o.v.y); }
    // attitude: rocks about its length with the swing; a tumble of one to two and a half turns along its length
    // (eased in and out over 1.4 to 2.6 s) every 4 to 8 s, sooner when a strong gust catches it
    h.nextTumble -= dt * (g > 0.7 ? 2 : 1);
    if (h.tumble <= 0 && h.nextTumble <= 0) { h.turns = span(1, 2.5); h.tumble = h.tDur = span(1.4, 2.6); h.base = h.roll; h.nextTumble = span(4, 8); }
    let roll = 0.75 * Math.cos(h.phi);
    if (h.tumble > 0) { h.tumble -= dt; h.roll = h.base + 2 * Math.PI * h.turns * smooth(h.tDur, 0, h.tumble); }
    h.spinA = (h.spinA || 0) + dt * (0.5 + 0.9 * g);
    const yaw = Math.atan2(h.dir.x, h.dir.y) + Math.PI / 2 + 0.6 * Math.sin(h.spinA);   // broadside to its way, as a tumbling strip flies
    e.set(-Math.PI / 2 + 0.2 * Math.sin(2 * h.phi), yaw, roll + h.roll, 'YZX');
    o.q.setFromEuler(e);
    o.scale = 1 - smooth(22, 26, h.leaving);
    return h.leaving < 26;
  }

  // ---- others' wishes: loose drifts of petals 14-40 m off, coming in from upwind and crossing the view ----
  function newDrift(camera, wdir, fadeIn) {
    camera.getWorldDirection(fwd);
    const fl = Math.hypot(fwd.x, fwd.z) || 1, fx = fwd.x / fl, fz = fwd.z / fl;
    const D = 14 + rand() * 26, th = (rand() * 2 - 1) * 1.0;
    const cx = camera.position.x + (fx * Math.cos(th) - fz * Math.sin(th)) * D - wdir.x * 10;
    const cz = camera.position.z + (fz * Math.cos(th) + fx * Math.sin(th)) * D - wdir.y * 10;
    const cy = terrainH(cx, cz) + 1.5 + rand() * 4;
    for (let k = 0; k < OTHERS_PER; k++) {
      const o = newPetal();
      o.p.set(cx + (rand() - 0.5) * 5, cy + (rand() - 0.5) * 2, cz + (rand() - 0.5) * 5);
      o.q.setFromAxisAngle(o.axis, rand() * 6.28);
      o.fadeIn = fadeIn ? 3 : 0.001; o.age = fadeIn ? 0 : rand() * 10; o.life = 22 + 10 * rand(); o.other = true;
      o.dropAt = o.age + span(3, 25); o.keep = o.p.y - terrainH(o.p.x, o.p.z);
      free.push(o);
    }
  }

  let wanted = 0;
  function setOthers(n, camera, wdir, fadeIn) { wanted = n; for (let k = 0; k < n; k++) newDrift(camera, wdir, fadeIn); }

  const sc = new THREE.Vector3(), tmp = new THREE.Vector3(), side = new THREE.Vector3();
  function step(dt, t, camera, wdir) {
    if (dt > 0) {
      for (let k = words.length - 1; k >= 0; k--) if (!stepWord(words[k], dt, t, wdir)) words.splice(k, 1);
      for (let k = free.length - 1; k >= 0; k--) {
        const o = free[k];
        const alive = o.hero ? stepHero(o, dt, t) : stepFree(o, dt, t, wdir);
        if (!alive || (!o.hero && o.p.distanceToSquared(camera.position) > 120 * 120)) { o.dead = true; free.splice(k, 1); }
      }
      const drifting = free.reduce((s, o) => s + (o.other && o.state === AIR ? 1 : 0), 0);
      if (drifting < wanted * OTHERS_PER - OTHERS_PER / 2) newDrift(camera, wdir, true);
    }
    // draw: petals on the cards, then the loose ones
    let n = 0, heroDrawn = 0;
    side.set(-wdir.y, 0, wdir.x);
    const put = (o) => {
      if (n >= POOL) return;
      // a petal (not the one followed) passing within a metre of the eye fades, so no big chip crosses the view
      const near = o.hero ? 1 : smooth(0.5, 1.4, o.p.distanceTo(camera.position));
      const s = o.scale * o.size * near;
      if (s <= 1e-4) return;
      tmp.copy(o.p);
      let q = o.q;
      if ((o.loose || o.other) && !o.hero && o.state === AIR) {   // flutter on top of the flight: side sway, bob, a rocking tilt
        const sw = Math.sin(o.W * t + o.ph);
        tmp.addScaledVector(side, 0.04 * sw); tmp.y += 0.015 * Math.cos(2 * o.W * t + o.ph);
        q = dq.setFromEuler(e.set(0, 0, 0.7 * sw)).premultiply(o.q);
      }
      m4.compose(tmp, q, sc.set(s, s, s));
      if (o.hero && o.loose) { hm.mesh.setMatrixAt(0, m4); hm.set(0, o); heroDrawn = 1; return; }
      mesh.setMatrixAt(n, m4); pm.set(n, o); n++;
    };
    for (const w of words) for (const o of w.petals) if (o.on && !o.loose) put(o);
    for (const o of free) put(o);
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true; pm.flush();
    hm.mesh.count = heroDrawn;
    if (heroDrawn) { hm.mesh.instanceMatrix.needsUpdate = true; hm.flush(); }
    return n;
  }

  // this visitor's petals: still on the word, in the wind, falling, resting on the grass, slipping into it
  function counts() {
    const c = { word: 0, wind: 0, falling: 0, resting: 0, sinking: 0 };
    for (const w of words) for (const o of w.petals) if (o.on && !o.loose) c.word++;
    for (const o of free) if (!o.other) c[['wind', 'falling', 'resting', 'sinking'][o.state]]++;
    return { ...c, inAir: c.word + c.wind + c.falling };
  }

  return { group, release, setOthers, step, counts, words, free, heroPetals: () => free.filter((o) => o.hero), dims: { Wm, Hm }, look };
}
export { INK };
