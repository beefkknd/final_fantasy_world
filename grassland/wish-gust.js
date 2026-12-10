// A gust sent on purpose: one front that starts on a line across the wind, a little upwind of the word, and travels
// downwind at `speed`, weakening with distance. At a point it rises over about a second once the front has reached
// it, holds three seconds, then dies away. It lifts the page's mood of the air to at least its own level (gust.js
// mood, wind.js moodAt: the larger of the two), so the grass bows and the trees answer as it passes, and a spell
// already blowing is not doubled; without that hook (SUMMON.inMood false) only the wish feels it.
import * as THREE from 'three';

// value: (t0 page seconds, along0 metres along the wind, speed m/s, amp: the mood it brings; 0 = none)
export const SUMMON = { value: new THREE.Vector4(-1e4, 0, 4, 0), inMood: false };
export const SUMMON_RISE = 1.2, SUMMON_HOLD = 3, SUMMON_FADE = 3.5, SUMMON_REACH = 160;

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// seconds since the front reached the along-wind coordinate `along` (negative: not yet)
export const summonSince = (along, t) => { const [t0, a0, sp] = SUMMON.value.toArray(); return t - t0 - (along - a0) / sp; };

export function summoned(x, z, t, dir) {
  const [, a0, , amp] = SUMMON.value.toArray();
  if (amp <= 0) return 0;
  const along = x * dir.x + z * dir.y, s = summonSince(along, t);
  if (s <= 0) return 0;
  return amp * smooth(0, SUMMON_RISE, s) * Math.exp(-Math.max(0, s - SUMMON_HOLD) / SUMMON_FADE)
    * smooth(a0 - 15, a0, along) * Math.exp(-Math.max(0, along - a0) / SUMMON_REACH);
}

// GLSL twin; needs `uniform vec4 summon` (main.js shared.summon = SUMMON) and windDir, uTime
export const SUMMON_GLSL = /* glsl */ `
uniform vec4 summon;
float summonedAt(vec2 p) {
  if (summon.w <= 0.0) return 0.0;
  float along = dot(p, windDir);
  float s = uTime - summon.x - (along - summon.y) / summon.z;
  if (s <= 0.0) return 0.0;
  return summon.w * smoothstep(0.0, ${SUMMON_RISE.toFixed(2)}, s) * exp(-max(0.0, s - ${SUMMON_HOLD.toFixed(2)}) / ${SUMMON_FADE.toFixed(2)})
    * smoothstep(summon.y - 15.0, summon.y, along) * exp(-max(0.0, along - summon.y) / ${SUMMON_REACH.toFixed(1)});
}`;
