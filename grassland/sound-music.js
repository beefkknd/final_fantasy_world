// The music engine: plays the pieces of sound-pieces.js on a sampler of real recorded notes, with a breathing tempo.
// The instrument: Salamander Grand Piano (piano-samples/download/, one note every three semitones); the nearest note
// is repitched by at most one semitone; touch sets level and brightness (one recorded layer, so a soft note is the
// recording made quieter and darker); key and pedal close the damper.
// Time: a pianist's rubato, not random wobble. Each phrase leans forward into its middle and broadens toward its end;
// a phrase end, a section end and the loop's turn take a breath (a smooth broadening over the last beats before the
// bar line, recovering after it). Each phrase leans by its own amount, each section has a slow arc, and a slow drift
// keeps any two phrases from matching.
// The curve is normalised so the piece keeps its written length, and it wraps, so the loop turns at matching tempo.
// The tempo dial scales the whole breathing curve. The right hand lands a little after the left, by an amount that
// drifts slowly, so the hands are never machine-aligned.
import { PIECES, KIND, FIGURES } from './sound-pieces.js';

export { PIECES };
const PUSH = 0.045;                                      // lean into a phrase's middle (share of tempo), scaled per phrase
const ARC = 0.02;                                        // a slow rise and fall over each section
const DRIFT = [0.012, 0.007];                            // two slow drifts (periods about 3 and 5 bars, wrapped to the loop)
// breath before a bar line: depth (share of tempo), width (sigma, beats), centre (beats before the line)
const DIP = { phrase: [0.045, 1.8, 1.0], section: [0.075, 2.4, 1.2], loop: [0.09, 3.0, 1.5] };
const SECTION_LEAN = { intro: 0.6, outro: 0.7, B: 1.25, "B'": 1.3 };   // how far a section's phrases lean (else 1)
const STEP = 1 / 32;                                     // beats, resolution of the time table
const PEDAL_LIFT = 0.03, PEDAL_PRESS = 0.08;             // s around each bar line
const END_BEATS = 4, END_SLOW = 0.82;                    // the cadence that closes a piece before the next (in-turn order)

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const place = (pc, lo) => lo + ((pc - lo) % 12 + 12) % 12;   // pitch class at or above lo
const pcsOf = ([root, kind]) => KIND[kind].map((x) => (root + x) % 12);
const hash = (str) => [...str].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261);

