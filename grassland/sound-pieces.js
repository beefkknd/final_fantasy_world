// The four solo-piano pieces, written for this page in the manner the owner pointed to (a quiet singing right hand
// over a moving left hand, pedal, space). None borrows the reference's melody or progression; the three new ones also
// avoid piece one's progressions. Each ends on its dominant, which its own opening resolves, so it loops without a seam.
// Times are in beats of the written meter (Brook: a beat is a dotted quarter, three eighths). A melody note is
// [bar in section, beat, midi, beats]. A chord is [root pitch class, kind, bass pitch class when not the root].
// lh names a left-hand figure below. gain: a level trim so every piece sits at piece one's mean level (measured,
// tools/sound.mjs pieces). The engine (sound-music.js) turns this into time with a breathing tempo.

export const KIND = { add9: [0, 4, 7, 14], maj: [0, 4, 7], maj7: [0, 4, 7, 11], maj9: [0, 4, 7, 11, 14], m7: [0, 3, 7, 10],
  m9: [0, 3, 7, 10, 14], m6: [0, 3, 7, 9], sus4: [0, 5, 7], '7sus4': [0, 5, 7, 10] };
const C = 0, Cs = 1, Db = 1, D = 2, Ds = 3, Eb = 3, E = 4, F = 5, Fs = 6, Gb = 6, G = 7, Gs = 8, Ab = 8, A = 9, As = 10, Bb = 10, B = 11;

// Left-hand figures: (bass, ups = chord tones from a fifth above the bass upward, section) -> [[beat, midi, touch, beats held]]
// touch is a multiple of the section's lhVel.
export const FIGURES = {
  // piece one: eighths up the chord and back
  roll: (b, u) => [b, u[0], u[1], u[2], u[3], u[2], u[1], u[0]].map((m, e) => [e / 2, m, e === 0 ? 1.25 : e === 4 ? 1.05 : 0.9, 0.5]),
  deep: (b, u) => [...FIGURES.roll(b, u), [0, b - 12, 0.95, 2]],
  open: (b, u) => [0, 2, 4, 6].map((e, j) => [e / 2, [b, u[0], u[1], u[2], u[3], u[2], u[1], u[0]][e], j ? 0.85 : 1.15, 1.5]),
  // Morning, 3/4: a sweep up from the bass that turns back once
  sweep: (b, u) => [[0, b, 1.2, 3], [0.5, u[0], 0.85, 0.5], [1, u[1], 0.95, 0.5], [1.5, u[2], 0.85, 0.5], [2, u[3], 0.95, 0.5], [2.5, u[1], 0.8, 0.5]],
  // Morning's return: bass, then two soft dyads (a slow lilt)
  lilt: (b, u) => [[0, b, 1.2, 2], [1, u[0], 0.8, 1], [1.02, u[2], 0.7, 1], [2, u[1], 0.85, 1], [2.02, u[3], 0.7, 1]],
  // Late light, 4/4: the bass held, the tenor rocks around the fifth above it (low-high-low-higher)
  rock: (b, u) => [[0, b, 1.2, 2], ...[u[1], u[0], u[2], u[0], u[1], u[0], u[2]].map((m, e) => [(e + 1) / 2, m, e === 3 ? 1.0 : 0.82, 0.5])],
  // its middle section: the bass struck again at half bar
  rock2: (b, u) => [[0, b, 1.2, 2], [2, b, 1.0, 2], ...[u[1], u[0], u[2], u[1], u[0], u[2]].map((m, e) => [(e < 3 ? e + 1 : e + 2) / 2, m, 0.82, 0.5])],
  // Brook, 12/8: a ripple of triplet eighths over two octaves, up and back with a small turn
  ripple: (b, u) => [b, u[0], u[1], u[2], u[3], u[4], u[3], u[2], u[1], u[0], u[1], u[2]].map((m, e) => [e / 3, m, e === 0 ? 1.25 : e % 3 ? 0.82 : 1.0, 1 / 3]),
};

