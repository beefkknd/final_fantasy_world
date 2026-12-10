// Things in the air (adapted from wind-study/floaters.js): petals and one plastic bag carried by the same air as the
// grass. Each petal's velocity relaxes toward the local air with its own time constant, minus a settling speed, with
// a flutter (side sway at W, bob at 2W, as falling plates do) and a spin on top. The bag is a small cloth (sheet.js).
// The petals live in a box on the ground about 9 m ahead of the camera and come back in from upwind when they leave
// it; the bag is sent in from upwind so that it crosses the view.
import * as THREE from 'three';
import { terrainH } from './field-math.js';
import { GUST_SPEED, gustUVs, sampleChan, lane, mood, swirlVel } from './gust.js';
import { LIGHT_UNIFORMS, LIGHT_GLSL } from './light.js';
import { COMMON, FRAG_OUT } from './glsl.js';
import { createSheet } from './sheet.js';

let seed = 12345;
const rand = () => ((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0) >>> 0) / 4294967296;
const HALF = 10, AHEAD = 9;   // metres: the box's half size, and how far ahead of the camera it sits

const FINISH = /* glsl */ `
vec3 finishAir(vec3 c, vec3 p) {
  float d = length(cameraPosition - p);
  float k = 1.0 - exp(-d * smoothstep(60.0, 400.0, d) * fogDen * exp(-max(p.y, 0.0) * 0.012));   // as applyFog (light.js)
  c = mix(c, fogCol, k);
  c = c / (1.0 + c * 0.32);
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}`;
// A petal: a cupped, slightly curled oval (petalGeometry), lit as a thin sheet: sun on the side it shows, a warm glow
// through it when the sun is behind it, sky light, a paler rim and a flush at its base. It turns as it flies, so the
// light on it changes. The clouds' shadow and the trees' shade reach it as they reach the grass.
const petalVert = /* glsl */ `
in vec3 tint;
out vec3 vC; out vec3 vN; out vec3 vP; out vec2 vUv;
void main() {
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
  vC = tint; vP = wp.xyz; vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const petalFrag = /* glsl */ `