// ---- a piece compiled: bars, phrases, the breathing tempo and its time table ----
const cache = new Map();
export function compile(id) {
  if (cache.has(id)) return cache.get(id);
  const p = PIECES.find((x) => x.id === id) || PIECES[0], M = p.meter;
  const bars = [], phrases = [];
  p.sections.forEach((s, si) => {
    const P = Math.min(p.phrase, s.chords.length), b0 = bars.length;
    s.chords.forEach((ch, i) => bars.push({ s, si, i, ch, P }));
    for (let i = 0; i < s.chords.length; i += P) {
      const last = i + P >= s.chords.length;
      phrases.push({ a: (b0 + i) * M, e: (b0 + Math.min(i + P, s.chords.length)) * M,
        end: last ? (si === p.sections.length - 1 ? 'loop' : 'section') : 'phrase' });
    }
  });
  const n = bars.length, LB = n * M, rp = rng(hash(p.id));
  for (const ph of phrases) ph.lean = (0.65 + 0.7 * rp()) * (SECTION_LEAN[p.sections[bars[ph.a / M].si].name] ?? 1);
  const secs = []; p.sections.reduce((b0, s) => (secs.push([b0 * M, (b0 + s.chords.length) * M]), b0 + s.chords.length), 0);
  const per = [3, 5].map((bars_) => LB / Math.max(1, Math.round(n / bars_)));   // drift periods that divide the loop
  const raw = (b) => {
    let f = 1 + DRIFT[0] * Math.sin(2 * Math.PI * b / per[0]) + DRIFT[1] * Math.sin(2 * Math.PI * b / per[1] + 1.3);
    for (const [a, e] of secs) if (b > a && b < e) f += ARC * Math.sin(Math.PI * (b - a) / (e - a));
    for (const ph of phrases) {
      if (b > ph.a && b < ph.e) f += PUSH * ph.lean * Math.sin(Math.PI * Math.pow((b - ph.a) / (ph.e - ph.a), 0.8)) ** 2;
      const [d, w, lead] = DIP[ph.end];
      for (const sh of [-LB, 0, LB]) f -= d * Math.exp(-0.5 * ((b - (ph.e + sh - lead)) / w) ** 2);
    }
    return f;
  };
  const N = Math.round(LB / STEP), f = new Float64Array(N + 1);
  let inv = 0;
  for (let i = 0; i <= N; i++) { f[i] = raw(i * STEP); if (i < N) inv += 1 / f[i]; }
  const k = inv / N;                                     // so that the mean of 1/tempo is the written tempo's
  const spb = 60 / p.bpm, W = new Float64Array(N + 1);   // W: written seconds at each table beat
  for (let i = 0; i <= N; i++) f[i] *= k;
  for (let i = 1; i <= N; i++) W[i] = W[i - 1] + 0.5 * STEP * spb * (1 / f[i - 1] + 1 / f[i]);
  const loopSeconds = W[N];
  const interp = (arr, b) => { const x = b / STEP, i = Math.min(N - 1, Math.floor(x)); return arr[i] + (arr[i + 1] - arr[i]) * (x - i); };
  const C = {
    p, id: p.id, name: p.name, M, bars, n, LB, phrases, loopSeconds, gain: p.gain ?? 1,
    written: (b) => { const L = Math.floor(b / LB); return L * loopSeconds + interp(W, b - L * LB); },
    tempoAt: (b) => p.bpm * interp(f, ((b % LB) + LB) % LB),
  };
  cache.set(id, C);
  return C;
}

// One bar's notes in beats from the bar's start: { at, m, vel, key (beats held), hand }
function barNotes(C, L) {
  const { s, i, ch, P } = C.bars[L], M = C.M;
  const [root, , bassPc] = ch, pcs = pcsOf(ch);
  const bass = place(bassPc ?? root, 36);
  const ups = []; for (let m = bass + 7; ups.length < 6; m++) if (pcs.includes(m % 12)) ups.push(m);
  const r = rng(1000 + L * 7919 + hash(C.id) % 9973), vary = () => 0.94 + 0.12 * r();
  const out = FIGURES[s.lh](bass, ups, s).map(([at, m, v, key]) => ({ at, m, vel: s.lhVel * v * vary(), key, hand: 'L' }));
  // the right hand sings: a phrase rises and falls in touch, long notes lean in
  for (const [b, bt, m, beats] of s.mel) if (b === i) {
    const arc = 0.92 + 0.1 * Math.sin(Math.PI * ((i % P) + bt / M + 0.5) / P), lean = beats >= 2 ? 0.03 : 0;
    const v = (s.melVel + lean) * arc * vary();
    out.push({ at: bt, m, vel: v, key: beats * 0.97, hand: 'R' });
    if (s.dyads && beats >= 2) {
      let d = m - 3; while (d > m - 10 && !pcs.includes(d % 12)) d--;
      if (d > m - 10) out.push({ at: bt + 0.02, m: d, vel: v * 0.55, key: beats * 0.97, hand: 'R' });
    }
  }
  return out;
}
// the closing cadence (in-turn order): the tonic rolled up slowly, its third on top
function endNotes(C) {
  const pcs = pcsOf(C.p.tonic), bass = place(C.p.tonic[0], 36), lh = C.p.sections.at(-1).lhVel, mel = C.p.sections.at(-1).melVel;
  const ups = []; for (let m = bass + 7; ups.length < 4; m++) if (pcs.includes(m % 12)) ups.push(m);
  const third = place(pcs[1], 72);
  return [{ at: 0, m: bass, vel: lh * 1.2, key: END_BEATS }, ...ups.map((m, j) => ({ at: 0.3 * (j + 1), m, vel: lh * 0.9, key: END_BEATS })),
    { at: 1.6, m: third, vel: mel * 0.85, key: END_BEATS }];
}