// ---- piece one: Still air (D-flat major, 4/4 at 66) ----
const STILL_MEL = (() => {
  const A1 = [[0, 1, 77, 1.5], [0, 2.5, 75, 0.5], [0, 3, 73, 1], [1, 0, 72, 2], [1, 2, 68, 1], [1, 3, 70, 1], [2, 0, 73, 3],
    [2, 3, 72, 0.5], [2, 3.5, 70, 0.5], [3, 0, 68, 4], [4, 0, 70, 1], [4, 1, 73, 1], [4, 2, 77, 2], [5, 0, 80, 1.5], [5, 1.5, 77, 0.5],
    [5, 2, 75, 2], [6, 0, 73, 1], [6, 1, 75, 1], [6, 2, 78, 1.5], [6, 3.5, 75, 0.5], [7, 0, 75, 3]];
  const A2 = [...A1.filter(([b]) => b < 4), [4, 0, 70, 1], [4, 1, 73, 1], [4, 2, 78, 1], [4, 3, 77, 1], [5, 0, 77, 2], [5, 2, 75, 1],
    [5, 3, 73, 1], [6, 0, 75, 2], [6, 2, 72, 2], [7, 0, 73, 4]];
  const Bm = [[0, 0, 82, 1.5], [0, 1.5, 80, 0.5], [0, 2, 77, 2], [1, 0, 80, 3], [1, 3, 75, 1], [2, 0, 77, 1], [2, 1, 80, 1], [2, 2, 84, 2],
    [3, 0, 85, 2.5], [3, 2.5, 84, 0.5], [3, 3, 82, 1], [4, 0, 82, 1.5], [4, 1.5, 80, 0.5], [4, 2, 78, 1], [4, 3, 77, 1], [5, 0, 75, 2],
    [5, 2, 73, 1], [5, 3, 75, 1], [6, 0, 77, 2.5], [6, 2.5, 75, 0.5], [6, 3, 73, 1], [7, 0, 75, 3]];
  const A3 = [[0, 1, 80, 1.5], [0, 2.5, 77, 0.5], [0, 3, 75, 1], [1, 0, 75, 2], [1, 2, 72, 1], [1, 3, 73, 1], [2, 0, 73, 3],
    [3, 0, 72, 1], [3, 1, 68, 3], ...A2.filter(([b]) => b >= 4)];
  return { intro: [[1, 2, 85, 2], [3, 0, 80, 3]], A1, A2, B: Bm, A3, outro: [[0, 0, 82, 2], [0, 2, 80, 2], [1, 0, 77, 4], [2, 0, 81, 2], [2, 2, 78, 2], [3, 0, 75, 4]] };
})();
const STILL_A1 = [[Db, 'add9'], [Ab, 'maj', C], [Bb, 'm7'], [F, 'm7'], [Gb, 'maj7'], [Db, 'add9', F], [Eb, 'm7'], [Ab, '7sus4']];
const STILL_A2 = [[Db, 'add9'], [Ab, 'maj', C], [Bb, 'm7'], [F, 'm7'], [Gb, 'maj7'], [Db, 'maj', F], [Ab, 'maj'], [Db, 'add9']];
const STILL = { id: 'still', name: 'Still air', key: 'D-flat major', scale: [1, 3, 5, 6, 8, 10, 0], tonic: [Db, 'add9'], bpm: 66, meter: 4, phrase: 4,
  sections: [
    { name: 'intro', chords: [[Db, 'add9'], [Bb, 'm9'], [Gb, 'maj9'], [Ab, 'sus4']], mel: STILL_MEL.intro, lh: 'roll', lhVel: 0.27, melVel: 0.42 },
    { name: 'A', chords: STILL_A1, mel: STILL_MEL.A1, lh: 'roll', lhVel: 0.3, melVel: 0.55 },
    { name: "A'", chords: STILL_A2, mel: STILL_MEL.A2, lh: 'roll', lhVel: 0.31, melVel: 0.57 },
    { name: 'B', chords: [[Gb, 'maj9'], [Ab, 'maj'], [F, 'm7'], [Bb, 'm9'], [Gb, 'maj7'], [Ab, 'sus4'], [Db, 'add9', F], [Ab, '7sus4']], mel: STILL_MEL.B, lh: 'deep', lhVel: 0.33, melVel: 0.6, dyads: true },
    { name: "A''", chords: STILL_A2, mel: STILL_MEL.A3, lh: 'open', lhVel: 0.29, melVel: 0.5 },
    { name: 'outro', chords: [[Gb, 'maj9'], [Db, 'add9'], [Gb, 'm6'], [Ab, 'sus4']], mel: STILL_MEL.outro, lh: 'roll', lhVel: 0.26, melVel: 0.42 },
  ] };

