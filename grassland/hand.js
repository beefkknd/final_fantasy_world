// The see-through hand: a right hand drawn by marching a ray through a distance field (a rounded palm and tapered
// finger bones, thinning out where the wrist would be) inside a box. Only the outer skin is ever hit, so there are no
// inner surfaces or sorting faults, and the hit writes its true depth, so blades in front of the hand cover it. A ray
// that just misses draws a soft dark hairline, so the outline holds against sunlit blades as well as in shade.
// Units inside are centimetres: x right, y the back of the hand, z along the fingers (touch.js sets the pose).
import * as THREE from 'three';
import { FRAG_OUT } from './glsl.js';
import { LIGHT_UNIFORMS, CLOUD_TEX } from './light.js';
import { CLOUD } from './clouds.js';

const NSEG = 19;
const Q = new URLSearchParams(location.search);
// knuckle (x, y, z), base spread (rad), bone lengths, joint radii scale
const FINGERS = [
  { k: [-2.6, 0.2, 4.3], yaw: -0.17, len: [4.0, 2.4, 1.9], r: 1.0 },    // index
  { k: [-0.85, 0.3, 4.7], yaw: -0.05, len: [4.5, 2.8, 2.1], r: 1.02 },  // middle
  { k: [0.85, 0.2, 4.5], yaw: 0.07, len: [4.2, 2.6, 2.0], r: 0.95 },    // ring
  { k: [2.5, -0.1, 3.9], yaw: 0.22, len: [3.3, 2.0, 1.8], r: 0.85 },    // little
];
const JOINT_R = [1.0, 0.88, 0.78, 0.68];
const CURL_SHARE = [0.8, 1.15, 0.9];   // how a curl spreads over the three joints

// Bones for a pose: curl 0 (flat) .. 1 (loosely closed), spread -1 .. 1, splay of the thumb 0 .. 1.
export function handBones({ curl = 0.3, spread = 0, thumb = 0.5, wiggle = [0, 0, 0, 0] } = {}) {
  const a = [], b = [];
  FINGERS.forEach((f, i) => {
    const yaw = f.yaw + spread * [-0.12, -0.04, 0.04, 0.12][i];
    let p = f.k.slice(), th = 0.12;
    f.len.forEach((L, j) => {
      th += (curl + wiggle[i]) * CURL_SHARE[j] * 0.55;
      const d = [Math.sin(yaw) * Math.cos(th), -Math.sin(th), Math.cos(yaw) * Math.cos(th)];
      const q = [p[0] + d[0] * L, p[1] + d[1] * L, p[2] + d[2] * L];
      a.push([...p, JOINT_R[j] * f.r]); b.push([...q, JOINT_R[j + 1] * f.r]);
      p = q;
    });
  });
  const tx = (1 - thumb) * 1.4 + curl * 0.8;
  // the thumb stands well out to the side: that is what makes a blob read as a hand from behind
  const T = [[-2.4, -0.6, -2.4], [-4.7 + tx * 0.4, -1.0, -0.1], [-6.1 + tx, -1.3 - curl * 0.6, 1.6], [-6.9 + tx * 1.3, -1.5 - curl * 1.0, 3.0 - curl * 0.4]];
  const TR = [1.5, 1.2, 1.0, 0.8];
  for (let j = 0; j < 3; j++) { a.push([...T[j], TR[j]]); b.push([...T[j + 1], TR[j + 1]]); }
  // the palm: four bones fanning from the wrist to the knuckles, blended, so it is soft and a little tapered
  FINGERS.forEach((f) => { a.push([f.k[0] * 0.55, -0.1, -3.6, 1.45]); b.push([f.k[0], f.k[1] - 0.1, f.k[2] - 0.6, 1.2 * f.r]); });
  return { a, b };
}

