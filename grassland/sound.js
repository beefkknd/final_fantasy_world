// The meadow's sound, two tracks that know nothing of each other: the wind far off (sound-wind.worklet.js) and the
// music (four solo-piano pieces, sound-music.js, or the owner's own file at audio/music.*). Each has its own switch and
// level; the speaker is the master. The wind now and then swells over the music (sound-swell.js); the music never ducks. Off until the speaker is pressed; while off or hidden the audio clock is suspended.
// What the wind reads: the same air the trees' springs read (tree-wind.js pushAt), at points around the eye (a near
// ring, a far ring) and the hand when it is in the grass.
import * as THREE from 'three';
import { pushAt } from './tree-wind.js';
import { terrainH } from './field-math.js';
import { createMusic, loadPiano, PIECES } from './sound-music.js';
import { createSwell, withSwell } from './sound-swell.js';

const q = new URLSearchParams(location.search);
const WORKLET = new URL('./sound-wind.worklet.js', import.meta.url).href;
export const MUSIC_FILES = [];   // published copy: no owner's own file to look for
// Base levels, set by measurement (tools/sound.mjs): the wind a quiet bed about 17 dB under the piano's median (the
// owner halved it, round 9), rising over the piano in a swell; peaks under -6 dBFS. The owner's file is a guess: a mastered track near -14 dBFS RMS lands by the
// piano. The dials trim them in dB.
const BASE = { wind: 0.05, music: 1.0, file: 0.16, all: 0.9 };
export const CREDIT = 'Piano: Salamander Grand Piano by Alexander Holm, CC BY 3.0';
const DIAL_MIN = -30, DIAL_MAX = 10;   // dB; the left end is off
export const GRASS_TAU = 0.18;         // s: the grass answers the air a moment late (its own springs)
const CONTROL_HZ = 30;
const NEAR_R = 3, NEAR_N = 6, FAR_R = 18, FAR_N = 8;
const PARAMS = ['nearL', 'nearR', 'far', 'farPan', 'hand', 'handPan', 'prox', 'swell'];
const TEMPO_MIN = 85, TEMPO_MAX = 120;   // % of the written tempo
const DEFAULT_PIECE = 'brook';           // the owner's pick; plays unless the address or this session says otherwise
const MEMORY = 'grassland.music';       // the piece and tempo chosen, kept for the session

const db = (v) => (v <= DIAL_MIN ? 0 : Math.pow(10, v / 20));
const smooth01 = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

// How hard the air pushes the grass around the listener, and where. env: tree-wind's air at this moment.
const fwd = new THREE.Vector3();
export function listen(env, camera, touch, speed) {
  const px = camera.position.x, pz = camera.position.z;
  camera.getWorldDirection(fwd);
  let fx = fwd.x, fz = fwd.z; const fl = Math.hypot(fx, fz);
  if (fl < 1e-4) { fx = 0; fz = -1; } else { fx /= fl; fz /= fl; }
  const rx = -fz, rz = fx;
  const k = env.strength * Math.pow(speed, 0.7);
  const h = Math.max(0, camera.position.y - terrainH(px, pz));
  let l = 2 * pushAt(env, px, pz), r = l, wl = 2, wr = 2;
  for (let i = 0; i < NEAR_N; i++) {
    const a = (i + 0.5) * 2 * Math.PI / NEAR_N, dx = Math.cos(a), dz = Math.sin(a);
    const p = pushAt(env, px + dx * NEAR_R, pz + dz * NEAR_R), pan = dx * rx + dz * rz;
    l += p * (1 - pan); wl += 1 - pan; r += p * (1 + pan); wr += 1 + pan;
  }
  const farR = FAR_R + h;
  let far = 0, side = 0;
  for (let i = 0; i < FAR_N; i++) {
    const a = i * 2 * Math.PI / FAR_N, dx = Math.cos(a), dz = Math.sin(a);
    const p = pushAt(env, px + dx * farR, pz + dz * farR);
    far += p; side += p * (dx * rx + dz * rz);
  }
  let hand = 0, handPan = 0;
  if (touch) {
    const s = touch.state, on = smooth01((s.presence - 0.55) / 0.45);
    if (on > 0) {
      hand = on * (0.06 + Math.min(1.5, s.vel.length()));
      const dx = s.pos.x - px, dz = s.pos.z - pz, d = Math.hypot(dx, dz) || 1;
      handPan = (dx * rx + dz * rz) / d;
    }
  }
  return { nearL: k * l / wl, nearR: k * r / wr, far: k * far / FAR_N, farPan: Math.max(-1, Math.min(1, 2 * side / Math.max(far, 1e-3))),
    hand, handPan, prox: 1 / (1 + Math.max(0, h - 1.5) / 3) };
}