// ---- Morning (E major, 3/4 at 84): bright; the tune climbs by arpeggio and leans on ninths ----
const MORN_A = [[0, 0, 76, 1], [0, 1, 80, 1], [0, 2, 83, 1], [1, 0, 85, 1.5], [1, 1.5, 83, 0.5], [1, 2, 78, 1], [2, 0, 80, 2], [2, 2, 76, 1],
  [3, 0, 75, 2], [3, 2, 71, 1], [4, 0, 76, 1], [4, 1, 80, 1], [4, 2, 83, 1], [5, 0, 88, 1.5], [5, 1.5, 85, 0.5], [5, 2, 83, 1],
  [6, 0, 81, 1.5], [6, 1.5, 80, 0.5], [6, 2, 78, 1], [7, 0, 78, 3]];
const MORN_A2 = [...MORN_A.filter(([b]) => b < 5), [5, 0, 85, 1.5], [5, 1.5, 83, 0.5], [5, 2, 81, 1], [6, 0, 83, 1.5], [6, 1.5, 78, 1.5], [7, 0, 80, 3]];
const MORN_B = [[0, 0, 85, 2], [0, 2, 83, 1], [1, 0, 87, 2], [1, 2, 85, 1], [2, 0, 83, 1.5], [2, 1.5, 80, 1.5], [3, 0, 80, 1], [3, 1, 83, 1], [3, 2, 87, 1],
  [4, 0, 88, 2], [4, 2, 85, 1], [5, 0, 81, 1.5], [5, 1.5, 80, 0.5], [5, 2, 76, 1], [6, 0, 78, 2], [6, 2, 76, 1], [7, 0, 75, 3]];
const MORN_B2 = [[0, 0, 85, 1.5], [0, 1.5, 88, 1.5], [1, 0, 87, 1.5], [1, 1.5, 90, 1.5], [2, 0, 87, 2], [2, 2, 83, 1], [3, 0, 85, 1.5], [3, 1.5, 83, 0.5], [3, 2, 80, 1],
  [4, 0, 81, 2], [4, 2, 80, 1], [5, 0, 78, 2], [5, 2, 75, 1], [6, 0, 76, 1.5], [6, 1.5, 80, 1.5], [7, 0, 78, 3]];
const MORN_CH_A = [[E, 'add9'], [Gs, 'm7'], [A, 'maj9'], [B, 'maj'], [Cs, 'm7'], [A, 'maj9'], [Fs, 'm7'], [B, '7sus4']];
const MORN_CH_A2 = [[E, 'add9'], [Gs, 'm7'], [A, 'maj9'], [B, 'maj'], [Cs, 'm7'], [Fs, 'm9'], [B, 'sus4'], [E, 'add9']];
const MORNING = { id: 'morning', name: 'Morning', key: 'E major', scale: [4, 6, 8, 9, 11, 1, 3], tonic: [E, 'add9'], gain: 1.02, bpm: 84, meter: 3, phrase: 4,
  sections: [
    { name: 'intro', chords: [[E, 'add9'], [Fs, 'm9'], [A, 'maj7'], [B, 'sus4']], mel: [[1, 1, 88, 2], [3, 0, 78, 3]], lh: 'sweep', lhVel: 0.26, melVel: 0.42 },
    { name: 'A', chords: MORN_CH_A, mel: MORN_A, lh: 'sweep', lhVel: 0.29, melVel: 0.54 },
    { name: "A'", chords: MORN_CH_A2, mel: MORN_A2, lh: 'sweep', lhVel: 0.3, melVel: 0.56 },
    { name: 'B', chords: [[Cs, 'm9'], [B, 'maj'], [A, 'maj9'], [Gs, 'm7'], [Fs, 'm9'], [A, 'maj7'], [B, 'sus4'], [B, 'maj']], mel: MORN_B, lh: 'sweep', lhVel: 0.31, melVel: 0.58 },
    { name: "B'", chords: [[Cs, 'm7'], [Gs, 'm7'], [B, 'maj'], [Cs, 'm7'], [A, 'maj7'], [B, 'maj'], [Cs, 'm7'], [B, '7sus4']], mel: MORN_B2, lh: 'sweep', lhVel: 0.32, melVel: 0.6, dyads: true },
    { name: 'A, quiet', chords: MORN_CH_A, mel: MORN_A, lh: 'lilt', lhVel: 0.27, melVel: 0.48 },
    { name: "A''", chords: MORN_CH_A2, mel: MORN_A2, lh: 'sweep', lhVel: 0.29, melVel: 0.52 },
    { name: 'outro', chords: [[A, 'maj9'], [Cs, 'm7'], [Fs, 'm9'], [B, 'sus4']], mel: [[0, 0, 88, 1.5], [0, 1.5, 85, 1.5], [1, 0, 83, 3], [2, 0, 85, 1.5], [2, 1.5, 81, 1.5], [3, 0, 78, 3]], lh: 'sweep', lhVel: 0.26, melVel: 0.44 },
  ] };

