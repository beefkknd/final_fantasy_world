// The wind heard far off, made per sample (AudioWorklet): an even, soft wash of noise that swells a little and slowly
// with the page's gusty spells. No ticks, no close rustle (the owner heard those as too near and too loud).
//   wash: mostly white noise with some pink for body, high-passed at 110 Hz and low-passed twice (a soft top that
//         opens slightly in a gust); left and right are mostly independent noise, so it sits wide and far.
//   level: follows the air around the listener (near and far rings together) over seconds, within a few dB.
//   swell: now and then the whole wash rises many dB over the music and sinks back (sound-swell.js decides when and
//         how high); in a swell it grows fuller and opens a little, still with a soft top.
//   hand: when the hand is in the grass, a soft swish of band-passed noise where the hand is (no ticks either).
// Seeded noise, so a render made offline is the same sound the page plays.

const TAU_IN = 0.02;        // s, per-sample smoothing of every control (no steps, no clicks)
const TAU_SWELL = 1.6;      // s, the wash's level and colour follow the air this slowly
const SWING_DB = 2.0;       // the air moves the wash by at most +/- this
const AIR_MID = 0.25, AIR_SPAN = 0.22;   // push at the listener where the wash sits at its middle, and how far it reaches
const DRIFT_DB = 0.6;       // its own slow drift, so a steady wind is not a fixed hiss
const HAND_GAIN = 1.2;      // the hand's swish: a slow stroke ~4 dB under the wash, a quick sweep about level with it

function svf() { return { ic1: 0, ic2: 0, a1: 0, a2: 0, a3: 0, k: 1, lo: 0, bp: 0, hp: 0 }; }
// Simper's trapezoidal state-variable filter: stays stable and quiet while its frequency moves.
function tune(f, fc, q, fs) {
  const g = Math.tan(Math.PI * Math.min(fc, fs * 0.45) / fs);
  f.k = 1 / q; f.a1 = 1 / (1 + g * (g + f.k)); f.a2 = g * f.a1; f.a3 = g * f.a2;
}
function run(f, v0) {
  const v3 = v0 - f.ic2, v1 = f.a1 * f.ic1 + f.a2 * v3, v2 = f.ic2 + f.a2 * f.ic1 + f.a3 * v3;
  f.ic1 = 2 * v1 - f.ic1; f.ic2 = 2 * v2 - f.ic2;
  f.lo = v2; f.bp = v1; f.hp = v0 - f.k * v1 - v2;
  return f;
}

class Rng {
  constructor(seed) { this.s = seed >>> 0 || 1; }
  next() { let x = this.s; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.s = x >>> 0; return this.s / 2147483648 - 1; }
}

class Side {
  constructor(seed) {
    this.r = new Rng(seed); this.rh = new Rng(seed ^ 0x5bd1e995);   // the hand's own noise: the wash is the same with or without it
    this.hp = svf(); this.lp1 = svf(); this.lp2 = svf(); this.swish = svf(); this.swishLp = svf();
    this.pink = [0, 0, 0]; this.drift = 0; this.drift2 = 0;
  }
}

const KEYS = ['nearL', 'nearR', 'far', 'farPan', 'hand', 'handPan', 'prox', 'swell'];
const SWELL_FULL = 18;     // dB of swell at which its colour change is complete

