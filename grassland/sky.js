// The sky: a deep blue that pales toward the horizon, the sun, and the kept page's flat painted clouds (clouds.js),
// read from the one cloud picture the shadows on the grass come from.
import * as THREE from 'three';
import { COMMON, FRAG_OUT } from './glsl.js';
import { LIGHT_UNIFORMS, LIGHT_GLSL } from './light.js';

export function createSky(shared) {
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.BackSide, depthWrite: false,
    uniforms: { ...shared, ...LIGHT_UNIFORMS },
    vertexShader: /* glsl */ `
      out vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      ${FRAG_OUT}
      ${COMMON}
      ${LIGHT_GLSL}
      in vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        if (viewMode == 2) { gl_FragColor = vec4(vec3(0.02, 0.026, 0.045), 1.0); return; }
        float y = max(d.y, 0.0);
        vec3 top = vec3(0.012, 0.13, 0.72), mid = vec3(0.05, 0.27, 0.9), hor = fogCol * vec3(0.92, 0.98, 1.08);
        vec3 c = mix(hor, mid, smoothstep(0.0, 0.2, y));
        c = mix(c, top, smoothstep(0.15, 0.75, y));
        float sd = max(dot(d, sunDir), 0.0);
        c += vec3(1.0, 0.85, 0.6) * (pow(sd, 600.0) * 4.0 + pow(sd, 10.0) * 0.18);
        // the painted clouds, thinning toward the horizon, shaded on the side away from the sun (the kept page's look)
        vec2 uv = cloudUV(d, cameraPosition, cloudDrift);
        float cov = cloudCover(uv, 0.0) * smoothstep(0.01, 0.12, d.y);
        float shade = smoothstep(0.5, 0.8, texture(cloudTex, uv + sunDir.xz * 0.012).r);
        vec3 cloud = mix(vec3(1.05, 1.05, 1.08), vec3(0.62, 0.7, 0.86), shade * 0.8);
        c = mix(c, cloud, cov * 0.92);
        gl_FragColor = vec4(finishColor(c), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  return { mesh, draw() {} };
}