// A cursor through one piece: anchor (audio time at a beat) and the tempo dial, so a dial move re-anchors at the
// next bar not yet scheduled and already scheduled notes keep their times.
function cursor(C, at, bar, factor) { return { C, k: bar, ancT: at, ancB: bar * C.M, f: factor }; }
const timeOf = (c, beat) => c.ancT + (c.C.written(beat) - c.C.written(c.ancB)) / c.f;

// Bar k of a cursor as absolute events { t, m, vel, damp, hand }. The pedal changes at each bar line (up 30 ms
// before, down 80 ms after); a note's damper falls at its key-up if the pedal is up then, else when the pedal lifts.
function barEvents(c, k) {
  const C = c.C, L = ((k % C.n) + C.n) % C.n, M = C.M, r = rng(5000 + L * 104729 + hash(C.id) % 7919);
  const line = (j) => timeOf(c, j * M);
  const out = [];
  for (const n of barNotes(C, L)) {
    const b = k * M + n.at;
    const lag = n.hand === 'R' ? 0.011 + 0.008 * Math.sin(2 * Math.PI * b / 6.7) + (r() - 0.5) * 0.01 : (r() - 0.5) * 0.012;
    const t = Math.max(0, timeOf(c, b) + lag), up = timeOf(c, b + n.key) + lag;
    let damp = up;
    for (let j = k; j < k + 4; j++) {
      const lift = line(j + 1) - PEDAL_LIFT, press = line(j + 1) + PEDAL_PRESS;
      if (up <= lift) { damp = lift; break; }
      if (up < press && t < lift) { damp = up; break; }
    }
    out.push({ t, m: n.m, vel: n.vel, damp: Math.max(up, damp), hand: n.hand });
  }
  return out;
}

// Bars from..to-1 of a piece as events with t from the start of bar `from` (for the tools).
export function events(id, from, to, factor = 1) {
  const c = cursor(compile(id), 0, from, factor), out = [];
  for (let k = from; k < to; k++) out.push(...barEvents(c, k).map((e) => ({ ...e, bar: k })));
  return out;
}
export const barTime = (id, k, factor = 1) => timeOf(cursor(compile(id), 0, 0, factor), k * compile(id).M);
// The tempo curve for the pictures: [{ bar, bpm }] every sixteenth of a beat, plus the phrase ends.
export function tempoCurve(id, factor = 1) {
  const C = compile(id), pts = [];
  for (let b = 0; b <= C.LB + 1e-9; b += 1 / 16) pts.push({ bar: b / C.M, bpm: C.tempoAt(b) * factor, t: C.written(b) / factor });
  return { pts, phrases: C.phrases.map((ph) => ({ bar: ph.e / C.M, end: ph.end })), loopSeconds: C.loopSeconds / factor, bpm: C.p.bpm };
}

// ---- the sampler ----
const NAMES = { 9: 'A', 0: 'C', 3: 'Ds', 6: 'Fs' };
const SAMPLE_MIDI = []; for (let m = 21; m <= 108; m += 3) SAMPLE_MIDI.push(m);
const sampleName = (m) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
export const PIANO_DIR = new URL('./piano-samples/download/', import.meta.url).href;
const KEEP_S = 7;          // seconds of each recording kept (no note here rings longer before its damper falls)
export const nearest = (m) => SAMPLE_MIDI.reduce((a, b) => (Math.abs(b - m) < Math.abs(a - m) ? b : a));
// the recordings the pieces reach (all four, so a change of piece needs no fetch)
export function noteRange() {
  let lo = 127, hi = 0;
  for (const p of PIECES) for (const e of events(p.id, 0, compile(p.id).n)) { lo = Math.min(lo, e.m); hi = Math.max(hi, e.m); }
  return { lo, hi };
}
function neededSamples() {
  const { lo, hi } = noteRange();
  return [...new Set(SAMPLE_MIDI.filter((m) => m >= lo - 2 && m <= hi + 2).concat([nearest(lo), nearest(hi)]))].sort((a, b) => a - b);
}

