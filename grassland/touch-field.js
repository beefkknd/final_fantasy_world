// The grass's memory of being touched: a small ground picture around the eye that the hand stamps into and every
// near blade reads. Per texel it keeps a tilt spring (the extra lean the blade carries, xz, and its velocity) and
// where the hand last left it (the parted lean, xz, and a hold that runs down). The spring follows the parted lean
// while the hold lasts, then the lean is let go and the spring swings back with a little overshoot, as the wind's
// springs do. Ping-pong between two two-colour targets; a few substeps a frame keep the motion the same at any rate.
import * as THREE from 'three';
import { FRAG_OUT } from './glsl.js';

export const FIELD_SIZE = 12;     // metres the picture covers, centred on the ground under the eye
export const FIELD_RES = 384;     // texels: 3.1 cm each, about the blades' spacing at 1200 / m²
const q = new URLSearchParams(location.search);
// The feel, all in one place (URL overrides for tuning by eye).
export const FEEL = {
  press: +(q.get('press') || 1.2),      // tilt the hand leaves a blade at (x 1.7 = bend in radians, so ~90°)
  hold: +(q.get('hold') || 1.7),        // seconds a parted blade waits, in all, before it is let go
  release: 0.35,                        // the last share of the hold over which the parted lean is let go
  freq: +(q.get('freq') || 1.0),        // Hz of the blade's swing back (the wind's springs bake 0.85 and 1.35)
  zeta: +(q.get('zeta') || 0.24),       // damping ratio (wind 0.18)
  flick: +(q.get('flick') || 0.55),     // how much of a quick sweep's speed a blade takes on as swing
  grip: 22,                             // 1/s: how fast a blade under the hand goes where the hand puts it
  fan: +(q.get('fan') || 0.45),          // metres the fan of pressed blades reaches ahead of a resting palm
  fanPush: +(q.get('fanpush') || 0.7),  // and how much further per m/s of forward push
  arm: +(q.get('arm') ?? 0.7),          // how hard the forearm parts the blades between the eye and the hand
};

// Read by the grass: the tilt at a root (xz) and its size. Outside the picture there is no touch.
export const TOUCH_UNIFORMS = {
  touchTex: { value: null },
  touchBox: { value: new THREE.Vector4(1e9, 1e9, 1 / FIELD_SIZE, 1 / FIELD_SIZE) },
};
// ?hand=0 leaves the hand out and the grass shader exactly as it was without it
export const TOUCH_ON = q.get('hand') !== '0';
export const TOUCH_DEFINES = TOUCH_ON ? { GRASS_TOUCH: '' } : {};
export const TOUCH_GLSL = /* glsl */ `
uniform sampler2D touchTex;
uniform vec4 touchBox;
vec3 touchAt(vec2 p) {
  vec2 uv = (p - touchBox.xy) * touchBox.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec3(0.0);
  vec2 x = textureLod(touchTex, uv, 0.0).xy;
  return vec3(x, length(x));
}`;

