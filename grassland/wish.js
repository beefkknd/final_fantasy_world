// A wish on the wind. A small button beside the speaker writes the word in brush ink a little ahead of the eye; it
// floats up, turns into petals and goes with the page's own wind, and the eye goes with one petal until it leaves,
// then comes back. A few drifts of others' petals are already in the air further off, more (gently, never crowding)
// as more people have sent one. Hooks in main.js: create (with the air's wind object and the air) and step after
// controls.update(); step returns true while the eye is the wish's.
import { makeWishAir } from './wish-air.js';
import { createFlight } from './wish-flight.js';
import { createFollow } from './wish-camera.js';
import { loadWord, strokeAngles } from './wish-word.js';
import { createWishCount } from './wish-count.js';
import { createWishUi } from './wish-ui.js';
import * as THREE from 'three';

// others' drifts for n people: 1 -> 2, 10 -> 5, 100 and more -> 7; unknown -> 2; nobody yet -> none
export const othersFor = (n) => (n === null ? 2 : n <= 0 ? 0 : Math.min(7, Math.ceil(1.2 * Math.log2(1 + n))));

// wind: the object air.js is given; air: what createAir returned (its plastic sheet); camera, controls, canvas: the page's
export function createWish({ wind, air, camera, controls, canvas }) {
  const group = new THREE.Group();
  const count = createWishCount();
  const follow = createFollow({ camera, controls, canvas });
  let flight = null, pending = 0, wanted = null, placed = false, watchFor = null, clock = 0;
  const ui = createWishUi({ count, onRelease: () => pending++ });
  count.read().then((n) => { ui.show(n); wanted = othersFor(n); });
  loadWord().then(async (word) => {
    const mask = await new THREE.TextureLoader().loadAsync(word.maskUrl);
    mask.anisotropy = 8;
    flight = createFlight(makeWishAir(wind), { ...word, mask, strokes: strokeAngles(mask.image, word.points) });
    group.add(flight.group);
    ui.credit(word.credit, new URL('./wish-word-OFL.txt', import.meta.url).href);
  }).catch((e) => console.error('wish: the word could not load', e));

  // share: the part of a new word's petals made (the page's detail level; 1 at full detail)
  function step(dt, t, visible, share = 1) {
    clock = t;
    group.visible = visible;
    if (!flight) return false;
    if (!placed && wanted !== null) { flight.setOthers(wanted, camera, wind.dir, t > 0.5); placed = true; }
    for (; pending > 0; pending--) {
      const w = flight.release(camera, share);
      // the eye goes with this one's petal unless it is already away with another
      if (!follow.active() && !watchFor) watchFor = w.hero;
    }
    flight.step(dt, t, camera, wind.dir);
    if (watchFor && watchFor.loose) {
      const o = watchFor;
      watchFor = null;
      follow.start(() => (o.dead ? null : { p: o.p, v: o.v, leaving: o.hero.leaving >= 0 }));
    }
    const driving = follow.step(dt);
    keepSheetAway();
    return driving;
  }
  // The page's loose plastic sheet (air.js) would drift through the follow on the same wind: while the eye is away
  // it is hidden the first moment it is out of the picture, and given back once the eye is home and it is out of the
  // picture again, so it never pops.
  const ndc = new THREE.Vector3();
  let sheetHidden = false;
  function keepSheetAway() {
    const sheet = air?.sheet, at = air?.bag;
    if (!sheet || !at) return;
    ndc.copy(at).project(camera);
    const out = ndc.z > 1 || Math.abs(ndc.x) > 1.2 || Math.abs(ndc.y) > 1.2;
    if (!out) return;
    if (follow.active() && !sheetHidden) { sheet.visible = false; sheetHidden = true; }
    else if (!follow.active() && sheetHidden) { sheet.visible = true; sheetHidden = false; }
  }
  const api = { group, step, sheetHidden: () => sheetHidden, release: () => { pending++; }, flight: () => flight, follow, count, ui, get clock() { return clock; } };
  window.wish = api;   // handle for the probes
  return api;
}
