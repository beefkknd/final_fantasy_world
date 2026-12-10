// Ground and flowers. The grass is grass.js, the trees trees.js, the sky sky.js.
import * as THREE from 'three';
import { COMMON, FRAG_OUT } from './glsl.js';
import { LIGHT_UNIFORMS, LIGHT_GLSL } from './light.js';
import { WIND_GLSL } from './wind.js';
import { MEADOW_GLSL } from './meadow.js';
import { WIND_LO, WIND_HI } from './field-math.js';
import { BEND_GAIN, BEND_MAX } from './gust.js';
import { TOUCH_GLSL, TOUCH_UNIFORMS, TOUCH_DEFINES } from './touch-field.js';

const W = (x) => x.toFixed(3);

export function createGround(shared) {
  // Finer rings near the middle, where grass roots meet the ground.
  const g = new THREE.PlaneGeometry(1, 1, 360, 360);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let k = 0; k < p.count; k++) {
    const x = p.getX(k) * 2, z = p.getZ(k) * 2;          // -1..1
    const r = Math.max(Math.abs(x), Math.abs(z));
    const s = r === 0 ? 0 : (Math.pow(r, 2.2) * 2600) / r;
    p.setXYZ(k, x * s, 0, z * s);
  }
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { ...shared, ...LIGHT_UNIFORMS },
    vertexShader: /* glsl */ `
      ${COMMON}
      ${LIGHT_GLSL}
      ${WIND_GLSL}
      ${MEADOW_GLSL}
      uniform float grassRadius, bladeHeight, groundRaise;
      out vec3 vPos; out vec3 vN;
      void main() {
        vec2 q = position.xz;
        vec3 hg = terrainHG(q);
        float h = hg.x;
        vN = normalize(vec3(-hg.y, 1.0, -hg.z));
        // Where the blades end the ground rises to about the canopy top (following the meadow's taller and shorter
        // patches), so a crest shows a soft line of meadow rather than a fringe of blades over bare ground.
        float d3 = length(cameraPosition - vec3(q.x, h, q.y));
        float raise = groundRaise * bladeHeight * mix(0.6, 1.35, 0.1 + 0.8 * meadowPatchesAt(q, d3).x);
        h += raise * smoothstep(grassRadius * 0.7, grassRadius * 0.92, d3);
        vPos = vec3(q.x, h, q.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${FRAG_OUT}
      ${COMMON}
      ${LIGHT_GLSL}
      ${WIND_GLSL}
      ${MEADOW_GLSL}
      uniform float grassRadius;
      in vec3 vPos; in vec3 vN;
      void main() {
        float d = length(cameraPosition - vPos);
        float dc = length(cameraPosition.xz - vPos.xz);
        // filtered read (mipmaps) so the far ground does not alias; the blades read the same picture at their roots
        // gusts read over the patch of ground a pixel covers (never finer than the far blades read them), so the
        // far ground does not alias; old wind: the filtered picture
        vec2 fw = fwidth(vPos.xz);
        float lod = max(3.0, log2(max(max(fw.x, fw.y), 1e-4) / ${(48 / 256).toFixed(4)}));
        float w = windStyle != 0 ? windFar(vPos.xz, 0.0, lod)
                : windMode == 0 ? smoothstep(${W(WIND_LO)}, ${W(WIND_HI)}, texture(windTex, windUV(vPos.xz)).r) : windAt(vPos.xz, 1);
        if (viewMode == 2) {
          vec3 c = vec3(w) * mix(0.35, 0.85, smoothstep(8.0, 40.0, dc));
          c = mix(c, vec3(0.02, 0.025, 0.04), 1.0 - exp(-d * fogDen * 0.7));
          gl_FragColor = vec4(pow(c, vec3(1.0 / 2.2)), 1.0);
          return;
        }
        // Dark soil under near grass; further out the ground wears the far meadow colour the far blades fade into,
        // and past the bladed radius it is all there is.
        vec3 N = normalize(vN);
        float ndl = max(dot(N, sunDir) * 0.6 + 0.4, 0.0);
        vec3 glow;
        vec3 sun = sunShareG(vPos, N, glow);
        vec3 soil = vec3(0.055, 0.1, 0.028) * (sunCol * ndl * sun + skyCol * 0.45 * treeSky(vPos.xz)) * mix(0.85, 1.0, w);
        // by 40 m (where the old 64 m reach put it) the ground between the blades wears the far colour, not soil
        float farness = smoothstep(10.0, 40.0, dc);
        // the 2.5 m grain fades out where a pixel covers a good part of it (grazing and far), so it never shimmers
        float fine = mix(meadowFine(vPos.xz), 1.0, smoothstep(0.2, 0.6, max(fw.x, fw.y) / 2.5));
        vec3 c = mix(soil, meadowFar(meadowPatchesAt(vPos.xz, d), normalize(cameraPosition - vPos), windFar(vPos.xz, d, lod), fine, sun) + glow * 0.52, farness);
        gl_FragColor = vec4(finishColor(applyFog(c, vPos, d)), 1.0);
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}

// Flowers: camera-facing star quads over the near and middle tiles, in loose patches, swaying with the grass's wind.
export function createFlowers(shared, grass) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.instanceCount = 0;
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, defines: { ...TOUCH_DEFINES },
    uniforms: { ...shared, ...LIGHT_UNIFORMS, ...TOUCH_UNIFORMS, tileTex: { value: grass.tileTex }, perTile: { value: 16 }, tileOffset: { value: 0 } },
    vertexShader: /* glsl */ `
      precision highp float; precision highp int;
      ${COMMON}
      ${TOUCH_GLSL}
      ${WIND_GLSL}
      uniform highp sampler2D tileTex;
      uniform int perTile, tileOffset;
      uniform float tileSize, bladeHeight;
      out vec2 vQ; out vec3 vCol; out vec3 vPos; out float vKeep; flat out int vKind;
      void main() {
        int local = gl_InstanceID / perTile;
        int k = gl_InstanceID - local * perTile;
        int slot = tileOffset + local;
        vec4 tile = texelFetch(tileTex, ivec2(slot & 1023, slot >> 10), 0);
        uint seed = hash2u(uint(int(tile.z) + 65536), uint(int(tile.w) + 65536));
        vec3 r = vec3(pcg3d(uvec3(uint(k), seed, 0xf10fu))) * (1.0 / 4294967296.0);
        vec2 root = tile.xy + r.xy * tileSize;
        // Loose drifts: everywhere a few, more where the drift noise (about 12 m) is high, with no edge to a drift.
        // Each flower thins out at its own distance (24 to 52 m), so the far end of the flowers never makes a line.
        uvec3 h3 = pcg3d(uvec3(uint(k), seed, 0x7a11u));
        vec3 r3 = vec3(h3) * (1.0 / 4294967296.0);
        float drift = 0.5 + 0.9 * gnoise(fract(root / 240.0), 20.0, 5u);
        float d = length(cameraPosition.xz - root);
        float fade = mix(24.0, 52.0, r3.y);
        vKeep = step(r3.x, 0.12 + 0.6 * smoothstep(0.45, 0.9, drift)) * (1.0 - smoothstep(fade * 0.75, fade, d));
        float w = windPushAt(root);
        float hgt = bladeHeight * mix(0.55, 1.05, r.z);
        // leans with the springy push at its root, as the blades there do, and flutters a little more in a gust
        float fl = sin(uTime * (5.0 + 2.5 * r.z) + r.z * 40.0) * 0.6 + sin(uTime * (8.3 + 2.0 * r.x) + r.y * 30.0) * 0.4;
        vec2 lean = windDir * windStrength * (0.1 + 0.5 * w) * hgt + vec2(-windDir.y, windDir.x) * fl * (0.004 + 0.02 * w) * windStrength;
        float drop = 0.0;
#ifdef GRASS_TOUCH
        // the hand parts the flowers as it parts the blades (touch-field.js): its tilt bends the stalk on the blades' arc
        if (d < 9.0) {
          vec3 tch = touchAt(root);
          if (tch.z > 1e-3) { vec2 xy = arcAt(min(tch.z * ${BEND_GAIN.toFixed(2)}, ${BEND_MAX.toFixed(2)}), 1.0); lean += tch.xy / tch.z * xy.x * hgt; drop = hgt * (1.0 - xy.y); }
        }
#endif
        vec3 c = vec3(root.x + lean.x, terrainH(root) + hgt - drop, root.y + lean.y);
        // the kind of flower: daisies and buttercups most, then clover, a few cornflowers and poppies, loosely grouped
        float u = clamp(0.5 + 0.8 * gnoise(fract(root / 240.0), 6.0, 71u) + (r3.z - 0.5) * 1.1, 0.0, 0.999);
        int kind = u < 0.36 ? 0 : u < 0.68 ? 1 : u < 0.84 ? 2 : u < 0.94 ? 3 : 4;
        vKind = kind;
        // true size (2 to 4 cm across) close by, drawn a little larger with distance so a far one is still a dot
        float size = (kind == 1 ? 0.012 : kind == 4 ? 0.02 : 0.016) * mix(0.85, 1.2, fract(r.z * 7.0)) * vKeep * (1.0 + d * 0.06);
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 p = c + (right * position.x + up * position.y) * size;
        // petal colours (linear): daisy white, buttercup, red clover, cornflower, poppy; a little spread within a kind
        vec3 col[5] = vec3[5](vec3(0.92, 0.92, 0.88), vec3(0.95, 0.62, 0.02), vec3(0.75, 0.16, 0.42), vec3(0.16, 0.3, 0.95), vec3(0.95, 0.08, 0.03));
        vCol = col[kind] * mix(0.85, 1.1, r3.y);
        vQ = position.xy; vPos = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      ${FRAG_OUT}
      ${COMMON}
      ${LIGHT_GLSL}
      in vec2 vQ; in vec3 vCol; in vec3 vPos; in float vKeep; flat in int vKind;
      void main() {
        if (viewMode == 2 || vKeep <= 0.0) discard;
        float r = length(vQ), a = atan(vQ.y, vQ.x);
        // outline by kind: a daisy's many thin rays, five round petals (buttercup, poppy: four broad), a clover's ball,
        // a cornflower's ragged ring
        float n = vKind == 0 ? 13.0 : vKind == 4 ? 4.0 : vKind == 3 ? 8.0 : 5.0;
        float lobe = 0.5 + 0.5 * cos(a * n);
        float edge = vKind == 0 ? 0.55 + 0.45 * pow(lobe, 0.35) : vKind == 2 ? 0.72 + 0.12 * lobe : vKind == 3 ? 0.62 + 0.38 * pow(lobe, 0.6) : 0.7 + 0.3 * pow(lobe, 0.5);
        if (r > edge) discard;
        float eye = vKind == 0 ? 0.26 : vKind == 2 ? 0.0 : vKind == 4 ? 0.2 : 0.18;
        vec3 eyeCol = vKind == 0 ? vec3(0.95, 0.6, 0.03) : vKind == 4 ? vec3(0.03, 0.025, 0.03) : vKind == 1 ? vec3(0.7, 0.4, 0.02) : vec3(0.25, 0.08, 0.3);
        // petals a touch darker at the base and between lobes, brightest toward the rim (cup and sheen)
        vec3 c = r < eye ? eyeCol : vCol * mix(0.7, 1.0, smoothstep(eye, edge, r)) * mix(0.85, 1.0, lobe);
        c *= sunCol * 0.85 * treeSun(vPos.xz) * sunLight(vPos) + skyCol * 0.22 * treeSky(vPos.xz);
        float d = length(cameraPosition - vPos);
        gl_FragColor = vec4(finishColor(applyFog(c, vPos, d)), 1.0);
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 4;
  return m;
}