${FRAG_OUT}
${COMMON}
${LIGHT_GLSL}
in vec3 vC; in vec3 vN; in vec3 vP; in vec2 vUv;
void main() {
  vec3 V = normalize(cameraPosition - vP), N = normalize(vN);
  if (dot(N, V) < 0.0) N = -N;
  float sun = cloudSunAt(vP, cloudDrift) * treeSun(vP.xz);
  // a petal is thin: sun on its far side still comes through, warmer and a little dimmer
  float diff = max(dot(N, sunDir), 0.0) * 0.8 + 0.2;
  float through = max(dot(-N, sunDir), 0.0) * (0.6 + 0.6 * pow(max(dot(-V, sunDir), 0.0), 2.0));
  float rim = smoothstep(0.55, 1.0, length((vUv - 0.5) * vec2(2.0, 1.6)));
  vec3 alb = mix(vC * vec3(1.0, 0.82, 0.86), vC, smoothstep(0.0, 0.45, vUv.y)) * mix(1.0, 1.08, rim);
  alb *= 1.0 - 0.1 * exp(-pow((vUv.x - 0.5) * 9.0, 2.0)) * smoothstep(0.1, 0.6, vUv.y);   // the faint middle vein
  vec3 c = alb * (sunCol * (diff * 0.95 + through * vec3(0.95, 0.72, 0.6)) * sun + (skyCol * 0.25 + groundCol * 0.6) * treeSky(vP.xz));
  float d = length(cameraPosition - vP);
  gl_FragColor = vec4(finishColor(applyFog(c, vP, d)), 1.0);
}`;
// About 1.5 cm long and 1 cm wide, cupped across and curled along, so it catches light unevenly.
function petalGeometry(L = 0.016, W = 0.011) {
  const nu = 6, nv = 7, pos = [], uv = [], idx = [];
  for (let j = 0; j <= nv; j++) {
    const v = j / nv, half = 0.5 * W * Math.pow(Math.sin(Math.PI * Math.pow(v, 0.75)), 0.7) * (1 - 0.12 * v) + 1e-4;
    for (let i = 0; i <= nu; i++) {
      const u = (i / nu) * 2 - 1, x = u * half;
      pos.push(x, (v - 0.4) * L, 0.28 * W * u * u + 0.18 * L * v * v);
      uv.push(0.5 + 0.5 * u, v);
    }
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const bagVert = /* glsl */ `
varying vec3 vN; varying vec3 vP;
void main() { vN = normal; vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
const bagFrag = /* glsl */ `
uniform vec3 sunDir, sunCol, skyCol, fogCol; uniform float fogDen;
varying vec3 vN; varying vec3 vP;
${FINISH}
void main() {
  vec3 N = normalize(vN), V = normalize(cameraPosition - vP);
  if (dot(N, V) < 0.0) N = -N;
  float diff = max(dot(N, sunDir), 0.0) * 0.7 + 0.3;
  float back = pow(max(dot(-V, sunDir), 0.0), 2.0) * 0.6;           // thin film lit from behind
  float spec = pow(max(dot(N, normalize(sunDir + V)), 0.0), 40.0) * 0.6;
  float rim = pow(1.0 - abs(dot(N, V)), 2.0);
  vec3 c = vec3(0.92, 0.93, 0.9) * (sunCol * (diff + back) * 0.8 + skyCol * 0.3) + sunCol * spec;
  gl_FragColor = vec4(finishAir(c, vP), mix(0.55, 0.9, rim));
}`;

// wind: { gust: () => baked picture (out), dir, travel(), speed(), strength(), style() }
export function createAir(wind, nPetals = 300) {
  const dir = wind.dir;
  const group = new THREE.Group();
  const centre = new THREE.Vector2();
  // Air velocity at a point (y in world metres): mean wind x gusts x lanes x mood, plus swirl and gentle draughts.
  function airAt(x, y, z, t) {
    const out = wind.gust().out, travel = wind.travel(), strength = wind.strength();
    const [[u1, v1], [u2, v2]] = gustUVs(x, z, t, dir, travel);
    const g = sampleChan(out, u1, v1, 2) * 0.6 + sampleChan(out, u2, v2, 2) * 0.4;
    const above = y - terrainH(x, z);
    // a lull leaves the air a faint drift, so the petals still float rather than all settle
    const m = Math.max(0.3, (wind.style() >= 2 ? mood(x, z, t, dir) : 0.8) / 0.8);
    const U = GUST_SPEED * wind.speed() * strength * m * (0.35 + 0.9 * g) * (0.6 + 0.8 * lane(x, z, dir, travel)) * (0.65 + 0.15 * Math.min(Math.max(above, 0), 3));
    const [sx, sz] = swirlVel(x, z, t, dir, travel);
    const [ux] = swirlVel(z * 1.3 + 7, x * 1.3 - 3, t * 1.1, dir, travel * 1.1);
    const lift = above < 0.6 ? (0.6 - above) * 2.5 * g : 0;
    return [dir.x * U + sx * 1.3 * strength, (ux * 0.9 + lift) * strength, dir.y * U + sz * 1.3 * strength, g];
  }
  const inBox = (x, z) => Math.abs(x - centre.x) < HALF && Math.abs(z - centre.y) < HALF;
  // a place just upwind of the box, at a height above the ground there
  function upwind(o, yLo, yHi, back = 0.6) {
    let x = centre.x + (rand() * 2 - 1) * HALF, z = centre.y + (rand() * 2 - 1) * HALF;
    while (inBox(x, z)) { x -= dir.x * 0.5; z -= dir.y * 0.5; }
    x += dir.x * back; z += dir.y * back;
    o.p.set(x, terrainH(x, z) + yLo + rand() * (yHi - yLo), z);
    o.v.set(0, 0, 0);
  }

  const geo = petalGeometry();
  const tint = new Float32Array(nPetals * 3);
  // blossom petals, white to pale pink (linear)
  for (let k = 0; k < nPetals; k++) { const a = rand(); tint.set([0.95, 0.72 + 0.2 * a, 0.78 + 0.16 * a], k * 3); }
  geo.setAttribute('tint', new THREE.InstancedBufferAttribute(tint, 3));
  const petals = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: petalVert, fragmentShader: petalFrag, side: THREE.DoubleSide, uniforms: LIGHT_UNIFORMS }), nPetals);
  petals.frustumCulled = false;
  const P = Array.from({ length: nPetals }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(),
    axis: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(), spin: 2 + 4 * rand(), W: 5 + 4 * rand(),
    ph: rand() * 6.28, tau: 0.12 + 0.08 * rand(), vt: 0.35 + 0.25 * rand() }));
  const bagMat = new THREE.ShaderMaterial({ vertexShader: bagVert, fragmentShader: bagFrag, transparent: true, side: THREE.DoubleSide, depthWrite: false, uniforms: LIGHT_UNIFORMS });
  const floor = (x, z) => terrainH(x, z) + 0.35;
  const sheet = createSheet(bagMat, new THREE.Vector3(0, terrainH(0, 0) + 1.4, 0), floor, dir);
  group.add(petals, sheet.mesh);

  let placed = false;
  // scatter the petals through the box (and the bag upwind) the first time, so the air is full from the start
  // The bag is sent in so that its path crosses the view: a point 4-9 m ahead, then 9 m back upwind of it.
  const bagAt = new THREE.Vector3();
  let still = 0;
  function bagIn(camera) {
    const r = rand() * 5 - 2.5, a = 4 + rand() * 5;
    const x = camera.position.x + fwd.x / fwdLen * a - fwd.z / fwdLen * r - dir.x * 9;
    const z = camera.position.z + fwd.z / fwdLen * a + fwd.x / fwdLen * r - dir.y * 9;
    sheet.moveTo(bagAt.set(x, terrainH(x, z) + 1.0 + rand() * 1.2, z));
    still = 0;
  }
  function place(camera) {
    for (const o of P) { upwind(o, 0.3, 1.6); o.p.addScaledVector(new THREE.Vector3(dir.x, 0, dir.y), rand() * 2 * HALF); if (!inBox(o.p.x, o.p.z)) upwind(o, 0.3, 1.6); }
    bagIn(camera);
    placed = true;
  }

  const m = new THREE.Matrix4(), dq = new THREE.Quaternion(), e = new THREE.Euler(), tmp = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const side = new THREE.Vector3(-dir.y, 0, dir.x), fwd = new THREE.Vector3();
  let fwdLen = 1;
  // share: the part of the petals moved and drawn (the page's detail level lowers it on a slow device)
  function step(dt, t, camera, share = 1) {
    camera.getWorldDirection(fwd);
    const fl = Math.hypot(fwd.x, fwd.z) || 1;
    centre.set(camera.position.x + (fwd.x / fl) * AHEAD, camera.position.z + (fwd.z / fl) * AHEAD);
    fwdLen = fl;
    if (!placed) place(camera);
    if (!(dt > 0)) return;
    const h = Math.min(dt, 1 / 20);
    const n = Math.round(P.length * Math.min(1, Math.max(0, share)));
    petals.count = n;
    for (let k = 0; k < n; k++) {
      const o = P[k];
      const [ax, ay, az] = airAt(o.p.x, o.p.y, o.p.z, t);
      const a = h / o.tau;
      o.v.x += (ax - o.v.x) * a; o.v.y += (ay - o.vt - o.v.y) * a; o.v.z += (az - o.v.z) * a;
      o.p.addScaledVector(o.v, h);
      const above = o.p.y - terrainH(o.p.x, o.p.z);
      // kept low, near the grass: a petal well above eye height reads as a speck in the sky
      if (!inBox(o.p.x, o.p.z) || above < 0.03 || above > 3) upwind(o, 0.3, 1.6);
      dq.setFromAxisAngle(o.axis, o.spin * h); o.q.premultiply(dq);
      const sw = Math.sin(o.W * t + o.ph);
      tmp.copy(o.p).addScaledVector(side, 0.05 * sw); tmp.y += 0.02 * Math.cos(2 * o.W * t + o.ph);
      e.set(0, 0, 0.8 * sw); dq.setFromEuler(e);
      m.compose(tmp, dq.multiply(o.q), one);
      petals.setMatrixAt(k, m);
    }
    petals.instanceMatrix.needsUpdate = true;
    // the bag feels the same air; near the grass tops the air rises a little over them
    sheet.step(dt, (x, y, z) => {
      const a = airAt(x, y, z, t), above = y - terrainH(x, z);
      return [a[0], a[1] * 2.2 + (above < 1.5 ? (1.5 - above) * 2.2 * (0.5 + a[3]) : 0), a[2]];
    });
    const c = sheet.centre;
    // a bag that has blown 28 m off, risen away, or lain on the grass for 4 s is sent in again
    const above = c.y - terrainH(c.x, c.z);
    still = above < 0.6 ? still + dt : 0;
    if (Math.hypot(c.x - camera.position.x, c.z - camera.position.z) > 28 || above > 7 || still > 4) bagIn(camera);
  }
  // sheet: the bag's mesh, so the wish can keep it out of the camera's follow
  return { group, step, bag: sheet.centre, sheet: sheet.mesh };
}