const FRAG = /* glsl */ `
precision highp float;
${FRAG_OUT}
uniform mat4 toLocal, toWorld, viewProj;
uniform vec4 segA[${NSEG}], segB[${NSEG}];
uniform float presence;
uniform float pxK;          // screen pixel size per unit of distance
uniform float bodyK, rimK, lineK;
uniform float sunK;   // the sun the clouds leave where the hand is (1 full sun)
uniform vec3 sunDir, skyCol, fogCol;
in vec3 vWorld;

float sdRoundCone(vec3 p, vec3 a, vec3 b, float r1, float r2) {
  vec3 ba = b - a; float l2 = dot(ba, ba); float rr = r1 - r2; float a2 = l2 - rr * rr; float il2 = 1.0 / l2;
  vec3 pa = p - a; float y = dot(pa, ba); float z = y - l2;
  vec3 xv = pa * l2 - ba * y; float x2 = dot(xv, xv);
  float y2 = y * y * l2, z2 = z * z * l2;
  float k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
  if (sign(y) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
float sdRoundBox(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }

float map(vec3 p) {
  float palm = 1e9;
  for (int i = 15; i < 19; i++) palm = smin(palm, sdRoundCone(p, segA[i].xyz, segB[i].xyz, segA[i].w, segB[i].w), 1.6);
  float fing = 1e9;
  for (int i = 0; i < 12; i++) fing = min(fing, sdRoundCone(p, segA[i].xyz, segB[i].xyz, segA[i].w, segB[i].w));
  float d = smin(palm, fing, 0.8);
  float th = 1e9;
  for (int i = 12; i < 15; i++) th = min(th, sdRoundCone(p, segA[i].xyz, segB[i].xyz, segA[i].w, segB[i].w));
  return smin(d, th, 1.4);
}
vec3 normalAt(vec3 p) {
  const vec2 e = vec2(0.03, -0.03);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}

void main() {
  vec3 ro = (toLocal * vec4(cameraPosition, 1.0)).xyz;
  vec3 pe = (toLocal * vec4(vWorld, 1.0)).xyz;
  vec3 rd = normalize(pe - ro);
  float t0 = length(pe - ro);
  float t = 0.0; vec3 p = pe; bool hit = false;
  // the closest the ray came to the skin, and where: a near miss draws the outline just outside the silhouette
  float dMin = 1e9; vec3 pMin = pe; float tMin = 0.0;
  for (int i = 0; i < 96; i++) {
    float d = map(p);
    if (d < dMin) { dMin = d; pMin = p; tMin = t; }
    if (d < 0.015) { hit = true; break; }
    t += d;
    if (t > 45.0) break;
    p = pe + rd * t;
  }
  float px = pxK * (t0 + (hit ? t : tMin));   // one screen pixel, in hand units, at that depth
  vec3 at = hit ? p : pMin;
  float fade = smoothstep(-5.2, -1.8, at.z) * presence;
  vec4 o = vec4(0.0);
  float shadeK = mix(0.62, 1.0, sunK);   // in a cloud's shadow the body is lit by the sky alone
  if (!hit) {
    // outside: a soft dark hairline a pixel or two wide, so the shape parts from sunlit blades
    if (dMin > 3.0 * px) discard;
    float a = (1.0 - smoothstep(0.6 * px, 2.2 * px, dMin)) * lineK;
    o = vec4(vec3(0.03, 0.06, 0.04) * a, a);
  } else {
    vec3 N = normalAt(p);
    mat3 L2W = mat3(toWorld);
    vec3 Nw = normalize(L2W * N), Vw = normalize(-(L2W * rd)), Rw = reflect(-Vw, Nw);
    float nv = clamp(dot(Nw, Vw), 0.0, 1.0);
    // how much hand the ray passes through: thicker reads denser, so the fingers stand out from the palm's middle
    float thick = 0.0;
    for (int i = 1; i <= 18; i++) thick += map(p + rd * (0.6 * float(i))) < 0.0 ? 0.6 : 0.0;
    vec3 sky = mix(fogCol * 1.05, skyCol * 1.25, clamp(Rw.y * 1.4 + 0.2, 0.0, 1.0));
    if (Rw.y < 0.0) sky = mix(sky, vec3(0.32, 0.4, 0.2), clamp(-Rw.y * 3.0, 0.0, 1.0));
    float spec = pow(max(dot(Rw, sunDir), 0.0), 80.0) * 2.2 * sunK;
    float lam = 0.5 + 0.5 * dot(Nw, sunDir);
    {
      // a frosted body with a crisp light contour a pixel or two inside the edge, where the skin turns away
      float F = pow(1.0 - nv, 2.0);
      float dens = bodyK * (0.55 + 0.45 * (1.0 - exp(-thick * 0.25))) + 0.2 * F;
      vec3 body = vec3(0.93, 0.96, 1.0) * mix(0.6, 1.1, lam) * shadeK;
      float rim = 1.0 - smoothstep(0.1, 0.34, nv);
      vec3 rimCol = vec3(1.0, 0.99, 0.95) * mix(0.8, 1.0, shadeK);
      o = vec4(body * dens + sky * F * 0.25 + spec * 0.5, dens);
      o = o * (1.0 - rim * rimK) + vec4(rimCol, 1.0) * rim * rimK;
    }
  }
  outColor = o * fade;
  vec4 clip = viewProj * (toWorld * vec4(at, 1.0));
  gl_FragDepth = clamp(0.5 * clip.z / clip.w + 0.5, 0.0, 1.0);
}`;

