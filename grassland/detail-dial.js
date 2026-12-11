// The visitor's detail dial: a small round button above the speaker that opens a short slider. The page starts light
// and the visitor may raise it; the dial is a ceiling, so the watcher (quality.js) still lowers detail under it when
// frames come late. The choice is remembered on this device.
const KEY = 'meadow-detail-dial';
export const DIAL_DEFAULT = 0.3;   // share of full detail a first visit starts at (about the load of the panel's "Low")

// the dial's starting value, 0 (lowest) to 1 (full): the address (?dial=), else what this visitor chose, else the default
export function readDial(q) {
  const ok = (v) => v !== null && v !== '' && Number.isFinite(+v);
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* storage switched off: the default */ }
  const v = ok(q.get('dial')) ? +q.get('dial') : ok(saved) ? +saved : DIAL_DEFAULT;
  return Math.min(1, Math.max(0, v));
}

const ICON = '<path d="M5.2 16.5a8 8 0 1 1 13.6 0" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>'
  + '<path class="needle" d="M12 13.2V7.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>'
  + '<circle cx="12" cy="13.2" r="1.5" fill="currentColor"/>';

// the speaker's and the wish button's own look, so the three read as one set
const STYLE = `
#detailBtn { position: fixed; left: 14px; bottom: 56px; width: 34px; height: 34px; padding: 0; border: 0; border-radius: 50%; cursor: pointer;
  color: var(--label2, rgba(235, 235, 245, 0.64)); background: var(--mat-bg, rgba(26, 29, 34, 0.5)); box-shadow: var(--mat-edge);
  backdrop-filter: var(--mat-blur, blur(26px)); -webkit-backdrop-filter: var(--mat-blur, blur(26px));
  transition: scale 0.14s ease, color 0.2s ease; }
#detailBtn:hover, #detailBtn.open { color: var(--label, rgba(255, 255, 255, 0.94)); }
#detailBtn:active { scale: 0.94; }
#detailBtn:focus { outline: none; }
#detailBtn:focus-visible { outline: 3px solid var(--ring, rgba(226, 195, 111, 0.6)); outline-offset: 1px; }
#detailBtn svg { width: 20px; height: 20px; display: block; margin: auto; }
#detailBtn .needle { transform-origin: 12px 13.2px; rotate: var(--turn, 0deg); transition: rotate 0.25s ease; }
#detailPop { position: fixed; left: 56px; bottom: 56px; height: 34px; box-sizing: border-box; padding: 0 14px; border-radius: 17px;
  display: flex; align-items: center; gap: 10px; white-space: nowrap; user-select: none; color-scheme: dark;
  color: var(--label, rgba(255, 255, 255, 0.94)); font: 500 12px/1 system-ui, -apple-system, "SF Pro Text", sans-serif;
  -webkit-font-smoothing: antialiased; font-variant-numeric: tabular-nums;
  background: var(--mat-bg, rgba(26, 29, 34, 0.5)); box-shadow: var(--mat-edge);
  backdrop-filter: var(--mat-blur, blur(26px)); -webkit-backdrop-filter: var(--mat-blur, blur(26px));
  opacity: 0; translate: -6px 0; pointer-events: none; visibility: hidden;
  transition: opacity 0.2s ease, translate 0.25s var(--ease, ease), visibility 0s 0.25s; }
#detailPop.open { opacity: 1; translate: 0 0; pointer-events: auto; visibility: visible; transition-delay: 0s; }
#detailPop input { width: 132px; margin: 0; accent-color: var(--accent, #e2c36f); cursor: pointer; }
#detailPop .now { min-width: 86px; color: var(--label2, rgba(235, 235, 245, 0.64)); font-weight: 400; }
@media (max-width: 480px) { #detailPop { left: 14px; bottom: 98px; } #detailPop .now { min-width: 0; } }
@media (prefers-reduced-motion: reduce) { #detailBtn, #detailBtn .needle, #detailPop { transition-duration: 0s; } #detailBtn:active { scale: 1; } }`;

// quality: the watcher (quality.js); changed(): the page's "redraw the panel" hook
export function createDetailDial({ quality, changed = () => {} }) {
  const style = document.createElement('style'); style.textContent = STYLE; document.head.appendChild(style);
  const btn = document.createElement('button');
  btn.id = 'detailBtn'; btn.title = 'Detail'; btn.setAttribute('aria-label', 'Detail'); btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON}</svg>`;
  const pop = document.createElement('div');
  pop.id = 'detailPop';
  pop.innerHTML = '<span>Detail</span><input type="range" min="0" max="100" step="5" aria-label="Detail"><span class="now"></span>';
  document.body.append(btn, pop);
  const slider = pop.querySelector('input'), nowEl = pop.querySelector('.now');

  // what the page is set to: the dial in Auto, the fixed level when the panel holds one
  const shown = () => (quality.state.mode === 'auto' ? 1 - quality.state.cap : 1 - quality.state.level);
  function paint() {
    const d = shown(), drawn = 1 - quality.state.level;
    slider.value = String(Math.round(d * 100));
    btn.style.setProperty('--turn', `${Math.round((d - 0.5) * 220)}deg`);
    // the page holding less than the dial allows is said plainly, so a raised dial that shows no change explains itself
    const held = quality.state.mode === 'auto' && drawn < d - 0.03;
    nowEl.textContent = held ? `${Math.round(d * 100)}% · holding ${Math.round(drawn * 100)}%` : `${Math.round(d * 100)}%`;
    nowEl.title = quality.why();
  }
  let timer = 0;
  function open(on) {
    pop.classList.toggle('open', on); btn.classList.toggle('open', on); btn.setAttribute('aria-expanded', String(on));
    clearInterval(timer);
    if (on) { paint(); timer = setInterval(paint, 500); }
  }
  btn.addEventListener('click', () => open(!pop.classList.contains('open')));
  slider.addEventListener('input', () => {
    const d = +slider.value / 100;
    if (quality.state.mode !== 'auto') quality.setMode('auto');
    quality.setCap(1 - d);
    try { localStorage.setItem(KEY, String(d)); } catch { /* storage switched off: the choice lasts this visit */ }
    paint(); changed();
  });
  addEventListener('pointerdown', (e) => { if (!(e.target instanceof Node && (pop.contains(e.target) || btn.contains(e.target)))) open(false); }, true);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') open(false); });
  paint();
  return { el: btn, pop, paint };
}
