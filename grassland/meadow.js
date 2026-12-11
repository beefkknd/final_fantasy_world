// The meadow's colour, shared by the blades and the ground. Far blades fade into meadowFar and the bare ground
// beyond the bladed radius wears it, so there is no line where the blades end. Needs COMMON, LIGHT_GLSL, WIND_GLSL.

// How far up a far blade the eye mostly sees (0 root, 1 tip); tuned against the rendered blades.
const T_SEEN = 0.72;
// 0 = slopes do not change the grass's sun, 1 = full share (see slopeLight).
const SLOPE_K = 1.0;
// The land's slopes are gentle (13 degrees at most), so their true share of sun moved the hill by only a few grey
// levels; the light reads them this many times steeper, so the hill's own light and dark carries the field.
export const RELIEF = 2.2;

// The patches and the fine grain alone (needs COMMON): also baked once into a picture for the blades (grass.js).
export const MEADOW_NOISE_GLSL = /* glsl */ `
// Meadow patches 0..1: x for height, y for colour. Two sizes each (about 24 + 8 m, 30 + 10 m), so from above they
// read as uneven ground cover, not as one size of blob repeated. Gradient noise: value noise showed its square
// lattice as blocks of taller and shorter grass.
vec2 meadowPatches(vec2 p) {
  vec2 uv = fract(p / 240.0);
  vec2 m = vec2(0.8 * gnoise(uv, 10.0, 3u) + 0.45 * gnoise(uv, 30.0, 5u),
                0.8 * gnoise(uv, 8.0, 8u) + 0.45 * gnoise(uv, 24.0, 13u));
  return clamp(0.5 + m, 0.0, 1.0);
}
// The patches as seen from distance d: they flatten toward the mean with distance, so the far hill reads as one
// smooth sweep (its broad light and dark come from the slope and the cloud shadows) rather than camouflage.
vec2 meadowFlatten(vec2 m, float d) { return mix(m, vec2(0.5), smoothstep(25.0, 110.0, d) * 0.8); }
vec2 meadowPatchesAt(vec2 p, float d) { return meadowFlatten(meadowPatches(p), d); }
// A finer patch, about 2.5 m, as a brightness factor around 1: the grain that keeps far grass from reading as paint.
float meadowFine(vec2 p) {
  return 1.0 + 0.24 * gnoise(fract(p / 240.0), 96.0, 17u);
}
`;

export const MEADOW_GLSL = /* glsl */ `
// Blade colour from the meadow patches (m1, m2) and the clump's two randoms; the field-wide mean of the clump
// randoms is 0.5, which is what the far meadow uses.
vec3 bladeAlbedo(float m1, float m2, float clz, float clw) {
  // deep blue-green, fresh green, sunny yellow-green
  vec3 g1 = vec3(0.045, 0.2, 0.07), g2 = vec3(0.17, 0.42, 0.035), g3 = vec3(0.4, 0.52, 0.03);
  vec3 alb = mix(g1, g2, clamp(0.3 * clz + 0.7 * m2, 0.0, 1.0));
  return mix(alb, g3, smoothstep(0.6, 0.8, m1 * 0.7 + clw * 0.3) * 0.6);
}
// Dry blades: pale straw, a few everywhere and more in some stretches (the drier, shorter patches), never a hard edge.
const vec3 DRY = vec3(0.40, 0.355, 0.15);
float dryShare(vec2 m) { return 0.05 + 0.13 * smoothstep(0.3, 0.85, m.y * 0.6 + (1.0 - m.x) * 0.4); }
${MEADOW_NOISE_GLSL}
// How much sun the ground's slope gives the grass on it, against flat ground: a slope turned to the sun is brighter,
// one turned away darker. This, not the tufts, carries the broad light and dark across the field.
float slopeLight(vec3 Ng) {
  const float flatLit = ${(0.555 * 0.9 + 0.1).toFixed(4)};
  vec3 n = normalize(vec3(Ng.x * ${RELIEF.toFixed(2)}, Ng.y, Ng.z * ${RELIEF.toFixed(2)}));
  return mix(1.0, (max(dot(n, sunDir), 0.0) * 0.9 + 0.1) / flatLit, ${SLOPE_K.toFixed(2)});
}
// The sun a patch of meadow at p gets, as a colour factor: its slope's share, less where a tree's or a cloud's shade
// falls (sky light stays; a tree's shade takes the sun itself, the leaves letting through what treeSun says), tinted
// by the prism fringe where sun breaks through a cloud's edge.
vec3 sunShareG(vec3 p, vec3 Ng, out vec3 glow) {
  float s = slopeLight(Ng) * treeSun(p.xz);
  vec3 l = sunLightG(p, glow);
  glow *= s;
  return s * l;
}
vec3 sunShare(vec3 p, vec3 Ng) { vec3 g; return sunShareG(p, Ng, g); }
// Blade shading, before fog: albedo along the blade, sun (times the slope's share sl), sky, light through the blade,
// a little sheen, gust light.
vec3 bladeShade(vec3 alb0, vec3 N, vec3 V, float t, float ao, float w, vec3 sl) {
  vec3 alb = mix(alb0 * 0.8, alb0 * 1.55 + vec3(0.08, 0.07, 0.0), t * t);
  float diff = max(dot(N, sunDir) * 0.55 + 0.45, 0.0); diff *= diff;
  float trans = pow(max(dot(-V, sunDir), 0.0), 3.0) * 0.55 * t;
  vec3 H = normalize(sunDir + V);
  float spec = pow(max(dot(N, H), 0.0), 28.0) * 0.1 * t;
  vec3 amb = mix(groundCol, skyCol, N.y * 0.5 + 0.5);
  vec3 c = alb * (sunCol * diff * sl + amb * 0.55) * ao + (alb * sunCol * trans + sunCol * spec) * sl;
  return windLight(c, w, t);
}
// One far blade of albedo alb, or the meadow seen from far off (meadowFar: the mean albedo there, dry blades counted);
// sun is sunShare there. m: meadowPatches at the spot; fine: meadowFine there, or 1 where it is too small on screen to
// draw without shimmer. The slope reaches the far meadow through slopeLight only, as it reaches the near blades.
vec3 meadowFarAlb(vec3 alb, vec3 V, float w, vec3 sun) {
  return bladeShade(alb, vec3(0.0, 1.0, 0.0), V, ${T_SEEN.toFixed(2)}, 0.9, w, sun);
}
vec3 meadowFar(vec2 m, vec3 V, float w, float fine, vec3 sun) {
  return meadowFarAlb(mix(bladeAlbedo(m.x, m.y, 0.5, 0.5), DRY, dryShare(m)) * fine, V, w, sun);
}
`;