// The node graph, the same live and offline: two tracks, each with its own switch and level, summed into the master.
// Nothing shared reacts to the signal (no compressor), so one track never moves the other; the last guard is a soft
// curve that is exactly straight below 0.7 and only bends a peak above it.
async function buildGraph(ctx, levels) {
  await ctx.audioWorklet.addModule(WORKLET);
  const wind = new AudioWorkletNode(ctx, 'meadow-wind', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { seed: 7 } });
  const windLevel = ctx.createGain(), musicLevel = ctx.createGain(), master = ctx.createGain(), fileLevel = ctx.createGain();
  const soft = ctx.createWaveShaper();
  soft.curve = Float32Array.from({ length: 4097 }, (_, i) => { const x = i / 2048 - 1, a = Math.abs(x);
    return Math.sign(x) * (a <= 0.7 ? a : 0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28)); });
  wind.connect(windLevel).connect(master);
  musicLevel.connect(master); fileLevel.connect(master);
  master.connect(soft).connect(ctx.destination);
  const g = { ctx, wind, windLevel, musicLevel, fileLevel, master };
  setLevels(g, levels, 0, true);
  return g;
}
// lv: dials in dB (left end = off) and the two track switches (windOn, musicOn)
function setLevels(g, lv, when, now = false) {
  const set = (p, v) => (now ? p.setValueAtTime(v, when) : p.setTargetAtTime(v, when, 0.06));
  set(g.windLevel.gain, lv.windOn === false ? 0 : BASE.wind * db(lv.wind));
  set(g.musicLevel.gain, lv.musicOn === false ? 0 : BASE.music * db(lv.music));
  set(g.fileLevel.gain, lv.musicOn === false ? 0 : BASE.file * db(lv.music));
  if (lv.all !== undefined && !g.fading) set(g.master.gain, BASE.all * db(lv.all));
}
function setControls(g, c, when, tau = GRASS_TAU) {
  for (const name of PARAMS) g.wind.parameters.get(name).setTargetAtTime(c[name] ?? 0, when, name === 'hand' ? 0.05 : tau);
}

// The owner's own music: the first of MUSIC_FILES that exists, looped with 2 s overlaps so the turn has no seam.
async function findOwnMusic(ctx) {
  for (const f of MUSIC_FILES) {
    const url = new URL(f, import.meta.url).href;
    try { const r = await fetch(url, { method: 'HEAD', cache: 'no-store' }); if (r.ok) return { url, name: f, buffer: await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer()) }; }
    catch { /* not there, or not decodable here: try the next */ }
  }
  return null;
}
function fileLooper(ctx, buffer, out) {
  const X = Math.min(2, buffer.duration / 4);
  let next = ctx.currentTime + 0.05;
  return {
    scheduleUntil(time) {
      while (next < time) {
        const src = ctx.createBufferSource(), g = ctx.createGain();
        src.buffer = buffer; src.connect(g).connect(out);
        const end = next + buffer.duration;
        g.gain.setValueAtTime(0, next); g.gain.linearRampToValueAtTime(1, next + X);
        g.gain.setValueAtTime(1, end - X); g.gain.linearRampToValueAtTime(0, end);
        src.start(next); src.stop(end);
        next = end - X;
      }
    },
    skipTo(time) { if (next < time) next = time; },
  };
}

const ICON_OFF = '<path d="M4 9h3l4-3.5v13L7 15H4z" fill="currentColor"/><path d="M15 9.5l4 5m0-5l-4 5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>';
const ICON_ON = '<path d="M4 9h3l4-3.5v13L7 15H4z" fill="currentColor"/><path d="M14.5 9.2a4 4 0 0 1 0 5.6M16.8 7a7 7 0 0 1 0 10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>';
const STYLE = `
  #soundBtn { position: fixed; left: 14px; bottom: 14px; width: 34px; height: 34px; padding: 0; border-radius: 50%;
    color: #eef2ea; background: rgba(10, 18, 28, 0.45); border: 1px solid rgba(255, 255, 255, 0.1); cursor: pointer;
    backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); opacity: 0.55; transition: opacity 0.3s; }
  #soundBtn:hover, #soundBtn.on { opacity: 0.95; }
  #soundBtn svg { width: 20px; height: 20px; display: block; margin: auto; }
  #soundPanel .credit a { color: inherit; }`;

