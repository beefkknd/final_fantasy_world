// The eye goes with one petal and comes back. It eases in from where he stands, travels about a metre behind and a
// little below the petal with a longer lens (the view narrows from his 48 degrees to 34 and widens again on the way
// home), so the petal fills a real part of the picture (a smoothed track of it, so its flutter stays in the picture and does not shake the
// view; no roll, so the horizon stays level), watches it rise away, then glides back on a low arc to where he stood and gives the view back.
// Any drag, wheel or key from him ends it at once: a quick glide home, then the view is his. The hand's cue ends it
// where it is, so kneeling starts from there. The eye stays 1.7 m or more over the ground (the hand comes in only
// below 1.2 m) and outside the trees' crowns.
import * as THREE from 'three';
import { terrainH } from './field-math.js';
import { TREE_SPOTS } from './tree-form.js';

const EASE_IN = 3.5, WATCH = 4.5, RETURN = 8, QUICK = 1.4;
const BEHIND = 0.75, ABOVE = -0.28, ASIDE = 0.2;
const FOV = 34;
const EYE_MIN = 1.7;
const smoother = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * t * (t * (t * 6 - 15) + 10); };

function safe(p) {
  p.y = Math.max(p.y, terrainH(p.x, p.z) + EYE_MIN);
  for (const [tx, tz, s] of TREE_SPOTS) {
    const R = 9 * s, top = terrainH(tx, tz) + 14 * s, dx = p.x - tx, dz = p.z - tz, d = Math.hypot(dx, dz);
    if (d < R && p.y < top) { const k = R / Math.max(d, 1e-3); p.x = tx + dx * k; p.z = tz + dz * k; }
  }
  return p;
}