// ---- Late light (B minor, 4/4 at 74): wistful; phrases start after the beat and sigh downward, a rising bass in B ----
const LATE_A = [[0, 1, 74, 1], [0, 2, 78, 1.5], [0, 3.5, 76, 0.5], [1, 0, 81, 1.5], [1, 1.5, 79, 0.5], [1, 2, 78, 2], [2, 0, 76, 2], [2, 2, 74, 1], [2, 3, 73, 1],
  [3, 0, 69, 1], [3, 1, 73, 1], [3, 2, 76, 2], [4, 1, 78, 1], [4, 2, 83, 1.5], [4, 3.5, 81, 0.5], [5, 0, 79, 2], [5, 2, 78, 1], [5, 3, 76, 1],
  [6, 0, 74, 1.5], [6, 1.5, 76, 0.5], [6, 2, 78, 2], [7, 0, 76, 1.5], [7, 1.5, 73, 2.5]];
const LATE_HEAD = LATE_A.filter(([b]) => b < 4);
const LATE_A2 = [...LATE_HEAD, [4, 1, 78, 1], [4, 2, 83, 1.5], [4, 3.5, 85, 0.5], [5, 0, 86, 2], [5, 2, 83, 1], [5, 3, 81, 1], [6, 0, 82, 2], [6, 2, 78, 1], [6, 3, 76, 1], [7, 0, 74, 4]];
const LATE_B = [[0, 0, 78, 1], [0, 1, 81, 1], [0, 2, 85, 2], [1, 0, 83, 1.5], [1, 1.5, 81, 0.5], [1, 2, 79, 2], [2, 0, 81, 1], [2, 1, 85, 1], [2, 2, 88, 2],
  [3, 0, 86, 2.5], [3, 2.5, 85, 0.5], [3, 3, 83, 1], [4, 0, 79, 1.5], [4, 1.5, 83, 0.5], [4, 2, 86, 2], [5, 0, 88, 2], [5, 2, 86, 2],
  [6, 0, 81, 2], [6, 2, 78, 1], [6, 3, 76, 1], [7, 0, 82, 2], [7, 2, 85, 2]];
const LATE_A3 = [...LATE_HEAD, [4, 1, 74, 1], [4, 2, 79, 1.5], [4, 3.5, 78, 0.5], [5, 0, 76, 2], [5, 2, 79, 1], [5, 3, 78, 1], [6, 0, 73, 2], [6, 2, 70, 2], [7, 0, 71, 4]];
const LATE_CH_HEAD = [[B, 'm9'], [G, 'maj9'], [D, 'add9'], [A, 'maj', Cs]];
const LATE = { id: 'late', name: 'Late light', key: 'B minor', scale: [11, 1, 2, 4, 6, 7, 9], leading: [10], tonic: [B, 'm9'], gain: 1.07, bpm: 74, meter: 4, phrase: 4,
  sections: [
    { name: 'intro', chords: [[B, 'm9'], [G, 'maj7'], [D, 'add9', Fs], [Fs, '7sus4']], mel: [[1, 2, 78, 2], [3, 0, 76, 2], [3, 2, 73, 2]], lh: 'rock', lhVel: 0.26, melVel: 0.42 },
    { name: 'A', chords: [...LATE_CH_HEAD, [B, 'm7'], [E, 'm9'], [G, 'maj7'], [Fs, '7sus4']], mel: LATE_A, lh: 'rock', lhVel: 0.28, melVel: 0.53 },
    { name: "A'", chords: [...LATE_CH_HEAD, [B, 'm7'], [E, 'm9'], [Fs, 'maj'], [B, 'm9']], mel: LATE_A2, lh: 'rock', lhVel: 0.29, melVel: 0.56 },
    { name: 'B', chords: [[D, 'maj7'], [E, 'm9'], [Fs, 'm7'], [G, 'maj7'], [E, 'm7'], [A, 'sus4'], [D, 'add9'], [Fs, 'maj']], mel: LATE_B, lh: 'rock2', lhVel: 0.3, melVel: 0.58, dyads: true },
    { name: "A''", chords: [...LATE_CH_HEAD, [G, 'maj7'], [E, 'm9'], [Fs, 'maj'], [B, 'm9']], mel: LATE_A3, lh: 'rock', lhVel: 0.27, melVel: 0.48 },
    { name: 'outro', chords: [[G, 'maj9'], [D, 'add9', Fs], [E, 'm9'], [Fs, 'sus4']], mel: [[0, 1, 78, 3], [1, 0, 76, 2], [1, 2, 74, 2], [2, 0, 79, 2], [2, 2, 78, 2], [3, 0, 73, 4]], lh: 'rock', lhVel: 0.25, melVel: 0.42 },
  ] };

