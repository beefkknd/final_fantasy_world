// The clouds: the kept page's flat painted clouds, one soft fbm picture laid over the sky, now baked once into a
// texture so that the grass can read it too. Seen from a point p, the sky in direction d shows the picture at
// cloudUV(d, p); the cloud shadow on p is the picture where the sun is, seen from p. So the shadows sliding over the
// hill are the clouds he sees, drifting with the wind. Where sunlight breaks back through a shadow's soft edge it may
// carry a prism's spread of colour (prismK).
import * as THREE from 'three';
import { hash2u } from './field-math.js';

export const CLOUD = {
  // picture units per metre: the layer is taken as about 200 m up (the old sky's 0.05 / height). This only sets the
  // size of the shadows on the ground (taken at 500 m, one soft edge spanned the whole hill); the sky looks the same.
  perMetre: 0.05 / 200,
  speed: 0.002,            // picture units per second along the wind: shadows cross at 8 m/s (the old sky slid 0.00126)
  lo: 0.47, hi: 0.66,      // fbm values where a cloud starts and is full (the old sky's)
  shade: 0.7,              // share of the sun a full cloud takes away
};
const N = 1024;

// GLSL vnoise (glsl.js) in JS: periodic value noise, P cells over one unit
function vnoise(u, v, P, salt) {
  const x = u * P, y = v * P, i = Math.floor(x), j = Math.floor(y);
  let fx = x - i, fy = y - j;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const i0 = ((i % P) + P) % P, j0 = ((j % P) + P) % P, i1 = (i0 + 1) % P, j1 = (j0 + 1) % P;
  const h = (a, b) => hash2u(a + salt, b) / 4294967296;
  const a = h(i0, j0), b = h(i1, j0), c = h(i0, j1), d = h(i1, j1);
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}
// the old sky's fbm: five octaves of 8, 16 .. 128 cells, weights 1/2 .. 1/32
export function cloudFbm(u, v) {
  let s = 0, a = 0.5;
  for (let k = 0; k < 5; k++) { s += a * vnoise(u, v, 8 * (1 << k), k * 17 + 3); a *= 0.5; }
  return s;
}

export function makeCloudTexture() {
  const d = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) d[y * N + x] = Math.round(255 * cloudFbm((x + 0.5) / N, (y + 0.5) / N));
  const tex = new THREE.DataTexture(d, N, N, THREE.RedFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true; tex.needsUpdate = true;
  return { tex, data: d, N };
}

const f = (x, n = 5) => x.toFixed(n);

// Shared by every material through LIGHT_GLSL.
export const CLOUD_GLSL = /* glsl */ `
uniform sampler2D cloudTex;
uniform vec2 cloudDrift, cloudDriftPast;   // how far the picture has slid now, and a few seconds ago
uniform float prismK;                       // the prism colour's strength, 0 = off
uniform float cloudShadowK;                 // 1 = clouds shade the ground, 0 = never (panel switch)
// where the sky in direction d, seen from e, shows the picture (the old sky's mapping, plus the eye's place)
vec2 cloudUV(vec3 d, vec3 e, vec2 drift) { return d.xz / (d.y + 0.1) * 0.05 + e.xz * ${f(CLOUD.perMetre, 6)} + drift; }
float cloudCover(vec2 uv, float lod) { return smoothstep(${f(CLOUD.lo, 3)}, ${f(CLOUD.hi, 3)}, textureLod(cloudTex, uv, lod).r); }
// the sun the clouds leave at p: the picture where the sun is, seen from p, a little softened
float cloudSunAt(vec3 p, vec2 drift) { return 1.0 - ${f(CLOUD.shade, 3)} * cloudShadowK * cloudCover(cloudUV(sunDir, p, drift), 0.5); }
// A prism's spread, u 0 (red) .. 1 (blue), as light that reads on green grass: red, orange and gold carry the warm side
// (green grass under them turns golden), then green, a clear cyan and blue. The violet end is left out: added to green
// it only greys it. Linear colours of similar brightness (luminance about 0.3).
vec3 spectrum(float u) {
  const vec3 S0 = vec3(0.95, 0.16, 0.03), S1 = vec3(0.9, 0.42, 0.02), S2 = vec3(0.7, 0.6, 0.05);
  const vec3 S3 = vec3(0.12, 0.42, 0.04), S4 = vec3(0.0, 0.3, 0.42), S5 = vec3(0.1, 0.16, 0.95);
  float x = clamp(u, 0.0, 1.0) * 5.0;
  vec3 c = x < 1.0 ? mix(S0, S1, x) : x < 2.0 ? mix(S1, S2, x - 1.0) : x < 3.0 ? mix(S2, S3, x - 2.0) : x < 4.0 ? mix(S3, S4, x - 3.0) : mix(S4, S5, x - 4.0);
  return c * 0.3 / max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.12);
}
// The sunlight the clouds let through to p, as a colour factor (grey: the clouds take light, they do not tint it),
// and the prism's glow there. The glow is light, added on top of the grass (multiplying a red into green grass only
// darkens it): a narrow fringe, red on the sunny side through yellow, green and blue to violet toward the shade, a
// quarter of the penumbra wide (3 to 10 m), and only on the edge the light is arriving at (the clouds' motion
// against the slope of the light), so it can never wash over a whole field.
const float PRISM_W = 6.0;   // metres, the fringe's width for a typical penumbra (3 to 10 m: a quarter of its width)
vec3 sunLightG(vec3 p, out vec3 glow) {
  float lit = cloudSunAt(p, cloudDrift);
  glow = vec3(0.0);
  float x = (lit - ${f(1 - CLOUD.shade, 3)}) / ${f(CLOUD.shade, 3)};
  if (prismK <= 0.0 || cloudShadowK <= 0.0 || x < 0.2 || x > 0.995) return vec3(lit);
  // the light's slope across the ground, per metre (two more reads, only inside a penumbra)
  const float e = 1.5;
  vec2 g = vec2(cloudSunAt(p + vec3(e, 0.0, 0.0), cloudDrift) - lit, cloudSunAt(p + vec3(0.0, 0.0, e), cloudDrift) - lit) / (e * ${f(CLOUD.shade, 3)});
  float gl = length(g);
  if (gl < 1e-4) return vec3(lit);
  // the clouds slide toward cloudDriftPast - cloudDrift; light arrives where the slope runs against that motion
  vec2 mv = cloudDriftPast - cloudDrift;
  float fresh = smoothstep(0.1, 0.6, dot(g / gl, -mv / max(length(mv), 1e-6)));
  float W = clamp(0.25 / gl, 3.0, 10.0) * (PRISM_W / 6.0);
  float s = (0.8 - x) / gl;   // metres in from where the shadow starts to show (80% of full sun) toward its middle
  float env = smoothstep(0.0, 0.08 * W, s) * (1.0 - smoothstep(0.7 * W, W, s));
  // only where the shadow's edge is clear enough to read (its light falls from sun to shade within 80 to 250 m; the
  // softest edges get none); the cool end is fainter than the warm, so the fringe reads as warm light arriving
  // rather than a cold stain
  env *= smoothstep(0.004, 0.012, gl) * mix(1.0, 0.55, smoothstep(0.4, 1.0, s / W));
  // not on the grass at the viewer's feet: standing in the fringe it would tint everything in sight
  float k = prismK * fresh * env * smoothstep(8.0, 20.0, length(cameraPosition.xz - p.xz));
  glow = spectrum(s / W) * k * 0.55;
  return vec3(lit);
}
vec3 sunLight(vec3 p) { vec3 g; return sunLightG(p, g); }
`;
