import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const CINEMATIC_GRADING_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uVignette: { value: 0.34 },
    uLetterbox: { value: 1.0 },
    uSplitTone: { value: 0.16 },
    uTime: { value: 0.0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uLetterbox;
    uniform float uSplitTone;
    uniform float uTime;
    varying vec2 vUv;

    float rand2(vec2 co) {
      return fract(sin(dot(co, vec2(12.9898, 78.233)) + uTime * 1.7) * 43758.5453);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float dist = length(centered);

      // Subtle anamorphic edge chromatic fringe
      vec2 caOffset = centered * dist * 0.0028;
      float r = texture2D(tDiffuse, vUv + caOffset).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - caOffset).b;
      vec3 col = vec3(r, g, b);

      // Split toning: cool indigo-teal shadows + warm golden sunset highlights
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 shadowTint = vec3(0.06, 0.08, 0.18);
      vec3 highlightTint = vec3(1.06, 0.94, 0.84);
      col = mix(col, col + shadowTint * (1.0 - smoothstep(0.0, 0.42, luma)), uSplitTone);
      col = mix(col, col * highlightTint, smoothstep(0.45, 0.95, luma) * uSplitTone * 1.4);

      // Gentle filmic S-curve contrast
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.14);

      // Optical lens vignette
      float vig = smoothstep(0.95, 0.25, dist * (1.0 + uVignette));
      col *= mix(1.0, vig, clamp(uVignette * 1.55, 0.0, 0.85));

      // Light 35mm film grain
      float grain = (rand2(vUv * 512.0) - 0.5) * 0.018;
      col += grain;

      // Crisp 2.39:1 widescreen cinema letterbox bars (~10.5% top/bottom)
      if (uLetterbox > 0.5 && (vUv.y < 0.095 || vUv.y > 0.905)) {
        col = vec3(0.01, 0.01, 0.015);
      }

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

/** Creates a cinematic trailer color-grading, subtle vignette, and 2.39:1 letterbox ShaderPass. */
export function createCinematicGradingPass(): ShaderPass {
  return new ShaderPass(CINEMATIC_GRADING_SHADER);
}