const VERT = /* glsl */ `
out vec3 vWorld;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

// The cloud shadow at ground point x, z: clouds.js cloudSunAt on the CPU, from the same picture and drift.
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function cloudSunAt(x, z) {
  const { data, N } = CLOUD_TEX, sd = LIGHT_UNIFORMS.sunDir.value, dr = LIGHT_UNIFORMS.cloudDrift.value;
  const u = (sd.x / (sd.y + 0.1)) * 0.05 + x * CLOUD.perMetre + dr.x, v = (sd.z / (sd.y + 0.1)) * 0.05 + z * CLOUD.perMetre + dr.y;
  const fx0 = u * N - 0.5, fy0 = v * N - 0.5, i = Math.floor(fx0), j = Math.floor(fy0), fx = fx0 - i, fy = fy0 - j;
  const g = (a, b) => data[(((b % N) + N) % N) * N + (((a % N) + N) % N)] / 255;
  const c = (g(i, j) * (1 - fx) + g(i + 1, j) * fx) * (1 - fy) + (g(i, j + 1) * (1 - fx) + g(i + 1, j + 1) * fx) * fy;
  return 1 - CLOUD.shade * ss(CLOUD.lo, CLOUD.hi, c);
}

export function createHand(renderer) {
  // the hand's bounds with a centimetre to spare for the outline (straight fingers reach z = 14.8)
  const box = new THREE.BoxGeometry(17, 11, 23);
  box.translate(-2.3, -1.8, 4.9);
  const u = {
    toLocal: { value: new THREE.Matrix4() }, toWorld: { value: new THREE.Matrix4() }, viewProj: { value: new THREE.Matrix4() },
    segA: { value: Array.from({ length: NSEG }, () => new THREE.Vector4()) },
    segB: { value: Array.from({ length: NSEG }, () => new THREE.Vector4()) },
    presence: { value: 0 }, sunK: { value: 1 }, pxK: { value: 0.001 },
    bodyK: { value: +(Q.get('handbody') || 0.2) }, rimK: { value: +(Q.get('handrim') || 0.85) }, lineK: { value: +(Q.get('handline') || 0.35) },
    sunDir: LIGHT_UNIFORMS.sunDir, skyCol: LIGHT_UNIFORMS.skyCol, fogCol: LIGHT_UNIFORMS.fogCol,
  };
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: u, vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false, depthTest: true, premultipliedAlpha: true, blending: THREE.NormalBlending,
  });
  const mesh = new THREE.Mesh(box, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 50;
  mesh.visible = false;

  function setPose(pose) {
    const { a, b } = handBones(pose);
    a.forEach((v, i) => u.segA.value[i].set(...v));
    b.forEach((v, i) => u.segB.value[i].set(...v));
  }
  // matrix: hand space (cm) to world; camera for the depth write
  function update(matrix, camera, presence) {
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(matrix); mesh.matrixWorld.copy(matrix);
    u.toWorld.value.copy(matrix);
    u.toLocal.value.copy(matrix).invert();
    u.viewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    // the hand box scales hand units to the world evenly, so one pixel at distance d is d * pxK in either
    u.pxK.value = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / (renderer.domElement.height || 1);
    u.presence.value = presence;
    u.sunK.value = cloudSunAt(matrix.elements[12], matrix.elements[14]);
    mesh.visible = presence > 0.003;
  }
  return { mesh, setPose, update, uniforms: u };
}