class MeadowWind extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const p = (name, def, min, max) => ({ name, defaultValue: def, minValue: min, maxValue: max, automationRate: 'k-rate' });
    return [p('nearL', 0, 0, 4), p('nearR', 0, 0, 4), p('far', 0, 0, 4), p('farPan', 0, -1, 1),
      p('hand', 0, 0, 4), p('handPan', 0, -1, 1), p('prox', 1, 0, 1), p('swell', 0, 0, 30)];
  }
  constructor(opts) {
    super();
    const seed = (opts.processorOptions && opts.processorOptions.seed) || 7;
    this.sides = [new Side(seed * 2654435761), new Side(seed * 40503 + 977)];
    this.common = new Rng(seed * 69069 + 1);
    this.cv = new Float64Array([0, 0, 0, 0, 0, 0, 1, 0]); this.want = new Float64Array(8);
    this.kIn = 1 - Math.exp(-1 / (TAU_IN * sampleRate));
    this.kSwell = 1 - Math.exp(-1 / (TAU_SWELL * sampleRate));
    this.kDrift = 1 - Math.exp(-2 * Math.PI * 0.08 / sampleRate);       // ~0.08 Hz
    this.driftNorm = Math.sqrt((2 - this.kDrift) / this.kDrift) * Math.sqrt(3);
    this.kSwish = 1 - Math.exp(-1 / (0.12 * sampleRate));
    this.air = -1; this.swishEnv = 0;
    for (const s of this.sides) { tune(s.hp, 110, 0.6, sampleRate); tune(s.swish, 1700, 0.8, sampleRate); tune(s.swishLp, 3200, 0.6, sampleRate); }
  }
  process(_in, outputs, params) {
    const out = outputs[0], n = out[0].length, fs = sampleRate, cv = this.cv, want = this.want;
    for (let k = 0; k < KEYS.length; k++) want[k] = params[KEYS[k]][0];
    if (this.air < 0) this.air = 0.5 * (0.5 * (want[0] + want[1]) + want[2]);   // first block: start where the air is
    // the soft top opens a little in a gust (block rate; the air moves over seconds)
    const open = Math.max(0, Math.min(1, 0.5 + 0.5 * Math.tanh((this.air - AIR_MID) / AIR_SPAN)));
    // in a swell: fuller low end, a little more open, never a hiss (the second low-pass stays under 6.5 kHz)
    const sw = Math.min(1, this.cv[7] / SWELL_FULL);
    for (const s of this.sides) { tune(s.lp1, 1900 + 700 * open + 500 * sw, 0.55, fs); tune(s.lp2, 5200 + 1200 * open - 400 * sw, 0.5, fs); tune(s.hp, 110 - 40 * sw, 0.6, fs); }
    const kIn = this.kIn, kSwell = this.kSwell;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < KEYS.length; k++) cv[k] += (want[k] - cv[k]) * kIn;
      this.air += (0.5 * (0.5 * (cv[0] + cv[1]) + cv[2]) - this.air) * kSwell;
      const swellDb = SWING_DB * Math.tanh((this.air - AIR_MID) / AIR_SPAN);
      const lean = 0.12 * cv[3];                                              // a little toward the gusty side
      this.swishEnv += (Math.sqrt(Math.min(cv[4], 1.5)) - this.swishEnv) * this.kSwish;
      const hL = Math.sqrt(0.5 * (1 - 0.7 * cv[5])), hR = Math.sqrt(0.5 * (1 + 0.7 * cv[5]));
      const c = this.common.next();
      for (let ch = 0; ch < 2; ch++) {
        const s = this.sides[ch];
        const w = 0.8 * s.r.next() + 0.35 * c;                              // mostly its own noise: wide, far
        const pk = s.pink;
        pk[0] = 0.99765 * pk[0] + w * 0.099046; pk[1] = 0.963 * pk[1] + w * 0.2965164; pk[2] = 0.57 * pk[2] + w * 1.0526913;
        const pink = (pk[0] + pk[1] + pk[2] + w * 0.1848) * 0.22;
        s.drift += (s.r.next() - s.drift) * this.kDrift;
        s.drift2 += (s.drift - s.drift2) * this.kDrift;
        const gain = Math.pow(10, (swellDb + cv[7] + DRIFT_DB * s.drift2 * this.driftNorm * 0.7) / 20) * (ch === 0 ? 1 - lean : 1 + lean);
        const body = Math.min(1, cv[7] / SWELL_FULL), wash = run(s.lp2, run(s.lp1, run(s.hp, (0.75 - 0.15 * body) * w + (0.6 + 0.25 * body) * pink).hp).lo).lo;
        let v = 0.5 * wash * gain;
        if (this.swishEnv > 1e-4) v += HAND_GAIN * this.swishEnv * run(s.swishLp, run(s.swish, s.rh.next()).bp).lo * (ch === 0 ? hL : hR);
        out[ch][i] = v;
      }
    }
    for (let ch = 2; ch < out.length; ch++) out[ch].set(out[1]);
    return true;
  }
}
registerProcessor('meadow-wind', MeadowWind);
