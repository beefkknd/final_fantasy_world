// How a wish's petals and its word are drawn. A petal is a thin sheet with a real outline, curved along its length,
// cupped across and a little twisted (each petal its own amounts, bent in the vertex shader), lit as a thin sheet:
// the sun on the face it shows, a warm glow through it when the sun is behind it, cool sky in its shade, fine veins
// that show most against the light, and a soft edge. Each petal has its own white (ivory, cool, cream, a few faintly
// green) and size. While the word turns, a petal starts as ink and blanches.
// Looks (?petal=<name> for comparisons): chrys, the white chrysanthemum's ray petal, the flower of mourning (long,
// narrow, spooned, two small notches at the tip); blossom, a rounder blossom petal; chrysmix, chrysanthemum with
// a few pale gold among the white.
// The word: the baked ink mask on a card in the meadow, written on from the left and taken back as the petals come.
import * as THREE from 'three';
import { COMMON, FRAG_OUT } from './glsl.js';
import { LIGHT_UNIFORMS, LIGHT_GLSL } from './light.js';

export const INK = [0.018, 0.017, 0.02];

// L, W in metres; half(v): half width as a share of W along the petal (v 0 base .. 1 tip); kind picks the tip in GLSL
export const LOOKS = {
  chrys: { L: 0.042, W: 0.012, kind: 0, cup: [0.08, 0.28], curl: [0.1, 0.32], twist: [-0.7, 0.7], width: [0.8, 1.2], size: [0.75, 1.2],
    half: (v) => 0.5 * (0.22 + 0.78 * sstep(0, 0.42, v)) * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, v - 0.8) / 0.2, 2))),
    whites: [[0.95, 0.94, 0.9, 0.4], [0.93, 0.95, 0.97, 0.3], [0.97, 0.93, 0.82, 0.22], [0.9, 0.95, 0.84, 0.08]] },
  blossom: { L: 0.026, W: 0.021, kind: 1, cup: [0.15, 0.35], curl: [0.05, 0.2], twist: [-0.3, 0.3], width: [0.9, 1.1], size: [0.75, 1.2],
    half: (v) => 0.5 * Math.pow(Math.sin((Math.PI / 2) * Math.min(1, v * 1.5)), 0.6) * (1 - 0.4 * Math.pow(v, 4)),
    whites: [[0.97, 0.93, 0.93, 0.5], [0.97, 0.88, 0.9, 0.3], [0.95, 0.95, 0.93, 0.2]] },
  chrysmix: { L: 0.042, W: 0.012, kind: 0, cup: [0.08, 0.28], curl: [0.1, 0.32], twist: [-0.7, 0.7], width: [0.8, 1.2], size: [0.75, 1.2],
    half: (v) => LOOKS.chrys.half(v),
    whites: [[0.95, 0.94, 0.9, 0.45], [0.93, 0.95, 0.97, 0.25], [0.97, 0.93, 0.82, 0.15], [0.98, 0.86, 0.55, 0.15]] },
};
export const LOOK_DEFAULT = 'chrys';
function sstep(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

export function lookFromAddress() {
  const k = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('petal') : null;
  return LOOKS[k] ? k : LOOK_DEFAULT;
}

// one petal's own colour, form and size: { tint: [r,g,b], shape: [cup, curl, twist, width], size }
export function pickPetal(look, rand) {
  const L = LOOKS[look];
  let r = rand(), w = L.whites[0];
  for (const c of L.whites) { if (r < c[3]) { w = c; break; } r -= c[3]; }
  const j = (rand() - 0.5) * 0.025;
  const at = ([a, b]) => a + (b - a) * rand();
  return { tint: [w[0] + j, w[1] + j, w[2] + j], shape: [at(L.cup), at(L.curl), at(L.twist), at(L.width)], size: at(L.size) };
}

// fine: the followed petal's own finer mesh (it fills a part of the picture); the rest are small on screen
export function petalGeometry(look = LOOK_DEFAULT, fine = false) {
  const { L, W, half } = LOOKS[look];
  const nu = fine ? 12 : 6, nv = fine ? 40 : 12, pos = [], uv = [], hw = [], idx = [];
  for (let j = 0; j <= nv; j++) {
    const v = j / nv, h = Math.max(half(v), 0.004) * W;
    for (let i = 0; i <= nu; i++) {
      const u = (i / nu) * 2 - 1;
      pos.push(u * h, (v - 0.5) * L, 0);
      uv.push(0.5 + 0.5 * u, v);
      hw.push(h);
    }
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aHalf', new THREE.Float32BufferAttribute(hw, 1));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
  g.setIndex(idx);
  return g;
}

// the bend: z = cup (across, a spoon) + curl (along, the tip lifting); then a twist about the length
const petalVert = (L, W) => /* glsl */ `
in float aInk, aHalf; in vec3 aTint; in vec4 aShape;
out vec3 vN, vP, vTint, vT; out vec2 vUv; out float vInk, vSeed;
void main() {
  float u = uv.x * 2.0 - 1.0, v = uv.y;
  float cup = aShape.x, curl = aShape.y, twist = aShape.z, wm = aShape.w;
  vec3 p = vec3(position.x * wm, position.y, 0.0);
  float s = v - 0.5;
  p.z = cup * ${W.toFixed(4)} * u * u + curl * ${L.toFixed(4)} * (s * s + 1.6 * pow(max(v - 0.6, 0.0), 2.0));
  float dzdx = cup * ${W.toFixed(4)} * 2.0 * u / max(aHalf * wm, 1e-4);
  float dzdy = curl * (2.0 * s + 3.2 * max(v - 0.6, 0.0));
  vec3 n = normalize(vec3(-dzdx, -dzdy, 1.0));
  float a = twist * s, c = cos(a), sn = sin(a);
  p.xz = vec2(p.x * c - p.z * sn, p.x * sn + p.z * c);
  n.xz = vec2(n.x * c - n.z * sn, n.x * sn + n.z * c);
  vec3 tx = vec3(c, 0.0, sn);
  vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vN = normalize(mat3(modelMatrix * instanceMatrix) * n);
  vT = normalize(mat3(modelMatrix * instanceMatrix) * tx);
  vP = wp.xyz; vUv = uv; vInk = aInk; vTint = aTint; vSeed = fract(aShape.x * 13.1 + aShape.z * 7.7);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const petalFrag = (kind) => /* glsl */ `
${FRAG_OUT}
${COMMON}
${LIGHT_GLSL}
in vec3 vN, vP, vTint, vT; in vec2 vUv; in float vInk, vSeed;
float n1(float x) { float i = floor(x), f = fract(x); float a = fract(sin(i * 91.7 + vSeed * 311.0) * 4375.5), b = fract(sin((i + 1.0) * 91.7 + vSeed * 311.0) * 4375.5); return mix(a, b, f * f * (3.0 - 2.0 * f)); }
void main() {
  float u = vUv.x * 2.0 - 1.0, v = vUv.y;
  // the outline: a soft, slightly uneven edge, and the tip (two small notches, or the blossom's cleft)
  float fw = fwidth(u) * 1.2 + 1e-4, fv = fwidth(v) * 1.2 + 1e-4;
  float side = 1.0 - abs(u) - 0.045 * n1(v * 11.0) * smoothstep(0.1, 0.35, v);
  float tip = ${kind === 0 ? '1.0 - 0.045 * (0.5 - 0.5 * cos(3.14159 * 3.0 * u)) - 0.015 * n1(u * 9.0 + 3.0)' : '1.0 - 0.14 * exp(-pow(u * 3.2, 2.0))'} - v;
  float alpha = smoothstep(-fw, fw, side) * smoothstep(-fv, fv, tip);
  if (alpha < 0.02) discard;
  vec3 V = normalize(cameraPosition - vP), N = normalize(vN);
  if (dot(N, V) < 0.0) N = -N;
  // shallow grooves along the length: the satin of a real petal as it turns in the light
  N = normalize(N + vT * ${kind === 0 ? '0.15 * sin(u * 3.14159 * 2.5)' : '0.1 * sin(u * 3.14159 * 3.5)'});
  float sun = cloudSunAt(vP, cloudDrift) * treeSun(vP.xz);
  float ns = dot(N, sunDir);
  // fine veins along the length (they show against the light), a faint green-cream base, a paler tip
  float vein = pow(0.5 + 0.5 * cos(u * ${kind === 0 ? '26.0' : '34.0'} + sin(v * 5.0 + vSeed * 6.0) * 0.8), 6.0);
  vec3 base = ${kind === 0 ? 'vec3(0.84, 0.9, 0.6)' : 'vec3(0.97, 0.8, 0.84)'};
  vec3 alb = mix(base, vTint, smoothstep(0.0, ${kind === 0 ? '0.16' : '0.4'}, v)) * mix(1.0, 1.03, smoothstep(0.7, 1.0, v));
  float lit = max(ns + 0.3, 0.0) / 1.3;
  // light through the sheet: strongest looking toward the sun; a thin white petal scatters some light whichever
  // side the sun is on, so its shade side is never dull
  float through = max(-ns, 0.0) * (1.25 + 1.2 * pow(max(dot(-V, sunDir), 0.0), 3.0)) * (1.0 - 0.12 * vein) * mix(1.0, 1.15, smoothstep(0.8, 1.0, abs(u)));
  float scatter = 0.22;
  float sheen = pow(max(dot(reflect(-sunDir, N), V), 0.0), 6.0) * 0.18;
  vec3 amb = skyCol * (0.36 + 0.2 * N.y) * treeSky(vP.xz) + groundCol * (0.25 - 0.15 * N.y);
  vec3 c = alb * (sunCol * (lit * 0.9 + scatter + through * mix(vec3(1.0), alb, 0.5) * vec3(1.0, 0.97, 0.9)) * sun + amb) + sunCol * sheen * sun;
  vec3 ink = vec3(${INK.join(', ')}) * (1.0 + 0.6 * lit * sun) + skyCol * 0.015;
  c = mix(c, ink, vInk);
  float d = length(cameraPosition - vP);
  gl_FragColor = vec4(finishColor(applyFog(c, vP, d)), alpha);
}`;

// max: petals at most; writes per drawn petal: set(n, ink, tint, shape)
export function createPetalMesh(max, look = LOOK_DEFAULT, fine = false) {
  const { L, W, kind } = LOOKS[look];
  const geo = petalGeometry(look, fine);
  const ink = new Float32Array(max), tint = new Float32Array(max * 3), shape = new Float32Array(max * 4);
  const inkAttr = new THREE.InstancedBufferAttribute(ink, 1), tintAttr = new THREE.InstancedBufferAttribute(tint, 3), shapeAttr = new THREE.InstancedBufferAttribute(shape, 4);
  geo.setAttribute('aInk', inkAttr); geo.setAttribute('aTint', tintAttr); geo.setAttribute('aShape', shapeAttr);
  const mesh = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: petalVert(L, W),
    fragmentShader: petalFrag(kind), side: THREE.DoubleSide, uniforms: LIGHT_UNIFORMS, alphaToCoverage: true }), max);
  mesh.frustumCulled = false; mesh.count = 0;
  function set(n, o) {
    ink[n] = o.ink; tint.set(o.look.tint, n * 3); shape.set(o.look.shape, n * 4);
  }
  function flush() { inkAttr.needsUpdate = tintAttr.needsUpdate = shapeAttr.needsUpdate = true; }
  return { mesh, set, flush, ink, inkAttr };
}

// The word card. uWrite: how far the brush has written (0..1.1, left to right); uTurn: how far the ink has turned
// to petals (same sweep, a little ragged). turnAt() is its JS twin, so each petal appears as its ink goes.
export const turnAt = (u, v) => u * 0.8 + 0.2 * (0.5 + 0.5 * Math.sin(v * 23.0 + u * 7.0));
const wordVert = /* glsl */ `
out vec2 vUv; out vec3 vP;
void main() { vUv = uv; vec4 wp = modelMatrix * vec4(position, 1.0); vP = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`;
const wordFrag = /* glsl */ `
${FRAG_OUT}
${COMMON}
${LIGHT_GLSL}
uniform sampler2D mask; uniform float uWrite, uTurn, uAlpha;
in vec2 vUv; in vec3 vP;
void main() {
  float m = texture(mask, vUv).r;
  float u = vUv.x, v = 1.0 - vUv.y;
  // a little dry brush: the ink thins along streaks where the stroke is thin
  float streak = 0.5 + 0.5 * sin(v * 310.0 + sin(u * 40.0) * 3.0);
  float a = smoothstep(0.32, 0.62, m) * (1.0 - 0.35 * streak * (1.0 - smoothstep(0.55, 0.95, m)));
  float r = u + 0.04 * sin(v * 9.0);
  a *= smoothstep(r - 0.05, r, uWrite);
  float turn = u * 0.8 + 0.2 * (0.5 + 0.5 * sin(v * 23.0 + u * 7.0));
  a *= 1.0 - smoothstep(turn - 0.03, turn + 0.03, uTurn);
  a *= uAlpha;
  if (a < 0.01) discard;
  vec3 ink = vec3(${INK.join(', ')}) * (0.85 + 0.3 * streak) + skyCol * 0.02;
  float d = length(cameraPosition - vP);
  gl_FragColor = vec4(finishColor(applyFog(ink, vP, d)), a);
}`;

// tex: the word's mask, loaded once and shared by every card
export function createWordCard(tex, widthM, heightM) {
  const mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: wordVert, fragmentShader: wordFrag, transparent: true,
    depthWrite: false, side: THREE.DoubleSide,
    uniforms: { ...LIGHT_UNIFORMS, mask: { value: tex }, uWrite: { value: 0 }, uTurn: { value: -0.1 }, uAlpha: { value: 1 } } });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(widthM, heightM), mat);
  mesh.frustumCulled = false;
  return { mesh, u: mat.uniforms, dispose() { mesh.geometry.dispose(); mat.dispose(); } };
}
