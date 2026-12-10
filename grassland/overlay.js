// 2D drawings over the canvas: the one-blade diagram (from the real index buffers) and the wind-picture inset.
import { LOD_ROWS, LOD_USE } from './blade.js';
import { WIND_SIZE, sampleWind } from './field-math.js';
import { GUST_SIZE, GUST_TILE, pushAt } from './gust.js';

const GOLD = '#f3dc9a';

// Blade outline in screen space. Same curve as the shader (quadratic Bezier, root->ctrl->tip), drawn face-on,
// with the width laid across the curve so the bend stays readable.
function bladePoints(rows, x0, y0, h, w, lean) {
  const tip = [x0 + Math.sin(lean) * h, y0 - Math.cos(lean) * h];
  const ctrl = [x0 + Math.sin(lean) * h * 0.15, y0 - h * 0.6 * Math.cos(lean * 0.45)];
  const at = (t) => {
    const a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t;
    const p = [a * x0 + b * ctrl[0] + c * tip[0], a * y0 + b * ctrl[1] + c * tip[1]];
    const d = [2 * (1 - t) * (ctrl[0] - x0) + 2 * t * (tip[0] - ctrl[0]), 2 * (1 - t) * (ctrl[1] - y0) + 2 * t * (tip[1] - ctrl[1])];
    const L = Math.hypot(d[0], d[1]) || 1;
    return { p, n: [-d[1] / L, d[0] / L] };
  };
  const pts = [];
  for (const t of rows) {
    const { p, n } = at(t), half = w * Math.pow(1 - t, 0.6);
    pts.push([p[0] - n[0] * half, p[1] - n[1] * half], [p[0] + n[0] * half, p[1] + n[1] * half]);
  }
  pts.push(tip);
  return pts;
}

function drawBlade(ctx, geom, x0, y0, h, w, lean, label, scale) {
  const rows = LOD_ROWS[geom.rowsIndex];
  const pts = bladePoints(rows, x0, y0, h, w, lean);
  const idx = geom.index.array;
  ctx.save();
  ctx.lineJoin = 'round';
  for (let k = 0; k < idx.length; k += 3) {
    const [a, b, c] = [pts[idx[k]], pts[idx[k + 1]], pts[idx[k + 2]]];
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.lineTo(...c); ctx.closePath();
    const g = ctx.createLinearGradient(x0, y0, x0, y0 - h);
    g.addColorStop(0, 'rgba(60,110,40,0.55)'); g.addColorStop(1, 'rgba(150,200,90,0.45)');
    ctx.fillStyle = g; ctx.fill();
  }
  ctx.strokeStyle = GOLD; ctx.lineWidth = 1 * scale; ctx.shadowColor = 'rgba(255,220,140,0.8)'; ctx.shadowBlur = 4 * scale;
  for (let k = 0; k < idx.length; k += 3) {
    const [a, b, c] = [pts[idx[k]], pts[idx[k + 1]], pts[idx[k + 2]]];
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.lineTo(...c); ctx.closePath(); ctx.stroke();
  }
  ctx.fillStyle = '#fff6dc';
  for (const p of pts) { ctx.beginPath(); ctx.arc(p[0], p[1], 1.8 * scale, 0, 6.283); ctx.fill(); }
  ctx.restore();
  const verts = geom.attributes.position.count, tris = geom.index.count / 3;
  ctx.font = `${Math.round(13 * scale)}px -apple-system, "Helvetica Neue", sans-serif`;
  ctx.fillStyle = 'rgba(255,248,230,0.92)'; ctx.textAlign = 'center';
  ctx.fillText(`${verts} vertices · ${tris} triangle${tris === 1 ? "" : "s"}`, x0, y0 + 22 * scale);
  ctx.fillStyle = 'rgba(255,248,230,0.6)';
  ctx.fillText(label, x0, y0 + 40 * scale);
}

