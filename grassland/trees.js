// The trees: wood (tree-wood.js) and leaf cards (tree-leaves.js) on skeletons from tree-form.js, bent by the springs
// in tree-wind.js, and the shade they lay on the meadow: the real leaves and wood drawn along the sun into a picture
// of the ground under each tree (one tile each), read by grass, ground and flowers through treeSun in light.js.
// Channel R is all shade (for the ground), G the leaves' only (for the wood and its light flecks).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { COMMON, FRAG_OUT } from './glsl.js';
import { LIGHT_UNIFORMS, LIGHT_GLSL, SHADE_TILE } from './light.js';
import { makeTrees } from './tree-form.js';
import { woodSteps } from './tree-wood.js';
import { leafSteps } from './tree-leaves.js';
import { createTreeWind, limbF0 } from './tree-wind.js';

const TREE_GAIN = 0.55;   // metres of lean at the crown top for a full push (an 11 m tree): big trunks barely move
const TREE_CAP = 0.05;    // the most a crown top leans, as a share of the tree's height

function windGLSL(nt, nl, nb) {
  return /* glsl */ `
uniform vec4 treeBase[${nt}];     // base x, y, z; height
uniform vec4 treeSway[${nt}];     // lean x, z at the crown top; push now; leaf stir (mean)
uniform vec4 limbSway[${nl}];     // tip sway x, y, z; push now
uniform vec4 branchSway[${nb}];   // tip sway x, y, z; stir (how much the leaves on it are moving)
uniform float windStrength;
// The whole tree bends from the ground (lean x height^1.5); a limb's sway adds by its weight along the limb (none at
// the trunk, all at the tip), a branch's on top by its weight along the branch; a twig's leaves flutter on that.
// The point drops a little so a bend keeps its length.
vec3 treeWind(vec3 p, vec4 br, vec2 sw, out float stir) {
  int ti = int(br.x + 0.5);
  vec4 b = treeBase[ti], s = treeSway[ti];
  float y = max(p.y - b.y, 0.0), h = y / b.w;
  vec3 d = vec3(s.x, 0.0, s.y) * h * sqrt(h);
  stir = s.w;
  if (br.y > -0.5) d += limbSway[int(br.y + 0.5)].xyz * br.z;
  if (br.w > -0.5) { vec4 q = branchSway[int(br.w + 0.5)]; d += q.xyz * sw.x; stir = q.w; }
  p += d;
  p.y -= 0.5 * dot(d.xz, d.xz) / max(y, 1.0);
  return p;
}`;
}

// 3D gradient noise for the bark.
const NOISE3 = /* glsl */ `
vec3 g3(vec3 i) { uvec3 h = pcg3d(uvec3(ivec3(i) + 65536)); return vec3(h & 0xffffu) / 32767.5 - 1.0; }
float gnoise3(vec3 x) {
  vec3 i = floor(x), f = x - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(g3(i), f), b = dot(g3(i + vec3(1, 0, 0)), f - vec3(1, 0, 0));
  float c = dot(g3(i + vec3(0, 1, 0)), f - vec3(0, 1, 0)), d = dot(g3(i + vec3(1, 1, 0)), f - vec3(1, 1, 0));
  float e = dot(g3(i + vec3(0, 0, 1)), f - vec3(0, 0, 1)), g = dot(g3(i + vec3(1, 0, 1)), f - vec3(1, 0, 1));
  float k = dot(g3(i + vec3(0, 1, 1)), f - vec3(0, 1, 1)), l = dot(g3(i + vec3(1, 1, 1)), f - vec3(1, 1, 1));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, g, u.x), mix(k, l, u.x), u.y), u.z);
}`;

