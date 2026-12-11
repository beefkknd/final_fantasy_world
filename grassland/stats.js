// What the page sees on this machine, in plain words, for one screenshot from a machine we cannot test on.
// Shown with ?stats=1 (top right). Reusable: give it the renderer and a function for the page's own numbers.
//   const readout = createStats({ renderer, read: () => ({ fps, timedMs, displayMs, detail, why, blades, ... }) });
//   readout.update()   twice a second is plenty
const CSS = `#statsBox { position: fixed; top: 14px; right: 14px; z-index: 30; min-width: 230px; max-width: 340px; padding: 8px 11px;
  color: rgba(255,255,255,0.92); font: 11px/1.45 system-ui, -apple-system, "Helvetica Neue", sans-serif; font-variant-numeric: tabular-nums;
  background: rgba(20, 22, 26, 0.55); backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); border-radius: 10px;
  box-shadow: inset 0 0 0 0.5px rgba(255,255,255,0.14); pointer-events: auto; user-select: text; white-space: nowrap; }
#statsBox dl { display: grid; grid-template-columns: auto 1fr; gap: 0 10px; margin: 0; }
#statsBox dt { color: rgba(255,255,255,0.55); }
#statsBox dd { margin: 0; white-space: normal; }
#statsBox .gpu { white-space: normal; }`;

// The graphics card's own name where the browser gives it (some hide it for privacy and give a generic one).
function cardName(gl) {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  // ANGLE wraps it: "ANGLE (AMD, AMD Radeon Pro W5700X OpenGL Engine, ...)" -> keep the middle part
  const m = /^ANGLE \((.*)\)$/.exec(name || '');
  const parts = m ? m[1].split(', ') : [name];
  return (parts.length > 1 ? parts[1] : parts[0]) || 'not given';
}

const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mb = (b) => `${Math.round(b / 1048576)} MB`;
const mil = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)} M` : `${Math.round(n / 1e3)} k`);

export function createStats({ renderer, read }) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const box = document.createElement('div');
  box.id = 'statsBox';
  document.body.append(box);
  const gl = renderer.getContext();
  const gpu = cardName(gl);
  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  function update() {
    const r = read(), c = renderer.domElement, info = renderer.info;
    const heap = performance.memory ? `${mb(performance.memory.usedJSHeapSize)}` : 'not given';
    const rows = [
      ['Graphics card', `<span class="gpu">${esc(gpu)}</span>`],
      ['Display', `${Math.round(1000 / r.displayMs)} Hz, ${screen.width}x${screen.height} at ${devicePixelRatio}x`],
      ['Drawing', `${c.width}x${c.height} pixels (${(c.width * c.height / 1e6).toFixed(1)} M), ${renderer.getPixelRatio().toFixed(2)} per CSS pixel`],
      ['Frames', `${r.fps.toFixed(0)} a second${r.rate < 60 ? ' (held at 30)' : ''}`],
      ['Timed frame', r.timedMs > 0 ? `${r.timedMs.toFixed(1)} ms (CPU and card together)` : 'not yet'],
      ['Detail', esc(r.detail)],
      ['Why', esc(r.why)],
      ['Blades', `${mil(r.blades)}, ${mil(info.render.triangles)} triangles, ${info.render.calls} draws`],
      ['Our script', `${r.cpuMs.toFixed(1)} ms a frame`],
      ['Memory', `script ${heap}; card: ${info.memory.textures} pictures, ${info.memory.geometries} shapes`],
      ['Largest picture', `${maxTex} px`],
    ];
    box.innerHTML = `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
  }
  update();
  return { update, el: box };
}
