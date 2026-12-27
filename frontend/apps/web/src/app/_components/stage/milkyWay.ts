// ============================================================
// The deep sky behind the Retina Earth: NASA's Milky Way (public/home/milkyway-2k.webp, graded dim by
// scripts/build-retina-earth-tiles.mjs) on a sphere around the camera, and the prototype's 2,200 point-sprite stars.
//
// Both are drawn the way the hero and close posters were drawn, so the WebGL sky takes over from a poster in place:
// - the band is looked up through the galactic frame in public/home/tiles/manifest.json (`posterOrientation`), from
//   the camera's own view direction, and added to the page as it is: no tone mapping, no colour conversion (the map
//   holds display values; the poster added them to its backdrop the same way);
// - the stars use the prototype's seeded generator, positions, colours, sizes and point shader.
// Everything here is additive and leaves the canvas's alpha alone, so the page's CSS backdrop shows through around it.
//
// Pointer parallax turns the whole sky by at most ±1.5°. Stars twinkle gently after the first few seconds (the first
// frame matches the poster), and not at all with reduced motion.
// ============================================================

import {
  AddEquation,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  Euler,
  Group,
  Matrix3,
  Matrix4,
  Mesh,
  OneFactor,
  Points,
  ShaderMaterial,
  SphereGeometry,
  SrcAlphaFactor,
  Vector3,
  ZeroFactor,
  type Texture,
} from 'three';

export interface GalacticFrame {
  galacticX: number[];
  galacticY: number[];
  galacticZ: number[];
}

export interface MilkyWay {
  /** Add to the scene. */
  readonly group: Group;
  /** The Milky Way map, once it is uploaded; until then only the stars show. */
  setTexture(tex: Texture): void;
  /**
   * `pointerX`/`pointerY` in −1…1; `fade` 0…1 multiplies the whole sky (the poster hand-off); `pixelRatio` is the
   * renderer's, for the stars' size.
   */
  update(f: { t: number; dt: number; pointerX: number; pointerY: number; fade: number; pixelRatio: number; reduced: boolean }): void;
  dispose(): void;
}

/** The prototype's (and the posters') star count, seed and band tilt. */
const STAR_COUNT = 2200;
const STAR_SEED = 42026;
const BAND_TILT = 0.56;
const PARALLAX = (1.5 * Math.PI) / 180;

/** Adds the source to the canvas's colour and leaves its alpha as it was. */
const ADD_RGB_KEEP_ALPHA = {
  blending: CustomBlending,
  blendEquation: AddEquation,
  blendDst: OneFactor,
  blendSrcAlpha: ZeroFactor,
  blendDstAlpha: OneFactor,
} as const;