export function createOverlay(canvas, windData) {
  const ctx = canvas.getContext('2d');
  const pic = document.createElement('canvas');
  pic.width = pic.height = WIND_SIZE;
  const img = pic.getContext('2d').createImageData(WIND_SIZE, WIND_SIZE);
  for (let k = 0; k < windData.length; k++) {
    const v = windData[k];
    img.data.set([v, v, v, 255], k * 4);
  }
  pic.getContext('2d').putImageData(img, 0, 0);

  // the springy gust picture as grey (spring answer, R), made once per bake
  let gustPic = null, gustFor = null;
  function gustPicture(g) {
    if (gustFor === g) return gustPic;
    gustPic = document.createElement('canvas'); gustPic.width = gustPic.height = GUST_SIZE;
    const im = gustPic.getContext('2d').createImageData(GUST_SIZE, GUST_SIZE);
    for (let k = 0; k < GUST_SIZE * GUST_SIZE; k++) { const v = Math.max(0, Math.min(255, Math.round(g.out[k * 4] * 200))); im.data.set([v, v, v, 255], k * 4); }
    gustPic.getContext('2d').putImageData(im, 0, 0);
    gustFor = g;
    return gustPic;
  }

  function resize() {
    const dpr = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(innerWidth * dpr); canvas.height = Math.round(innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function draw(view, t, wind, geoms) {
    const W = innerWidth, H = innerHeight;
    ctx.clearRect(0, 0, W, H);
    if (view === 'blade') {
      ctx.fillStyle = 'rgba(6,12,24,0.42)'; ctx.fillRect(0, 0, W, H);
      let w, lean;
      if (wind.style === 0) {
        w = sampleWind(windData, 0, -6, t, wind.dir, wind.travel);
        const sway = Math.sin(t * 1.9) * (0.05 + 0.1 * w);
        lean = Math.min(1.3, 0.18 + wind.strength * (0.12 + 0.9 * w) * 0.6 + wind.strength * sway);
      } else {
        // springy: the tip angle of a blade there (rest droop taken as its average, 0.27 rad, along the wind)
        const push = pushAt(wind.gust.out, 0, -6, t, wind.dir, wind.gustTravel, wind.style);
        w = Math.min(1, push);
        lean = Math.min(2.1, (wind.strength * (0.12 + 0.95 * push) + 0.27) * 1.7) * 0.6;   // drawn as the mean lean along the blade
      }
      const s = Math.min(1.25, H / 760);
      const h = H * 0.52, base = H * 0.78, cx = W * 0.42;
      // true proportions: half width / height = bladeWidth / bladeHeight (0.9 cm / 60 cm)
      const HW = wind.halfWidthToHeight;
      drawBlade(ctx, geoms[0], cx, base, h, h * HW, lean, LOD_USE[0], s);
      drawBlade(ctx, geoms[1], cx + h * 0.55, base, h * 0.55, h * 0.55 * HW, lean, LOD_USE[1], s * 0.85);
      drawBlade(ctx, geoms[2], cx + h * 0.95, base, h * 0.36, h * 0.36 * HW, lean, LOD_USE[2], s * 0.85);
      ctx.strokeStyle = 'rgba(243,220,154,0.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(cx - h * 0.4, base); ctx.lineTo(cx + h * 1.2, base); ctx.stroke();
      // wind at the blade's root, as the shader reads it
      ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(cx - h * 0.35, base + 60 * s, 120 * s, 6 * s);
      ctx.fillStyle = GOLD; ctx.fillRect(cx - h * 0.35, base + 60 * s, 120 * s * w, 6 * s);
      ctx.font = `${Math.round(12 * s)}px -apple-system, "Helvetica Neue", sans-serif`; ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(255,248,230,0.75)';
      ctx.fillText(`wind here ${w.toFixed(2)} · lean ${(lean * 57.3).toFixed(0)}°`, cx - h * 0.35, base + 84 * s);
    }
    if (view === 'wind') {
      const size = Math.min(200, W * 0.3), x = W - size - 18, y = H - size - 52;
      const springy = wind.style !== 0;
      const pic2 = springy ? gustPicture(wind.gust) : pic;
      const shift = springy ? ((wind.gustTravel / GUST_TILE) * GUST_SIZE) % GUST_SIZE : ((wind.travel / 34) * WIND_SIZE) % WIND_SIZE;
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, size, size); ctx.clip();
      const k = size / WIND_SIZE;
      for (const dx of [-1, 0, 1]) ctx.drawImage(pic2, x + (dx * WIND_SIZE - shift) * k, y, size, size);
      ctx.restore();
      ctx.strokeStyle = 'rgba(243,220,154,0.7)'; ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
      ctx.font = '12px -apple-system, "Helvetica Neue", sans-serif'; ctx.fillStyle = 'rgba(255,248,230,0.85)'; ctx.textAlign = 'right';
      ctx.fillText(springy ? 'Wind map: gusts with the blades\' spring baked in' : 'Wind map: one 256 × 256 noise picture', x + size, y + size + 18);
      ctx.fillText(springy ? 'read twice, slid along the wind · white = push' : 'slid along the wind · white = strong gust', x + size, y + size + 34);
    }
  }
  return { resize, draw };
}
