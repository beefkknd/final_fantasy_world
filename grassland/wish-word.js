// The word in brush lettering, turned into shapes the page carries: an ink picture (the word's mask) and the places
// petals sit along its strokes. bakeWord runs only in tools/bake-word.mjs (a throwaway headless page, with an openly
// licensed brush font); the page reads the baked wish-word.png and wish-word.json, so no font is ever loaded here.
// To change the words: node tools/bake-word.mjs "<phrase>" [--font ZhiMangXing|MaShanZheng] [--cell 0.032]
export const WISH_WORD = '一路走好';
export const WORD_CHAR_M = 0.5;   // metres: the height of one character as it floats in the meadow

const PX = 320;               // canvas pixels per character height when baking
const CELL = 0.032;           // petal spacing, as a share of the character height (1.6 cm at 0.5 m)
const MASK_W = 1536;          // width of the ink picture the page loads

let seed = 99;
const rand = () => ((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0) >>> 0) / 4294967296;

// phrase, font: a CSS font family list, or fontUrl: a font file to load first (an openly licensed one for publishing)
export async function bakeWord({ phrase = WISH_WORD, font = 'serif', fontUrl = null, cell: cellShare = CELL } = {}) {
  if (fontUrl) {
    const face = new FontFace('WishBrush', `url(${fontUrl})`);
    await face.load(); document.fonts.add(face); font = 'WishBrush';
  }
  await document.fonts.load(`${PX}px ${font}`, phrase);
  const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
  g.font = `${PX}px ${font}`;
  const pad = PX * 0.3, width = g.measureText(phrase).width;
  c.width = Math.ceil(width + 2 * pad); c.height = Math.ceil(PX * 1.6);
  g.font = `${PX}px ${font}`; g.textBaseline = 'middle'; g.fillStyle = '#000';
  g.fillText(phrase, pad, c.height / 2);
  // each character's left edge, so petals know which character they belong to
  const edges = [...phrase].map((_, k) => pad + g.measureText([...phrase].slice(0, k).join('')).width);
  const a = g.getImageData(0, 0, c.width, c.height).data;
  let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    if (a[(y * c.width + x) * 4 + 3] > 40) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  if (x1 <= x0) throw new Error(`bakeWord: nothing drawn for "${phrase}"`);
  const m = Math.round(PX * 0.04);
  x0 -= m; y0 -= m; x1 += m; y1 += m;
  const w = x1 - x0, h = y1 - y0;
  const ink = (x, y) => a[((y0 + Math.round(y)) * c.width + x0 + Math.round(x)) * 4 + 3] / 255;
  // petals: one per cell, at a random place in it that is well inside the ink
  const cell = PX * cellShare, pts = [];
  for (let cy = 0; cy < h; cy += cell) for (let cx = 0; cx < w; cx += cell) {
    for (let k = 0; k < 6; k++) {
      const x = cx + rand() * cell, y = cy + rand() * cell;
      if (x < w - 1 && y < h - 1 && ink(x, y) > 0.6) {
        const ch = edges.filter((e) => e <= x0 + x).length - 1;
        pts.push(+(x / w).toFixed(4), +(y / h).toFixed(4), Math.max(0, ch));
        break;
      }
    }
  }
  const out = document.createElement('canvas');
  out.width = MASK_W; out.height = Math.round((MASK_W * h) / w);
  const og = out.getContext('2d');
  og.drawImage(c, x0, y0, w, h, 0, 0, out.width, out.height);
  // the mask as grey (white = ink) so it survives any PNG handling without its alpha
  const img = og.getImageData(0, 0, out.width, out.height);
  for (let i = 0; i < img.data.length; i += 4) { const v = img.data[i + 3]; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
  og.putImageData(img, 0, 0);
  return { phrase, font, aspect: w / h, heightPerChar: PX / h, chars: [...phrase].length, points: pts, mask: out };
}

// The baked word the page uses: { phrase, aspect, heightPerChar, points, credit, maskUrl }.
export async function loadWord() {
  const meta = await (await fetch(new URL('./wish-word.json', import.meta.url))).json();
  return { ...meta, maskUrl: new URL('./wish-word.png', import.meta.url).href };
}

// The direction of the stroke at each petal place, so a long petal can lie along it like a hair of the brush:
// angle in the card's plane (radians, x right, y up), from the ink's structure tensor over about a stroke's width,
// and how clearly the ink has one direction there (0 at a blob or a crossing, 1 along a clean stroke).
// img: the mask picture (white = ink), already loaded.
export function strokeAngles(img, points, radius = 14) {
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, w, h).data;
  const at = (x, y) => d[(Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4] / 255;
  const n = points.length / 3, angle = new Float32Array(n), clear = new Float32Array(n);
  const s2 = 2 * (radius * 0.55) ** 2;
  for (let k = 0; k < n; k++) {
    const cx = Math.round(points[k * 3] * (w - 1)), cy = Math.round(points[k * 3 + 1] * (h - 1));
    let jxx = 0, jxy = 0, jyy = 0;
    for (let y = cy - radius; y <= cy + radius; y++) for (let x = cx - radius; x <= cx + radius; x++) {
      const gx = at(x + 1, y) - at(x - 1, y), gy = at(x, y + 1) - at(x, y - 1);
      const wt = Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / s2);
      jxx += wt * gx * gx; jxy += wt * gx * gy; jyy += wt * gy * gy;
    }
    // the main gradient runs across the stroke; the stroke runs at right angles to it (image y is down)
    const across = 0.5 * Math.atan2(2 * jxy, jxx - jyy);
    angle[k] = -(across + Math.PI / 2);
    const tr = jxx + jyy;
    clear[k] = tr > 1e-6 ? Math.sqrt((jxx - jyy) ** 2 + 4 * jxy * jxy) / tr : 0;
  }
  return { angle, clear };
}
