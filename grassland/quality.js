// Detail that follows the device. One number, level (0 = full, as built and tuned; 1 = the floor), sets every knob
// that trades picture for speed, in the order that costs the least picture per millisecond saved. The level eases,
// so blades thin and widen over a second or two instead of jumping. In Auto it is chosen by watching the frames:
// a few frames timed to the GPU at the start, then the frame intervals while it runs.

// The ladder. Each knob is read off at a level by straight lines between these stops.
//   minPx: the narrowest a far blade is drawn, in CSS pixels (wider far blades, fewer of them, same cover)
//   dens:  share of the near blades kept (each kept one wider, so the cover thins only a little)
//   reach: metres the blades reach (the far ground carries on past it)
//   dpr:   most device pixels per CSS pixel
//   shade: the trees' shade picture is redrawn every this many frames
//   near13: metres the full 13-vertex blade reaches (a 7-vertex blade from there to 10 m)
//   petals: share of the petals in the air (they are moved on the CPU)
const STOPS = [0, 0.2, 0.4, 0.6, 0.8, 1];
const LADDER = {
  minPx: [1, 1.5, 2, 3, 4, 5],
  dens: [1, 1, 0.85, 0.65, 0.5, 0.38],
  reach: [150, 150, 150, 130, 115, 100],
  dpr: [2, 2, 2, 1.5, 1.25, 1],
  shade: [2, 2, 3, 3, 4, 4],
  near13: [10, 10, 10, 5, 5, 5],
  petals: [1, 1, 1, 0.75, 0.5, 0.4],
};
// Frame cost at a level as a share of full, measured on the home view (tools/perf.mjs); used to pick a level from
// a few timed frames. Views differ a little; the watcher corrects what this gets wrong.
const COST = [1, 0.83, 0.69, 0.46, 0.36, 0.31];
// The share of a kept blade's extra width that holds the cover: width x (1/dens)^WIDEN.
const WIDEN = 0.75;
// Plain names for the panel's pop-up, and the level each one fixes.
export const DETAIL_NAMES = [['auto', 'Auto'], ['0', 'Full'], ['0.25', 'High'], ['0.5', 'Medium'], ['0.75', 'Low'], ['1', 'Lowest']];

function at(table, u) {
  if (u <= 0) return table[0];
  if (u >= 1) return table[table.length - 1];
  const i = Math.min(STOPS.length - 2, Math.floor(u / 0.2)), f = (u - STOPS[i]) / 0.2;
  return table[i] + (table[i + 1] - table[i]) * f;
}
export const costAt = (u) => at(COST, u);

// The knobs at level u (the eased level for the smooth knobs; the steady level for the stepped ones).
export function knobsAt(u, steady = u) {
  const dens = at(LADDER.dens, u);
  return {
    minPx: at(LADDER.minPx, u), densK: dens, widthK: Math.pow(1 / dens, WIDEN), reach: at(LADDER.reach, u),
    // stepped knobs: the pixel ratio in quarter steps, the shade every whole frames
    dpr: Math.round(at(LADDER.dpr, steady) * 4) / 4, shadeEvery: Math.round(at(LADDER.shade, steady)),
    near13: at(LADDER.near13, steady) < 7.5 ? 5 : 10, petals: at(LADDER.petals, u),
  };
}

