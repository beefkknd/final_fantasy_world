// Grassland trial: wiring, the frame loop, live numbers and the in-page bench (window.grass).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { makeWindPicture, terrainH } from './field-math.js';
import { createGrass } from './grass.js';
import { bakeGust, makeArcTable, makeSlowAir, GUST_SPEED, mood } from './gust.js';
import { createAir } from './air.js';
import { buildTileList, groupCounts, groupRange, groupNearEdge, TILE } from './tiles.js';
import { LIGHT_UNIFORMS } from './light.js';
import { createGround, createFlowers } from './scenery.js';
import { createSky } from './sky.js';
import { CLOUD } from './clouds.js';
import { createTrees, createTreesAsync } from './trees.js';
import { createCpuGrass } from './cpu-grass.js';
import { createOverlay } from './overlay.js';
import { initPanel } from './panel.js';
import { createTouch } from './touch.js';
import { TOUCH_ON } from './touch-field.js';
import { createSound } from './sound.js';
import { createQuality } from './quality.js';
import { createDetailDial, readDial } from './detail-dial.js';
import { createWish } from './wish.js';
import { SUMMON } from './wish-gust.js';
import { createStats } from './stats.js';

performance.mark('grass:module');
const q = new URLSearchParams(location.search);
const DEFAULT_DENSITY = 1200;
const REACH_DEFAULT = 0, AIR_DEFAULT = true;
const BEFORE_SPEED = 6.5;
// A far blade is never drawn narrower than this many CSS pixels (2 device pixels on a Retina screen); past that
// distance fewer, wider blades stand in. Set by the detail level (quality.js) unless given in the address.
const MIN_BLADE_PX_Q = q.has('minpx') ? +q.get('minpx') : null;
// Metres over which neighbouring detail groups share blades (?blend=4); 0 = each tile in one group.
const BLEND = +(q.get('blend') || 0);
const state = {
  view: q.get('view') || 'field',
  density: +(q.get('density') || DEFAULT_DENSITY),   // blades per square metre near the camera
  wind: +(q.get('wind') || 1),
  lod: q.get('lod') !== '0', pack: q.get('pack') !== '0', cull: q.get('cull') !== '0', falloff: q.get('falloff') !== '0',
  windMode: q.get('windmath') === '1' ? 1 : 0, cpu: q.get('cpu') === '1',
  // wind style: 0 before (round 3), 1 springy steady, 2 springy rising and falling, 3 the same with swirl
  style: q.has('style') ? +q.get('style') : 2,
  speed: +(q.get('speed') || 1),          // x the style's own speed (before 6.5 m/s, springy 3.2 m/s)
  reach: +(q.get('reach') || REACH_DEFAULT),   // metres (true distance) the blades reach; the raised ground beyond
  air: q.has('air') ? q.get('air') === '1' : AIR_DEFAULT,
  trees: q.get('trees') !== '0',
  // sunlight breaking through a cloud's edge spreads into a prism's colours on the grass (switch and strength)
  prism: q.get('prism') !== '0', prismK: q.has('prismk') ? +q.get('prismk') : 0.8,
  cloudShadows: q.get('cloudshadow') !== '0',   // the clouds' shadows on the land (off: the hill's own light alone)
  cloudSpeed: +(q.get('clouds') || 1),   // x the cloud field's drift speed   // the trees and their shade (cost probe: ?trees=0)
  onlyGroup: -1,   // cost probe: draw one tile group alone (bench option)
};

// The detail level (quality.js): Auto watches the frames; a test on the manual clock stays at full unless ?detail=.
// In Auto the visitor's dial (detail-dial.js) is the most it shows: a first visit starts light.
const quality = createQuality({ mode: q.get('detail') || (q.get('clock') === 'manual' ? '0' : 'auto'), cap: 1 - readDial(q) });
let knobs = quality.knobs();