const SIM_FRAG = /* glsl */ `
precision highp float;
layout(location = 0) out vec4 outA;
layout(location = 1) out vec4 outB;
uniform sampler2D prevA, prevB;
uniform vec2 boxNow, boxPrev;      // ground x, z of the picture's corner, this step and the last
uniform float size, res, dt;
uniform float press, holdS, releaseK, freq, zeta, flick, grip;
uniform float handOn;              // 0..1, the hand is in the grass
uniform vec2 palm0, palm1;         // the palm's foot on the ground at the step's start and end
uniform vec2 handDir;              // the way the palm pushes (unit, on the ground)
uniform vec2 handVel;              // m/s on the ground
uniform float handR, handSoft, halfW, reach0, reachK, fanBack, fanOpen, armLen, armK;
in vec2 vUv;

float segDist(vec2 p, vec2 a, vec2 b, out vec2 c) {
  vec2 ab = b - a;
  float h = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0);
  c = a + ab * h;
  return length(p - c);
}
uint hash2u(uint x, uint y) {
  uint h = (x * 0x8da6b343u) ^ (y * 0xd8163841u);
  h ^= h >> 16; h *= 0x7feb352du; h ^= h >> 15; h *= 0x846ca68bu; h ^= h >> 16;
  return h;
}

void main() {
  vec2 p = boxNow + vUv * size;
  vec2 pu = (p - boxPrev) / size;
  bool had = pu.x >= 0.0 && pu.y >= 0.0 && pu.x <= 1.0 && pu.y <= 1.0;
  vec4 A = had ? texture(prevA, pu) : vec4(0.0);
  vec4 B = had ? texture(prevB, pu) : vec4(0.0);
  vec2 x = A.xy, v = A.zw, mem = B.xy;
  float hold = B.z;

  // The palm's foot is a short line across the push. Near it, and along the strip it swept this step, a blade goes
  // away from the hand's line and the way it moves (a fast sweep's wake). Ahead of it, in a fan that widens and
  // fades with distance, blades lean away from a point just behind the palm: straight on in the middle, out to the
  // sides at the edges, as a bow wave. The fan reaches further while the hand drives forward.
  vec2 n = handDir, sd = vec2(-n.y, n.x);
  vec2 c0, c1, c2;
  float d0 = segDist(p, palm0 - sd * halfW, palm0 + sd * halfW, c0);
  float d1 = segDist(p, palm1 - sd * halfW, palm1 + sd * halfW, c1);
  float d2 = segDist(p, palm0, palm1, c2);
  float dmin = d1; vec2 c = c1;
  if (d0 < dmin) { dmin = d0; c = c0; }
  if (d2 < dmin) { dmin = d2; c = c2; }
  float wNear = 1.0 - smoothstep(handR, handR + handSoft, dmin);
  // the forearm, back toward the eye, parts the blades it passes through to either side (more lightly: it is
  // higher), which also opens a way for the eye down to the hand
  vec2 c3;
  float d3 = segDist(p, palm1 - n * 0.06, palm1 - n * armLen, c3);
  float wArm = armK * (1.0 - smoothstep(0.05, 0.16, d3));
  if (wArm > wNear) { wNear = wArm; c = c3; }
  float speed = length(handVel);
  float fwd = max(dot(handVel, n), 0.0);
  float reach = reach0 + reachK * min(fwd, 1.2);
  vec2 rel = p - palm1;
  float f = dot(rel, n), l = abs(dot(rel, sd));
  float wFan = f > 0.0 ? (1.0 - smoothstep(0.0, reach, f)) * (1.0 - smoothstep(halfW + f * fanOpen, halfW + f * fanOpen + 0.1, l)) : 0.0;
  float w = handOn * max(wNear, wFan);
  if (w > 0.0) {
    vec2 mv = handVel / max(speed, 1e-3);
    vec2 away = p - c;
    float al = length(away);
    away = al > 1e-3 ? away / al : n;
    // nothing is pushed back toward the eye: behind the palm a blade goes to the side and on with the push
    away -= n * min(dot(away, n), 0.0);
    float quick = smoothstep(0.15, 2.0, speed);
    vec2 nearDir = normalize(away + n * 0.35 + mv * (0.25 + 1.4 * quick) + vec2(1e-4, 0.0));
    vec2 fanDir = normalize(p - (palm1 - n * fanBack));
    vec2 dir = normalize(mix(nearDir, fanDir, smoothstep(-0.03, 0.06, f) * (1.0 - 0.6 * quick)) + vec2(1e-4, 0.0));
    vec2 target = dir * press * mix(0.7, 1.15, quick) * mix(0.5, 1.0, w);
    float k = w * (1.0 - exp(-grip * dt));
    // a blade pressed further already (by an earlier pass) is not pulled back up by a lighter touch
    if (dot(x, dir) < length(target)) { x = mix(x, target, k); v *= 1.0 - k; }
    v += handVel * flick * w * quick * grip * dt;
    mem = mix(mem, target, k);
    hold = max(hold, w);
  }
  hold = max(hold - dt / holdS, 0.0);
  vec2 rest = mem * smoothstep(0.0, releaseK, hold);
  if (hold <= 0.0) mem = vec2(0.0);

  // each spot swings at its own rate (+-15%), so a parted lane does not close as one sheet
  ivec2 cell = ivec2(floor(p / (size / res)));
  float jit = float(hash2u(uint(cell.x + 100000), uint(cell.y + 100000)) & 0xffffu) / 65535.0;
  float om = 6.2831853 * freq * mix(0.85, 1.15, jit);
  vec2 acc = -om * om * (x - rest) - 2.0 * zeta * om * v;
  v += acc * dt;
  x += v * dt;
  // the spring cannot lay a blade flatter than the hand can
  float xl = length(x);
  if (xl > 1.25) x *= 1.25 / xl;
  outA = vec4(x, v);
  outB = vec4(mem, hold, 0.0);
}`;