// Fetches and decodes the notes into ctx (on the first press of the speaker, or for an offline render). Each recording
// starts where its sound starts (an mp3 begins with a little silence) and is cut to KEEP_S with a short fade.
const fetched = new Map();
export async function loadPiano(ctx) {
  const list = neededSamples();
  const bufs = await Promise.all(list.map(async (m) => {
    const url = `${PIANO_DIR}${sampleName(m)}.mp3`;
    if (!fetched.has(url)) fetched.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.arrayBuffer(); }));
    const raw = await ctx.decodeAudioData((await fetched.get(url)).slice(0));
    return [m, trim(ctx, raw)];
  }));
  return { notes: new Map(bufs), list };
}
function trim(ctx, raw) {
  const sr = raw.sampleRate, a = raw.getChannelData(0), b = raw.getChannelData(raw.numberOfChannels - 1);
  let on = 0; while (on < a.length && Math.abs(a[on]) < 0.002 && Math.abs(b[on]) < 0.002) on++;
  const from = Math.max(0, on - Math.round(0.002 * sr)), n = Math.min(raw.length - from, Math.round(KEEP_S * sr)), fade = Math.round(0.5 * sr);
  const buf = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const src = raw.getChannelData(Math.min(c, raw.numberOfChannels - 1)), dst = buf.getChannelData(c);
    dst.set(src.subarray(from, from + n));
    for (let i = Math.max(0, n - fade); i < n; i++) dst[i] *= (n - i) / fade;
  }
  return buf;
}

// One note: the nearest recording repitched; touch sets level (the recording is about mezzo-forte, touch 0.6) and
// brightness (a softer touch is a darker tone, a low-pass that closes with it). Returns the source.
export function playNote(ctx, piano, out, t, m, vel, damp) {
  const sm = nearest(m), buf = piano.notes.get(sm);
  if (!buf) return null;
  const src = ctx.createBufferSource(), tone = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = buf; src.playbackRate.value = Math.pow(2, (m - sm) / 12);
  const f0 = 440 * Math.pow(2, (m - 69) / 12);
  tone.type = 'lowpass'; tone.Q.value = 0.5;
  tone.frequency.value = Math.min(20000, Math.max(f0 * 3, 20000 * Math.pow(2, (Math.min(vel, 0.6) - 0.6) * 10)));
  const level = Math.pow(Math.max(vel, 0.02) / 0.6, 1.8);
  g.gain.setValueAtTime(level, t);
  g.gain.setTargetAtTime(0, damp, 0.1 + 0.15 * Math.max(0, (60 - m) / 36));   // low strings take a moment longer to stop
  src.connect(tone).connect(g).connect(out);
  src.start(t); src.stop(Math.min(t + buf.duration / src.playbackRate.value, damp + 1.2));
  return src;
}

// A modest room: decaying noise, darker as it fades, 18 ms before it starts.
export function makeRoom(ctx, seconds = 2.6, rt60 = 1.9) {
  const sr = ctx.sampleRate, pre = Math.round(0.018 * sr), n = Math.round(seconds * sr);
  const ir = ctx.createBuffer(2, n, sr), r = rng(911);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sr, fc = 7000 * Math.exp(-t * 1.5) + 1200;
      const a = 1 - Math.exp(-2 * Math.PI * fc / sr);
      lp += ((r() * 2 - 1) - lp) * a;
      d[i] = lp * Math.exp(-t * 6.9 / rt60);
    }
  }
  const conv = ctx.createConvolver();
  conv.buffer = ir;
  return conv;
}