const canvas = document.getElementById('gl');
// In Auto the meadow is shown once the first frames have been timed and the level set, so a slow device never sees
// full detail drop away; it fades in over a third of a second.
let revealed = quality.state.mode !== 'auto';
if (!revealed) canvas.style.opacity = '0';
function reveal() {
  revealed = true; performance.mark('grass:revealed');
  canvas.style.transition = 'opacity 0.35s ease'; canvas.style.opacity = '1';
}
const renderer = new THREE.WebGLRenderer({ canvas, antialias: q.get('aa') !== '0', powerPreference: 'high-performance' });
// device pixels per CSS pixel: at most 2 (or the address's dpr), lowered by the detail level unless dpr is given
const DPR_CAP = Math.min(devicePixelRatio, +(q.get('dpr') || 2)), DPR_FIXED = q.has('dpr');
renderer.setPixelRatio(DPR_CAP);
const gl = renderer.getContext();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(48, 1, 0.08, 4000);
const CAMS = {
  // eye 1.45 m over the grass at the hill's foot, looking a little up so the crest sits near the middle of the frame
  home: { pos: [0, terrainH(0, 16) + 1.45, 16], target: [3, terrainH(0, 16) + 1.45 + 2.4, -14] },
  rise: { pos: [-4, terrainH(-4, 20) + 4.2, 20], target: [4, terrainH(4, -20) + 0.5, -20] },
  low: { pos: [1, terrainH(1, 15) + 1.0, 15], target: [2.5, terrainH(2.5, 10.5) + 0.25, 10.5] },
  // close to the tree on the home view's slope
  tree: { pos: [10, terrainH(10, -22) + 1.6, -22], target: [27, terrainH(27, -40) + 6.5, -40] },
};
// A view can also be given as pos=x,h,z&look=x,h,z, heights above the ground there.
const above = (v) => { const [x, h, z] = v.split(',').map(Number); return [x, terrainH(x, z) + h, z]; };
if (q.get('pos') && q.get('look')) CAMS.url = { pos: above(q.get('pos')), target: above(q.get('look')) };
const HOME = CAMS[q.get('pos') ? 'url' : q.get('cam')] || CAMS.home;
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.maxDistance = 60; controls.minDistance = 1; controls.maxPolarAngle = Math.PI * 0.53;
// The eye never goes below the grass tops: dragging or panning stops at this height above the ground there.
const MIN_EYE_HEIGHT = 0.8;
function keepAboveGround() {
  const tg = controls.target, floorT = terrainH(tg.x, tg.z);
  if (tg.y < floorT) tg.y = floorT;
  const p = camera.position, floor = terrainH(p.x, p.z) + MIN_EYE_HEIGHT;
  if (p.y < floor) { p.y = floor; camera.lookAt(tg); }
}
function home() {
  camera.position.set(...HOME.pos); controls.target.set(...HOME.target);
  // a view given in the URL may stand further back than the drag limit
  controls.maxDistance = Math.max(60, camera.position.distanceTo(controls.target) * 1.01);
  controls.update();
}
home();

const BLADE_WIDTH = +(q.get('width') || 0.009);   // half width, metres
const wind = makeWindPicture();
let gust = bakeGust(GUST_SPEED * state.speed);
const shared = {
  uTime: { value: 0 }, windTex: { value: wind.tex },
  windDir: { value: new THREE.Vector2(0.8, -0.6).normalize() }, windTravel: { value: 0 },
  gustTex: { value: gust.tex }, arcTex: { value: makeArcTable() }, slowTex: { value: makeSlowAir() }, gustTravel: { value: 0 }, windStyle: { value: state.style },
  groundRaise: { value: +(q.get('raise') || 0.7) },
  summon: SUMMON,   // wish-study hook: a gust sent by the wish (wish-gust.js)
  windStrength: { value: state.wind }, bladeHeight: { value: 0.6 }, bladeWidth: { value: BLADE_WIDTH },
  fullDensDist: { value: 20 },
  grassRadius: { value: state.reach || 150 }, tileSize: { value: TILE }, windMode: { value: state.windMode },
};

