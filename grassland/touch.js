// Reaching into the meadow. When the eye comes down low enough, a see-through hand lands in the grass where the
// pointer is and pushes forward a little way, once, then follows the pointer with its palm pushing away from the eye
// (hovering moves it, no press needed, since dragging turns the view; on a touch screen a finger laid on the grass
// moves it). It presses into the touch picture (touch-field.js) as it goes. While the eye is high, a quiet
// cue at the bottom of the screen points down and shows how far there is to go; pressing it brings the eye down.
import * as THREE from 'three';
import { terrainH } from './field-math.js';
import { createTouchField } from './touch-field.js';
import { createHand } from './hand.js';

const Q = new URLSearchParams(location.search);
const LOW_ON = 1.2, LOW_OFF = 1.35;      // eye height above the ground (m): the hand comes in below, leaves above
// the palm's middle above the ground: in among the blades (they stand 0.36 to 0.8 m), fingers up through the tops
const HAND_Y = +(Q.get('handy') || 0.4);
const KNEEL = 1.1;                       // where the cue's press brings the eye
const REACH_MIN = 1.0, REACH_MAX = 4.5;  // how near and far (on the ground) the hand goes from the eye
const HAND_SCALE = 1.6;                  // at the usual 1.3 to 1.5 m it looks the size of his own hand at arm's length
const GAUGE_TOP = 2.6;                   // eye height the cue's line starts from
// The landing: it comes in this far nearer the eye and this high, comes down (wDown, 1/s) and pushes on (wPush);
// while it drives forward it tips into the push (tip, rad per m/s).
const LAND = { reach: +(Q.get('landreach') || 0.35), lift: +(Q.get('landlift') || 0.3), wDown: +(Q.get('landdown') || 8), wPush: +(Q.get('landpush') || 5.5), tip: +(Q.get('landtip') || 0.5) };
// Pushing poses: lean (rad from upright, on top of the view's elevation), finger curl (negative bends them back).
const POSES = {
  up: { lean: 0.0, curl: -0.06, spread: 0.55, thumb: 0.7 },
  lean: { lean: 0.55, curl: -0.04, spread: 0.5, thumb: 0.65 },
  low: { lean: 0.75, curl: 0.0, spread: 0.45, thumb: 0.6 },
};
const POSE = POSES[Q.get('handpose')] || POSES.lean;

const smooth = (x) => x * x * (3 - 2 * x);
// a critically damped spring on o[k] toward 0, exact for any step (no overshoot, arrives once)
function springTo0(o, k, kv, w, dt) {
  const x = o[k], v = o[kv], e = Math.exp(-w * dt), c = v + w * x;
  o[k] = (x + c * dt) * e; o[kv] = (v - w * c * dt) * e;
}