export function createTouchField(renderer) {
  const mk = () => {
    const rt = new THREE.WebGLRenderTarget(FIELD_RES, FIELD_RES, { count: 2, type: THREE.HalfFloatType, depthBuffer: false });
    rt.textures.forEach((t) => { t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; });
    return rt;
  };
  const rts = [mk(), mk()];
  let cur = 0;
  const texel = FIELD_SIZE / FIELD_RES;
  const u = {
    prevA: { value: null }, prevB: { value: null },
    boxNow: { value: new THREE.Vector2() }, boxPrev: { value: new THREE.Vector2(1e9, 1e9) },
    size: { value: FIELD_SIZE }, res: { value: FIELD_RES }, dt: { value: 1 / 60 },
    press: { value: FEEL.press }, holdS: { value: FEEL.hold }, releaseK: { value: FEEL.release },
    freq: { value: FEEL.freq }, zeta: { value: FEEL.zeta }, flick: { value: FEEL.flick }, grip: { value: FEEL.grip },
    handOn: { value: 0 }, handVel: { value: new THREE.Vector2() },
    palm0: { value: new THREE.Vector2() }, palm1: { value: new THREE.Vector2() }, handDir: { value: new THREE.Vector2(0, -1) },
    handR: { value: 0.07 }, handSoft: { value: 0.12 }, halfW: { value: 0.1 },
    reach0: { value: FEEL.fan }, reachK: { value: FEEL.fanPush }, fanBack: { value: +(q.get('fanback') || 0.07) }, fanOpen: { value: +(q.get('fanopen') || 0.9) },
    armLen: { value: 0.45 }, armK: { value: FEEL.arm },
  };
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: u, depthTest: false, depthWrite: false,
    vertexShader: 'out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: SIM_FRAG,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const simScene = new THREE.Scene();
  simScene.add(quad);
  const simCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  // clear both at the start so the first read is zero
  const prevRT = renderer.getRenderTarget();
  rts.forEach((rt) => { renderer.setRenderTarget(rt); renderer.clear(true, false, false); });
  renderer.setRenderTarget(prevRT);
  // compiled now, so the first touch does not stall a frame (the passes only start then)
  renderer.compile(simScene, simCam);
  TOUCH_UNIFORMS.touchTex.value = rts[cur].textures[0];
  // seconds since anything was stamped; the passes stop once the grass is surely still (and do not run before the
  // first touch: the picture is clear, and following the eye with an empty picture would cost a target switch a frame)
  let touchedLately = Infinity;

  // One frame: centre on the eye (snapped to texels so the picture does not swim), then substeps of at most 1/60 s
  // with the palm's foot moved from where it was to where it is. hand: { on, palm, palmFrom, dir, vel, halfWidth }.
  function step(dt, centre, hand) {
    const bx = Math.round(centre.x / texel) * texel - FIELD_SIZE / 2, bz = Math.round(centre.z / texel) * texel - FIELD_SIZE / 2;
    const on = hand ? hand.on : 0;
    touchedLately = on > 0 ? 0 : touchedLately + dt;
    // the longest a parted blade takes to settle: the hold, then about four swings. A still picture stays where it
    // was on the ground (its box is kept), so it need not follow the eye.
    if (touchedLately > FEEL.hold + 4 / FEEL.freq) return false;
    const n = Math.max(1, Math.ceil(dt * 60 - 1e-6));
    const h = dt / n;
    const prev = renderer.getRenderTarget();
    for (let k = 0; k < n; k++) {
      u.boxPrev.value.copy(u.boxNow.value);
      u.boxNow.value.set(bx, bz);
      u.dt.value = h;
      u.handOn.value = on;
      if (hand) {
        const a = k / n, b = (k + 1) / n;
        u.palm0.value.lerpVectors(hand.palmFrom, hand.palm, a);
        u.palm1.value.lerpVectors(hand.palmFrom, hand.palm, b);
        u.handDir.value.copy(hand.dir); u.halfW.value = hand.halfWidth;
        u.handVel.value.copy(hand.vel);
      }
      u.prevA.value = rts[cur].textures[0]; u.prevB.value = rts[cur].textures[1];
      cur ^= 1;
      renderer.setRenderTarget(rts[cur]);
      renderer.render(simScene, simCam);
    }
    renderer.setRenderTarget(prev);
    TOUCH_UNIFORMS.touchTex.value = rts[cur].textures[0];
    TOUCH_UNIFORMS.touchBox.value.set(bx, bz, 1 / FIELD_SIZE, 1 / FIELD_SIZE);
    return true;
  }
  // The read-back for probes: tilt (x, z) at a ground point, from the current picture.
  function sample(x, z) {
    const i = Math.floor((x - u.boxNow.value.x) / texel), j = Math.floor((z - u.boxNow.value.y) / texel);
    if (i < 0 || j < 0 || i >= FIELD_RES || j >= FIELD_RES) return [0, 0, 0, 0];
    const out = new Uint16Array(4);
    renderer.readRenderTargetPixels(rts[cur], i, j, 1, 1, out);
    return [...out].map((h) => +THREE.DataUtils.fromHalfFloat(h).toFixed(4));
  }
  return { step, sample, FEEL };
}