// One card of leaves: a sprig, a twig with leaves alternating along it and one at its tip (and a smaller sprig behind),
// in card space Q (-1..1; size: the card's half width in metres, seed 0..1). Returns coverage; rnd: the leaf's own
// random; detail: how far leaves are drawn as leaves (1) rather than as the sprig's soft dab (0); rim: toward the edge.
const LEAF_GLSL = /* glsl */ `
// a pointed leaf from base b along direction d, length L, half width w: coverage at q (aa: edge softness)
float leafShape(vec2 q, vec2 b, vec2 d, float L, float w, float aa) {
  vec2 p = q - b;
  float u = dot(p, d) / L, v = dot(p, vec2(-d.y, d.x));
  float half_ = w * sqrt(max(0.0, u * (1.0 - u))) * 2.0;
  return smoothstep(aa, -aa, abs(v) - half_) * step(0.0, u) * step(u, 1.0);
}
float sprig(vec2 Q, float seed, float aa, float scale, out float rnd) {
  float best = 0.0; rnd = seed;
  float bend = (fract(seed * 13.7) - 0.5) * 0.5;
  for (int k = 0; k < 7; k++) {
    float t = float(k) / 6.0;
    float y = mix(-0.8, 0.62, t) * scale;
    vec2 b = vec2(bend * y * y, y);
    float side = (k % 2 == 0) ? 1.0 : -1.0;
    float h = fract(seed * 31.0 + float(k) * 0.618);
    float ang = side * (0.75 + 0.35 * h) * (1.0 - 0.25 * t);
    vec2 d = vec2(sin(ang), cos(ang));
    float L = (0.42 + 0.12 * h) * (1.0 - 0.3 * t) * scale, w = L * 0.2;
    float c = leafShape(Q, b, d, L, w, aa);
    if (c > best) { best = c; rnd = h; }
  }
  // the tip leaf
  vec2 tb = vec2(bend * 0.4, 0.62 * scale);
  float c = leafShape(Q, tb, normalize(vec2(bend * 0.8, 1.0)), 0.4 * scale, 0.085 * scale, aa);
  if (c > best) { best = c; rnd = fract(seed * 7.0); }
  return best;
}
float leafSpray(vec2 Q, float size, float seed, out float rnd, out float detail, out float rim) {
  float r = length(Q);
  vec2 fq = fwidth(Q) * size / 0.1;
  float aa = max(fwidth(Q.x), fwidth(Q.y)) * 1.2;
  // a card seen at a slant keeps its leaves (judged by its mean footprint, not its most squeezed direction)
  detail = 1.0 - smoothstep(0.2, 0.5, sqrt(fq.x * fq.y));
  rim = smoothstep(0.3, 0.95, r);
  float r1, r2;
  float a1 = sprig(Q, seed, aa, 1.0, r1);
  // a second, smaller sprig turned across the first, behind it
  float ca = 0.9 + 1.4 * fract(seed * 5.3), sn = sin(ca), cs = cos(ca);
  float a2 = sprig(mat2(cs, sn, -sn, cs) * Q * 1.25 + vec2(0.0, 0.1), fract(seed * 3.7), aa * 1.25, 1.0, r2);
  float leaves = max(a1, a2);
  rnd = a1 >= a2 ? r1 : r2;
  // further off: the sprig's soft dab, a lobed patch about as big as its leaves cover
  float k = seed * 40.0, an = atan(Q.y, Q.x);
  float edge = 0.78 + 0.07 * sin(an * 3.0 + k) + 0.05 * sin(an * 5.0 + k * 1.7);
  float dab = smoothstep(edge, edge - 0.12, r * (1.0 + 0.25 * abs(Q.x)));
  return mix(dab, leaves, detail);
}`;

// Built in stages; the page draws frames between them (createTreesAsync) so the meadow shows first. treeIn (0..1)
// fades the trees and their shade in once built; at 1 every shader gives exactly what it did before the fade existed.
export function createTrees(shared) {
  const it = treeStages(shared);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}
