// GLSL shared by every material. terrainH, hash2u and the wind noise have JS twins in field-math.js;
// keep the two in step (the wind picture is the JS twin of windMath, baked once).
import { TERRAIN } from './field-math.js';

// GLSL3 fragment shaders declare their own output; three only maps gl_FragColor for GLSL1-style materials.
export const FRAG_OUT = 'out highp vec4 outColor;\n#define gl_FragColor outColor\n';

export const COMMON = /* glsl */ `
uint hash2u(uint x, uint y) {
  uint h = (x * 0x8da6b343u) ^ (y * 0xd8163841u);
  h ^= h >> 16; h *= 0x7feb352du; h ^= h >> 15; h *= 0x846ca68bu; h ^= h >> 16;
  return h;
}
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
// The land: low waves, the hills (one big hill across the home view) and the far ring. Returns (height, dh/dx, dh/dz) so shading reads the slope without extra lookups. Twin: field-math.js.
vec3 swell(vec2 p, vec2 c, vec2 along, float sAcross, float sAlong, float a) {
  vec2 across = vec2(-along.y, along.x);
  float u = dot(p - c, across), v = dot(p - c, along);
  float g = a * exp(-0.5 * (u * u / (sAcross * sAcross) + v * v / (sAlong * sAlong)));
  return vec3(g, g * (-(u / (sAcross * sAcross)) * across - (v / (sAlong * sAlong)) * along));
}
vec3 terrainHG(vec2 p) {
  float a1 = p.x * 0.021 + 0.7, b1 = p.y * 0.017 - 0.3, a2 = p.x * 0.047 - p.y * 0.031 + 1.9, a3 = p.x * 0.11 + p.y * 0.083;
  vec3 h = ${TERRAIN.waves.toFixed(2)} * vec3(
    1.6 * sin(a1) * cos(b1) + 0.9 * sin(a2) + 0.35 * sin(a3),
    1.6 * 0.021 * cos(a1) * cos(b1) + 0.9 * 0.047 * cos(a2) + 0.35 * 0.11 * cos(a3),
    -1.6 * 0.017 * sin(a1) * sin(b1) - 0.9 * 0.031 * cos(a2) + 0.35 * 0.083 * cos(a3));
${TERRAIN.swells.map(([cx, cz, ax, az, sa, sb, a]) => {
  const L = Math.hypot(ax, az);
  return `  h += swell(p, vec2(${cx.toFixed(1)}, ${cz.toFixed(1)}), vec2(${(ax / L).toFixed(5)}, ${(az / L).toFixed(5)}), ${sa.toFixed(1)}, ${sb.toFixed(1)}, ${a.toFixed(2)});`;
}).join('\n')}
  vec2 q = p - vec2(${TERRAIN.far[0].toFixed(1)}, ${TERRAIN.far[1].toFixed(1)});
  float r = max(length(q), 1e-3);
  float t = clamp((r - ${TERRAIN.far[2].toFixed(1)}) / ${(TERRAIN.far[3] - TERRAIN.far[2]).toFixed(1)}, 0.0, 1.0);
  float far = t * t * (3.0 - 2.0 * t), dfar = 6.0 * t * (1.0 - t) / ${(TERRAIN.far[3] - TERRAIN.far[2]).toFixed(1)};
  float sx = sin(p.x * 0.006 + 1.3), cz = cos(p.y * 0.0045);
  float g = ${TERRAIN.far[4].toFixed(1)} + ${TERRAIN.far[5].toFixed(1)} * sx * cz;
  vec2 dg = ${TERRAIN.far[5].toFixed(1)} * vec2(0.006 * cos(p.x * 0.006 + 1.3) * cz, -0.0045 * sx * sin(p.y * 0.0045));
  return h + vec3(far * g, dfar * g * q / r + far * dg);
}
float terrainH(vec2 p) { return terrainHG(p).x; }
vec3 terrainN(vec2 p) { vec2 d = terrainHG(p).yz; return normalize(vec3(-d.x, 1.0, -d.y)); }

uniform sampler2D windTex;
uniform vec2 windDir;
uniform float windTravel;   // metres the gust picture has slid so far, summed each frame, so the speed may vary
uniform float uTime;

// Gust bands are long across the wind and slide along it.
vec2 windUV(vec2 p) {
  float along = dot(p, windDir);
  float across = dot(p, vec2(-windDir.y, windDir.x));
  return vec2((along - windTravel) / 34.0, across / 90.0 + uTime * 0.003);
}

// Periodic value noise, period P lattice cells over one unit of uv: the maths the wind picture is baked from.
float vnoise(vec2 uv, float P, uint salt) {
  vec2 x = uv * P; vec2 i = floor(x); vec2 f = x - i;
  f = f * f * (3.0 - 2.0 * f);
  uint p = uint(P);
  uint i0 = uint(mod(i.x, P)), j0 = uint(mod(i.y, P));
  uint i1 = (i0 + 1u) % p, j1 = (j0 + 1u) % p;
  float a = float(hash2u(i0 + salt, j0)) / 4294967296.0;
  float b = float(hash2u(i1 + salt, j0)) / 4294967296.0;
  float c = float(hash2u(i0 + salt, j1)) / 4294967296.0;
  float d = float(hash2u(i1 + salt, j1)) / 4294967296.0;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
// Periodic gradient noise: smoother than value noise, no blocky lattice in the gust bands.
vec2 grad2(uint i, uint j, uint salt) {
  float a = float(hash2u(i + salt, j)) * (6.2831853 / 4294967296.0);
  return vec2(cos(a), sin(a));
}
float gnoise(vec2 uv, float P, uint salt) {
  vec2 x = uv * P; vec2 i = floor(x); vec2 f = x - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  uint p = uint(P);
  uint i0 = uint(mod(i.x, P)), j0 = uint(mod(i.y, P));
  uint i1 = (i0 + 1u) % p, j1 = (j0 + 1u) % p;
  float a = dot(grad2(i0, j0, salt), f), b = dot(grad2(i1, j0, salt), f - vec2(1.0, 0.0));
  float c = dot(grad2(i0, j1, salt), f - vec2(0.0, 1.0)), d = dot(grad2(i1, j1, salt), f - vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float windMathRaw(vec2 uv) {
  return 0.5 + 0.62 * gnoise(uv, 4.0, 11u) + 0.3 * gnoise(uv, 8.0, 23u) + 0.14 * gnoise(uv, 16.0, 37u) + 0.07 * gnoise(uv, 32.0, 53u);
}

vec3 finishColor(vec3 c) {
  c = c / (1.0 + c * 0.32);            // soft shoulder
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}
`;
