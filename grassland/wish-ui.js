// The wish button: a twin of the speaker (same size, round frosted material, glyph style, hover, press and focus),
// right beside it, with praying hands; how many people have sent one is a small quiet number just to its right.
// A dedication under the word, the name large enough to be seen, with its meaning for readers who do not read Chinese, and the
// lettering's credit beside the piano's. Each press also goes out as a window event 'wish:release' ({ detail: { mine: true } }) for the sound.
export const DEDICATION = 'For Jackie · go well on your way';   // '' leaves it out

// two hands pressed together, fingers up, drawn like the speaker: filled shapes and 1.4 strokes on a 24 grid
const ICON = '<path d="M11.5 3.2C10.3 4.2 9.6 6.2 9.2 8.4L8.3 12.6C8 14 7.2 15.2 6.2 16.2L8.9 19C10.3 17.8 11.2 16.6 11.5 15.4Z" fill="currentColor"/>'
  + '<path d="M12.5 3.2C13.7 4.2 14.4 6.2 14.8 8.4L15.7 12.6C16 14 16.8 15.2 17.8 16.2L15.1 19C13.7 17.8 12.8 16.6 12.5 15.4Z" fill="currentColor"/>'
  + '<path d="M5 17.4l3 3.1M19 17.4l-3 3.1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>';

// the speaker's own look (index.html :root #soundBtn and sound.js), so the two read as a pair
const STYLE = `
#wishBtn { position: fixed; left: 56px; bottom: 14px; width: 34px; height: 34px; padding: 0; border: 0; border-radius: 50%; cursor: pointer;
  color: var(--label2, rgba(235, 235, 245, 0.64)); background: var(--mat-bg, rgba(26, 29, 34, 0.5)); box-shadow: var(--mat-edge);
  backdrop-filter: var(--mat-blur, blur(26px)); -webkit-backdrop-filter: var(--mat-blur, blur(26px));
  transition: scale 0.14s ease, color 0.2s ease; }
#wishBtn:hover { color: var(--label, rgba(255, 255, 255, 0.94)); }
#wishBtn:active { scale: 0.94; }
#wishBtn:focus { outline: none; }
#wishBtn:focus-visible { outline: 3px solid var(--ring, rgba(226, 195, 111, 0.6)); outline-offset: 1px; }
#wishBtn svg { width: 20px; height: 20px; display: block; margin: auto; }
#wishCount { position: fixed; left: 96px; bottom: 14px; height: 34px; line-height: 34px; pointer-events: none;
  color: var(--label2, rgba(235, 235, 245, 0.64)); font: 500 11.5px/34px system-ui, -apple-system, "SF Pro Text", sans-serif;
  font-variant-numeric: tabular-nums; letter-spacing: 0.02em; -webkit-font-smoothing: antialiased;
  text-shadow: 0 0 6px rgba(0, 0, 0, 0.55), 0 1px 2px rgba(0, 0, 0, 0.45); }
#wishCount:empty { display: none; }
#wishWords { position: fixed; left: 0; right: 0; top: 67%; padding: 0 16px; text-align: center; pointer-events: none; opacity: 0;
  color: #fff; font: 400 16px/1.4 system-ui, -apple-system, "Helvetica Neue", sans-serif; letter-spacing: 0.08em;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.55), 0 0 14px rgba(0, 0, 0, 0.45); transition: opacity 4.5s ease-in-out; }
#wishWords .name { display: block; font-size: clamp(30px, 4.6vw, 46px); font-weight: 600; letter-spacing: 0.04em; line-height: 1.2; }
#wishWords .rest { display: block; margin-top: 2px; color: rgba(255, 255, 255, 0.88); }
#wishWords.on { opacity: 1; transition: opacity 1.8s ease; }
@media (prefers-reduced-motion: reduce) { #wishBtn { transition-duration: 0s; } #wishBtn:active { scale: 1; } #wishWords, #wishWords.on { transition-duration: 0.4s; } }`;

const WORDS_DELAY_MS = 2600;   // the word has risen clear of this line by then
const WORDS_HOLD_MS = 10500;   // then it fades out over 4.5 s

// count: wish-count.js; onRelease(): send this visitor's wish into the air
export function createWishUi({ count, onRelease }) {
  const style = document.createElement('style'); style.textContent = STYLE; document.head.appendChild(style);
  const btn = document.createElement('button');
  btn.id = 'wishBtn';
  btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON}</svg>`;
  const num = document.createElement('div');
  num.id = 'wishCount'; num.setAttribute('aria-hidden', 'true');
  const words = document.createElement('div');
  words.id = 'wishWords';
  // the name stands on its own line, large enough to be seen; the rest sits quietly under it
  const [nameLine, ...restLines] = DEDICATION.split(' · ');
  words.setAttribute('aria-label', DEDICATION);
  for (const [cls, text] of [['name', nameLine], ['rest', restLines.join(' · ')]]) {
    if (!text) continue;
    const el = document.createElement('span'); el.className = cls; el.textContent = text; words.appendChild(el);
  }
  document.body.append(btn, num, words);

  let shown = null;
  const show = (n) => {
    shown = n;
    num.textContent = n === null ? '' : n.toLocaleString();
    const label = 'Send a wish on the wind';
    btn.title = n === null ? label : `${label} · ${n.toLocaleString()} ${n === 1 ? 'person has' : 'people have'} sent one`;
    btn.setAttribute('aria-label', btn.title);
  };
  show(null);

  let hide = 0, showAt = 0;
  btn.addEventListener('click', () => {
    onRelease();
    window.dispatchEvent(new CustomEvent('wish:release', { detail: { mine: true } }));
    if (DEDICATION) {
      clearTimeout(hide); clearTimeout(showAt);
      showAt = setTimeout(() => words.classList.add('on'), WORDS_DELAY_MS);
      hide = setTimeout(() => words.classList.remove('on'), WORDS_HOLD_MS);
    }
    count.addOne().then((v) => { if (v !== null) show(v); });
  });

  // the lettering's credit, a hint line beside the piano's (or at the panel's foot without sound)
  function credit(text, licenceUrl) {
    const body = document.querySelector('#panel .body');
    if (!body || !text) return;
    const el = document.createElement('div');
    el.className = 'hint credit'; el.id = 'wishCredit';
    el.append('Lettering: ', text.replace(/ · SIL Open Font License 1\.1$/, ' · '));
    const a = document.createElement('a');
    a.href = licenceUrl; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'SIL Open Font License 1.1';
    el.append(a);
    const sound = body.querySelector('#soundPanel');
    if (sound) sound.append(el); else body.insertBefore(el, body.querySelector(':scope > .hint'));
  }
  return { el: btn, words, count: () => shown, show, credit };
}