const SKY_VERTEX = `
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const SKY_FRAGMENT = `
uniform sampler2D uMap;
uniform mat3 uTurn;
uniform vec3 uGX;
uniform vec3 uGY;
uniform vec3 uGZ;
uniform float uFade;
varying vec3 vWorld;
void main() {
  vec3 d = uTurn * normalize(vWorld - cameraPosition);
  float b = asin(clamp(dot(d, uGZ), -1.0, 1.0));
  float l = atan(dot(d, uGY), dot(d, uGX));
  // NASA's map: galactic longitude 0 at the centre growing to the left, latitude +90 at the top (the texture is
  // uploaded unflipped, so v runs down from the top as in the image)
  vec2 uv = vec2(fract(0.5 - l / 6.28318530718), 0.5 - b / 3.14159265359);
  gl_FragColor = vec4(texture2D(uMap, uv).rgb * uFade, 0.0);
}`;

const STAR_VERTEX = `
attribute float aSize;
attribute float aPhase;
attribute vec3 aColor;
uniform float uPr;
uniform float uTime;
uniform float uTwinkle;
varying vec3 vColor;
void main() {
  float tw = 1.0 - uTwinkle * (0.5 + 0.5 * sin(uTime * (0.6 + fract(aPhase * 7.31) * 1.2) + aPhase * 6.2831));
  vColor = aColor * tw;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uPr * (24.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const STAR_FRAGMENT = `
uniform float uFade;
varying vec3 vColor;
void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  if (d > 0.5) discard;
  gl_FragColor = vec4(vColor * uFade, pow(1.0 - d * 2.0, 2.2) * 0.95);
}`;

export function createMilkyWay(frame: GalacticFrame): MilkyWay {
  const group = new Group();

  // ---- the band ----
  const turn = new Matrix3();
  const skyUniforms = {
    uMap: { value: null as Texture | null },
    uTurn: { value: turn },
    uGX: { value: new Vector3().fromArray(frame.galacticX) },
    uGY: { value: new Vector3().fromArray(frame.galacticY) },
    uGZ: { value: new Vector3().fromArray(frame.galacticZ) },
    uFade: { value: 0 },
  };
  const skyGeo = new SphereGeometry(40, 48, 32);
  const skyMat = new ShaderMaterial({
    uniforms: skyUniforms,
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    side: BackSide,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    ...ADD_RGB_KEEP_ALPHA,
    blendSrc: OneFactor,
  });
  const sky = new Mesh(skyGeo, skyMat);
  sky.renderOrder = -2;
  sky.frustumCulled = false;
  sky.visible = false; // until the map arrives
  group.add(sky); // not turned with the stars: its shader turns the view direction instead

  // ---- the stars (the prototype's generator, unchanged) ----
  const pos = new Float32Array(STAR_COUNT * 3), col = new Float32Array(STAR_COUNT * 3);
  const sizes = new Float32Array(STAR_COUNT), phases = new Float32Array(STAR_COUNT);
  let sd = STAR_SEED;
  const rnd = () => {
    sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0;
    return sd / 4294967296;
  };
  const cb = Math.cos(BAND_TILT), sb = Math.sin(BAND_TILT);
  for (let i = 0; i < STAR_COUNT; i++) {
    const inBand = i < STAR_COUNT * 0.44;
    const ua = rnd() * Math.PI * 2;
    const va = inBand ? Math.PI * 0.5 + (rnd() + rnd() + rnd() - 1.5) * 0.24 : Math.acos(2 * rnd() - 1);
    const r = 18 + rnd() * 14;
    const x = r * Math.sin(va) * Math.cos(ua);
    let y = r * Math.cos(va), z = r * Math.sin(va) * Math.sin(ua);
    if (inBand) {
      const ny = y * cb - z * sb, nz = y * sb + z * cb;
      y = ny;
      z = nz;
    }
    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;
    const tmp = rnd(), b = inBand ? 0.4 + rnd() * 0.6 : 0.45 + rnd() * 0.55;
    if (tmp < 0.22) {
      col[i * 3] = b; col[i * 3 + 1] = 0.84 * b; col[i * 3 + 2] = 0.64 * b;
    } else if (tmp < 0.56) {
      col[i * 3] = 0.96 * b; col[i * 3 + 1] = 0.97 * b; col[i * 3 + 2] = b;
    } else {
      col[i * 3] = 0.68 * b; col[i * 3 + 1] = 0.84 * b; col[i * 3 + 2] = b;
    }
    sizes[i] = inBand ? 0.8 + rnd() * 1.5 : 1.0 + rnd() * 2.1;
    phases[i] = (i * 0.618034) % 1; // not from rnd(): the generator's sequence stays the prototype's
  }
  const starGeo = new BufferGeometry();
  starGeo.setAttribute('position', new BufferAttribute(pos, 3));
  starGeo.setAttribute('aColor', new BufferAttribute(col, 3));
  starGeo.setAttribute('aSize', new BufferAttribute(sizes, 1));
  starGeo.setAttribute('aPhase', new BufferAttribute(phases, 1));
  const starUniforms = {
    uPr: { value: 2 },
    uTime: { value: 0 },
    uTwinkle: { value: 0 },
    uFade: { value: 0 },
  };
  const starMat = new ShaderMaterial({
    uniforms: starUniforms,
    vertexShader: STAR_VERTEX,
    fragmentShader: STAR_FRAGMENT,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    ...ADD_RGB_KEEP_ALPHA,
    blendSrc: SrcAlphaFactor,
  });
  const stars = new Points(starGeo, starMat);
  stars.renderOrder = -1;
  stars.frustumCulled = false;
  const starGroup = new Group();
  starGroup.add(stars);
  group.add(starGroup);

  // parallax, eased
  let yaw = 0, pitch = 0;
  const euler = new Euler(), m4 = new Matrix4();

  return {
    group,
    setTexture(tex: Texture) {
      skyUniforms.uMap.value = tex;
      sky.visible = true;
    },
    update({ t, dt, pointerX, pointerY, fade, pixelRatio, reduced }) {
      const ease = reduced ? 1 : 1 - Math.exp(-dt * 3);
      yaw += (-pointerX * PARALLAX - yaw) * ease;
      pitch += (-pointerY * PARALLAX - pitch) * ease;
      euler.set(pitch, yaw, 0);
      starGroup.rotation.copy(euler);
      // the band's shader takes the inverse turn, from world view directions into the sky's own frame
      m4.makeRotationFromEuler(euler).invert();
      turn.setFromMatrix4(m4);
      skyUniforms.uFade.value = fade;
      starUniforms.uFade.value = fade;
      starUniforms.uPr.value = pixelRatio;
      starUniforms.uTime.value = t;
      // the first frame is the poster's; twinkle eases in over a few seconds
      starUniforms.uTwinkle.value = reduced ? 0 : 0.22 * Math.min(1, Math.max(0, (t - 1.5) / 4));
    },
    dispose() {
      skyGeo.dispose();
      skyMat.dispose();
      starGeo.dispose();
      starMat.dispose();
    },
  };
}
