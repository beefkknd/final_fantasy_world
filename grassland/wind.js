// How wind moves and lights a blade. Two winds, chosen by windStyle:
//   0 before (round 3): one noise picture sliding at 6.5 m/s, thresholded into gust bands, the bend copying it now.
//   1-3 springy (gust.js): slower layered gusts read twice, each blade a damped spring (baked into the picture),
//       slow lanes, a wandering direction; 2 adds lulls and gusty spells arriving from upwind; 3 adds swirl.
// The blade shader calls windBlade (shape and push, by distance); the far meadow and the ground call windFar, which
// reads the same field averaged, so far and near gusts move as one. windLight is the gust sheen.
import { WIND_LO, WIND_HI } from './field-math.js';
import { SUMMON_GLSL } from './wish-gust.js';   // wish-study hook: a gust sent by the wish
import { GUST_TILE, B_ALONG, B_ACROSS, LANE_LEN, LANE_WID, MOOD_FRONT, MOOD_LO, MOOD_HI, MOOD_FALL, MOOD_RISE, MOOD_T0, BEND_GAIN, BEND_MAX, ARC_TH, ARC_T, SWIRL_WAVES } from './gust.js';

const f = (x, n = 4) => x.toFixed(n);
// The springy push averages lower than the old thresholded gust value; this keeps the meadow's tone as it was.
const LIGHT_GAIN = 1.3;