const grass = createGrass(wind.tex, shared, renderer);
performance.mark('grass:meadow-built');
grass.geoms.forEach((g, k) => (g.rowsIndex = k));
grass.meshes.forEach((m) => scene.add(m));
const flowers = createFlowers(shared, grass);
const ground = createGround(shared);
const sky = createSky(shared);
// The trees: built before the first frame on the manual clock (tests and stills), and after the meadow's first frames
// when the page runs on its own, in stages between frames, then faded in (about half a second of building).
const TREES_FIRST = q.get('clock') === 'manual' || q.get('treesfirst') === '1';
let trees = { meshes: [], wind: { step() {}, reset() {} }, drawShade() {}, clearShade() {}, mode: 'building', trees: [] };
scene.add(flowers, ground, sky.mesh);
function adoptTrees(built) { trees = built; scene.add(...built.meshes); performance.mark('grass:trees-built'); }
if (TREES_FIRST) adoptTrees(createTrees(shared));
async function treesLater() {
  const afterFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  // after the meadow is shown (in Auto that waits for the opening level)
  await afterFrame(); await afterFrame();
  while (!revealed) await afterFrame();
  performance.mark('grass:trees-start');
  quality.hold(4000);
  const built = await createTreesAsync(shared, afterFrame);
  // their shade picture starts out as full sun, before any frame can read it
  built.clearShade(renderer);
  // their shaders compile off the main thread where the browser can (three's compileAsync), then they fade in
  const hold = new THREE.Scene();
  hold.add(...built.meshes);
  await Promise.all([renderer.compileAsync(hold, camera), renderer.compileAsync(built.shadeScene, camera)]).catch(() => {});
  built.fade.value = 0;
  adoptTrees(built);
  quality.hold(1500);
}
const cpu = createCpuGrass(shared, wind.data);
const airWind = { dir: shared.windDir.value, gust: () => gust, travel: () => shared.gustTravel.value,
  speed: () => gustSpeedNow(t) / GUST_SPEED, strength: () => state.wind, style: () => state.style };
const air = createAir(airWind);
scene.add(air.group);
// the hand (?hand=0 leaves it out) and the sound (?sound=0 leaves out the speaker and its dials)
const touch = TOUCH_ON ? createTouch({ renderer, camera, controls, canvas }) : null;
if (touch) scene.add(touch.mesh);
const sound = q.get('sound') === '0' ? null : createSound({ camera, touch, air: () => treeEnv(t, shared.gustTravel.value), speed: () => state.speed });
// the wish (wish.js; ?wish=0 leaves it out): the pray button, the word, its petals on the same air, the sent gust
const wish = q.get('wish') === '0' ? null : createWish({ wind: airWind, air, camera, controls, canvas });
if (wish) scene.add(wish.group);

const overlayCanvas = document.getElementById('overlay');
const overlay = createOverlay(overlayCanvas, wind.data);

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  overlay.resize();
  dirty = true;
}
let dirty = true, lastKey = '';
addEventListener('resize', resize);

const live = { blades: 0, grassTris: 0, tiles: [], considered: 0, flowerOffset: 0, flowerTiles: 0 };
const prevCam = new THREE.Matrix4();
// At rest the view controls still rewrite the camera with rounding noise (1e-16) every frame; the tile list (and its
// upload) is only redone for a real move.
function camMoved() {
  const a = prevCam.elements, b = camera.matrixWorld.elements;
  for (let i = 0; i < 16; i++) if (Math.abs(a[i] - b[i]) > 1e-7) return true;
  return false;
}

