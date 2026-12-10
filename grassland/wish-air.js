// The air a wish rides: the page's own gusts, lanes, lulls and swirl (gust.js, as air.js reads them for the petals),
// taken up to the height a wish flies at. Wind grows with height above the ground (a log profile, about x1.5 at 20 m),
// and in a lull the air keeps only a faint drift, so a wish hangs there and is carried again when the gust comes.
import { terrainH } from './field-math.js';
import { GUST_SPEED, gustUVs, sampleChan, lane, mood, swirlVel } from './gust.js';
import { SUMMON, summoned } from './wish-gust.js';

// wind: the same object main.js gives air.js ({ dir, gust(), travel(), speed(), strength(), style() }).
export function makeWishAir(wind) {
  const dir = wind.dir;
  // returns [vx, vy, vz, gust 0..1, mood] in m/s
  return function airAt(x, y, z, t, out = [0, 0, 0, 0, 0]) {
    const pic = wind.gust().out, travel = wind.travel(), s = wind.strength();
    const [[u1, v1], [u2, v2]] = gustUVs(x, z, t, dir, travel);
    const g = sampleChan(pic, u1, v1, 2) * 0.6 + sampleChan(pic, u2, v2, 2) * 0.4;
    const above = Math.max(0, y - terrainH(x, z));
    // the sent gust is in the mood when gust.js carries the hook; otherwise only the wish feels it
    const m = Math.max(wind.style() >= 2 ? mood(x, z, t, dir) : 0.8, SUMMON.inMood && wind.style() >= 2 ? 0 : summoned(x, z, t, dir));
    const profile = 0.75 + 0.2 * Math.log(1 + above / 1.5);
    const U = GUST_SPEED * wind.speed() * s * Math.max(0.12, m / 0.8) * (0.45 + 0.8 * g) * (0.7 + 0.6 * lane(x, z, dir, travel)) * profile;
    const [sx, sz] = swirlVel(x, z, t, dir, travel);
    const [up] = swirlVel(z * 0.7 + 11, x * 0.7 - 5, t * 0.6, dir, travel * 0.8);
    out[0] = dir.x * U + sx * 0.8 * s; out[1] = up * 0.35 * s; out[2] = dir.y * U + sz * 0.8 * s; out[3] = g; out[4] = m;
    return out;
  };
}
