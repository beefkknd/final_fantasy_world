// The GPU field: every blade is placed, clumped, bent and lit in the vertex shader from its instance number.
// One instanced draw per tile group (narrow bands by distance, tiles.js); the tile list is a small texture rewritten when the camera moves.
// Blades keep their true width until they are about a pixel wide; past that, fewer and wider blades cover the same
// ground (width x count held), so far grass stays fine grain and does not shimmer. Far blades take on the meadow's far
// colour and shrink away at the radius over ground that wears the same colour.
import * as THREE from 'three';
import { COMMON, FRAG_OUT } from './glsl.js';
import { LOD_ROWS, PACK, lodAt, bladeGeometry } from './blade.js';
import { WIND_GLSL } from './wind.js';
import { MEADOW_GLSL, MEADOW_NOISE_GLSL } from './meadow.js';
import { LIGHT_UNIFORMS, LIGHT_GLSL } from './light.js';
import { GROUPS, groupNearEdge } from './tiles.js';
import { makeTerrainPicture, TERRAIN_PIC } from './field-math.js';
import { TOUCH_GLSL, TOUCH_UNIFORMS, TOUCH_DEFINES } from './touch-field.js';

const VERT = /* glsl */ `
precision highp float; precision highp int;
#ifndef FAR_EDGE
#define FAR_EDGE 100000
#endif
${COMMON}
${LIGHT_GLSL}
${TOUCH_GLSL}
${WIND_GLSL}
${MEADOW_GLSL}
uniform highp sampler2D tileTex;
uniform int tileOffset, tilesInGroup, bladesPerTile, bladesFull, pack, useFalloff;
// ?dbg=bits switches parts off to find what draws a pattern: 1 tuft facing, 2 tuft height/colour, 4 meadow
// patches, 8 fine grain, 16 per-blade shade, 32 far colour, 64 group tint, 128 slope and tree shade (cost probe),
// 256 paint the clouds' share of sun, 512 skip the terrain maths (cost probe), 1024 the full terrain sum per vertex
uniform int dbg;
uniform float tileSize, widthMul, grassRadius, bladeHeight, bladeWidth, fullDensDist;
uniform float groupNear, groupFar, groupBlend;   // this draw's distance range; the edge is jittered per blade
uniform highp sampler2D terrainTex;
// the meadow patches (rg) and fine grain (b) baked over their 240 m repeat (bakeMeadow): one read, not five noises
uniform highp sampler2D meadowTex;
vec3 meadowBaked(vec2 p) { vec4 m = textureLod(meadowTex, p / 240.0, 0.0); return vec3(m.rg, 1.0 + (m.b - 0.5) * 0.5); }
// the land's height and slope from the baked picture (field-math.js), or the full sum outside it
vec3 terrainFast(vec2 p) {
  vec2 uv = p / ${TERRAIN_PIC.size.toFixed(1)} + 0.5;
  if (abs(uv.x - 0.5) > 0.497 || abs(uv.y - 0.5) > 0.497) return terrainHG(p);
  return textureLod(terrainTex, uv, 0.0).rgb;
}
// vFarCol: the far colour, or for a wholly far blade (vToFar > 0.999) its final colour, haze and all. Each varying
// is stored per vertex on a tiling GPU: an extra one cost more than the per-pixel work it saved.
out vec3 vN; out vec3 vPos; out vec3 vAlb; out float vT; out float vWind; out float vAO; out vec3 vFarCol; out float vToFar; out float vSlope; out vec3 vGlow;

// How much wider than true a kept blade is drawn, and the share of blades kept (widthAt, densAt in field-math.js).
float widthAt(float d) { return max(1.0, d / fullDensDist); }
float densAt(float d) { return (1.0 / widthAt(d)) * (1.0 - 0.9 * smoothstep(grassRadius * 0.5, grassRadius * 0.9, d)); }

// Tuft facing: every blade of a tuft drooping one way makes the tuft catch the light as one block, so the facing is
// blended over a wider band than the height, kept short where tufts disagree (each blade's own facing takes over
// there) and read from a jittered point per blade; the result is a fuzzy band between tufts, never an outline.
const float FACE_SOFT = 4.0, FACE_MIX = 0.85, FACE_JIT = 0.45;
// Clumps about 1.1 m across: a shared lean direction (xy, shorter where tufts disagree) and height (z), blended
// softly between neighbouring tufts. Hard cell borders drew a map of polygons when seen from above.
vec3 clump(vec2 p) {
  const float C = 1.1;
  vec2 g = floor(p / C);
  vec3 acc = vec3(0.0); vec2 accF = vec2(0.0); float wsum = 0.0, wfsum = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 cell = g + vec2(float(i), float(j));
    uint hh = hash2u(uint(int(cell.x) + 100000), uint(int(cell.y) + 100000));
    vec2 o = vec2(float(hh & 0xffffu), float(hh >> 16)) / 65535.0;
    vec2 c = (cell + 0.15 + 0.7 * o) * C;
    float dd = dot(c - p, c - p) / (C * C);
    float wt = exp(-dd * 9.0);
    float wf = exp(-dd * FACE_SOFT);
    uint h2 = hash2u(hh, 77u);
    float a = float(h2 >> 16) * (6.2832 / 65535.0);
    accF += wf * vec2(cos(a), sin(a)); wfsum += wf;
    acc += wt * vec3(0.0, 0.0, float(h2 & 0xffffu) / 65535.0);
    wsum += wt;
  }
  acc /= max(wsum, 1e-6);
  // not normalised: where neighbouring tufts disagree the mean is short and each blade's own facing takes over
  return vec3(accF / max(wfsum, 1e-6), acc.z);
}

void main() {
  int lin = gl_InstanceID * pack + int(position.z);
  int local = lin / bladesPerTile;
  int blade = lin - local * bladesPerTile;
  if (local >= tilesInGroup) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  int slot = tileOffset + local;
  vec4 tile = texelFetch(tileTex, ivec2(slot & 1023, slot >> 10), 0);
  uint seed = hash2u(uint(int(tile.z) + 65536), uint(int(tile.w) + 65536));
  vec3 r = vec3(pcg3d(uvec3(uint(blade), seed, 0x9e37u))) * (1.0 / 4294967296.0);
  vec3 r2 = vec3(pcg3d(uvec3(seed, uint(blade), 0x51a7u))) * (1.0 / 4294967296.0);
  vec3 r3 = vec3(pcg3d(uvec3(uint(blade), seed ^ 0x3c6ef372u, 0x2545u))) * (1.0 / 4294967296.0);

  vec2 root = tile.xy + r.xy * tileSize;
  vec2 toCam = cameraPosition.xz - root;
  float d = length(toCam);
  toCam /= max(d, 1e-4);

  // blade count and width follow the true (3D) distance, which sets a blade's size in pixels
  // cost probe ?dbg=512: skip the terrain maths (blades stand on flat ground)
  vec3 hg = (dbg & 512) != 0 ? vec3(0.0) : (dbg & 1024) != 0 ? terrainHG(root) : terrainFast(root);
  float groundY = hg.x;
  vec3 Ng = normalize(vec3(-hg.y, 1.0, -hg.z));
  float d3 = length(cameraPosition - vec3(root.x, groundY, root.y));
  // near a group edge the tile is drawn by both groups; each blade belongs to one, by its own jittered distance
  float jitter = (float(hash2u(uint(blade), seed ^ 0x5bd1e995u)) * (1.0 / 4294967296.0) - 0.5) * groupBlend;
  if (d3 + jitter < groupNear || d3 + jitter >= groupFar) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float dens = useFalloff == 1 ? densAt(d3) : 1.0;
  float f = (float(blade) + 0.5) / float(bladesFull);
  float keep = 1.0 - smoothstep(dens * 0.8, dens, f);
  keep *= 1.0 - smoothstep(grassRadius * 0.85, grassRadius, d3);
  // a dropped blade stops here, before any of the work below
  if (keep <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 glow = vec3(0.0);
  vec3 sun = (dbg & 128) != 0 ? vec3(1.0) : sunShareG(vec3(root.x, groundY, root.y), Ng, glow);

  // Tufts only matter where single blades can be told apart; past 25 m (true distance, so not under a high camera)
  // a blade skips the clump lookup.
  bool stray = r2.x < 0.2;
  float tuft = stray || (dbg & 3) == 3 ? 0.0 : 1.0 - smoothstep(12.0, 25.0, d3);
  vec3 cl = vec3(1.0, 0.0, 0.5);
  // near a border blades of both tufts mix, so the edge is a fuzzy band rather than a line
#if NEAR_EDGE < 26
  if (tuft > 0.0) cl = clump(root + (fract(vec2(r.z * 37.1, r2.y * 53.7)) - 0.5) * 2.0 * FACE_JIT);
#endif
  float ra = r2.y * 6.2832;
  vec2 ownFace = vec2(cos(ra), sin(ra));
  // meadow patches a few metres across: height and colour drift slowly, clumps add a little on top
  vec3 mb = meadowBaked(root);
  vec2 mp = meadowFlatten(mb.rg, d3);
  if ((dbg & 4) != 0) mp = vec2(0.5);
  float m1 = mp.x, m2 = mp.y;


  // Not all blades alike: a few dry ones (more in the drier stretches), and here and there a taller stem gone to seed
  // (more where the grass is tall), standing straighter than the leaves. Seed heads ease into plain blades from 40 to
  // 70 m, where they are under a pixel, so their end never lines up.
  bool dry = r3.x < dryShare(mp);
  float stemK = 1.0 - smoothstep(40.0, 70.0, d3);
#if NEAR_EDGE < 71
  bool seedStem = !dry && r3.y < (0.002 + 0.006 * smoothstep(0.45, 0.85, m1)) && stemK > 0.0;
#else
  const bool seedStem = false;
#endif
  float clh = mix(r2.y, cl.z, (dbg & 2) != 0 ? 0.0 : tuft);
  float hv = mix(clh, m1, 0.8);
  float hgt = bladeHeight * mix(0.6, 1.35, hv) * mix(0.72, 1.22, r.z) * (seedStem ? mix(1.0, mix(1.4, 1.75, r3.z), stemK) : dry ? 0.85 : 1.0) * keep;
  float wid = bladeWidth * mix(0.8, 1.2, r2.z) * (useFalloff == 1 ? widthAt(d3) : 1.0) * widthMul;

  // a tuft's blades fan about +-75 degrees around its direction
  float fan = (r.z - 0.5) * 2.6;
  vec2 tuftFace = mat2(cos(fan), sin(fan), -sin(fan), cos(fan)) * cl.xy;
  // a tuft's shared facing is close-up texture: it fades by 14 m, before its light and shade could read as patches
  float tuftFaceK = (dbg & 1) != 0 ? 0.0 : tuft * FACE_MIX * (1.0 - smoothstep(6.0, 14.0, d3));
  vec2 face = normalize(mix(ownFace, tuftFace, tuftFaceK) + vec2(1e-4, 0.0));
  float far = smoothstep(6.0, 40.0, d);
  face = normalize(mix(face, toCam, far * 0.85) + vec2(1e-4, 0.0));
  vec2 side = vec2(-face.y, face.x);

  vec3 base = vec3(root.x, groundY, root.y);
  // rnd.y sets the rest droop: dry blades lie over more, seed stems stand up; the rest spread wider than before
  vec4 windRnd = vec4(r2.x, seedStem ? r2.y * 0.2 : dry ? mix(0.6, 1.0, r2.y) : r2.y * r2.y * 1.1, r.z, r2.z);
  float t = position.x, s = position.y;
  vec3 p, tang; float w;
  windBlade(root, face, side, d3, windRnd, t, hgt, base, p, tang, w);
  vec3 s3 = vec3(side.x, 0.0, side.y);
  float edge = 1.0 - abs(dot(face, toCam));
  // a seed stem: a thin stalk, then a spindle-shaped head over its top fifth
  float prof = seedStem ? mix(pow(1.0 - t, 0.6), 0.38 + (t > 0.78 ? 0.75 * pow(sin(3.14159 * (t - 0.78) / 0.22), 0.6) : 0.0), stemK) : pow(1.0 - t, 0.6);
  float wt = wid * prof * (1.0 + edge * 0.3 * (1.0 - far));
  p += s3 * s * wt;

  vec3 n = normalize(cross(s3, tang));
  vec3 V = normalize(cameraPosition - p);
  if (dot(n, V) < 0.0) n = -n;
  n = normalize(n + s3 * s * 0.5);
  n = normalize(mix(n, vec3(0.0, 1.0, 0.0), smoothstep(25.0, 120.0, d) * 0.6));

  float fine = (dbg & 8) != 0 ? 1.0 : mb.b;
  // each blade's own shade and a little hue of its own (yellower or bluer)
  float hr = fract(r3.x * 97.0) - 0.5;
  vec3 hue = vec3(1.0 + 0.3 * hr, 1.0, 1.0 - 0.5 * hr);
  vec3 green = bladeAlbedo(m1, m2, mix(r2.z, cl.z, tuft), mix(0.5, cl.z, tuft)) * hue;
  vec3 own = dry ? DRY * mix(0.8, 1.15, r3.z) : green;
  // the head: pale tan to a faintly purple brown, the stalk below it a paler green
  if (seedStem) own = mix(green, t >= 0.78 ? mix(vec3(0.36, 0.31, 0.16), vec3(0.3, 0.2, 0.18), r3.z) : mix(green, DRY, 0.15), stemK);
  // Seen at a grazing angle a meadow shows mostly the lit upper blades and reads lighter; without this a hollow seen
  // edge-on (the home view's dip at about 45 m) drew a dark band across the field.
  float graze = (1.0 - smoothstep(0.03, 0.2, dot(normalize(cameraPosition - base), Ng))) * smoothstep(15.0, 40.0, d3);
  vec3 alb = own * fine * ((dbg & 16) != 0 ? 1.0 : mix(0.84, 1.12, r.z)) * (1.0 + 0.3 * graze);
  if ((dbg & 64) != 0) alb = vec3(0.5, 0.2, 0.1) * float(1 + tileOffset % 3) + vec3(0.0, 0.1 * float(tilesInGroup % 2), 0.0);

  // Past mid-radius a blade's colour slides to the far meadow colour of its spot, the colour the ground beyond wears.
  // from 32 to 60 m (where the old 64 m reach blended) whatever the reach: shaded blade by blade beyond that, the
  // grazing view of near-shaded blades reads darker than the far meadow and drew a band
  vToFar = (dbg & 32) != 0 ? 0.0 : smoothstep(35.0, 110.0, d3);
  vFarCol = vec3(0.0);
  // a group whose blades all stand nearer than 35 m never takes the far colour
#if FAR_EDGE > 26
  if (vToFar > 0.0) {
    // each far blade keeps its own shade and dryness, so the far slope has the grain of grass, not of paint; the
    // blades average to meadowFar, the colour the ground beyond wears
    vec3 farAlb = (dry ? DRY * mix(0.8, 1.15, r3.z) : bladeAlbedo(m1, m2, 0.5, 0.5) * hue) * fine * mix(0.84, 1.12, r.z) * (1.0 + 0.3 * graze);
    vFarCol = meadowFarAlb(farAlb, normalize(cameraPosition - base), windFarHere(root, d, 3.0), sun) + glow * ${0.72 * 0.72};
  }
#endif
  vGlow = glow;

  vN = n; vPos = p; vAlb = alb; vT = t; vWind = w; vSlope = sun.x;   // the sun share is grey (sunLightG); the prism's colour is in glow
  if ((dbg & 256) != 0) { vSlope = cloudSunAt(base, cloudDrift); vToFar = -1.0; }
  // the dark lower blade shows less as the blades thin to a pixel: by 80 m the eye sees mostly lit tops
  vAO = mix(mix(0.16, 1.0, pow(t, 0.8)), 1.0, smoothstep(15.0, 80.0, d) * 0.7) * treeSky(root);
  if (vToFar > 0.999) vFarCol = finishColor(applyFog(vFarCol, p, length(cameraPosition - p)));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const FRAG = /* glsl */ `