export function createTouch({ renderer, camera, controls, canvas }) {
  const field = createTouchField(renderer);
  const hand = createHand(renderer);
  const cue = makeCue();
  // the hand's ray march compiled at load, not on the frame it first comes in
  hand.mesh.visible = true; renderer.compile(hand.mesh, camera); hand.mesh.visible = false;
  const ray = new THREE.Raycaster();
  const s = {
    low: false, eyeH: 0, presence: 0, presenceV: 0,
    pointer: null, inside: false, dragging: false, touchId: null, touchDevice: false,
    pos: new THREE.Vector3(), prevPos: new THREE.Vector3(), vel: new THREE.Vector2(), heading: new THREE.Vector2(0, -1),
    palm: new THREE.Vector2(), palmFrom: new THREE.Vector2(), follow: new THREE.Vector3(),
    land: { f: 0, y: 0, vf: 0, vy: 0 }, landDir: new THREE.Vector2(0, -1), fresh: false, landedAt: -1,
    placed: false, placedBefore: false, pressedAt: null, script: null, ease: null,
  };

  // ---- input ----
  const ndc = (e) => { const r = canvas.getBoundingClientRect(); return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); };
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    s.pointer = ndc(e); s.inside = true;
  });
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') s.inside = false; });
  canvas.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch') s.dragging = true; });
  addEventListener('pointerup', (e) => { if (e.pointerType !== 'touch') s.dragging = false; });
  // A finger laid on near grass while low takes the hand; anywhere else it turns the view as before. Listening on
  // the window in the capture phase runs before the view controls' own listener on the canvas.
  addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || e.target !== canvas) return;
    s.touchDevice = true;
    if (!s.low || s.touchId !== null) return;
    const g = groundUnder(ndc(e));
    if (!g || g.dist > REACH_MAX) return;
    s.touchId = e.pointerId; s.pointer = ndc(e); s.inside = true;
    e.stopPropagation(); e.preventDefault();
  }, { capture: true });
  addEventListener('pointermove', (e) => { if (e.pointerId === s.touchId) { s.pointer = ndc(e); e.stopPropagation(); } }, { capture: true });
  const endTouch = (e) => { if (e.pointerId === s.touchId) { s.touchId = null; e.stopPropagation(); } };
  addEventListener('pointerup', endTouch, { capture: true });
  addEventListener('pointercancel', endTouch, { capture: true });
  cue.el.addEventListener('click', (e) => { s.pressedAt = ndc(e); kneel(); });

  // Where a screen point meets the grass layer (ground + HAND_Y), held to the hand's reach.
  const tmp = new THREE.Vector3();
  function groundUnder(p) {
    ray.setFromCamera(p, camera);
    const o = ray.ray.origin, d = ray.ray.direction;
    const flat = Math.hypot(d.x, d.z) || 1e-6;
    let hitT = -1;
    // march along the ray in 5 cm of ground distance, then halve the last step a few times
    let prev = 0;
    for (let k = 1; k <= 120; k++) {
      const tt = (k * 0.05) / flat;
      tmp.copy(o).addScaledVector(d, tt);
      if (tmp.y <= terrainH(tmp.x, tmp.z) + HAND_Y) {
        let lo = prev, hi = tt;
        for (let j = 0; j < 8; j++) { const m = (lo + hi) / 2; tmp.copy(o).addScaledVector(d, m); (tmp.y <= terrainH(tmp.x, tmp.z) + HAND_Y ? (hi = m) : (lo = m)); }
        hitT = hi; break;
      }
      prev = tt;
    }
    let x, z;
    if (hitT > 0) { tmp.copy(o).addScaledVector(d, hitT); x = tmp.x; z = tmp.z; }
    else { x = o.x + (d.x / flat) * REACH_MAX; z = o.z + (d.z / flat) * REACH_MAX; }   // pointing at the sky
    const dx = x - o.x, dz = z - o.z, dist = Math.hypot(dx, dz);
    const cl = Math.min(Math.max(dist, REACH_MIN), REACH_MAX) / Math.max(dist, 1e-6);
    return { x: o.x + dx * cl, z: o.z + dz * cl, dist: hitT > 0 ? dist : Infinity };
  }

  // The cue's press: the eye comes down to kneeling height and looks a little down at the grass ahead.
  function kneel() {
    const p = camera.position, tg = controls.target;
    const f = new THREE.Vector2(tg.x - p.x, tg.z - p.z).normalize();
    const to = new THREE.Vector3(p.x, terrainH(p.x, p.z) + KNEEL, p.z);
    const look = new THREE.Vector3(p.x + f.x * 4, 0, p.z + f.y * 4);
    look.y = terrainH(look.x, look.z);
    s.ease = { from: p.clone(), fromT: tg.clone(), to, toT: look, k: 0 };
  }

  // ---- per frame ----
  const m4 = new THREE.Matrix4(), basis = new THREE.Matrix4(), q4 = new THREE.Quaternion();
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), H = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0), SCALE = new THREE.Vector3(1, 1, 1).multiplyScalar(0.01 * HAND_SCALE);
  function step(dt, t) {
    if (s.ease) {
      const e = s.ease;
      e.k = Math.min(1, e.k + dt / 1.4);
      const k = smooth(smooth(e.k));
      camera.position.lerpVectors(e.from, e.to, k); controls.target.lerpVectors(e.fromT, e.toT, k);
      camera.lookAt(controls.target);
      if (e.k >= 1) {
        s.ease = null; controls.update();
        // the pointer is still on the cue: the hand rises in just above it, a little below the middle, where it can be
        // seen whole; the first move of the pointer takes it from there
        if (s.pressedAt && !s.touchDevice) { s.pointer = new THREE.Vector2(s.pressedAt.x, -0.4); s.inside = true; }
      }
    }
    camera.updateMatrixWorld();
    const eyeH = camera.position.y - terrainH(camera.position.x, camera.position.z);
    s.eyeH = eyeH;
    s.low = s.script ? true : s.low ? eyeH < LOW_OFF : eyeH < LOW_ON;

    // where the hand wants to be
    let want = null;
    if (s.script) want = s.script(t);
    else if (s.low && !s.ease) {   // not while the cue is bringing the eye down: it lands once that ends
      const pointing = s.pointer && (s.touchId !== null || (s.inside && !s.dragging));
      if (pointing) want = groundUnder(s.pointer);
      // on a touch screen the hand waits in view, a little below the middle, so he sees there is something to move
      else if (s.touchDevice && !s.placed) want = groundUnder(new THREE.Vector2(0.15, -0.45));
      else if (s.touchDevice) want = { x: s.follow.x, z: s.follow.z };
    }
    const show = want ? 1 : 0;
    // presence: a damped spring that arrives once and settles (about 0.6 s), no bounce
    const w0 = 9;
    s.presenceV += (-w0 * w0 * (s.presence - show) - 2 * w0 * s.presenceV) * dt;
    s.presence = Math.min(1, Math.max(0, s.presence + s.presenceV * dt));
    if (show === 0 && s.presence < 0.01) { s.presence = 0; s.presenceV = 0; s.placed = false; }

    s.prevPos.copy(s.pos);
    s.palmFrom.copy(s.palm);
    if (want) {
      if (!s.placed) {
        // it lands: comes in a little above the grass and nearer the eye, then pushes on to the pointer
        s.follow.set(want.x, 0, want.z);
        s.landDir.set(want.x - camera.position.x, want.z - camera.position.z).normalize();
        s.land.f = -LAND.reach; s.land.y = LAND.lift; s.land.vf = 0; s.land.vy = 0;
        s.placed = true; s.fresh = true; s.landedAt = t;   // page time of the last landing (for the sound)
      } else {
        // a light follow (about 45 ms), so a jerky mouse still reads as a hand
        const k = 1 - Math.exp(-dt / 0.045);
        s.follow.x += (want.x - s.follow.x) * k; s.follow.z += (want.z - s.follow.z) * k;
      }
    }
    // the landing's offsets settle on two critically damped springs: down first, then the push forward
    springTo0(s.land, 'y', 'vy', LAND.wDown, dt);
    springTo0(s.land, 'f', 'vf', LAND.wPush, dt);
    s.pos.set(s.follow.x + s.landDir.x * s.land.f, 0, s.follow.z + s.landDir.y * s.land.f);
    s.pos.y = terrainH(s.pos.x, s.pos.z) + HAND_Y + s.land.y;
    if (s.fresh) { s.prevPos.copy(s.pos); s.vel.set(0, 0); s.fresh = false; }
    if (dt > 0) {
      const kv = 1 - Math.exp(-dt / 0.06);
      s.vel.x += ((s.pos.x - s.prevPos.x) / dt - s.vel.x) * kv; s.vel.y += ((s.pos.z - s.prevPos.z) / dt - s.vel.y) * kv;
    }

    // The push: the palm faces away from the eye into the grass, turning toward a sideways sweep so it leads it.
    const away = new THREE.Vector2(s.pos.x - camera.position.x, s.pos.z - camera.position.z).normalize();
    const along = s.vel.x * away.x + s.vel.y * away.y;
    const lat = new THREE.Vector2(s.vel.x - away.x * along, s.vel.y - away.y * along).multiplyScalar(0.3);
    if (lat.length() > 0.6) lat.setLength(0.6);
    const hWant = away.clone().add(lat).normalize();
    const kh = dt > 0 ? 1 - Math.exp(-dt / 0.12) : 1;
    s.heading.lerp(hWant, s.heading.lengthSq() > 0.5 ? kh : 1).normalize();
    const speed = s.vel.length();
    // tipped from upright toward the push: by the view's elevation, so the back of the hand faces the eye, plus the
    // pose's lean and a little more while it drives forward
    const elev = Math.atan2(camera.position.y - s.pos.y, Math.hypot(s.pos.x - camera.position.x, s.pos.z - camera.position.z));
    const fwd = Math.max(0, s.vel.x * s.heading.x + s.vel.y * s.heading.y);
    const tilt = Math.min(1.4, Math.max(0.15, elev) + POSE.lean + Math.min(0.45, fwd * LAND.tip));
    const P = s.pos;
    // hand space is x right, y the back of the hand, z along the fingers: back toward the eye, fingers up and
    // forward. A mirror of three's axes (negative determinant: three flips the box's winding for that).
    H.set(s.heading.x, 0, s.heading.y);
    Z.set(0, Math.cos(tilt), 0).addScaledVector(H, Math.sin(tilt));
    Y.set(0, Math.sin(tilt), 0).addScaledVector(H, -Math.cos(tilt));
    X.crossVectors(H, UP).normalize();
    const twist = Math.max(-0.35, Math.min(0.35, (lat.x * -s.heading.y + lat.y * s.heading.x) * 0.25));
    basis.makeBasis(X, Y, Z);
    q4.setFromAxisAngle(Z, twist);
    m4.makeRotationFromQuaternion(q4).multiply(basis);
    m4.scale(SCALE);
    m4.setPosition(P);
    // pose: fingers straight and a little back, as pressing; spread opens with a quick sweep; a slow breath
    const quick = Math.min(1, speed / 2.5);
    const breath = 0.03 * Math.sin(t * 0.9);
    hand.setPose({
      curl: POSE.curl + breath, spread: POSE.spread + 0.4 * quick, thumb: POSE.thumb,
      wiggle: [0, 1, 2, 3].map((i) => 0.025 * Math.sin(t * (0.7 + 0.13 * i) + i * 1.9)),
    });
    hand.update(m4, camera, s.presence);

    // the push on the ground: the palm's foot (a line across the push) and the fan ahead of it, once the hand is in
    // and down among the blades
    s.palm.set(s.pos.x, s.pos.z);
    if (!s.placedBefore) s.palmFrom.copy(s.palm);
    s.placedBefore = s.placed;
    const down = 1 - smooth(Math.min(1, Math.max(0, (s.land.y - 0.04) / 0.14)));
    const on = smooth(Math.max(0, (s.presence - 0.55) / 0.45)) * down;
    perf.simRan = field.step(dt, camera.position, { on, palm: s.palm, palmFrom: s.palmFrom, dir: s.heading, vel: s.vel,
      halfWidth: 0.06 * HAND_SCALE });

    cue.update(s.script ? -1 : eyeH, t, !!s.ease);
  }

  // ---- the cue ----
  function makeCue() {
    const el = document.createElement('button');
    el.id = 'touchCue';
    el.title = 'Come down to the grass to touch it';
    el.setAttribute('aria-label', el.title);
    el.innerHTML = `
<svg viewBox="0 0 40 74" width="40" height="74" aria-hidden="true">
  <line class="track" x1="18.2" y1="8" x2="18.2" y2="56"/>
  <g class="handg"><path class="hand" transform="rotate(180 17 19)" d="M14.5 33 C11.5 29.5 9.2 25.6 8.4 22.6 C7.9 20.8 9.9 19.9 11 21.2 L14 25.2 L14 9.8 C14 7.9 16.6 7.9 16.6 9.8 L16.7 19.6 L16.8 6.6 C16.8 4.6 19.5 4.6 19.5 6.6 L19.6 19.4 L19.8 8 C19.8 6.1 22.4 6.1 22.4 8 L22.4 20 L22.7 11.3 C22.8 9.5 25.3 9.6 25.2 11.4 L25 25.3 C25 29.2 23.6 31.6 22 33 Z"/></g>
  <path class="grass" d="M8 70 Q10 65 11 62 M13 70 Q14.5 64 16 60.5 M18.2 70 L18.2 61 M23 70 Q22 64 20.6 60.5 M28 70 Q26.5 65 25.5 62"/>
</svg>`;
    const css = document.createElement('style');
    css.textContent = `
#touchCue { position: fixed; left: 50%; bottom: 22px; transform: translate(-50%, 8px); padding: 7px 11px 5px; border: 0; border-radius: 24px;
  cursor: pointer; color: inherit; opacity: 0; pointer-events: none;
  background: rgba(26, 29, 34, 0.38); backdrop-filter: var(--mat-blur, blur(26px) saturate(160%) brightness(0.86));
  -webkit-backdrop-filter: var(--mat-blur, blur(26px) saturate(160%) brightness(0.86));
  box-shadow: var(--mat-edge, inset 0 0 0 0.5px rgba(255, 255, 255, 0.16), 0 10px 30px rgba(0, 0, 0, 0.24));
  transition: opacity 0.9s ease, transform 0.9s cubic-bezier(.2,.7,.2,1), scale 0.14s ease, background-color 0.2s ease; }
@supports (corner-shape: squircle) { #touchCue { corner-shape: superellipse(1.6); border-radius: 30px; } }
#touchCue.on { opacity: 1; transform: translate(-50%, 0); pointer-events: auto; }
#touchCue:hover { background-color: rgba(48, 52, 60, 0.55); }
#touchCue.on:active { scale: 0.94; }
#touchCue:focus { outline: none; }
#touchCue:focus-visible { outline: 3px solid var(--ring, rgba(226, 195, 111, 0.6)); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { #touchCue { transition-duration: 0s; transform: translate(-50%, 0); } #touchCue.on:active { scale: 1; } }
#touchCue svg { display: block; overflow: visible; }
#touchCue .hand { fill: rgba(225, 240, 255, 0.16); stroke: rgba(240, 248, 255, 0.85); stroke-width: 1.2; stroke-linejoin: round; }
#touchCue .track { stroke: rgba(240, 248, 255, 0.35); stroke-width: 1; stroke-dasharray: 1.5 2.5; }
#touchCue .grass { fill: none; stroke: rgba(214, 236, 170, 0.8); stroke-width: 1.3; stroke-linecap: round; }
#touchCue .handg { transition: transform 0.35s ease-out; }`;
    document.head.appendChild(css);
    document.body.appendChild(el);
    const handG = el.querySelector('.handg');
    let shown = false;
    return {
      el,
      update(eyeH, t, easing) {
        // it arrives a couple of seconds after the page opens, once, and stays while the eye is high
        const want = eyeH >= 0 && !s.low && !easing && t > 2.5;
        if (want !== shown) { shown = want; el.classList.toggle('on', want); }
        if (eyeH >= 0) {
          // the hand, fingers down, hangs as far above the little grass as the eye is above reach (GAUGE_TOP or
          // higher: the top of the line); it comes down as he does and meets the grass when the hand can come in
          const k = Math.min(1, Math.max(0, (eyeH - LOW_ON) / (GAUGE_TOP - LOW_ON)));
          handG.setAttribute('transform', `translate(0 ${(27 * (1 - k)).toFixed(1)})`);
        }
      },
    };
  }

  const perf = { simRan: false };
  return {
    step, hand, field, kneel, perf, state: s,
    mesh: hand.mesh,
    // drive the hand along a path for pictures: fn(t) -> { x, z } on the ground, or null to lift it away
    setScript(fn) { s.script = fn; },
    groundUnder,
  };
}