export function createFollow({ camera, controls, canvas }) {
  const s = { mode: 'idle', age: 0, P0: new THREE.Vector3(), T0: new THREE.Vector3(), get: null,
    pos: new THREE.Vector3(), posV: new THREE.Vector3(), look: new THREE.Vector3(), pp: new THREE.Vector3(), pv: new THREE.Vector3(),
    dir: new THREE.Vector2(), from: new THREE.Vector3(), fromQ: new THREE.Quaternion(), toQ: new THREE.Quaternion(), dist: 0, arc: 0,
    fov0: camera.fov, fromFov: camera.fov };
  const tmp = new THREE.Vector3(), m4 = new THREE.Matrix4();
  const UP = new THREE.Vector3(0, 1, 0);

  function goHome(duration, arc) {
    s.mode = 'return'; s.age = 0; s.dur = duration;
    s.from.copy(camera.position); s.fromQ.copy(camera.quaternion); s.fromFov = camera.fov;
    m4.lookAt(s.P0, s.T0, UP); s.toQ.setFromRotationMatrix(m4);
    s.arc = arc ? Math.min(9, 0.08 * s.from.distanceTo(s.P0)) : 0;
  }
  function interrupt(e) {
    if (s.mode === 'idle' || s.mode === 'return' && s.dur === QUICK) return;
    if (e.type === 'keydown' && (e.target.closest?.('button, input, select, summary') || ['Shift', 'Meta', 'Control', 'Alt', 'Tab'].includes(e.key))) return;
    goHome(QUICK, false);
  }
  canvas.addEventListener('pointerdown', interrupt, true);
  canvas.addEventListener('wheel', interrupt, { capture: true, passive: true });
  addEventListener('keydown', interrupt, true);
  // the hand's cue brings the eye down from where it is: let it, and give the view back now
  document.addEventListener('click', (e) => { if (e.target.closest?.('#touchCue') && s.mode !== 'idle') end(); }, true);

  const setFov = (f) => { if (Math.abs(camera.fov - f) > 1e-6) { camera.fov = f; camera.updateProjectionMatrix(); } };
  function end() { s.mode = 'idle'; setFov(s.fov0); controls.enabled = true; }

  // get(): { p, v, leaving } of the petal to follow, or null when it is gone
  function start(get) {
    if (s.mode !== 'idle') return false;
    s.get = get; s.mode = 'in'; s.age = 0;
    s.P0.copy(camera.position); s.T0.copy(controls.target); s.fov0 = camera.fov;
    const f = get();
    s.dir.set(f.v.x, f.v.z); if (s.dir.lengthSq() < 1e-4) s.dir.set(camera.position.x - f.p.x, camera.position.z - f.p.z).multiplyScalar(-1);
    s.dir.normalize();
    s.pos.copy(camera.position); s.posV.set(0, 0, 0);
    s.look.copy(f.p); s.pp.copy(f.p); s.pv.copy(f.v);
    controls.enabled = false;
    return true;
  }

  function step(dt) {
    if (s.mode === 'idle' || !(dt > 0)) return s.mode !== 'idle';
    s.age += dt;
    const f = s.get && s.get();
    if (s.mode === 'in' || s.mode === 'follow' || s.mode === 'watch') {
      if (!f) { goHome(RETURN, true); return true; }
      // the petal as the eye tracks it: its speed smoothed over a second carries the tracked point, which is pulled
      // toward the petal over half a second, so the eye keeps pace without lag and the flutter stays in the picture
      s.pv.x += (f.v.x - s.pv.x) * Math.min(1, dt / 1.0); s.pv.y += (f.v.y - s.pv.y) * Math.min(1, dt / 1.0); s.pv.z += (f.v.z - s.pv.z) * Math.min(1, dt / 1.0);
      s.pp.addScaledVector(s.pv, dt).lerp(f.p, Math.min(1, dt / 0.45));
      const hv = Math.hypot(s.pv.x, s.pv.z);
      if (hv > 0.15) { s.dir.x += (s.pv.x / hv - s.dir.x) * Math.min(1, dt / 2.5); s.dir.y += (s.pv.z / hv - s.dir.y) * Math.min(1, dt / 2.5); s.dir.normalize(); }
      if (s.mode !== 'watch') {
        s.pos.set(s.pp.x - s.dir.x * BEHIND - s.dir.y * ASIDE, s.pp.y + ABOVE, s.pp.z - s.dir.y * BEHIND + s.dir.x * ASIDE);
        safe(s.pos);
        s.posV.copy(s.pv);
      } else {
        s.posV.multiplyScalar(Math.exp(-dt * 1.2));
        s.pos.addScaledVector(s.posV, dt);
        safe(s.pos);
      }
      s.look.set(s.pp.x + s.dir.x * 0.25, s.pp.y, s.pp.z + s.dir.y * 0.25);
      if (s.mode === 'in' && s.age >= EASE_IN) s.mode = 'follow';
      if (s.mode === 'follow' && f.leaving) { s.mode = 'watch'; s.age = 0; }
      if (s.mode === 'watch' && s.age >= WATCH) { goHome(RETURN, true); return true; }
      const w = s.mode === 'in' ? smoother(s.age / EASE_IN) : 1;
      camera.position.lerpVectors(s.P0, s.pos, w);
      setFov(THREE.MathUtils.lerp(s.fov0, FOV, w));
      safe(camera.position);
      tmp.lerpVectors(s.T0, s.look, w);
      controls.target.copy(tmp);
      camera.lookAt(tmp);
      return true;
    }
    // return: a low arc home, the view turning from where it looked to where he looked
    const k = smoother(s.age / s.dur);
    camera.position.lerpVectors(s.from, s.P0, k);
    camera.position.y += s.arc * Math.sin(Math.PI * k);
    if (k < 1) safe(camera.position);
    camera.quaternion.slerpQuaternions(s.fromQ, s.toQ, k);
    setFov(THREE.MathUtils.lerp(s.fromFov, s.fov0, k));
    const d = THREE.MathUtils.lerp(s.from.distanceTo(s.look) || 5, s.P0.distanceTo(s.T0), k);
    controls.target.copy(camera.position).addScaledVector(tmp.set(0, 0, -1).applyQuaternion(camera.quaternion), d);
    if (s.age >= s.dur) { camera.position.copy(s.P0); controls.target.copy(s.T0); camera.lookAt(s.T0); end(); }
    return true;
  }
  return { start, step, state: s, active: () => s.mode !== 'idle', end };
}