precision highp float;
${FRAG_OUT}
${COMMON}
${LIGHT_GLSL}
${TOUCH_GLSL}
${WIND_GLSL}
${MEADOW_GLSL}
in vec3 vN; in vec3 vPos; in vec3 vAlb; in float vT; in float vWind; in float vAO; in vec3 vFarCol; in float vToFar; in float vSlope; in vec3 vGlow;
void main() {
  if (viewMode == 2) {
    float d = length(cameraPosition - vPos);
    vec3 c = vec3(vWind) * mix(0.45, 1.0, vT);
    c = mix(c, vec3(0.02, 0.025, 0.04), 1.0 - exp(-d * fogDen * 0.7));
    gl_FragColor = vec4(pow(c, vec3(1.0 / 2.2)), 1.0);
    return;
  }
  if (vToFar < -0.5) { gl_FragColor = vec4(vec3(vSlope), 1.0); return; }
  // far enough out the blade is wholly the meadow colour worked out at its root: no shading per pixel
  if (vToFar > 0.999) { gl_FragColor = vec4(vFarCol, 1.0); return; }
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vPos);
  vec3 c = mix(bladeShade(vAlb, N, V, vT, vAO, vWind, vec3(vSlope)) + vGlow * vT * vT, vFarCol, vToFar);
  gl_FragColor = vec4(finishColor(applyFog(c, vPos, length(cameraPosition - vPos))), 1.0);
}`;

// [nearest group edge, farthest group edge) of each shader tier, metres (tiles.js BAND); the last one runs past the reach
const TIERS = [[0, 10], [10, 25], [25, 40], [40, 80], [80, 100000]];
const TIERS_ON = !(+(new URLSearchParams(location.search).get('blend') || 0)) && new URLSearchParams(location.search).get('tiers') !== '0';
// Tile list in a float texture: (origin x, origin z, tile i, tile j) per slot, group 0 first, then 1, 2, 3.
const TEX_W = 1024, TEX_H = 8;

// The meadow patches and fine grain over one 240 m repeat, drawn once by the same GPU maths. Texel centres sit on
// the sample points and the picture repeats, so a filtered read is the noise itself between 0.23 m samples.
const MEADOW_N = 1024;
function bakeMeadow(renderer) {
  const ext = renderer.extensions;
  const half = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');
  const rt = new THREE.WebGLRenderTarget(MEADOW_N, MEADOW_N, {
    type: half ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false, generateMipmaps: false,
  });
  const mat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: 'precision highp float; in vec3 position; void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `precision highp float; precision highp int; out vec4 outColor;