// Reach 0 = auto: 150 m from any height. The bare ground past the blades reads as smooth paint, and from eye height
// the home view's hill runs to its crest at about 150 m, so the blades carry the slope all the way up.
function reachNow() {
  return state.reach > 0 ? state.reach : knobs.reach;
}
function layoutGrass() {
  const B0 = Math.max(1, Math.round(state.density * knobs.densK * TILE * TILE));
  // CSS pixel size in radians at the screen centre; bladeWidth is a half width
  const pxAngle = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, innerHeight);
  const fullDist = (2 * shared.bladeWidth.value) / ((MIN_BLADE_PX_Q ?? knobs.minPx) * pxAngle);
  shared.fullDensDist.value = fullDist;
  const reach = reachNow();
  const counts = groupCounts(B0, state.falloff, fullDist, reach, BLEND);
  shared.grassRadius.value = reach;
  const key = `${B0}|${state.cull}|${state.falloff}|${reach}|${camera.fov}`;
  if (dirty || key !== lastKey || camMoved()) {
    const r = buildTileList(camera, reach, state.cull, grass.tileData, grass.TEX_W, BLEND);
    grass.tileTex.needsUpdate = true;
    live.tiles = r.n; live.considered = r.considered; live.flowerOffset = r.flowerOffset; live.flowerTiles = r.flowerTiles;
    prevCam.copy(camera.matrixWorld); lastKey = key; dirty = false;
  }
  let offset = 0, blades = 0, tris = 0;
  grass.meshes.forEach((m, k) => {
    const g = grass.geometryFor(k, state.lod, state.pack, knobs.near13);
    m.geometry = g;
    const n = live.tiles[k] * counts[k];
    g.instanceCount = Math.ceil(n / g.pack);
    const u = m.material.uniforms;
    u.tileOffset.value = offset; u.tilesInGroup.value = live.tiles[k];
    u.bladesPerTile.value = counts[k]; u.bladesFull.value = B0; u.pack.value = g.pack;
    u.useFalloff.value = state.falloff ? 1 : 0;
    // with blend off a tile sits in one group only, so the shader's range test must let every blade through
    [u.groupNear.value, u.groupFar.value] = BLEND > 0 ? groupRange(k) : [-1e9, 1e9]; u.groupBlend.value = BLEND;
    u.widthMul.value = g.widthMul;
    offset += live.tiles[k];
    blades += n;
    tris += n * g.bladeTris;
  });
  flowers.material.uniforms.tileOffset.value = live.flowerOffset;
  flowers.geometry.instanceCount = live.flowerTiles * flowers.material.uniforms.perTile.value;
  live.blades = blades; live.grassTris = tris;
}

let cpuBuiltFor = -1;
function layoutCpu() {
  const n = Math.min(400000, Math.round(state.density * 40 * 40));
  if (n !== cpuBuiltFor) {
    scene.add(cpu.build(n, HOME.target[0], HOME.target[2] + 6));
    cpuBuiltFor = n;
  }
  cpu.update(shared.uTime.value, shared.windDir.value, shared.windTravel.value, state.wind);
  live.blades = n; live.grassTris = n * cpu.trisPerBlade; live.tiles = live.tiles.map(() => 0);
}

let t = 0;
// The springy wind's speed rises and falls with the mood of the air over the middle of the field (styles 2, 3), by
// about -45% in a lull to +15%; the gusts slide by speed x frame time, so they speed up and slow down smoothly.
function gustSpeedNow(time) {
  const k = state.style >= 2 ? 0.55 + 0.45 * mood(0, 0, time, shared.windDir.value) / 0.8 : 1;
  return GUST_SPEED * state.speed * k;
}
// Jumping the clock puts the gusts where the varying speed would have carried them (summed in 0.02 s steps).
function travelAt(v) {
  let travel = 0;
  const n = Math.ceil(v / 0.02), h = v / Math.max(n, 1);
  for (let k = 0; k < n; k++) travel += gustSpeedNow((k + 0.5) * h) * h;
  return travel;
}
// The air the trees' springs read at time tt (the gusts' slide given, or worked out).
const treeEnv = (tt, travel) => ({ t: tt, dir: shared.windDir.value, travel, windTravel: tt * BEFORE_SPEED * state.speed,
  style: state.style, strength: state.wind, gust: gust.out, windData: wind.data });