// camera, touch: the page's; air(): tree-wind's env now; speed(): the wind speed dial (x).
export function createSound({ camera, touch, air, speed }) {
  const levels = { wind: +(q.get('windvol') || 0), music: +(q.get('musicvol') || 0), all: +(q.get('vol') || 0),
    windOn: q.get('windon') !== '0', musicOn: q.get('musicon') !== '0' };
  const choice = readChoice();
  const s = { on: false, g: null, music: null, own: undefined, acc: 1, swell: createSwell(), swellDb: 0, starting: null, musicIdle: false, perf: { ms: 0 } };

  const style = document.createElement('style'); style.textContent = STYLE; document.head.appendChild(style);
  const btn = document.createElement('button');
  btn.id = 'soundBtn'; btn.setAttribute('aria-label', 'Sound');
  btn.innerHTML = `<svg viewBox="0 0 24 24">${ICON_OFF}</svg>`;
  document.body.appendChild(btn);
  // the panel's own markup (checkbox rows, dials, a hint line), so the panel's styles dress these too
  const dials = document.createElement('details');
  dials.id = 'soundPanel';
  const dial = (k, name) => `<label class="dial"><span id="snd_${k}"></span>${name}<input id="sndDial_${k}" type="range" min="${DIAL_MIN}" max="${DIAL_MAX}" step="1"></label>`;
  dials.innerHTML = '<summary>Sound</summary>'
    + '<label class="row check"><input type="checkbox" id="sndOn_wind"> Wind, far away</label>' + dial('wind', 'Wind level')
    + '<label class="row check"><input type="checkbox" id="sndOn_music"> <span id="sndName_music">Music, solo piano</span></label>'
    + `<label class="row">Piece <select id="sndPiece">${PIECES.map((p) => `<option value="${p.id}">${p.name}</option>`).join('')}<option value="all">All, in turn</option></select></label>`
    + `<label class="dial"><span id="snd_tempo"></span>Tempo<input id="sndDial_tempo" type="range" min="${TEMPO_MIN}" max="${TEMPO_MAX}" step="1"></label>`
    + dial('music', 'Music level')
    + dial('all', 'Overall')
    + `<div class="hint credit">${CREDIT.replace('CC BY 3.0', '<a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">CC BY 3.0</a>')}</div>`;
  const panelBody = document.querySelector('#panel .body');
  if (panelBody) panelBody.insertBefore(dials, panelBody.querySelector(':scope > .hint'));
  const showDial = (k) => { dials.querySelector(`#snd_${k}`).textContent = levels[k] <= DIAL_MIN ? 'off' : `${levels[k] > 0 ? '+' : ''}${levels[k]} dB`; };
  const apply = () => { if (s.g) setLevels(s.g, levels, s.g.ctx.currentTime); };
  for (const k of ['wind', 'music', 'all']) {
    const el = dials.querySelector(`#sndDial_${k}`);
    el.value = levels[k]; showDial(k);
    el.addEventListener('input', () => { levels[k] = +el.value; showDial(k); apply(); });
  }
  for (const k of ['wind', 'music']) {
    const el = dials.querySelector(`#sndOn_${k}`), key = `${k}On`;
    el.checked = levels[key];
    el.addEventListener('change', () => { levels[key] = el.checked; apply(); });
  }
  // the piece and the tempo: a change of piece crosses over (sound-music.js setPiece); "all" carries on with the piece
  // playing and goes on to the next when it ends; the tempo takes effect at the next bar not yet scheduled
  const pieceEl = dials.querySelector('#sndPiece'), tempoEl = dials.querySelector('#sndDial_tempo');
  const showTempo = () => { dials.querySelector('#snd_tempo').textContent = `${choice.tempo}%`; };
  pieceEl.value = choice.order === 'all' ? 'all' : choice.piece; tempoEl.value = choice.tempo; showTempo();
  pieceEl.addEventListener('change', () => {
    if (pieceEl.value === 'all') choice.order = 'all';
    else { choice.order = 'one'; choice.piece = pieceEl.value; }
    saveChoice(choice);
    if (s.music && !s.own) {
      if (choice.order === 'all') s.music.setOrder('all');
      else s.music.setPiece(choice.piece, s.g.ctx.currentTime + 0.05, 'one');
    }
  });
  tempoEl.addEventListener('input', () => {
    choice.tempo = +tempoEl.value; showTempo(); saveChoice(choice);
    if (s.music && !s.own) s.music.setTempo(choice.tempo / 100);
  });

  async function start() {
    if (!s.g) {
      // built once, on the first press (the click lets the browser start sound). The wind starts at once; the piano's
      // notes (about 1.7 MB) or the owner's file are fetched now and the music joins when they are in.
      s.starting = s.starting || (async () => {
        const ctx = new AudioContext({ latencyHint: 'playback' });
        s.g = await buildGraph(ctx, { ...levels, all: DIAL_MIN });
        loadMusic(ctx, s.g).catch((e) => {
          console.error('sound: music could not load', e);
          dials.querySelector('#sndName_music').textContent = 'Music (could not load)';
        });
      })();
      await s.starting;
      if (!s.on) { await s.g.ctx.suspend(); return; }   // pressed off again while it was being built
    }
    const { ctx, master } = s.g;
    await ctx.resume();
    s.g.fading = false;
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(BASE.all * db(levels.all), ctx.currentTime, 0.5);
    s.acc = 1;
  }
  async function loadMusic(ctx, g) {
    s.own = await findOwnMusic(ctx);
    if (s.own) {
      dials.querySelector('#sndName_music').textContent = 'Music, your file';
      pieceEl.disabled = true; tempoEl.disabled = true;
      s.music = fileLooper(ctx, s.own.buffer, g.fileLevel);
    } else {
      const piano = await loadPiano(ctx);
      s.music = createMusic(ctx, g.musicLevel, piano, { piece: choice.piece, order: choice.order, tempo: choice.tempo / 100, startAt: ctx.currentTime + 0.4 });
    }
  }
  async function stop() {
    if (!s.g) return;
    const { ctx, master } = s.g;
    s.g.fading = true;
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.06);
    await new Promise((r) => setTimeout(r, 350));
    if (!s.on || document.hidden) await ctx.suspend();
  }
  function setOn(on) {
    s.on = on;
    btn.classList.toggle('on', s.on);
    btn.innerHTML = `<svg viewBox="0 0 24 24">${s.on ? ICON_ON : ICON_OFF}</svg>`;
    (s.on ? start() : stop()).catch((e) => console.error('sound', e));
  }
  btn.addEventListener('click', () => { s.userOff = s.on; setOn(!s.on); });
  // the pointing finger at the bottom turns the music on too, unless the visitor has switched it off themselves
  addEventListener('cue:press', () => { if (!s.on && !s.userOff) setOn(true); });
  // Sound is on by default (?sound=off starts silent). A browser only lets a page make sound after the visitor has
  // touched it, so it begins with their first click, drag, key or tap anywhere; a first press on the speaker itself
  // is left to the speaker.
  if (q.get('sound') !== 'off') {
    const FIRST = ['pointerup', 'keydown', 'touchend'];
    const first = (e) => {
      FIRST.forEach((ev) => removeEventListener(ev, first, true));
      if (!s.on && !(e.target instanceof Node && btn.contains(e.target))) setOn(true);
    };
    FIRST.forEach((ev) => addEventListener(ev, first, true));
  }
  document.addEventListener('visibilitychange', () => {
    if (!s.g || !s.on) return;
    if (document.hidden) s.g.ctx.suspend(); else s.g.ctx.resume();
  });

  // Each frame while on: the air around the listener, 30 times a second, and the music a little ahead. While the
  // music is switched off no notes are made; switched on again it carries on from the next bar line.
  function step(dt) {
    if (!s.on || !s.g || s.g.ctx.state !== 'running') return;
    const t0 = performance.now(), ctx = s.g.ctx;
    s.acc += dt;
    if (s.acc >= 1 / CONTROL_HZ) {
      const c = listen(air(), camera, touch, speed());
      c.swell = s.swellDb = s.swell.next(c, Math.min(s.acc, 0.5)).db;
      s.acc = 0;
      setControls(s.g, c, ctx.currentTime);
    }
    if (s.music) {
      if (!levels.musicOn) s.musicIdle = true;
      else {
        if (s.musicIdle) { s.music.skipTo(ctx.currentTime + 0.1); s.musicIdle = false; }
        s.music.scheduleUntil(ctx.currentTime + 1.5);
      }
    }
    s.perf.ms = s.perf.ms * 0.95 + (performance.now() - t0) * 0.05;
  }

  // Offline render for listening files and measurement. track: [{ t, c }] controls on the page's clock (t from 0; the
  // swell is added unless the track has it); parts: { wind, music } the two track switches; dialMoves: [{ t, wind,
  // music, all, windOn, musicOn }] dial and switch changes; music: { piece, order, tempo, firstBar } and musicMoves:
  // [{ t, piece, order, tempo }] changes made the way the live page makes them (scheduling a little ahead).
  async function renderOffline({ track, seconds, parts = { wind: true, music: true }, sampleRate = 48000, dialMoves = [], fade = true,
    firstBar = 0, music = {}, musicMoves = [], lv: lvIn }) {
    const ctx = new OfflineAudioContext(2, Math.round(seconds * sampleRate), sampleRate);
    const lv = { ...levels, ...lvIn, windOn: parts.wind, musicOn: parts.music };
    const g = await buildGraph(ctx, lv);
    const tr = track.length && track[0].c.swell === undefined ? withSwell(track) : track;
    if (tr.length) {
      for (const name of PARAMS) g.wind.parameters.get(name).setValueAtTime(tr[0].c[name] ?? 0, 0);
      for (const { t, c } of tr) setControls(g, c, t);
    }
    // the music is always made (as live while it is on), so a switch move can be tested; its switch decides if heard
    const piano = await loadPiano(ctx);
    const notes = [], m = createMusic(ctx, g.musicLevel, piano, { piece: choice.piece, order: 'one', tempo: 1, firstBar, ...music, startAt: 0.05, log: notes });
    const moves = [...musicMoves].sort((x, y) => x.t - y.t);
    for (let t = 0; t < seconds; t += 0.1) {
      while (moves.length && moves[0].t <= t) {
        const mv = moves.shift();
        if (mv.tempo) m.setTempo(mv.tempo);
        if (mv.piece) m.setPiece(mv.piece, mv.t, mv.order || 'one'); else if (mv.order) m.setOrder(mv.order);
      }
      m.scheduleUntil(t + 1.5);
    }
    let cur = { ...lv };
    for (const mv of dialMoves) { cur = { ...cur, ...mv }; setLevels(g, cur, mv.t); }
    if (fade) {
      const a = BASE.all * db(lv.all);
      g.master.gain.setValueAtTime(0, 0); g.master.gain.linearRampToValueAtTime(a, 0.5);
      g.master.gain.setValueAtTime(a, seconds - 1); g.master.gain.linearRampToValueAtTime(0, seconds - 0.02);
    }
    const t0 = performance.now();
    const buf = await ctx.startRendering();
    return { buffer: buf, renderMs: performance.now() - t0, swell: tr.map((q) => [q.t, q.c.swell]), notes: notes.filter((n) => !n.cancelled) };
  }

  return { step, renderOffline, controlsNow: () => listen(air(), camera, touch, speed()), levels, choice, state: s, BASE };
}

// The chosen piece, order and tempo: from the address (?piece=still|morning|late|brook|all&tempo=85..120), else as
// chosen earlier in this session, else the default piece at its written tempo.
function readChoice() {
  let kept = {};
  try { kept = JSON.parse(sessionStorage.getItem(MEMORY) || '{}'); } catch { /* none kept */ }
  const ids = PIECES.map((p) => p.id), qp = q.get('piece'), qt = Number(q.get('tempo'));
  const pick = qp && (ids.includes(qp) || qp === 'all') ? qp : null;
  const piece = pick && pick !== 'all' ? pick : ids.includes(kept.piece) ? kept.piece : ids.includes(DEFAULT_PIECE) ? DEFAULT_PIECE : ids[0];
  const order = pick ? (pick === 'all' ? 'all' : 'one') : kept.order === 'all' ? 'all' : 'one';
  const t = q.has('tempo') && Number.isFinite(qt) ? qt : Number(kept.tempo) || 100;
  return { piece, order, tempo: Math.round(Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, t))) };
}
function saveChoice(c) {
  try { sessionStorage.setItem(MEMORY, JSON.stringify(c)); } catch { /* storage off: the choice lasts the page */ }
}