// The watcher. mode 'auto' or a fixed level. A timed frame (frame + a one-pixel read) gives its CPU and GPU time
// together, in ms. It aims to leave the card room: settled, a timed frame takes about AIM of a 60-a-second frame,
// not all of it, so a slower or shared card is not run flat out. Past the lowest detail it draws 30 frames a second.
const FRAME = 1000 / 60;   // the frame aimed for, ms: never more than 60 a second, even on a faster display
const AIM = 0.6;           // share of FRAME a timed frame should take when the level is chosen
const BUSY = 0.85;         // a quickest timed frame over this share of FRAME lowers the level, frames on time or not
const PLAIN = 1.5;         // ... over this many FRAMEs goes straight to the level that fits (a plainly slow card)
const BACK_TO_60 = 0.7;     // at 30 a second, a quickest timed frame under this share of FRAME goes back to 60
const CHECK_MS = 3000;     // how often three frames are timed while the frames are on time
// cap: the most detail Auto may show, as a level (0 lets it reach full): the visitor's dial (detail-dial.js).
export function createQuality({ mode = 'auto', cap = 0 }) {
  const fixed = mode !== 'auto';
  const start = fixed ? +mode : cap;
  const s = {
    mode, cap, level: start, target: start, steady: start,
    period: FRAME, status: fixed ? 'fixed' : 'starting', why: '', frames: 0, rateDiv: 1,
    dts: [], probeMs: 0, lastMove: -1e9, upBlockedUntil: 0, upPenalty: 6, lastUp: -1e9, startProbes: [], log: [],
    holdUntil: performance.now() + 2500, slowChecks: 0, lastCheck: 0, lastProbe: 0, lastGood: 0,
  };
  const START_END = 9;         // frames 4..9 are timed at the start (fewer when they are plainly slow)
  const EASE = 0.25;           // levels a second: the floor from full in four seconds
  const now = () => performance.now();
  const pct = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
  // the interval frames should arrive at: 60 a second, or 30 at half rate (or the display's own, if slower)
  const budget = () => Math.max(s.period, FRAME * s.rateDiv);

  function setMode(m) {
    s.mode = m;
    if (m !== 'auto') { s.target = s.level = s.steady = +m; s.status = 'fixed'; setRate(1, ''); }
    else { s.status = 'watching'; s.upBlockedUntil = now() + 2000; s.holdUntil = now() + 1000; if (s.target < s.cap) s.target = s.cap; }
  }
  // The visitor moved the dial. Lower: down at once. Higher: up to it now, and the watcher brings it back if the
  // card cannot hold it.
  function setCap(c) {
    s.cap = Math.min(1, Math.max(0, c));
    if (s.mode !== 'auto') return;
    s.upPenalty = 6;
    move(s.cap, s.cap < s.target ? 'the dial asked for more detail' : 'the dial asked for less detail');
  }
  // no decisions for a while (something heavy and passing, such as the trees being built)
  const hold = (ms) => { s.holdUntil = Math.max(s.holdUntil, now() + ms); };
  // the level that a timed frame (ms at level u0) says fits in aim
  function fitLevel(ms, u0, aim) {
    const c0 = costAt(u0);
    for (let u = 0; u <= 1.0001; u += 0.05) if ((ms * costAt(u)) / c0 <= aim) return Math.min(1, +u.toFixed(2));
    return 1;
  }
  function note(to, why) { s.why = why; s.log.push({ t: Math.round(now()), to: +to.toFixed(2), rate: 60 / s.rateDiv, why, probe: +s.probeMs.toFixed(1) }); }
  function move(to, why) {
    to = Math.min(1, Math.max(s.cap, to));
    if (Math.abs(to - s.target) < 0.01) return;
    const t = now();
    if (to < s.target) { s.lastUp = t; s.lastGood = s.target; }
    else if (t - s.lastUp < 6000) s.upPenalty = Math.min(60, s.upPenalty * 2);   // going up did not hold: wait longer
    if (to > s.target) s.upBlockedUntil = t + s.upPenalty * 1000;
    s.target = to; s.lastMove = t;
    note(to, why);
  }
  // 1: every frame up to 60 a second; 2: 30 a second (a steady 30 reads better than a juddering 40)
  function setRate(div, why) {
    if (div === s.rateDiv) return;
    s.rateDiv = div; s.dts = []; s.period = FRAME; s.lastMove = now();
    if (why) note(s.target, why);
  }
  // display frames per drawn frame, given the display's own interval (ms): 2 on a 120 Hz display, 4 there at half rate.
  // A heavy page sees no short intervals, so the display is taken as at least 60 Hz.
  const drawEvery = (displayMs) => Math.max(1, Math.round((FRAME * s.rateDiv) / Math.min(Math.max(displayMs, 1), FRAME)));

  // Called once per drawn frame with the time since the last one (ms). Returns true when this frame should be timed.
  let probing = 0, probeKind = '', probes = [];
  function tick(dtMs) {
    s.frames++;
    if (s.mode !== 'auto') { s.level = s.target; s.steady = s.target; return false; }
    // ease the level; the stepped knobs follow once it has rested at its target
    const step = (EASE * Math.min(dtMs, 100)) / 1000;
    s.level += Math.max(-step, Math.min(step, s.target - s.level));
    if (Math.abs(s.level - s.target) < 1e-3 && Math.abs(s.steady - s.target) > 1e-3) s.steady = s.target;
    if (s.frames <= 3) return false;                          // shaders compile and pictures upload
    const t = now();
    s.dts.push([t, dtMs]);
    while (s.dts.length > 8 && t - s.dts[0][0] > 3000) s.dts.shift();
    // the frame interval as drawn: the quickest tenth of the frames seen lately
    if (s.dts.length >= 20) s.period = Math.max(6.5, pct(s.dts.map((d) => d[1]), 0.1));
    if (s.status === 'starting') return true;                 // the first frames are timed to the GPU
    if (probing > 0) return true;
    if (t < s.holdUntil || t - s.lastMove < 1500 || Math.abs(s.level - s.target) > 0.01) { s.slowChecks = 0; return false; }
    if (t - s.lastCheck < 250) return false;
    s.lastCheck = t;
    // the frames of the last second: their middle interval
    const win = s.dts.filter((d) => t - d[0] <= 1000).map((d) => d[1]);
    if (win.length < (s.rateDiv > 1 ? 4 : 6)) return false;
    const med = pct(win, 0.5), p75 = pct(win, 0.75);
    // late (half the frames, or a quarter missing their turn) for three checks running (about three quarters of a
    // second): time three frames and lower
    s.slowChecks = med > 1.2 * budget() || p75 > 1.4 * budget() ? s.slowChecks + 1 : 0;
    if (s.slowChecks >= 3) { s.slowChecks = 0; s.status = 'slow'; return startProbe('slow', p75); }
    s.status = s.target > s.cap || s.rateDiv > 1 ? 'lowered' : 'full';
    // frames on time: now and then time three to see how busy the card is (lower if too busy, higher if room)
    if (t - s.lastProbe > CHECK_MS) return startProbe('check', med);
    return false;
  }
  let lateMs = 0, busyFirst = 0;
  function startProbe(kind, ms) { probing = 3; probeKind = kind; probes = []; lateMs = ms; s.lastProbe = now(); return true; }
  // the opening: the quickest of the first timed frames (they still upload and compile, and other work on the
  // machine holds some up). Only a plainly slow start is lowered at once (a busy machine fooled a stricter test).
  function opening(ms) {
    s.startProbes.push(ms);
    const sp = s.startProbes, plain = sp.length >= 3 && sp.slice(-3).every((x) => x > 2 * FRAME);
    // two frames in a row inside the aim: full detail fits, no need to wait for more
    if (sp.length >= 2 && sp.slice(-2).every((x) => x <= AIM * FRAME)) { s.status = 'full'; return; }
    if (s.frames < START_END && !plain) return;
    const c = Math.min(...sp.slice(-6));
    if (c > PLAIN * FRAME) {
      move(fitLevel(c, s.level, AIM * FRAME), `opening frames took ${c.toFixed(0)} ms`);
      s.level = s.target; s.steady = s.target;
      if ((c * costAt(1)) / costAt(0) > FRAME) setRate(2, 'too slow for 60 a second even at the lowest detail');
    }
    s.status = s.target > 0 || s.rateDiv > 1 ? 'lowered' : 'full';
  }
  // the timed frame's result (ms)
  function probed(ms) {
    s.probeMs = ms;
    if (s.status === 'starting') return opening(ms);
    if (probing <= 0) return;
    probes.push(ms);
    if (--probing > 0) return;
    // the quickest of the three: a frame held up by something else on the machine says little about this page
    const c = Math.min(...probes);
    s.probeMs = c;
    const fit = fitLevel(c, s.level, AIM * FRAME);
    if (probeKind === 'slow') {
      // late soon after a step up: back to the level that held
      if (now() - s.lastUp < 6000 && s.lastGood > s.target) { move(s.lastGood, `more detail did not hold (frames ${lateMs.toFixed(0)} ms apart)`); return; }
      if (s.target >= 0.99) { setRate(2, `frames late at the lowest detail (${lateMs.toFixed(0)} ms apart)`); return; }
      // a plainly slow card goes straight to the level that fits; otherwise at least a step and at most a third
      const to = c > PLAIN * FRAME ? Math.max(fit, s.target + 0.1) : Math.min(s.target + 0.35, Math.max(fit, s.target + 0.1));
      move(to, `frames late (${lateMs.toFixed(0)} ms apart)`);
      return;
    }
    // frames on time: is the card busier than the aim leaves it? Asked twice, a second apart, before acting: with
    // frames on time there is no hurry, and one held-up set of three said 16 ms where the card needed 7
    if (c > BUSY * FRAME) {
      if (!busyFirst) { busyFirst = c; s.lastProbe = now() - CHECK_MS + 1000; return; }
      const cb = Math.min(c, busyFirst);
      busyFirst = 0;
      if (cb <= BUSY * FRAME) return;
      const fitB = fitLevel(cb, s.level, AIM * FRAME);
      if (s.target < 0.99) move(Math.max(fitB, s.target + 0.05), `the card is busy (${cb.toFixed(0)} ms of each ${FRAME.toFixed(0)} ms frame)`);
      else if (cb > FRAME) setRate(2, `the card is busy at the lowest detail (${cb.toFixed(0)} ms a frame)`);
      return;
    }
    busyFirst = 0;
    // at half rate with room at the lowest detail: back to 60 a second (below BACK_TO_60, well under the frame that
    // sent it to 30, so it does not flap)
    if (s.rateDiv > 1) { if (c <= BACK_TO_60 * FRAME) setRate(1, `room for 60 a second (${c.toFixed(0)} ms a frame)`); return; }
    // room to spare: up by what the timed frames say fits, at most a quarter at a time
    if (s.target > s.cap && now() > s.upBlockedUntil && fit < s.target - 0.04) move(Math.max(fit, s.target - 0.25), `room to spare (${c.toFixed(0)} ms a frame)`);
  }
  // a short plain line for the panel, and why the level is where it is (its tooltip)
  function describe() {
    const pctFull = `${Math.round((1 - s.level) * 100)}%`;
    const rate = s.rateDiv > 1 ? ', 30 a second' : '';
    if (s.mode !== 'auto') return s.level === 0 ? 'full, fixed' : `${pctFull}, fixed`;
    if (s.status === 'starting') return 'checking';
    if (s.target === 0 && s.level < 0.005 && !rate) return 'full';
    const dir = s.level > s.target + 0.005 ? ', rising' : s.level < s.target - 0.005 ? ', lowering' : '';
    return `${pctFull} of full${dir}${rate}`;
  }
  const why = () => (s.mode !== 'auto' ? 'Set by hand. Auto lets the page choose.' : s.why ? `Auto: ${s.why}.` : s.cap > 0 ? 'Auto: frames are on time at the detail the dial allows.' : 'Auto: frames are on time at full detail.');
  return { state: s, tick, probed, setMode, setCap, hold, describe, why, drawEvery, knobs: () => knobsAt(s.level, s.steady) };
}
