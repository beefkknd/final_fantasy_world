// One light rig and fog for every material, as shared uniform objects.
import * as THREE from 'three';
import { makeCloudTexture, CLOUD_GLSL } from './clouds.js';

export const CLOUD_TEX = makeCloudTexture();

// behind the home camera's left shoulder, so the hill's face is in sun
export const SUN_DIR = new THREE.Vector3(-0.7, 0.55, 0.45).normalize();

// texels across one tree's shade tile
export const SHADE_TILE = 1024;

export const LIGHT_UNIFORMS = {
  sunDir: { value: SUN_DIR },
  sunCol: { value: new THREE.Color(1.18, 1.08, 0.9) },
  skyCol: { value: new THREE.Color(0.42, 0.58, 0.9) },
  groundCol: { value: new THREE.Color(0.16, 0.2, 0.08) },
  // clear air: a thin, blue haze, so the far hill keeps its green
  fogCol: { value: new THREE.Color(0.55, 0.72, 0.95) },
  fogDen: { value: 0.0011 },
  viewMode: { value: 0 }, // 0 field, 1 one blade (field behind), 2 wind map
  // the trees' shade on the ground (trees.js): one square tile per tree side by side in one picture, each over its
  // box (x0, z0, 1/width, 1/width); R all shade, G the leaves' only, B the crowns straight above; 1 = full sun
  shadeTex: { value: null }, shadeN: { value: 0 },
  shadeBoxes: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(1e9, 1e9, 1, 1)) },
  // the cloud field (clouds.js): its picture, how far it has slid now and a few seconds ago, the prism fringe
  cloudTex: { value: CLOUD_TEX.tex }, cloudDrift: { value: new THREE.Vector2() }, cloudDriftPast: { value: new THREE.Vector2() },
  prismK: { value: 0 },
  cloudShadowK: { value: 1 },   // 0 = the clouds cast no shadow (panel switch), 1 = full
};

export const LIGHT_GLSL = /* glsl */ `
uniform vec3 sunDir, sunCol, skyCol, groundCol, fogCol;
uniform float fogDen;
uniform int viewMode;
uniform sampler2D shadeTex;
uniform vec4 shadeBoxes[4];
uniform int shadeN;
// share of sunlight at ground point p left by the trees' shade (1 in full sun): all of it (R) or the leaves' (G)
vec2 treeShade(vec2 p) {
  for (int i = 0; i < 4; i++) {
    if (i >= shadeN) break;
    vec2 uv = (p - shadeBoxes[i].xy) * shadeBoxes[i].zw;
    if (uv.x >= 0.0 && uv.y >= 0.0 && uv.x <= 1.0 && uv.y <= 1.0)
      return textureLod(shadeTex, vec2((uv.x + float(i)) / float(shadeN), uv.y), 0.0).rg;
  }
  return vec2(1.0);
}
float treeSun(vec2 p) { return treeShade(p).r; }
// the share of the sky a point on the ground sees past the crowns (B: the crowns straight above, blurred a few metres)
float treeSky(vec2 p) {
  for (int i = 0; i < 4; i++) {
    if (i >= shadeN) break;
    vec2 uv = (p - shadeBoxes[i].xy) * shadeBoxes[i].zw;
    if (uv.x >= 0.0 && uv.y >= 0.0 && uv.x <= 1.0 && uv.y <= 1.0)
      return mix(0.6, 1.0, textureLod(shadeTex, vec2((uv.x + float(i)) / float(shadeN), uv.y), 5.5).b);
  }
  return 1.0;
}
// the leaves' shade at a point above the ground (the wood): read where the sun's ray through it meets the ground
float treeLeafSun(vec3 p) {
  vec2 g = p.xz;
  for (int k = 0; k < 3; k++) g = p.xz - sunDir.xz * max(p.y - terrainH(g), 0.0) / sunDir.y;
  return treeShade(g).g;
}
${CLOUD_GLSL}
// Distance haze that thins with height, so far hills keep a little colour. It sets in past the field (about 60 m,
// full by 400 m): the meadow under the eye, from any height, keeps clean greens; the far ring of hills keeps its depth.
float hazeK(vec3 p, float d) { return 1.0 - exp(-d * smoothstep(60.0, 400.0, d) * fogDen * exp(-max(p.y, 0.0) * 0.012)); }
// the haze's colour (rgb) and share (a) at p, d metres from the eye
vec4 fogAt(vec3 p, float d) {
  vec3 V = normalize(p - cameraPosition);
  return vec4(fogCol + vec3(0.35, 0.28, 0.15) * pow(max(dot(V, sunDir), 0.0), 6.0), hazeK(p, d));
}
vec3 applyFog(vec3 c, vec3 p, float d) { vec4 f = fogAt(p, d); return mix(c, f.rgb, f.a); }
`;