export const WIND_GLSL = /* glsl */ `
// the nearest a blade drawn by this shader can be, metres (grass.js sets it per group of tile groups): work that is
// zero from some distance on is left out of the far groups' shaders, not only skipped at run time
#ifndef NEAR_EDGE
#define NEAR_EDGE 0
#endif
uniform float windStrength;
uniform int windStyle, windMode;
uniform sampler2D gustTex, arcTex, slowTex;
uniform float gustTravel;   // metres the gust picture has slid, summed each frame (its speed rises and falls)

// ---- before (round 3) ----
float windAt(vec2 root, int mode) {
  vec2 wuv = windUV(root);
  float raw = mode == 0 ? textureLod(windTex, wuv, 0.0).r : windMathRaw(wuv);
  return smoothstep(${f(WIND_LO, 3)}, ${f(WIND_HI, 3)}, raw);
}
void bendBefore(vec2 root, vec2 face, vec2 side, float w, vec4 rnd, float t, float hgt, vec3 base, out vec3 p, out vec3 tang) {
  float strength = windStrength;
  float phase = rnd.x * 6.2832;
  float sway = sin(uTime * (1.6 + rnd.z * 1.2) + phase);
  float lean = min(mix(0.08, 0.35, rnd.y) + strength * (0.06 + 0.8 * w) + strength * sway * (0.05 + 0.1 * w), 1.3);
  vec2 ld = normalize(mix(face * sign(dot(face, windDir) + 0.001), windDir, clamp(0.3 + strength * 0.5, 0.0, 0.9)));
  vec2 sideSway = side * sin(uTime * (2.2 + rnd.w) + phase * 1.7) * strength * (0.03 + 0.08 * w);
  vec3 dir3 = vec3(ld.x, 0.0, ld.y);
  vec3 tip = base + (vec3(0.0, cos(lean), 0.0) + dir3 * sin(lean) + vec3(sideSway.x, 0.0, sideSway.y)) * hgt;
  vec3 ctrl = base + vec3(0.0, hgt * 0.6 * cos(lean * 0.45), 0.0) + dir3 * hgt * sin(lean) * 0.15;
  p = mix(mix(base, ctrl, t), mix(ctrl, tip, t), t);
  tang = 2.0 * (1.0 - t) * (ctrl - base) + 2.0 * t * (tip - ctrl) + vec3(0.0, 1e-5, 0.0);
}

// ---- springy ----
vec2 perp(vec2 v) { return vec2(-v.y, v.x); }
void gustUVs(vec2 p, out vec2 a, out vec2 b) {
  float along = dot(p, windDir), across = dot(p, perp(windDir));
  a = vec2((along - gustTravel) / ${f(GUST_TILE, 1)}, across / ${f(GUST_TILE, 1)} + uTime * 0.004);
  b = vec2((along / ${f(B_ALONG)} - gustTravel) / ${f(GUST_TILE, 1)} + 0.37, across / ${f(GUST_TILE * B_ACROSS)} + 0.61 - uTime * 0.004);
}
float laneAt(vec2 p) {
  float along = dot(p, windDir), across = dot(p, perp(windDir));
  return textureLod(slowTex, vec2((along - 0.9 * gustTravel) / ${f(LANE_LEN, 1)}, across / ${f(LANE_WID, 1)}), 0.0).r;
}
${SUMMON_GLSL}
// lulls and gusty spells (style 2, 3), deep lulls (MOOD_LO) .. MOOD_HI; a steady 0.8 otherwise. Twin: mood() in gust.js.
float moodBase(vec2 p);
float moodAt(vec2 p) { return max(moodBase(p), summonedAt(p)); }   // wish-study hook: a gust sent by the wish
float moodBase(vec2 p) {
  if (windStyle < 2) return 0.8;
  float along = dot(p, windDir), across = dot(p, perp(windDir));
  float bend = 80.0 * textureLod(slowTex, vec2(across / 400.0, 0.5), 0.0).b - 40.0;
  float s = uTime + ${f(MOOD_T0, 1)} - (along + bend) / ${f(MOOD_FRONT, 2)};
  float e = 0.5 + 0.22 * sin(s * 0.2732 + 1.0) + 0.17 * sin(s * 0.1698 + 2.0) + 0.11 * sin(s * 0.1030 + 4.0);
  float de = 0.0601 * cos(s * 0.2732 + 1.0) + 0.02887 * cos(s * 0.1698 + 2.0) + 0.01133 * cos(s * 0.1030 + 4.0);
  float k = smoothstep(-0.006, 0.006, de);   // rising: a gust front arrives quicker than the field settles
  return ${f(MOOD_LO, 3)} + ${f(MOOD_HI - MOOD_LO, 3)} * mix(smoothstep(${f(MOOD_FALL[0], 3)}, ${f(MOOD_FALL[1], 3)}, e), smoothstep(${f(MOOD_RISE[0], 3)}, ${f(MOOD_RISE[1], 3)}, e), k);
}
// spring answer mixed between the two baked frequencies (fmix 0..1), two reads, stretched back about the mean
float pushFrom(vec4 gA, vec4 gB, float fmix, float laneV, float moodV) {
  float spring = mix(gA.r, gA.g, fmix) * 0.65 + mix(gB.r, gB.g, fmix) * 0.35;
  return max(0.45 + (spring - 0.45) * 1.5, 0.0) * mix(0.45, 1.35, laneV) * moodV;
}
vec2 swirlVel(vec2 p) {
  vec2 q = p - windDir * gustTravel;
  vec2 g = vec2(0.0);
${SWIRL_WAVES.map(([dx, dz, L, ph, w]) => {
  const k = 2 * Math.PI / L, kx = f(dx * k), kz = f(dz * k);
  return `  g += vec2(${kx}, ${kz}) * cos(dot(q, vec2(${kx}, ${kz})) + ${f(ph, 2)} + uTime * ${f(w, 2)}) * ${f(L / 6.3, 3)};`;
}).join('\n')}
  return vec2(g.y, -g.x) * 0.5;
}
// arc table: (out along the bend, up) for bend angle theta at height fraction t, unit length
vec2 arcAt(float theta, float t) {
  vec2 uv = vec2((theta / ${f(BEND_MAX, 3)}) * ${f(ARC_TH - 1, 1)} + 0.5, t * ${f(ARC_T - 1, 1)} + 0.5) / vec2(${f(ARC_TH, 1)}, ${f(ARC_T, 1)});
  return textureLod(arcTex, uv, 0.0).rg;
}

// face, side: the blade's facing and sideways axis on the ground (side may come back twisted by flutter).
// rnd: four per-blade randoms. d3: true distance to the camera. Returns the point at height fraction t, its tangent
// and the push w (0..1) that lights the gust. Distance tiers: flutter and twist fade out from 12 to 30 m and are
// skipped beyond; swirl fades out from 20 to 35 m.
// The last windBlade's reads at its root, so windFarHere can give windFar at the same root without reading them again.
vec2 bladeUA, bladeUB; float bladeLane, bladeMood;
void windBlade(vec2 root, vec2 face, inout vec2 side, float d3, vec4 rnd, float t, float hgt, vec3 base,
               out vec3 p, out vec3 tang, out float w) {
  if (windStyle == 0) {
    w = windAt(root, windMode);
    bendBefore(root, face, side, w, rnd, t, hgt, base, p, tang);
    return;
  }
  vec2 ua, ub; gustUVs(root, ua, ub);
  float moodV = moodAt(root), laneV = laneAt(root);
  bladeUA = ua; bladeUB = ub; bladeLane = laneV; bladeMood = moodV;
  float push = pushFrom(textureLod(gustTex, ua, 0.0), textureLod(gustTex, ub, 0.0), rnd.x, laneV, moodV);
  w = clamp(push * ${f(LIGHT_GAIN, 2)}, 0.0, 1.0);
  // the direction wanders slowly (+-0.3 rad over about 60 m)
  float wander = 0.6 * textureLod(slowTex, root / 240.0 + vec2(uTime * 0.0015, 0.0), 0.0).g - 0.3;
  vec2 wd = vec2(cos(wander) * windDir.x - sin(wander) * windDir.y, sin(wander) * windDir.x + cos(wander) * windDir.y);
  vec2 tilt = wd * windStrength * (0.12 + 0.95 * push);
#if NEAR_EDGE < 36
  float swirlK = windStyle == 3 ? 1.0 - smoothstep(20.0, 35.0, d3) : 0.0;
  if (swirlK > 0.0) tilt += swirlVel(root) * windStrength * 0.22 * (0.4 + push) * swirlK;
#endif
#if NEAR_EDGE < 31
  float near = 1.0 - smoothstep(12.0, 30.0, d3);
  if (near > 0.0) {
    // flutter: a few centimetres at the tip, side to side and a twist, a little faster than the bend
    float ph = rnd.z * 6.2832;
    // in a lull the flutter shrinks with the mood to a faint stir (calm), so the field settles
    float calm = smoothstep(${f(MOOD_LO, 3)}, 0.8, moodV);
    float fl = (sin(uTime * (5.5 + 2.5 * rnd.w) + ph) * 0.6 + sin(uTime * (9.0 + 3.0 * rnd.y) + 1.7 * ph) * 0.4) * near * windStrength * mix(0.06, 1.0, calm);
    tilt += side * fl * (0.015 + 0.07 * push);
    float tw = fl * (0.05 + 0.25 * push);
    side = vec2(cos(tw) * side.x - sin(tw) * side.y, sin(tw) * side.x + cos(tw) * side.y);
  }
#endif
  tilt += face * mix(0.1, 0.45, rnd.y);   // rest posture: each blade droops a little its own way
#if defined(GRASS_TOUCH) && NEAR_EDGE < 10
  // the hand's lean (touch-field.js) adds to the wind's; a laid-over blade shows its lit side as in a gust
  if (d3 < 9.0) { vec3 tch = touchAt(root); tilt += tch.xy; w = max(w, min(tch.z * 0.55, 0.75)); }
#endif
  float tl = length(tilt);
  float theta = min(tl * ${f(BEND_GAIN, 2)}, ${f(BEND_MAX, 2)});
  vec2 bdir = tilt / max(tl, 1e-4);
  vec2 xy = arcAt(theta, t);
  p = base + vec3(bdir.x * xy.x, xy.y, bdir.y * xy.x) * hgt;
  float a = theta * pow(t, 1.5);
  tang = vec3(bdir.x * sin(a), cos(a), bdir.y * sin(a));
}

// The push at a root alone (0..1), for things that sway but have no blade shape (flowers).
float windPushAt(vec2 root) {
  if (windStyle == 0) return windAt(root, windMode);
  vec2 ua, ub; gustUVs(root, ua, ub);
  return clamp(pushFrom(textureLod(gustTex, ua, 0.0), textureLod(gustTex, ub, 0.0), 0.5, laneAt(root), moodAt(root)) * ${f(LIGHT_GAIN, 2)}, 0.0, 1.0);
}

// The wind as the meadow's colour shows it far off: the same field averaged over a coarser level (lod), eased
// toward its mean with distance d, because perspective squeezes gust patches into stripes that read as paint.
float windFar(vec2 p, float d, float lod) {
  if (windStyle == 0) {
    float w = smoothstep(${f(WIND_LO, 3)}, ${f(WIND_HI, 3)}, textureLod(windTex, windUV(p), 4.0).r);
    return mix(w, 0.4, smoothstep(35.0, 180.0, d) * 0.9);
  }
  vec2 ua, ub; gustUVs(p, ua, ub);
  float m = moodAt(p);
  float w = clamp(pushFrom(textureLod(gustTex, ua, lod), textureLod(gustTex, ub, lod), 0.5, laneAt(p), m) * ${f(LIGHT_GAIN, 2)}, 0.0, 1.0);
  return mix(w, clamp(0.45 * 0.9 * m * ${f(LIGHT_GAIN, 2)}, 0.0, 1.0), smoothstep(35.0, 180.0, d) * 0.9);
}

// windFar(root, d, lod) for the root the last windBlade was given (springy styles), from its reads.
float windFarHere(vec2 root, float d, float lod) {
  if (windStyle == 0) return windFar(root, d, lod);
  float m = bladeMood;
  float w = clamp(pushFrom(textureLod(gustTex, bladeUA, lod), textureLod(gustTex, bladeUB, lod), 0.5, bladeLane, m) * ${f(LIGHT_GAIN, 2)}, 0.0, 1.0);
  return mix(w, clamp(0.45 * 0.9 * m * ${f(LIGHT_GAIN, 2)}, 0.0, 1.0), smoothstep(35.0, 180.0, d) * 0.9);
}

// A gust bends blades over and shows their lit side: brighter with the push, a little darker in the lulls. t is the
// height up the blade (0 root, 1 tip). Above strength 1 the light is held, as the bend saturates.
vec3 windLight(vec3 c, float w, float t) {
  float s = clamp(windStrength, 0.0, 1.0);
  c *= mix(1.0, mix(0.82, 1.0, w), s);
  w *= s;
  return c + vec3(0.5, 0.6, 0.28) * w * w * 0.55 * t * t;
}
`;
