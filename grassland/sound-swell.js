// The wind's swell: now and then the far wind rises over the music for a few seconds and sinks back, the way a strong
// gust takes over a field and passes. It rides the page's own strongest gusty spells (the same air the grass and trees
// show), so a big swell arrives with a big gust on screen; if the air stays calm for long, one comes anyway.
// Read by the wind (sound-wind.worklet.js, parameter swell, in dB); the same machine runs live and offline.
// Measured on the page's air (tools/sound-air.mjs, 5 min from t=176): the smoothed push passes 0.48 every 45-110 s.

export const SWELL = {
  tau: 0.5,              // s, the air is smoothed this much before it is judged (more and the swell lags the gust)
  trigger: 0.47,         // smoothed push that starts a swell
  release: 0.43,         // the swell holds its top while the air stays above this
  rise: 3, fall: 8,      // s, eased in and out (cosine)
  holdMin: 2.5, holdMax: 7,
  gapMin: 45,            // s from one swell's end before the next can start
  gapMax: 110,           // s: a swell comes anyway after this long without one
  first: 20,             // s after the sound starts before the first can come
  db: 19, dbMore: 3,     // height: db, plus up to dbMore for a stronger spell (the wind rests ~16 dB under the piano)
  span: 0.12,            // push above the trigger that earns the full dbMore
};
const ease = (x) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));
export const airOf = (c) => 0.5 * ((c.nearL + c.nearR) / 2 + c.far);

export function createSwell(S = SWELL) {
  let air = null, phase = 'rest', u = 0, since = S.gapMin - S.first, height = 0, peakAir = 0, from = 0;
  return {
    // c: the listener's controls now; dt: seconds since the last call. Returns the swell in dB and its phase.
    next(c, dt) {
      const a = airOf(c);
      air = air === null ? a : air + (a - air) * (1 - Math.exp(-dt / S.tau));
      u += dt;
      if (phase === 'rest') {
        since += dt;
        const gust = air > S.trigger, late = since > S.gapMax;
        if (since > S.gapMin && (gust || late)) {
          phase = 'rise'; u = 0; peakAir = air;
          height = S.db + S.dbMore * Math.min(1, Math.max(0, (air - S.trigger) / S.span));
        }
      } else if (phase === 'rise') {
        peakAir = Math.max(peakAir, air);
        height = Math.max(height, S.db + S.dbMore * Math.min(1, Math.max(0, (peakAir - S.trigger) / S.span)));
        if (u >= S.rise) { phase = 'hold'; u = 0; }
      } else if (phase === 'hold') {
        if (u >= S.holdMax || (u >= S.holdMin && air < S.release)) { phase = 'fall'; u = 0; from = height; }
      } else if (u >= S.fall) { phase = 'rest'; u = 0; since = 0; }
      const db = phase === 'rise' ? height * ease(u / S.rise) : phase === 'hold' ? height : phase === 'fall' ? from * (1 - ease(u / S.fall)) : 0;
      return { db, phase };
    },
  };
}

// A recorded track ([{ t, c }] at a steady rate) with the swell added to each control (c.swell, dB).
export function withSwell(track, S = SWELL) {
  const m = createSwell(S);
  return track.map((q, i) => ({ t: q.t, c: { ...q.c, swell: m.next(q.c, i ? q.t - track[i - 1].t : 0).db } }));
}