// A jump of the clock lets the trees' springs run through the 20 s before it, so they arrive already swaying.
function warmTrees(v) {
  trees.wind.reset();
  const h = 1 / 60;
  let tt = Math.max(0, v - 20), travel = travelAt(tt);
  while (tt < v - 1e-6) {
    const dt = Math.min(h, v - tt);
    travel += gustSpeedNow(tt + dt / 2) * dt; tt += dt;
    trees.wind.step(dt, treeEnv(tt, travel));
  }
}
function setClock(v) {
  t = v;
  setCloudDrift(v);
  shared.windTravel.value = v * BEFORE_SPEED * state.speed;
  shared.gustTravel.value = travelAt(v);
  warmTrees(v);
}
// The cloud picture slides downwind on the page clock (the drift is subtracted from its coordinates, so it runs
// against the wind); the colour of fresh sun compares it with a few seconds ago. CLOUD_T0 picks where it starts.
const FRESH_S = 4, CLOUD_T0 = +(q.get('cloudt0') || 90);
function setCloudDrift(tt) {
  const w = shared.windDir.value, k = -state.cloudSpeed * CLOUD.speed;
  LIGHT_UNIFORMS.cloudDrift.value.set(w.x, w.y).multiplyScalar(k * (tt + CLOUD_T0));
  LIGHT_UNIFORMS.cloudDriftPast.value.set(w.x, w.y).multiplyScalar(k * (tt + CLOUD_T0 - FRESH_S));
  LIGHT_UNIFORMS.prismK.value = state.prism ? state.prismK : 0;
  LIGHT_UNIFORMS.cloudShadowK.value = state.cloudShadows ? 1 : 0;
}
// cost probe (tools/perf.mjs): parts switched off by name for a frame-time split
const probe = { hide: new Set() };
const parts = { ground, flowers, sky: sky.mesh, get bark() { return trees.meshes[0]; }, get leaves() { return trees.meshes[1]; }, air: air.group, hand: touch?.mesh,
  ...Object.fromEntries(grass.meshes.map((m, k) => [`g${k}`, m])) };
const TREE_DBG = +(q.get('treedbg') || 0), SHADE_EVERY_Q = q.has('shadeevery') ? +q.get('shadeevery') : null;
// stand-in for a slower GPU (tools/perf.mjs): the whole scene drawn this many times a frame, the same picture
let GPU_LOAD = Math.max(1, Math.round(+(q.get('gpuload') || 1)));
let shadeDrawn = false, frameNo = 0;
let rebakeFor = state.speed;
// Device pixels are capped by count as well as by ratio: a 5K or 6K screen at full ratio is 15 to 20 million pixels,
// cheap on some GPUs and dear on others. This is a 4K frame.
const MAX_PIXELS = 3840 * 2160;
function applyKnobs() {
  knobs = quality.knobs();
  shared.bladeWidth.value = BLADE_WIDTH * knobs.widthK;
  const byCount = Math.floor(Math.sqrt(MAX_PIXELS / Math.max(1, innerWidth * innerHeight)) * 20) / 20;
  const dpr = DPR_FIXED ? DPR_CAP : Math.min(DPR_CAP, knobs.dpr, byCount);
  if (dpr !== renderer.getPixelRatio()) { renderer.setPixelRatio(dpr); resize(); }
}
function frame(dt) {
  frameNo++;
  applyKnobs();
  // a new speed re-bakes the spring answer so the blades keep their own frequency (about 20 ms, once)
  if (state.speed !== rebakeFor) { rebakeFor = state.speed; gust = bakeGust(GUST_SPEED * state.speed, gust.tex); }
  shared.gustTravel.value += gustSpeedNow(t + dt / 2) * dt;
  shared.windTravel.value += BEFORE_SPEED * state.speed * dt;
  t += dt;
  shared.uTime.value = t;
  setCloudDrift(t);
  const w0 = performance.now();
  if (trees.fade && trees.fade.value < 1) trees.fade.value = Math.min(1, trees.fade.value + dt / 0.6);
  trees.wind.step(dt, treeEnv(t, shared.gustTravel.value));
  perf.treeMs = perf.treeMs * 0.9 + (performance.now() - w0) * 0.1;
  shared.windStyle.value = state.style;
  shared.windStrength.value = state.wind;
  shared.windMode.value = state.windMode;
  LIGHT_UNIFORMS.viewMode.value = state.view === 'wind' ? 2 : 0;
  controls.update();
  // while the wish's eye follows a petal it writes the camera here, after the controls; the tile list's move test reads
  // the camera's matrix, so it is brought up to date here rather than left to the controls' or the hand's own update
  if (wish && wish.step(dt, t, state.view !== 'wind', knobs.petals)) camera.updateMatrixWorld();
  keepAboveGround();
  // the hand and the grass's memory of it (touch.js); may bring the eye down when the cue is pressed
  if (touch) { const h0 = performance.now(); touch.step(dt, t); perf.touchMs = perf.touchMs * 0.9 + (performance.now() - h0) * 0.1; }
  grass.meshes.forEach((m, k) => (m.visible = !state.cpu && (state.onlyGroup < 0 || state.onlyGroup === k)));
  flowers.visible = !state.cpu;
  air.group.visible = state.air && !state.cpu && state.view !== 'wind';
  if (air.group.visible) { const a0 = performance.now(); air.step(dt, t, camera, knobs.petals); perf.airMs = perf.airMs * 0.9 + (performance.now() - a0) * 0.1; }
  if (cpu.mesh) cpu.mesh.visible = state.cpu;
  if (state.cpu) layoutCpu(); else layoutGrass();
  // cost probe ?treedbg=bits: 1 shade picture drawn once only, 2 no canopy, 4 no bark
  trees.meshes.forEach((m, k) => (m.visible = state.trees && !(TREE_DBG & (k === 1 ? 2 : 4))));
  // the soft shade picture is redrawn every SHADE_EVERY frames: each redraw costs a render-target switch (about
  // 1.5 ms on this GPU), and the crowns sway slowly
  if (state.trees && !probe.hide.has('shade') && !((TREE_DBG & 1) && shadeDrawn) && (frameNo % (SHADE_EVERY_Q ?? knobs.shadeEvery) === 0 || !shadeDrawn)) {
    for (let k = 0; k < GPU_LOAD; k++) trees.drawShade(renderer, camera);
    shadeDrawn = true;
  }
  else if (!state.trees) trees.clearShade(renderer);
  if (probe.hide.size) for (const [k, o] of Object.entries(parts)) if (o && probe.hide.has(k)) o.visible = false;
  camera.updateMatrixWorld();
  renderer.render(scene, camera);
  for (let k = 1; k < GPU_LOAD; k++) renderer.render(scene, camera);
  if (frameNo === 1) performance.mark('grass:first-render');
  overlay.draw(state.view, t, { dir: shared.windDir.value, travel: shared.windTravel.value, strength: state.wind,
    style: state.style, gust, gustTravel: shared.gustTravel.value,
    halfWidthToHeight: shared.bladeWidth.value / shared.bladeHeight.value }, grass.geoms);
  if (sound) sound.step(dt);
}

