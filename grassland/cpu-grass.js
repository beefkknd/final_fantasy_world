// The baseline the GPU field is measured against: the same 13-vertex blades, but JavaScript bends every vertex
// each frame and re-uploads the whole vertex buffer. One merged draw over a square patch around the view.
import * as THREE from 'three';
import { COMMON, FRAG_OUT } from './glsl.js';
import { LIGHT_UNIFORMS, LIGHT_GLSL } from './light.js';
import { LOD_ROWS } from './blade.js';
import { terrainH, hash2u, sampleWind } from './field-math.js';

export const CPU_PATCH = 40; // metres square

export function createCpuGrass(shared, windData) {
  const rows = LOD_ROWS[0];
  const vPer = rows.length * 2 + 1, tPer = rows.length * 2 - 1;
  let mesh = null, blades = null, n = 0;
  const VT = new Float32Array(vPer), VS = new Float32Array(vPer), WD = new Float32Array(vPer);
  rows.forEach((t, r) => { VT[2 * r] = VT[2 * r + 1] = t; VS[2 * r] = -1; VS[2 * r + 1] = 1; });
  VT[vPer - 1] = 1; VS[vPer - 1] = 0;
  for (let v = 0; v < vPer; v++) WD[v] = 0.03 * Math.pow(1 - VT[v], 0.55);

  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide,
    uniforms: { ...shared, ...LIGHT_UNIFORMS },
    vertexShader: /* glsl */ `
      in vec2 tw; out vec2 vTW; out vec3 vPos;
      void main() { vTW = tw; vPos = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      ${FRAG_OUT}
      ${COMMON}
      ${LIGHT_GLSL}
      in vec2 vTW; in vec3 vPos;
      void main() {
        vec3 alb = mix(vec3(0.03, 0.07, 0.015), vec3(0.36, 0.62, 0.12), vTW.x);
        vec3 c = alb * (sunCol * 0.7 + skyCol * 0.4) + vec3(0.55, 0.62, 0.3) * vTW.y * vTW.y * 0.35 * vTW.x;
        if (viewMode == 2) c = vec3(vTW.y) * mix(0.45, 1.0, vTW.x);
        float d = length(cameraPosition - vPos);
        gl_FragColor = vec4(finishColor(applyFog(c, vPos, d)), 1.0);
      }`,
  });

  function build(count, cx, cz) {
    if (mesh) { mesh.geometry.dispose(); mesh.parent?.remove(mesh); }
    n = count;
    blades = new Float32Array(n * 6); // x, z, ground y, height, facing, random
    let s = 12345;
    const rnd = () => (s = hash2u(s, 77)) / 4294967296;
    for (let b = 0; b < n; b++) {
      const x = cx + (rnd() - 0.5) * CPU_PATCH, z = cz + (rnd() - 0.5) * CPU_PATCH;
      blades.set([x, z, terrainH(x, z), 0.55 * (0.7 + rnd() * 0.6), rnd() * 6.283, rnd()], b * 6);
    }
    const g = new THREE.BufferGeometry();
    const pos = new THREE.BufferAttribute(new Float32Array(n * vPer * 3), 3);
    pos.setUsage(THREE.DynamicDrawUsage);
    const tw = new THREE.BufferAttribute(new Float32Array(n * vPer * 2), 2);
    tw.setUsage(THREE.DynamicDrawUsage);
    const idx = new Uint32Array(n * tPer * 3);
    let o = 0;
    for (let b = 0; b < n; b++) {
      const v0 = b * vPer;
      for (let r = 0; r < rows.length - 1; r++) {
        const a = v0 + 2 * r;
        idx.set([a, a + 1, a + 3, a, a + 3, a + 2], o); o += 6;
      }
      const last = v0 + 2 * (rows.length - 1);
      idx.set([last, last + 1, v0 + vPer - 1], o); o += 3;
    }
    g.setAttribute('position', pos);
    g.setAttribute('tw', tw);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    return mesh;
  }

  // Bends every blade on the CPU, as the shader would, and marks the buffers for upload.
  function update(t, windDir, windTravel, strength) {
    if (!mesh) return;
    const P = mesh.geometry.attributes.position.array, TW = mesh.geometry.attributes.tw.array;
    for (let b = 0; b < n; b++) {
      const k = b * 6, x = blades[k], z = blades[k + 1], y = blades[k + 2], h = blades[k + 3], fa = blades[k + 4], r = blades[k + 5];
      const w = sampleWind(windData, x, z, t, windDir, windTravel);
      const lean = Math.min(1.3, 0.25 + strength * (0.12 + w) + strength * Math.sin(t * (1.6 + r) + r * 6.28) * (0.05 + 0.1 * w));
      const sx = -Math.sin(fa), sz = Math.cos(fa);
      const tipX = x + windDir.x * Math.sin(lean) * h, tipZ = z + windDir.y * Math.sin(lean) * h, tipY = y + Math.cos(lean) * h;
      const cX = x + windDir.x * Math.sin(lean) * h * 0.15, cZ = z + windDir.y * Math.sin(lean) * h * 0.15, cY = y + h * 0.6;
      let o = b * vPer * 3, q = b * vPer * 2;
      for (let v = 0; v < vPer; v++) {
        const t1 = VT[v], side = VS[v];
        const a = (1 - t1) * (1 - t1), bb = 2 * t1 * (1 - t1), c = t1 * t1;
        const wd = WD[v] * side;
        P[o++] = a * x + bb * cX + c * tipX + sx * wd;
        P[o++] = a * y + bb * cY + c * tipY;
        P[o++] = a * z + bb * cZ + c * tipZ + sz * wd;
        TW[q++] = t1; TW[q++] = w;
      }
    }
    mesh.geometry.attributes.position.needsUpdate = true;
    mesh.geometry.attributes.tw.needsUpdate = true;
  }

  return { build, update, get mesh() { return mesh; }, get count() { return n; }, trisPerBlade: tPer };
}
