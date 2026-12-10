import { DETAIL_NAMES } from './quality.js';

// The small panel: view switch (a sliding segmented control), live numbers, wind style and dials, reach, things in the air, the prism colour,
// density, and the drawing methods to compare.
const DENS_MIN = 10, DENS_MAX = 5000;
const PANEL_STARTS_OPEN = false;   // the published copy sets this to false
const toSlider = (d) => Math.round((1000 * Math.log(d / DENS_MIN)) / Math.log(DENS_MAX / DENS_MIN));
const fromSlider = (v) => Math.round(DENS_MIN * Math.pow(DENS_MAX / DENS_MIN, v / 1000));

// Sliders show their fill up to the thumb through --f (0..1); any range in the panel, including ones added later.
function paintRange(el) {
  const lo = +el.min || 0, hi = el.max === '' ? 100 : +el.max, f = hi > lo ? (+el.value - lo) / (hi - lo) : 0;
  if (el.dataset.f !== el.value) { el.dataset.f = el.value; el.style.setProperty('--f', f.toFixed(4)); }
}

const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)} M` : n >= 1e4 ? `${Math.round(n / 1e3)} k` : `${Math.round(n)}`);

export function initPanel(state, info, changed, quality) {
  const $ = (id) => document.getElementById(id);
  const views = [...document.querySelectorAll('[data-view]')];
  const dens = $('density'), windR = $('wind');
  const boxes = { lod: $('optLod'), pack: $('optPack'), cull: $('optCull'), falloff: $('optFalloff'), cpu: $('optCpu') };
  const windSrc = $('optWindSrc');
  const style = $('style'), speed = $('speed'), reach = $('reach'), air = $('air'), prism = $('prism'), prismK = $('prismK'), shadows = $('cloudShadow');
  // the speed dial shows the style's own speed in m/s (before slid at 6.5 m/s, the springy gusts at 3.2 m/s)
  const baseSpeed = () => (state.style === 0 ? 6.5 : 3.2);

  // detail: Auto (follows the device) or a level he fixes
  const detail = $('detail');
  detail.innerHTML = DETAIL_NAMES.map(([v, name]) => `<option value="${v}">${name}</option>`).join('');
  detail.addEventListener('change', () => { quality.setMode(detail.value); changed(); });

  const panel = $('panel'), ranges = panel.getElementsByTagName('input');
  const paintRanges = () => { for (const el of ranges) if (el.type === 'range') paintRange(el); };
  panel.addEventListener('input', (e) => { if (e.target.type === 'range') paintRange(e.target); });

  function sync() {
    views.forEach((b) => { const on = b.dataset.view === state.view; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    views[0].parentElement.style.setProperty('--seg', Math.max(0, views.findIndex((b) => b.dataset.view === state.view)));
    dens.value = toSlider(state.density); $('densVal').textContent = `${state.density} / m²`;
    windR.value = Math.round(state.wind * 100); $('windVal').textContent = state.wind.toFixed(2);
    for (const [k, el] of Object.entries(boxes)) el.checked = !!state[k];
    windSrc.value = String(state.windMode);
    detail.value = quality.state.mode === 'auto' ? 'auto' : String(quality.state.mode);
    style.value = String(state.style); reach.value = String(state.reach); air.checked = !!state.air;
    speed.value = Math.round(state.speed * 100); $('speedVal').textContent = `${(baseSpeed() * state.speed).toFixed(1)} m/s`;
    shadows.checked = !!state.cloudShadows; prism.checked = !!state.prism; prismK.value = Math.round(state.prismK * 100); $('prismVal').textContent = state.prismK.toFixed(2);
    document.body.dataset.view = state.view;
    paintRanges();
  }
  views.forEach((b) => b.addEventListener('click', () => { state.view = b.dataset.view; sync(); }));
  dens.addEventListener('input', () => { state.density = fromSlider(+dens.value); sync(); changed(); });
  windR.addEventListener('input', () => { state.wind = +windR.value / 100; sync(); });
  for (const [k, el] of Object.entries(boxes)) el.addEventListener('change', () => { state[k] = el.checked; changed(); });
  windSrc.addEventListener('change', () => { state.windMode = +windSrc.value; });
  style.addEventListener('change', () => { state.style = +style.value; sync(); });
  // the springy picture is re-baked for a new speed, so it is applied when the dial is let go
  speed.addEventListener('input', () => { $('speedVal').textContent = `${(baseSpeed() * speed.value / 100).toFixed(1)} m/s`; });
  speed.addEventListener('change', () => { state.speed = +speed.value / 100; sync(); });
  reach.addEventListener('change', () => { state.reach = +reach.value; sync(); changed(); });
  air.addEventListener('change', () => { state.air = air.checked; });
  prism.addEventListener('change', () => { state.prism = prism.checked; });
  shadows.addEventListener('change', () => { state.cloudShadows = shadows.checked; });
  prismK.addEventListener('input', () => { state.prismK = +prismK.value / 100; state.prism = true; sync(); });
  addEventListener('keydown', (e) => {
    const v = { 1: 'field', 2: 'blade', 3: 'wind' }[e.key];
    if (v) { state.view = v; sync(); }
  });
  $('fold').addEventListener('click', () => {
    const folded = panel.classList.toggle('folded'), b = $('fold');
    b.title = folded ? 'Unfold' : 'Fold'; b.setAttribute('aria-expanded', !folded);
  });
  // How the panel starts: ?panel=open or ?panel=folded, else PANEL_STARTS_OPEN, and always folded on a narrow screen
  // (it would cover most of a phone).
  const want = new URLSearchParams(location.search).get('panel');
  const startOpen = want === 'open' || (want !== 'folded' && PANEL_STARTS_OPEN && innerWidth >= 700);
  if (!startOpen) $('fold').click();

  function update() {
    const s = info();
    $('sBlades').textContent = fmt(s.blades);
    $('sTris').textContent = fmt(s.triangles);
    $('sCalls').textContent = s.calls;
    $('sFps').textContent = s.fps > 0 ? s.fps.toFixed(0) : '–';
    $('sCpu').textContent = s.fps > 0 ? `${s.cpuMs.toFixed(1)} ms` : '–';
    $('sTiles').textContent = state.cpu ? 'one patch' : s.tileRanges.join(' · ');
    $('sDetail').textContent = s.detail.text; $('sDetail').title = s.detail.why;
    $('sPix').textContent = `${s.pixels[0]}×${s.pixels[1]}`;
    $('sReach').textContent = `${s.reach} m`;
    paintRanges();
    $('sWind').textContent = state.style === 0 ? `${(6.5 * state.speed).toFixed(1)} m/s steady` : `${s.gustSpeed.toFixed(1)} m/s`;
  }
  sync();
  // the view thumb slides only after the first paint, so a view given in the address does not animate in
  requestAnimationFrame(() => requestAnimationFrame(() => panel.classList.add('ready')));
  return { sync, update };
}