// ---- Brook (F major, 12/8 at 66 dotted quarters): flowing; long high notes float over a constant ripple, the middle
// section walks the circle of fifths ----
const t3 = (x) => x / 3;
const BROOK_A = [[0, 0, 81, 2], [0, 2, 84, 2], [1, 0, 88, 3], [1, 3, 86, t3(2)], [1, t3(11), 84, t3(1)], [2, 0, 86, 2], [2, 2, 81, 2],
  [3, 0, 84, t3(5)], [3, t3(5), 82, t3(1)], [3, 2, 81, 2], [4, 0, 82, 2], [4, 2, 86, 2], [5, 0, 89, 2], [5, 2, 84, 2],
  [6, 0, 81, 2], [6, 2, 77, t3(5)], [6, t3(11), 79, t3(1)], [7, 0, 79, 4]];
const BROOK_HEAD = BROOK_A.filter(([b]) => b < 5);
const BROOK_A2 = [...BROOK_HEAD, [5, 0, 89, 2], [5, 2, 86, 2], [6, 0, 84, 2], [6, 2, 79, 2], [7, 0, 81, 4]];
const BROOK_B = [[0, 0, 82, 1], [0, 1, 86, 1], [0, 2, 89, 2], [1, 0, 88, 3], [1, 3, 84, 1], [2, 0, 88, t3(5)], [2, t3(5), 86, t3(1)], [2, 2, 84, 2],
  [3, 0, 81, 2], [3, 2, 88, 2], [4, 0, 86, 3], [4, 3, 84, t3(2)], [4, t3(11), 82, t3(1)], [5, 0, 77, 2], [5, 2, 79, 2],
  [6, 0, 81, 2], [6, 2, 84, 2], [7, 0, 82, 3], [7, 3, 79, 1]];
const BROOK_A3 = [...BROOK_HEAD, [5, 0, 84, 2], [5, 2, 81, 2], [6, 0, 86, 2], [6, 2, 84, 2], [7, 0, 79, 4]];
const BROOK_CH_HEAD = [[F, 'add9'], [A, 'm7'], [D, 'm9'], [Bb, 'maj9'], [G, 'm9']];
const BROOK = { id: 'brook', name: 'Brook', key: 'F major', scale: [5, 7, 9, 10, 0, 2, 4], tonic: [F, 'add9'], gain: 1.4, bpm: 66, meter: 4, beatNote: 'dotted quarter', phrase: 4,
  sections: [
    { name: 'intro', chords: [[F, 'maj9'], [Bb, 'maj9'], [G, 'm9'], [C, 'sus4']], mel: [[0, 2, 81, 2], [1, 1, 86, 3], [3, 0, 84, 4]], lh: 'ripple', lhVel: 0.22, melVel: 0.42 },
    { name: 'A', chords: [...BROOK_CH_HEAD, [C, 'sus4'], [D, 'm7'], [C, '7sus4']], mel: BROOK_A, lh: 'ripple', lhVel: 0.24, melVel: 0.53 },
    { name: "A'", chords: [...BROOK_CH_HEAD, [D, 'm7'], [C, 'sus4'], [F, 'add9']], mel: BROOK_A2, lh: 'ripple', lhVel: 0.25, melVel: 0.55 },
    { name: 'B', chords: [[Bb, 'maj9'], [C, 'maj', Bb], [A, 'm7'], [D, 'm9'], [G, 'm9'], [C, 'sus4'], [A, 'm7'], [C, '7sus4']], mel: BROOK_B, lh: 'ripple', lhVel: 0.26, melVel: 0.58, dyads: true },
    { name: "A''", chords: [...BROOK_CH_HEAD, [D, 'm7'], [Bb, 'maj9'], [C, 'sus4']], mel: BROOK_A3, lh: 'ripple', lhVel: 0.24, melVel: 0.5 },
    { name: 'outro', chords: [[Bb, 'maj9'], [F, 'add9'], [G, 'm9'], [C, '7sus4']], mel: [[0, 0, 81, 4], [1, 0, 84, 4], [2, 0, 86, 2], [2, 2, 82, 2], [3, 0, 79, 4]], lh: 'ripple', lhVel: 0.21, melVel: 0.42 },
  ] };

export const PIECES = [STILL, MORNING, LATE, BROOK];