// Live numbers: rAF frame rate (capped by the display) and the CPU time of our own frame work.
const perf = { fps: 0, cpuMs: 0, frames: 0, acc: 0, cpuAcc: 0, airMs: 0, treeMs: 0, touchMs: 0 };
let last = performance.now(), running = q.get('clock') !== 'manual';
const px = new Uint8Array(4);
// The display's own frame interval (the quickest tenth of recent callbacks), so a 120 Hz display draws every other one.
const rafGaps = [];
let lastRaf = performance.now(), rafNo = 0;
let displayNow = 1000 / 60;
function displayMs(now) {
  rafGaps.push(now - lastRaf); lastRaf = now;
  if (rafGaps.length > 40) rafGaps.shift();
  if (rafGaps.length >= 10 && rafNo % 10 === 0) displayNow = [...rafGaps].sort((a, b) => a - b)[Math.floor(rafGaps.length / 10)];
  return displayNow;
}
function loop(now) {
  if (!running) return;
  // at most 60 drawn a second (30 when the watcher halves the rate): the other display frames are skipped
  if (++rafNo % quality.drawEvery(displayMs(now)) !== 0) { requestAnimationFrame(loop); return; }
  if (frameNo === 1) performance.mark('grass:first-shown');
  const gap = now - last, dt = Math.min(0.1, gap / 1000); last = now;
  // the detail watcher sees every shown frame; now and then it asks for one frame timed to the GPU
  const timeIt = quality.tick(gap);
  const c0 = performance.now();
  frame(dt);
  const c1 = performance.now();
  if (timeIt) { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); quality.probed(performance.now() - c0); }
  if (!revealed && (quality.state.status !== 'starting' || frameNo > 40)) reveal();
  perf.cpuAcc += c1 - c0; perf.frames++; perf.acc += dt;
  if (perf.acc >= 0.5) {
    perf.fps = perf.frames / perf.acc; perf.cpuMs = perf.cpuAcc / perf.frames;
    perf.frames = 0; perf.acc = 0; perf.cpuAcc = 0;
    panel.update();
    if (readout) readout.update();
  }
  requestAnimationFrame(loop);
}

