import * as THREE from 'three';

export type CinematicSkyPreset = 'sunset' | 'night';

const SKY_VERTEX_SHADER = `
varying vec3 vWorldDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FRAGMENT_SHADER = `
uniform vec3 uSunDir;
uniform float uIsNight;
varying vec3 vWorldDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbmClouds(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    v += amp * valueNoise(p);
    p = p * 2.07 + vec2(17.3, 9.2);
    amp *= 0.5;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vWorldDir);
  float h = clamp(dir.y, -0.25, 1.0);
  vec3 sunDir = normalize(uSunDir);
  float sunAmt = max(dot(dir, sunDir), 0.0);

  vec3 sunsetHorizon = vec3(1.00, 0.44, 0.16);
  vec3 sunsetCoral = vec3(0.86, 0.24, 0.52);
  vec3 sunsetViolet = vec3(0.15, 0.08, 0.34);
  vec3 sunsetZenith = vec3(0.025, 0.028, 0.10);

  vec3 nightHorizon = vec3(0.14, 0.10, 0.32);
  vec3 nightMid = vec3(0.04, 0.05, 0.15);
  vec3 nightZenith = vec3(0.01, 0.02, 0.05);

  vec3 colSunset = mix(sunsetHorizon, sunsetCoral, smoothstep(-0.02, 0.13, h));
  colSunset = mix(colSunset, sunsetViolet, smoothstep(0.12, 0.38, h));
  colSunset = mix(colSunset, sunsetZenith, smoothstep(0.35, 0.85, h));

  // Blazing golden setting sun disc + warm Mie atmospheric halo
  colSunset += vec3(1.0, 0.54, 0.20) * pow(sunAmt, 9.0) * 0.60;
  colSunset += vec3(1.0, 0.90, 0.68) * smoothstep(0.9968, 0.9993, sunAmt) * 2.2;

  // Multi-octave volumetric twilight cloud banks lit from beneath by the setting sun
  vec2 skyProj = dir.xz / max(0.09, h + 0.14);
  float n1 = fbmClouds(skyProj * 0.42 + vec2(1.4, -2.1));
  float n2 = fbmClouds(skyProj * 0.85 + vec2(-3.2, 4.7));
  float cloudDensity = smoothstep(0.46, 0.78, n1 * 0.7 + n2 * 0.35);
  float cloudMask = smoothstep(0.03, 0.16, h) * (1.0 - smoothstep(0.28, 0.56, h));
  vec3 cloudBase = vec3(0.24, 0.10, 0.28);
  vec3 cloudRim = mix(vec3(0.95, 0.28, 0.56), vec3(1.0, 0.72, 0.36), pow(sunAmt, 2.2));
  vec3 cloudCol = mix(cloudBase, cloudRim, smoothstep(0.35, 0.85, n2) * (0.45 + 0.75 * pow(sunAmt, 1.5)));
  colSunset = mix(colSunset, cloudCol, cloudDensity * cloudMask * 0.72);

  vec3 colNight = mix(nightHorizon, nightMid, smoothstep(0.0, 0.25, h));
  colNight = mix(colNight, nightZenith, smoothstep(0.25, 0.8, h));

  vec3 sky = mix(colSunset, colNight, uIsNight);

  // Subtle stars in upper twilight sky
  vec2 starUv = floor(dir.xz / max(0.15, dir.y + 0.35) * 160.0);
  float s = hash21(starUv);
  float starMask = smoothstep(0.32, 0.85, h) * step(0.9945, s);
  sky += vec3(0.92, 0.95, 1.0) * starMask * mix(0.45, 0.95, uIsNight);

  gl_FragColor = vec4(sky, 1.0);
}
`;

/** Builds an atmospheric 3D Sky Dome for GTA-style Sunset Twilight or Neon Night scenes. */
export function createCinematicSkyDome(preset: CinematicSkyPreset = 'sunset'): THREE.Mesh {
  const geo = new THREE.SphereGeometry(420, 48, 32);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.14, 0.092, -1.0).normalize() },
      uIsNight: { value: preset === 'night' ? 1.0 : 0.0 },
    },
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'nova-cinematic-sky';
  mesh.userData.novaHelper = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  return mesh;
}

/** Generates a glossy PMREM IBL environment reflecting sunset horizon + neon city bounce lights. */
export function generateSkyEnvMap(
  renderer: THREE.WebGLRenderer,
  preset: CinematicSkyPreset,
): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const dome = createCinematicSkyDome(preset);
  envScene.add(dome);

  const warmBounce = new THREE.DirectionalLight(preset === 'night' ? '#38BDF8' : '#FF8A47', 2.4);
  warmBounce.position.set(0, 6, -30);
  envScene.add(warmBounce);

  const neonBounceLeft = new THREE.PointLight('#FF2A85', 8, 60);
  neonBounceLeft.position.set(-15, 5, 0);
  envScene.add(neonBounceLeft);

  const neonBounceRight = new THREE.PointLight('#22D3EE', 8, 60);
  neonBounceRight.position.set(15, 5, 0);
  envScene.add(neonBounceRight);

  const target = pmrem.fromScene(envScene, 0.03);
  dome.geometry.dispose();
  if (dome.material instanceof THREE.Material) dome.material.dispose();
  pmrem.dispose();
  return target;
}