export async function createTreesAsync(shared, pause) {
  const it = treeStages(shared);
  for (;;) { const r = it.next(); if (r.done) return r.value; await pause(); }
}
function* treeStages(shared) {
  const q = new URLSearchParams(location.search);
  const trees = makeTrees(undefined, q.get('treeform')?.split(','));
  const sun = LIGHT_UNIFORMS.sunDir.value;
  // the springs: one per trunk, limb and branch, placed where its leaves are
  const limbs = [], branches = [];
  trees.forEach((t, ti) => {
    const leafAt = (b) => { const tip = b.pts.at(-1); return { x: tip.x, z: tip.z, y: tip.y }; };
    for (const b of t.branches) {
      const atTrunk = (p) => { const h = Math.min(1, Math.max(0, (p.y - t.base.y) / t.height)); return h * Math.sqrt(h); };
      if (t.limbIndex.has(b.id)) {
        const tip = leafAt(b), dir = b.pts.at(-1).clone().sub(b.pts[0]).normalize();
        limbs[t.limbIndex.get(b.id)] = { tree: ti, ...tip, f0: limbF0(b.len), gain: 1, horiz: Math.hypot(dir.x, dir.z), atTrunk: atTrunk(b.pts[0]), len: b.len, seed: b.id * 0.137 + ti };
      }
      if (t.branchIndex.has(b.id)) {
        const L = t.branches[b.parent];
        branches[t.branchIndex.get(b.id)] = { tree: ti, limb: t.limbIndex.get(L.id) ?? -1, ...leafAt(b), f0: limbF0(b.len), len: b.len,
          atLimb: Math.pow(b.at, 1.5), atTrunk: atTrunk(b.pts[0]), seed: b.id * 0.311 + ti * 7 };
      }
    }
  });
  const wind = createTreeWind(trees.map((t) => ({ x: t.centre.x, z: t.centre.z, r: t.R, gain: TREE_GAIN * t.height / 11, cap: TREE_CAP * t.height })), limbs, branches);
  const NT = trees.length, NL = Math.max(1, limbs.length), NB = Math.max(1, branches.length);
  const base = new Float32Array(NT * 4);
  trees.forEach((t, i) => base.set([t.base.x, t.base.y, t.base.z, t.height], i * 4));
  const tint = new Float32Array(NT);
  trees.forEach((t, i) => (tint[i] = t.tint));
  const uniforms = { ...shared, ...LIGHT_UNIFORMS, treeIn: { value: 1 }, treeBase: { value: base }, treeSway: { value: wind.treeOut }, limbSway: { value: wind.limbOut },
    branchSway: { value: wind.branchOut }, treeTint: { value: tint }, cardFace: { value: +(q.get('cardface') ?? 0.35) } };
  const WIND = windGLSL(NT, NL, NB);
  const tintGLSL = `uniform float treeTint[${NT}];`;

  // ---- wood ----
  yield;
  const woodParts = [];
  for (let ti = 0; ti < trees.length; ti++) { woodParts.push(yield* woodSteps(trees[ti], ti)); yield; }
  const woodGeo = mergeGeometries(woodParts.flatMap((w) => [w.surface, ...w.tubes]));
  const woodStats = woodParts.map((w) => w.stats);
  const bark = new THREE.Mesh(woodGeo, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms,
    vertexShader: /* glsl */ `
      ${COMMON}
      ${WIND}
      in vec4 aBranch; in vec2 aSway; in vec4 aBarkO; in vec4 aBarkD;
      out vec3 vPos; out vec3 vN; out float vUp; out vec3 vR; out vec4 vD; out float vS;
      void main() {
        float stir;
        vec3 p = treeWind(position, aBranch, aSway, stir);
        vec4 b = treeBase[int(aBranch.x + 0.5)];
        vUp = (position.y - b.y) / b.w;
        vN = normal; vPos = p;
        vR = position - aBarkO.xyz; vS = aBarkO.w; vD = aBarkD;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${FRAG_OUT}
      ${COMMON}
      ${LIGHT_GLSL}
      ${NOISE3}
      in vec3 vPos; in vec3 vN; in float vUp; in vec3 vR; in vec4 vD; in float vS;
      uniform float treeIn;
      // The bark's relief: furrows along the wood (noise stretched along the axis, so they run through a fork as the
      // axis turns), plates between them broken every few decimetres. 0 deep in a furrow .. 1 on a plate.
      float barkRelief(vec3 r, vec3 d, float s, float R, out float fine) {
        vec3 x = r * 15.0 + d * s * 0.9;
        // how many furrows one pixel spans: past about half, they would only alias, so they fade to their mean
        fine = 1.0 - smoothstep(0.25, 0.7, length(fwidth(x)));
        float n = gnoise3(x) * 2.0 + 0.4 * gnoise3(x * 2.1 + 7.0);
        float furrow = smoothstep(0.08, 0.5, abs(n));
        float cut = gnoise3(r * 6.0 + d * s * 3.2 + 3.0);
        float plate = furrow * mix(0.7, 1.0, smoothstep(-0.25, 0.25, cut));
        // thin wood is smooth: furrows only where the stem is thick
        float rough = smoothstep(0.03, 0.12, R) * fine;
        return mix(0.72, plate, rough);
      }
      void main() {
        if (treeIn < 1.0 && fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) >= treeIn) discard;
        if (viewMode == 2) { gl_FragColor = vec4(vec3(0.03), 1.0); return; }
        vec3 N = normalize(vN);
        float dist = length(cameraPosition - vPos);
        vec3 d = normalize(vD.xyz);
        float fine;
        float h = barkRelief(vR, d, vS, vD.w, fine);
        // a bump from the relief (surface gradient from screen derivatives), fading where it would only shimmer
        vec3 dpx = dFdx(vPos), dpy = dFdy(vPos);
        vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
        float det = dot(dpx, r1);
        vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
        N = normalize(abs(det) * N - grad * 0.018 * fine);
        // grey-brown plates, dark furrows, pale lichen, green moss low on the shaded side
        float tone = gnoise3(vR * 3.0 + d * vS * 0.5) * 0.5 + 0.5;
        vec3 plate = mix(vec3(0.27, 0.235, 0.19), vec3(0.4, 0.37, 0.31), tone);
        vec3 alb = mix(vec3(0.075, 0.06, 0.045), plate, h);
        float lichen = smoothstep(0.62, 0.8, gnoise3(vR * 6.0 + d * vS * 1.2 + 11.0) * 0.5 + 0.5);
        alb = mix(alb, vec3(0.44, 0.46, 0.38), lichen * 0.5 * h);
        float moss = smoothstep(0.25, 0.0, vUp) * smoothstep(0.1, -0.6, dot(N, sunDir));
        alb = mix(alb, vec3(0.1, 0.15, 0.05), moss * 0.55);
        // sun through the leaves (the shade picture's leaf channel, along the sun to the ground), so flecks of light
        // fall on the wood and move as the crown does
        float leafSun = treeLeafSun(vPos);
        float ndl = max(dot(N, sunDir), 0.0);
        float sky = 0.45 + 0.55 * smoothstep(0.55, 0.05, vUp);    // under the crown less sky reaches the wood
        vec3 c = alb * (sunCol * 1.1 * ndl * leafSun * sunLight(vPos) + (skyCol * 0.42 * sky + groundCol * 0.6) * (N.y * 0.3 + 0.7));
        gl_FragColor = vec4(finishColor(applyFog(c, vPos, dist)), 1.0);
      }`,
  }));

  // ---- leaves ----
  yield;
  const leafGeo = yield* leafSteps(trees, sun);
  const cardVS = (shadow, down = false) => /* glsl */ `
    ${COMMON}
    ${WIND}
    ${shadow ? 'uniform vec3 sunDir; uniform vec4 shadeBoxes[4]; uniform int shadeN;' : ''}
    uniform float cardFace;
    in vec3 aCentre; in vec3 aU; in vec3 aV; in vec4 aCard; in vec4 aBranch; in vec2 aSway;
    out vec2 vQ; out vec4 vCard; out float vSize;
    ${shadow ? '' : 'out vec3 vN; out vec3 vPos; out float vStir; out float vFl;'}
    void main() {
      float stir;
      vec3 c = treeWind(aCentre, aBranch, aSway, stir);
      float st = clamp(stir * 1.4, 0.0, 1.5);
      // a twig's leaves: a quick flutter, each card at its own rate, as lively as the wood under them is moving; the
      // card turns a little about its stem as it goes (that turning is what catches the light)
      float ph = aCard.x * 6.2832;
      float fl = sin(uTime * (2.6 + 2.2 * aCard.x) + ph) * 0.6 + sin(uTime * (4.7 + 1.3 * aCard.x) + 2.3 * ph) * 0.4;
      vec3 U = aU, Vv = aV;
      float tw = fl * (0.05 + 0.32 * st) * aSway.y;
      U = U * cos(tw) + Vv * sin(tw); Vv = Vv * cos(tw) - aU * sin(tw);
      c += normalize(cross(aU, aV)) * fl * (0.01 + 0.09 * st) * aSway.y;
      ${shadow ? '' : `
      // part way toward the eye, so few cards are seen edge on
      vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
      vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      float sz = length(aU);
      U = mix(U, right * sz, cardFace); Vv = mix(Vv, up * sz, cardFace);`}
      vec3 p = c + U * position.x + Vv * position.y;
      vQ = position.xy; vCard = aCard; vSize = length(aU);
      ${shadow ? `
      int ti = int(aBranch.x + 0.5);
      vec2 g = p.xz;
      float hy = terrainH(g);
      ${down ? '' : 'if (p.y > hy) for (int k = 0; k < 3; k++) g = p.xz - sunDir.xz * (p.y - terrainH(g)) / sunDir.y;'}
      vec4 bx = shadeBoxes[ti];
      vec2 uv = (g - bx.xy) * bx.zw;
      gl_Position = vec4((uv.x + float(ti)) / float(shadeN) * 2.0 - 1.0, uv.y * 2.0 - 1.0, 0.0, 1.0);` : `
      vN = normal; vPos = p; vStir = st; vFl = fl;
      gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);`}
    }`;
  const leaves = new THREE.Mesh(leafGeo, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms, alphaToCoverage: true, side: THREE.DoubleSide,
    vertexShader: cardVS(false),
    fragmentShader: /* glsl */ `
      ${FRAG_OUT}
      ${COMMON}
      ${LIGHT_GLSL}
      ${tintGLSL}
      ${LEAF_GLSL}
      in vec2 vQ; in vec4 vCard; in float vSize; in vec3 vN; in vec3 vPos; in float vStir; in float vFl;
      uniform float treeIn;
      void main() {
        if (viewMode == 2) { gl_FragColor = vec4(vec3(0.03), 1.0); return; }
        float rnd, detail;
        float rim;
        float alpha = leafSpray(vQ, vSize, vCard.x, rnd, detail, rim) * treeIn;
        if (alpha < 0.02) discard;
        float ao = vCard.y, sunT = vCard.z;
        // light flickers through: where a card is half in the crown's shade, the gaps above it open and close as the
        // leaves move, more the more they move
        float flick = vStir * 0.9 * vFl * 4.0 * sunT * (1.0 - sunT);
        sunT = clamp(sunT * (1.0 + flick) + 0.04 * vStir * vFl, 0.0, 1.0);
        // the lobe's normal, each leaf tilting its own way (more as it moves)
        vec3 N = normalize(normalize(vN) + (vec3(fract(rnd * 7.3), fract(rnd * 3.1), fract(rnd * 5.7)) - 0.5) * (0.16 * detail + 0.25 * vStir));
        float ndl = dot(N, sunDir);
        float direct = clamp(ndl * 0.65 + 0.35, 0.0, 1.0) * sunT;
        float lit = smoothstep(-0.05, 0.95, direct + (rnd - 0.5) * 0.07 * detail - rim * 0.1);
        vec3 shade = vec3(0.045, 0.13, 0.115), mid = vec3(0.11, 0.29, 0.07), light = vec3(0.34, 0.54, 0.09);
        vec3 alb = mix(shade, mid, smoothstep(0.0, 0.5, lit + ao * 0.25));
        alb = mix(alb, light, smoothstep(0.45, 1.0, lit));
        int ti = int(floor(vCard.w));
        float tint = clamp(treeTint[ti] * 0.45 + fract(vCard.w) * 1.2 - 0.15, 0.0, 1.0);
        alb *= mix(vec3(0.92, 1.0, 0.88), vec3(1.06, 0.97, 1.1), tint);
        // leaves thrown hard turn over, showing paler undersides
        // (a whole card at a time: leaf by leaf it reads as blossom)
        float flip = smoothstep(0.55, 1.2, vStir * (0.6 + 0.8 * vCard.x) * (0.5 + 0.5 * vFl));
        alb = mix(alb, vec3(0.3, 0.45, 0.22) * mix(0.7, 1.1, lit), flip * 0.3);
        vec3 V = normalize(cameraPosition - vPos);
        float back = pow(max(dot(-V, sunDir), 0.0), 4.0) * 0.45 * sunT;
        vec3 sl = sunLight(vPos);
        vec3 c = alb * (sunCol * 1.05 * direct * sl + skyCol * 0.42 * mix(0.35, 1.0, ao) * (N.y * 0.4 + 0.6) + groundCol * 0.3 * ao) + light * sunCol * back * sl;
        // here and there a leaf a little yellower
        c *= mix(vec3(1.0), vec3(1.25, 1.1, 0.55), step(0.95, rnd) * detail * 0.5);
        float d = length(cameraPosition - vPos);
        gl_FragColor = vec4(finishColor(applyFog(c, vPos, d)), alpha);
      }`,
  }));
  bark.renderOrder = leaves.renderOrder = 6;
  bark.frustumCulled = leaves.frustumCulled = false;

  // ---- shade on the ground: one square tile per tree, round the ground its leaves and wood can shade ----
  const boxes = LIGHT_UNIFORMS.shadeBoxes.value;
  trees.forEach((t, ti) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    const take = (p) => {
      const k = Math.max(0, p.y - t.base.y) / sun.y;
      for (const [x, z] of [[p.x, p.z], [p.x - sun.x * k, p.z - sun.z * k]]) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
    };
    t.clusters.forEach((c) => [-1, 1].forEach((sx) => [-1, 1].forEach((sy) => take(c.c.clone().add(new THREE.Vector3(sx * c.r, sy * c.r, 0))))));
    t.branches.forEach((b) => b.pts.forEach(take));
    const m = 2.5, w = Math.max(x1 - x0, z1 - z0) + 2 * m;
    boxes[ti].set(x0 - m, z0 - m, 1 / w, 1 / w);
    t.shadeBox = boxes[ti].clone();
  });
  LIGHT_UNIFORMS.shadeN.value = NT;
  const rt = new THREE.WebGLRenderTarget(SHADE_TILE * NT, SHADE_TILE, { depthBuffer: false, type: THREE.UnsignedByteType });
  rt.texture.magFilter = THREE.LinearFilter; rt.texture.minFilter = THREE.LinearMipmapLinearFilter; rt.texture.generateMipmaps = true;
  LIGHT_UNIFORMS.shadeTex.value = rt.texture;
  // each draw multiplies the picture (1 = sun): leaves take from R and G, wood from R only
  const multiply = { transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor };
  const shadeScene = new THREE.Scene();
  // leaves along the sun (R, G) and straight down (B: the sky they hide)
  const leafShade = (down) => new THREE.Mesh(leafGeo, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms, side: THREE.DoubleSide, ...multiply,
    vertexShader: cardVS(true, down),
    fragmentShader: /* glsl */ `
      ${FRAG_OUT}
      ${COMMON}
      ${LEAF_GLSL}
      in vec2 vQ; in vec4 vCard; in float vSize;
      uniform float treeIn;
      void main() {
        float rnd, detail, rim;
        // leaves let a little light through
        float a = leafSpray(vQ, vSize, vCard.x, rnd, detail, rim) * 0.9 * treeIn;
        gl_FragColor = ${down ? 'vec4(1.0, 1.0, 1.0 - a * 0.5, 1.0)' : 'vec4(1.0 - a, 1.0 - a, 1.0, 1.0)'};
      }`,
  }));
  shadeScene.add(leafShade(false), leafShade(true), new THREE.Mesh(woodGeo, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms, ...multiply,
    vertexShader: /* glsl */ `
      ${COMMON}
      ${WIND}
      uniform vec3 sunDir; uniform vec4 shadeBoxes[4]; uniform int shadeN;
      in vec4 aBranch; in vec2 aSway;
      void main() {
        float stir;
        vec3 p = treeWind(position, aBranch, aSway, stir);
        int ti = int(aBranch.x + 0.5);
        vec2 g = p.xz;
        if (p.y > terrainH(g)) for (int k = 0; k < 3; k++) g = p.xz - sunDir.xz * (p.y - terrainH(g)) / sunDir.y;
        vec4 bx = shadeBoxes[ti];
        vec2 uv = (g - bx.xy) * bx.zw;
        gl_Position = vec4((uv.x + float(ti)) / float(shadeN) * 2.0 - 1.0, uv.y * 2.0 - 1.0, 0.0, 1.0);
      }`,
    fragmentShader: `${FRAG_OUT}\nuniform float treeIn;\nvoid main() { gl_FragColor = vec4(1.0 - treeIn, 1.0, 1.0, 1.0); }`,
  })));
  shadeScene.children.forEach((m) => (m.frustumCulled = false));
  const white = new THREE.Color(1, 1, 1), keepColor = new THREE.Color(), emptyScene = new THREE.Scene(), emptyCam = new THREE.Camera();
  function drawShade(renderer, camera, draw = true) {
    const prev = renderer.getRenderTarget(), alpha = renderer.getClearAlpha();
    renderer.getClearColor(keepColor);
    renderer.setRenderTarget(rt);
    renderer.setClearColor(white, 1);
    renderer.clear(true, false, false);
    // an empty scene when cleared: rendering is what refreshes the picture's mip levels (treeSky reads them)
    renderer.render(draw ? shadeScene : emptyScene, camera || emptyCam);
    if (draw) cleared = false;
    renderer.setRenderTarget(prev);
    renderer.setClearColor(keepColor, alpha);
  }
  let cleared = false;
  const clearShade = (renderer) => { if (!cleared) drawShade(renderer, null, false); cleared = true; };

  const stats = { wood: woodStats, cards: leafGeo.userData.cards, woodTris: woodGeo.index.count / 3, woodVerts: woodGeo.attributes.position.count,
    leafVerts: leafGeo.attributes.position.count, limbs: limbs.length, branches: branches.length };
  return { meshes: [bark, leaves], wind, drawShade, clearShade, trees, mode: 'cards3d', shadeRT: rt, shadeScene, stats, fade: uniforms.treeIn };
}