const info = () => ({
  blades: live.blades, grassTriangles: live.grassTris, triangles: renderer.info.render.triangles,
  calls: renderer.info.render.calls, tiles: live.tiles.slice(),
  // the panel's tile counts by the distances it has always shown (metres)
  tileRanges: [0, 10, 30, 60, 90, 120].map((a, i, e) => live.tiles.reduce((n, c, g) => n + (groupNearEdge(g) >= a && groupNearEdge(g) < (e[i + 1] ?? 1e9) ? c : 0), 0)), fps: perf.fps, cpuMs: perf.cpuMs, airMs: perf.airMs, treeMs: perf.treeMs, tree: trees.mode,
  style: state.style, reach: reachNow(), gustSpeed: gustSpeedNow(t),
  pixels: [renderer.domElement.width, renderer.domElement.height],
  detail: { mode: quality.state.mode, rate: 60 / quality.state.rateDiv, level: +quality.state.level.toFixed(3), target: quality.state.target, status: quality.state.status, text: quality.describe(), why: quality.why(), knobs: { ...knobs, minPx: MIN_BLADE_PX_Q ?? knobs.minPx, dpr: renderer.getPixelRatio() } },
});
const panel = initPanel(state, info, () => { dirty = true; }, quality);
const detailDial = q.get('panel') === '0' && !q.has('dial') ? null : createDetailDial({ quality, changed: () => { dirty = true; } });
// ?stats=1: what the page sees on this machine (stats.js), for a screenshot from a machine we cannot test on
const readout = q.get('stats') === '1' ? createStats({ renderer, read: () => ({ fps: perf.fps, cpuMs: perf.cpuMs, timedMs: quality.state.probeMs,
  displayMs: displayNow, rate: 60 / quality.state.rateDiv, detail: quality.describe(), why: quality.why(), blades: live.blades }) }) : null;

// Bench: fixed camera and clock, every frame forced to finish on the GPU (1-pixel read), so the time is the
// whole frame's cost and not the display's refresh. Slightly pessimistic: the read stops CPU and GPU overlapping.
function syncFrame(dt) {
  const t0 = performance.now();
  frame(dt);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return performance.now() - t0;
}
function bench(opts = {}, frames = 90) {
  Object.assign(state, opts);
  panel.sync();
  home(); dirty = true;
  const saved = t;
  setClock(10);
  for (let k = 0; k < 20; k++) syncFrame(1 / 60);
  const ms = [];
  for (let k = 0; k < frames; k++) ms.push(syncFrame(1 / 60));
  ms.sort((a, b) => a - b);
  setClock(saved);
  return { ...opts, medianMs: +ms[frames >> 1].toFixed(2), p90Ms: +ms[Math.floor(frames * 0.9)].toFixed(2), ...info() };
}

window.grass = {
  probe, parts, scene, frame, gl, quality, setGpuLoad(k) { GPU_LOAD = Math.max(1, Math.round(k)); },
  touch, sound, perf, get trees() { return trees; }, state, bench, info, home, camera, controls, shared, renderer, light: LIGHT_UNIFORMS, sky, get gust() { return gust; }, air,
  setState(o) { Object.assign(state, o); panel.sync(); dirty = true; },
  step(dt = 1 / 30) { frame(dt); panel.update(); return t; },
  setTime(v) { setClock(v); },
  stop() { running = false; }, start() { if (!running) { running = true; last = lastRaf = performance.now(); requestAnimationFrame(loop); } },
};

if (q.get('panel') === '0') document.getElementById('panel').style.display = 'none';
resize();
requestAnimationFrame(loop);
if (!running) frame(0);
if (!TREES_FIRST) treesLater();