${COMMON}
${MEADOW_NOISE_GLSL}
void main() {
  vec2 p = gl_FragCoord.xy / ${MEADOW_N.toFixed(1)} * 240.0;
  // fine is 1 +- 0.17: stored around 0.5 so an 8-bit picture (no float targets) holds it too
  outColor = vec4(meadowPatches(p), 0.5 + (meadowFine(p) - 1.0) * 2.0, 1.0);
}`,
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const quad = new THREE.Mesh(geo, mat);
  quad.frustumCulled = false;
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.render(quad, new THREE.Camera());
  renderer.setRenderTarget(prev);
  geo.dispose(); mat.dispose();
  return rt.texture;
}

export function createGrass(windTex, uniformsShared, renderer) {
  const meadowTex = bakeMeadow(renderer);
  const tileData = new Float32Array(TEX_W * TEX_H * 4);
  const tileTex = new THREE.DataTexture(tileData, TEX_W, TEX_H, THREE.RGBAFormat, THREE.FloatType);
  const terrainTex = makeTerrainPicture();
  tileTex.magFilter = tileTex.minFilter = THREE.NearestFilter;
  tileTex.needsUpdate = true;

  // One geometry per (group, rows, packed) so each draw keeps its own instance count.
  // the One blade view's three (the 7-vertex blade is only for lowered detail)
  const geoms = LOD_ROWS.slice(0, 3).map((rows) => bladeGeometry(rows));
  const cache = new Map();
  const geometryFor = (group, lod, packed, near13 = 10) => {
    const key = `${group}|${lod}|${packed}|${near13}`;
    if (!cache.has(key)) {
      const r = lod ? lodAt(groupNearEdge(group), near13) : 0;
      cache.set(key, bladeGeometry(LOD_ROWS[r], packed ? PACK[r] : 1));
    }
    return cache.get(key);
  };
  // Tile groups share a shader by distance tier (a few programs, not one per group): NEAR_EDGE and FAR_EDGE bound the
  // group edges it draws, so code that is zero over that range compiles out. A tile sits in a group when its nearest
  // point is past the edge less 1 m (tiles.js MARGIN), hence the 1 m slack in the shader's tests. Off with ?blend, or ?tiers=0 for one shader for all.
  const tierOf = (k) => TIERS.find(([a, b]) => groupNearEdge(k) >= a && groupNearEdge(k) < b);
  const meshes = Array.from({ length: GROUPS }, (_, k) => {
    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, defines: { ...TOUCH_DEFINES, ...(TIERS_ON ? { NEAR_EDGE: tierOf(k)[0], FAR_EDGE: tierOf(k)[1] } : {}) },
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
      uniforms: {
        ...uniformsShared, ...LIGHT_UNIFORMS, ...TOUCH_UNIFORMS,
        tileTex: { value: tileTex }, windTex: { value: windTex }, terrainTex: { value: terrainTex }, meadowTex: { value: meadowTex },
        tileOffset: { value: 0 }, tilesInGroup: { value: 0 }, bladesPerTile: { value: 1 }, bladesFull: { value: 1 }, pack: { value: 1 },
        useFalloff: { value: 1 }, widthMul: { value: 1 }, groupNear: { value: 0 }, groupFar: { value: 1e9 }, groupBlend: { value: 0 }, dbg: { value: +(new URLSearchParams(location.search).get('dbg') || 0) },
      },
    });
    const m = new THREE.Mesh(geometryFor(k, true, true), mat);
    m.frustumCulled = false;
    m.renderOrder = 1 + k;
    return m;
  });
  return { meshes, geoms, geometryFor, tileTex, tileData, TEX_W, TEX_H };
}