export const CROSS_TAU = 0.5, CROSS_GAP = 0.9;   // s: a changed piece's old notes fade with this; the new one starts after this

// out: the music level node; piano: from loadPiano(ctx).
// opts: piece (id), order ('one' loops it, 'all' plays the pieces in turn), tempo (dial factor), startAt, firstBar;
// log (optional array): every note scheduled, { t, m, piece }, and cancelled ones marked (for the tools).
export function createMusic(ctx, out, piano, { piece = PIECES[0].id, order = 'one', tempo = 1, startAt = ctx.currentTime + 0.4, firstBar = 0, log = null } = {}) {
  const dry = ctx.createGain(), wet = ctx.createGain(), room = makeRoom(ctx), mix = ctx.createGain();
  dry.gain.value = 0.85; wet.gain.value = 0.32;
  mix.connect(dry).connect(out); mix.connect(room).connect(wet).connect(out);
  let factor = tempo, mode = order, cur = null, live = [];
  const begin = (id, at, bar = 0) => {
    const C = compile(id), g = ctx.createGain();
    g.gain.value = C.gain; g.connect(mix);
    cur = { ...cursor(C, at, bar, factor), g, k0: bar };
  };
  const sound = (c, evs) => {
    for (const e of evs) { const src = playNote(ctx, piano, c.g, e.t, e.m, e.vel, e.damp); if (src) { const x = { src, t: e.t, end: e.damp + 1.3, note: log && { t: e.t, m: e.m, piece: c.C.id } }; live.push(x); if (log) log.push(x.note); } }
  };
  const nextId = (id) => PIECES[(PIECES.findIndex((p) => p.id === id) + 1) % PIECES.length].id;
  begin(piece, startAt, firstBar);
  return {
    scheduleUntil(time) {
      live = live.filter((x) => x.end > ctx.currentTime);
      for (let guard = 0; guard < 64 && timeOf(cur, cur.k * cur.C.M) < time; guard++) {
        if (mode === 'all' && cur.k > cur.k0 && cur.k % cur.C.n === 0) {
          // the piece closes on its tonic, a little slower, and the next begins after it
          const t0 = timeOf(cur, cur.k * cur.C.M), beat = 60 / cur.C.tempoAt(0) / END_SLOW / factor;
          sound(cur, endNotes(cur.C).map((e) => ({ t: t0 + e.at * beat, m: e.m, vel: e.vel, damp: t0 + e.key * beat })));
          begin(nextId(cur.C.id), t0 + END_BEATS * beat + 0.4);
          continue;
        }
        sound(cur, barEvents(cur, cur.k)); cur.k++;
      }
    },
    // after the music was off for a while: carry on with the next bar, at `time`
    skipTo(time) { if (timeOf(cur, cur.k * cur.C.M) < time) { cur.ancT = time; cur.ancB = cur.k * cur.C.M; } },
    setTempo(f) { cur.ancT = timeOf(cur, cur.k * cur.C.M); cur.ancB = cur.k * cur.C.M; cur.f = factor = f; },
    // a different piece: notes not yet sounding are cancelled, the ringing ones fade, the new piece starts from its top
    setPiece(id, now = ctx.currentTime, newOrder = mode) {
      mode = newOrder;
      if (id === cur.C.id) return false;
      for (const x of live) if (x.t > now + 0.01) { x.src.stop(now); if (x.note) x.note.cancelled = true; }
      cur.g.gain.setTargetAtTime(0, now, CROSS_TAU);
      begin(id, now + CROSS_GAP);
      return true;
    },
    setOrder(o) { mode = o; },
    get piece() { return cur.C.id; },
    stop() { try { mix.disconnect(); } catch { /* already gone */ } },
  };
}
