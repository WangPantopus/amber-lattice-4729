// ============================================================
// The homepage's Retina Earth (CONTRACT.md §3, DESIGN.md §2): NASA's 500 m night lights and Blue Marble on an
// 8 × 4 grid of curved sphere patches, with GEBCO relief, a sun glint on open water, a drifting cloud layer, a thin
// atmosphere, the Milky Way behind it, a beacon for a searched place, and pings on cities for the orbital section.
//
// Pictures (all made by scripts/build-retina-earth-tiles.mjs; see public/home/README.md and tiles/manifest.json):
// - Tier 0, the whole planet: day, night, relief normals and a packed glint/cloud/land map (4096 × 2048 WebP), and
//   the Milky Way (2048 × 1024). Decoded off the main thread (createImageBitmap) and uploaded one at a time.
// - Tier 1, Retina: 32 tiles per layer, 2048² each with a 1-px gutter, 16368 × 8184 in all. Every quarter second the
//   streamer asks which patches face the camera and are on screen, and fetches the 4–6 best for the layer the sun
//   leaves visible there (night lights on the dark side, the day picture on the lit side, both along the
//   terminator). A tile fades in over its patch's Tier-0 picture; one no longer wanted for a few seconds is released.
//   At most 6 tiles (4 on phones) are held: about 134 MB of GPU memory with their mipmaps (90 MB on phones),
//   within the stream's 140 MB. None are fetched with Data Saver on, or where the GPU cannot hold 2048² textures.
//
// The shading is the posters' (the script's `shade()`, `SHADE` constants, ACES Filmic at exposure 1.12, then sRGB),
// and the camera is theirs: the WebGL frame is a window onto the same 3:2 frame the posters were ray-traced in
// (fov 31°, the Earth's centre at 76 % / 52 % of a frame as tall as the stage), shifted with setViewOffset so the
// Earth lands where the poster's does at any window size. So when HomeStage hands the hero over from the poster to
// this canvas, nothing moves: first the Earth fades in over the poster's, then the sky and the atmosphere, while
// the poster fades out under them.
//
// Colour: albedo maps are SRGBColorSpace (decoded by the GPU), data maps NoColorSpace; the Earth is tone-mapped and
// converted to sRGB; the sky, stars and atmosphere are added as display values, as in the posters.
//
// Imported only on the client, after first paint, and only where WebGL2 works (HomeStage checks first, so a browser
// without it never downloads three.js and never logs an error).
// ============================================================

import {
  ACESFilmicToneMapping,
  AddEquation,
  BackSide,
  CanvasTexture,
  ClampToEdgeWrapping,
  CustomBlending,
  DataTexture,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoColorSpace,
  OneFactor,
  PerspectiveCamera,
  Quaternion,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  SrcAlphaFactor,
  Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
  ZeroFactor,
  type ColorSpace,
} from 'three';
import { createMilkyWay, type GalacticFrame } from './milkyWay';

// ---------------------------------------------------------------------------------------------------------------
// The public interface (CONTRACT.md §3.2)
// ---------------------------------------------------------------------------------------------------------------

export type GlobeZoom = 'orbit' | 'region';
export type GlobeMode = 'hero-night' | 'close-dawn';

export interface RetinaGlobeController {
  /** Turns the Earth to a place and drops a glowing beacon on it. */
  focusLatLon(lat: number, lon: number, zoomLevel?: GlobeZoom): void;
  /** Back to the hero's view: North America at night, the beacon on the home light. */
  resetView(): void;
  /** Holds the Earth at night (hero) or at dawn (close) whatever the scroll says, until resetView(). */
  setMode(mode: GlobeMode): void;
  pause(): void;
  resume(): void;
  dispose(): void;
}

// ---------------------------------------------------------------------------------------------------------------
// The engine HomeStage drives
// ---------------------------------------------------------------------------------------------------------------

export interface GlobeView {
  /** The stage in CSS pixels. */
  W: number;
  H: number;
  /** Under 960 px wide: the Earth sits low and centred instead of on the right. */
  narrow: boolean;
  /** A phone or tablet: fewer Retina tiles and smaller Tier-0 data maps. */
  handheld: boolean;
}

/** A point of the stage, in CSS pixels from its top left. */
export interface StagePoint {
  x: number;
  y: number;
}

export interface GlobeFrame {
  /** Seconds since the stage started, and since the last frame. */
  t: number;
  dt: number;
  /** The camera's scale (5 the Earth, 1–3 home to town). */
  u: number;
  /** Past the town sections: the orbital framing of Pulse, Atlas & AI and the close. */
  lower: boolean;
  /** City pings, 0–1 (Pulse, Atlas & AI). */
  pings: number;
  /** Dawn, 0–1 (the close). */
  dawn: number;
  /** The pointer, −1…1 across the window. */
  pointerX: number;
  pointerY: number;
  reduced: boolean;
  /** True when frames are coming every display refresh (for the frame-time guard). */
  fullRate: boolean;
}

export type GlobeState = 'loading' | 'handoff' | 'ready' | 'failed';

export interface GlobeStats {
  state: GlobeState;
  pixelRatio: number;
  tier0MB: number;
  tilesMB: number;
  tiles: string[];
  /** What the streamer asked for last. */
  wanted: string[];
  tilesLoading: number;
  maxTiles: number;
  cloudShadows: boolean;
}

export interface RetinaGlobe {
  readonly state: GlobeState;
  /** 0–1: how far the Earth (`earth`) and then the sky and atmosphere (`sky`) have taken over from the poster. */
  readonly handoff: { earth: number; sky: number };
  resize(view: GlobeView): void;
  /** Draws a frame. Returns true while something is still settling (a turn, a fade, a tile coming in). */
  render(f: GlobeFrame): boolean;
  /** Turns to a place and drops the beacon on it, `at` a point of the stage (CSS px) or, without one, at the disk's centre. */
  focus(lat: number, lon: number, zoom: GlobeZoom, at?: StagePoint | null): void;
  /** Moves the searched place to another point of the stage (the window was resized). */
  aim(at: StagePoint | null): void;
  reset(): void;
  setMode(mode: GlobeMode | null): void;
  /** A drag on the open globe, in CSS pixels. */
  drag(dx: number, dy: number): void;
  /** Skips the poster hand-off (the Earth is not on screen when it becomes ready). */
  skipHandoff(): void;
  stats(): GlobeStats;
  dispose(): void;
}

export interface GlobeOptions {
  /** Where public/home is served. */
  base: string;
  view: GlobeView;
  /** Called when the state changes (ready to hand off, ready, failed, or the context was lost). */
  onState(state: GlobeState): void;
}

// ---------------------------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------------------------

/** The posters' camera (manifest.json `posters`). */
const FOV = 31;
const FRAME_ASPECT = 1.5;
const FRAME_CENTER = [0.76, 0.52] as const;
const HERO = { lon: -102, lat: 35, dist: 3.22, sun: 142 };
const ORBIT = { lon: -18, lat: 28, dist: 3.25 };
const DAWN = { lon: 22, lat: 28, dist: 3.25, sun: 48 };
const SUN_Y = 0.26;
const TILT = 0.85;
/** How close the camera comes: diving toward the home before the town, and for a searched region. */
const DIVE_DIST = 2.05;
const REGION_DIST = 2.1;
/** The home light the hero's beacon marks (Vancouver, WA: a city, not anyone's address). */
const HOME_LIGHT = { lat: 45.64, lon: -122.6 };
/** The orbital section on narrow screens, which show less of the globe: Europe and its cities' pings. */
const NARROW_ORBIT = { lon: 4, lat: 40, dist: 3.25 };

/**
 * Where the posters' 3:2 frame sits on the stage (W × H, CSS px), the same "cover" rule as earthStage.module.css:
 * the frame is as tall as the stage or taller, just enough that its edges (where the posters' Earth is cut) never
 * show, with the Earth's centre at (ax, ay) of the stage: 76 % / 52 % on wide screens, 50 % / 62 % on narrow ones.
 */
function stageFrame(W: number, H: number, narrow: boolean) {
  const ax = narrow ? 0.5 : 0.76, ay = narrow ? 0.62 : 0.52;
  const frameH = Math.max(H, (ay * H) / 0.52, ((1 - ay) * H) / 0.48, ((1 - ax) * W) / 0.36, (ax * W) / 1.14);
  return { ax, ay, frameH };
}

const COLS = 8, ROWS = 4, SEG = 16;
const TILE = 2048, GUTTER = 1;
/** A 2048² RGBA8 tile with its mip chain. */
const TILE_BYTES = (TILE * TILE * 4 * 4) / 3;
const MB = 1024 * 1024;
/** Cloud drift, radians a second (DESIGN.md), and the cloud layer's height above the ground (r = 1.007). */
const CLOUD_DRIFT = 0.004;
const CLOUD_HEIGHT = 0.007;
const ATMOSPHERE_RADIUS = 1.06;
const FADE_SECONDS = 0.4;
/** How long the hand-off waits for the first Retina tiles before showing the Earth with Tier 0 alone. */
const TILE_PATIENCE_MS = 2500;

/** Cities that ping in the orbital section (the prototype's). */
const CITIES: Array<[number, number]> = [[40.7, -74], [34, -118.2], [41.9, -87.6], [47.6, -122.3], [30.3, -97.7], [51.5, -0.1], [48.9, 2.35], [52.5, 13.4], [40.4, -3.7], [35.7, 139.7], [37.6, 127], [1.35, 103.8], [-33.9, 151.2], [25.2, 55.3], [19.1, 72.9], [43.7, -79.4], [19.4, -99.1], [-23.5, -46.6], [33.7, -84.4], [39.7, -105], [25.8, -80.2], [41.9, 12.5], [59.3, 18.1]];

/** The posters' galactic frame (manifest.json `tier0.milkyway.posterOrientation`). */
const GALACTIC: GalacticFrame = {
  galacticX: [-0.48372, 0.1579, -0.86086],
  galacticY: [0.77536, -0.37894, -0.50519],
  galacticZ: [-0.40598, -0.91185, 0.06087],
};

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const sstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const DEG = Math.PI / 180;
/** The shortest signed turn from `a` to `b`, in degrees. */
const turnTo = (a: number, b: number) => ((((b - a + 180) % 360) + 360) % 360) - 180;

/** A point on the unit sphere in three.js SphereGeometry's frame (u = (lon + 180) / 360). */
function ll(lat: number, lon: number, r: number, out = new Vector3()) {
  const phi = (lon + 180) * DEG, th = (90 - lat) * DEG;
  return out.set(-r * Math.cos(phi) * Math.sin(th), r * Math.cos(th), r * Math.sin(phi) * Math.sin(th));
}

/**
 * The posters' Earth sits off the camera's axis (its centre at 76 % / 52 % of the frame), so the point that faces
 * the camera is not the one drawn at the disk's centre. This is the direction from the Earth's centre to the camera,
 * the same at every distance: the surface there is what shows at the anchor.
 */
const TO_CAMERA = new Vector3(
  -(FRAME_CENTER[0] - 0.5) * 2 * FRAME_ASPECT * Math.tan((FOV / 2) * DEG),
  (FRAME_CENTER[1] - 0.5) * 2 * Math.tan((FOV / 2) * DEG),
  1,
).normalize();

/**
 * The direction, from the Earth's centre, of the ground seen at a point of the stage with the camera `dist` away: the
 * ray through that point, met with the unit sphere. TO_CAMERA (the disk's centre) where the ray misses the Earth.
 */
function groundAt(at: StagePoint, view: GlobeView, dist: number) {
  const { ax, ay, frameH } = stageFrame(view.W, view.H, view.narrow);
  const half = Math.tan((FOV / 2) * DEG);
  const ray = new Vector3(
    ((at.x - ax * view.W) / frameH + (FRAME_CENTER[0] - 0.5) * FRAME_ASPECT) * 2 * half,
    -((at.y - ay * view.H) / frameH + (FRAME_CENTER[1] - 0.5)) * 2 * half,
    -1,
  ).normalize();
  // the camera as seen from the Earth's centre
  const from = TO_CAMERA.clone().multiplyScalar(dist / TO_CAMERA.z);
  const b = from.dot(ray);
  const hit = b * b - from.lengthSq() + 1;
  if (hit <= 0) return TO_CAMERA;
  return from.addScaledVector(ray, -b - Math.sqrt(hit)).normalize();
}

/**
 * The turn (as the stage's lon/lat parameters, with the full tilt) that brings a place to face `to` (a direction from
 * the Earth's centre; TO_CAMERA is the disk's centre): spin about the globe's axis until the place's x matches, then
 * tilt it onto that direction.
 */
function turnOnto(lat: number, lon: number, to: Vector3) {
  const n = ll(lat, lon, 1);
  const r = Math.max(Math.hypot(n.x, n.z), 1e-6);
  const spinY = Math.asin(clamp(to.x / r, -1, 1)) - Math.atan2(n.x, n.z);
  const z1 = Math.sqrt(Math.max(0, r * r - to.x * to.x));
  const tiltX = Math.atan2(to.z, to.y) - Math.atan2(z1, n.y);
  return { lon: -spinY / DEG - 90, lat: tiltX / DEG };
}

// ---------------------------------------------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------------------------------------------

const EARTH_VERTEX = `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vE;
varying vec3 vNo;
varying vec3 vP;
varying float vCosLat;
void main() {
  vUv = uv;
  vec3 n = normalize(normal);
  // east and north on the sphere (the posters' tangent frame), then into the world
  vec3 e = cross(vec3(0.0, 1.0, 0.0), n);
  e = dot(e, e) > 1e-8 ? normalize(e) : vec3(1.0, 0.0, 0.0);
  vec3 no = cross(n, e);
  mat3 m = mat3(modelMatrix);
  vN = m * n;
  vE = m * e;
  vNo = m * no;
  vCosLat = length(n.xz);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vP = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const EARTH_FRAGMENT = `
uniform sampler2D uDay;
uniform sampler2D uNight;
uniform sampler2D uNormal;
uniform sampler2D uSpec;
uniform sampler2D uTileDay;
uniform sampler2D uTileNight;
uniform float uDayMix;
uniform float uNightMix;
uniform vec2 uPatch;
uniform vec3 uSun;
uniform float uFade;
uniform float uCloudShift;
uniform float uShadow;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vE;
varying vec3 vNo;
varying vec3 vP;
varying float vCosLat;

// scripts/build-retina-earth-tiles.mjs SHADE, linear
const vec3 CORE = vec3(1.0, 0.7379, 0.4342);
const vec3 HALO = vec3(0.8714, 0.3231, 0.0395);
const vec3 OCEAN_NIGHT = vec3(0.004, 0.008, 0.026);
const vec3 LAND_NIGHT = vec3(0.010, 0.013, 0.026);
const vec3 MOONLIGHT = vec3(0.015, 0.022, 0.045);
const vec3 TWILIGHT = vec3(1.0, 0.42, 0.16);
const vec3 RIM = vec3(0.24, 0.56, 1.0);
const vec3 SPEC_COLOR = vec3(1.0, 0.86, 0.66);
const vec3 CLOUD_DAY = vec3(0.92, 0.95, 1.0);
const vec3 CLOUD_NIGHT = vec3(0.010, 0.016, 0.034);
const float CLOUD_HEIGHT = ${CLOUD_HEIGHT.toFixed(4)};

void main() {
  // the whole planet's maps, and this patch's Retina tile (both read from the top: they are uploaded unflipped)
  vec2 g = vec2((uPatch.x + vUv.x) * 0.125, (uPatch.y + 1.0 - vUv.y) * 0.25);
  vec2 tUv = (${GUTTER.toFixed(1)} + vec2(vUv.x, 1.0 - vUv.y) * ${(TILE - 2 * GUTTER).toFixed(1)}) / ${TILE.toFixed(1)};
  vec3 albedo = texture2D(uDay, g).rgb;
  if (uDayMix > 0.0) albedo = mix(albedo, texture2D(uTileDay, tUv).rgb, uDayMix);
  vec3 nightC = texture2D(uNight, g).rgb;
  if (uNightMix > 0.0) nightC = mix(nightC, texture2D(uTileNight, tUv).rgb, uNightMix);
  vec3 nm = texture2D(uNormal, g).xyz * 2.0 - 1.0;
  vec4 sc = texture2D(uSpec, g);
  float water = sc.r;
  float land = sc.b;

  vec3 N = normalize(vN);
  vec3 E = normalize(vE);
  vec3 No = normalize(vNo);
  vec3 B = normalize(E * nm.x + No * nm.y + N * nm.z);
  vec3 V = normalize(cameraPosition - vP);
  float nlGeo = dot(N, uSun);
  float nl = dot(B, uSun);
  float dayAmt = smoothstep(-0.12, 0.22, nlGeo);

  // the cloud layer, CLOUD_HEIGHT above the ground: drifting east, seen with parallax, its shadow cast away from the sun
  vec2 perR = vec2(1.0 / (6.28318530718 * max(vCosLat, 0.05)), -1.0 / 3.14159265359);
  vec2 cg = g + vec2(-uCloudShift, 0.0);
  vec2 seen = vec2(dot(V, E), dot(V, No)) / max(dot(V, N), 0.25);
  float cloud = texture2D(uSpec, cg + seen * perR * CLOUD_HEIGHT).g;
  float shadow = 0.0;
  if (uShadow > 0.0 && dayAmt > 0.0) {
    vec2 toSun = vec2(dot(uSun, E), dot(uSun, No)) / max(nlGeo, 0.25);
    shadow = texture2D(uSpec, cg + toSun * perR * CLOUD_HEIGHT).g * uShadow * dayAmt;
  }

  // day: albedo, relief, the sun's glint on water
  float lit = 0.06 + max(nl, 0.0);
  vec3 R = reflect(-uSun, N);
  float spec = pow(max(dot(R, V), 0.0), 48.0) * water * smoothstep(0.0, 0.25, nlGeo) * 0.3;
  vec3 dayCol = albedo * lit * (1.0 - 0.3 * shadow) + SPEC_COLOR * spec;
  // night: the city lights, warm halo to pale core, dimmed under cloud
  float lights = dot(nightC, vec3(0.2126, 0.7152, 0.0722));
  float li = pow(lights, 1.1) * 3.2 * (1.0 - 0.6 * cloud);
  float rampT = smoothstep(0.08, 0.6, lights);
  vec3 nightCol = mix(OCEAN_NIGHT, LAND_NIGHT, land) + albedo * MOONLIGHT + mix(HALO, CORE, rampT) * li;
  float tw = smoothstep(-0.14, 0.0, nlGeo) * (1.0 - smoothstep(0.0, 0.1, nlGeo)) * 0.012;
  vec3 col = nightCol * (1.0 - dayAmt) + dayCol * dayAmt + TWILIGHT * tw;
  float litCloud = smoothstep(-0.18, 0.35, nlGeo);
  col = mix(col, mix(CLOUD_NIGHT, CLOUD_DAY, litCloud) * mix(1.0, lit, dayAmt), cloud * mix(0.35, 0.9, litCloud));
  // the thin blue rim toward the limb
  col += RIM * pow(1.0 - max(dot(N, V), 0.0), 4.2) * 0.55 * (0.18 + 0.82 * dayAmt);

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // premultiplied, so a fading Earth lets the poster under the canvas show through
  gl_FragColor = vec4(gl_FragColor.rgb * uFade, uFade);
}`;

const ATMOSPHERE_VERTEX = `
varying vec3 vNv;
varying vec3 vDir;
void main() {
  vNv = normalize(normalMatrix * normal);
  vDir = normalize(mat3(modelMatrix) * position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const ATMOSPHERE_FRAGMENT = `
uniform vec3 uSun;
uniform float uFade;
varying vec3 vNv;
varying vec3 vDir;
void main() {
  float i = pow(smoothstep(0.0, 0.45, -vNv.z), 2.5);
  float s = smoothstep(-0.42, 0.52, dot(normalize(vDir), uSun));
  vec3 c = mix(vec3(0.12, 0.28, 0.72), vec3(0.45, 0.74, 1.0), s) + vec3(1.0, 0.52, 0.22) * s * (1.0 - s) * 1.25;
  gl_FragColor = vec4(c * i * (0.44 + 1.15 * s) * uFade, 0.0);
}`;

/** Additive colour, the canvas's alpha left alone (the page's backdrop keeps showing through). */
const ADD_KEEP_ALPHA = {
  blending: CustomBlending,
  blendEquation: AddEquation,
  blendDst: OneFactor,
  blendSrcAlpha: ZeroFactor,
  blendDstAlpha: OneFactor,
} as const;

// ---------------------------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------------------------

/** Fetches and decodes a picture off the main thread, optionally scaled down (where the browser can). */
async function decode(url: string, signal: AbortSignal, size?: [number, number]): Promise<ImageBitmap> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const blob = await res.blob();
  const opts: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
  if (size) {
    opts.resizeWidth = size[0];
    opts.resizeHeight = size[1];
    opts.resizeQuality = 'high';
  }
  return createImageBitmap(blob, opts);
}

function bitmapTexture(bitmap: ImageBitmap, colorSpace: ColorSpace, opts: { repeatS: boolean; mipmaps: boolean; anisotropy: number }) {
  const t = new Texture(bitmap);
  t.flipY = false; // read from the top in the shaders
  t.colorSpace = colorSpace;
  t.wrapS = opts.repeatS ? RepeatWrapping : ClampToEdgeWrapping;
  t.wrapT = ClampToEdgeWrapping;
  t.generateMipmaps = opts.mipmaps;
  t.minFilter = opts.mipmaps ? LinearMipmapLinearFilter : LinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = opts.anisotropy;
  // free the decoded copy once the GPU has it
  t.onUpdate = () => {
    if (typeof bitmap.close === 'function') bitmap.close();
  };
  t.needsUpdate = true;
  return t;
}

const textureBytes = (w: number, h: number, mipmaps: boolean) => w * h * 4 * (mipmaps ? 4 / 3 : 1);

function glowTexture(ring: boolean, rgb: string) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  if (g) {
    if (ring) {
      g.strokeStyle = `rgba(${rgb},1)`;
      g.lineWidth = 6;
      g.beginPath();
      g.arc(64, 64, 50, 0, 6.283);
      g.stroke();
    } else {
      const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(255,250,235,1)');
      gr.addColorStop(0.28, `rgba(${rgb},0.95)`);
      gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
    }
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------------------------------------------

type Layer = 'day' | 'night';

interface Patch {
  x: number;
  y: number;
  mesh: Mesh;
  material: ShaderMaterial;
  uni: {
    uTileDay: { value: Texture };
    uTileNight: { value: Texture };
    uDayMix: { value: number };
    uNightMix: { value: number };
  };
}

interface Tile {
  key: string;
  layer: Layer;
  patch: Patch;
  state: 'loading' | 'decoded' | 'ready' | 'failed';
  bitmap: ImageBitmap | null;
  tex: Texture | null;
  wantedAt: number;
}

export function createRetinaGlobe(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, opts: GlobeOptions): RetinaGlobe {
  let state: GlobeState = 'loading';
  const setState = (s: GlobeState) => {
    if (state === s || state === 'failed') return;
    state = s;
    opts.onState(s);
  };
  const abort = new AbortController();
  let disposed = false;

  // the context's own attributes (HomeStage chose them) are the ones that count
  const renderer = new WebGLRenderer({ canvas, context: gl, antialias: gl.getContextAttributes()?.antialias ?? false, alpha: true, premultipliedAlpha: true });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.setClearColor(0x000000, 0);
  const caps = renderer.capabilities;
  const anisotropy = Math.min(16, caps.getMaxAnisotropy());

  const onLost = (e: Event) => {
    e.preventDefault();
    setState('failed');
  };
  canvas.addEventListener('webglcontextlost', onLost);

  let view = opts.view;
  const nav = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number };
  const tilesAllowed = !nav.connection?.saveData && caps.maxTextureSize >= TILE && (nav.deviceMemory ?? 8) >= 4;
  const maxTiles = () => (!tilesAllowed ? 0 : view.handheld ? 4 : 6);
  const maxPixelRatio = () => (view.handheld ? 3 : 2.5);
  let pixelRatio = Math.min(window.devicePixelRatio || 1, maxPixelRatio());
  let cloudShadows = 1;

  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, FRAME_ASPECT, 0.1, 100);
  camera.position.set(0, 0, HERO.dist);

  const sky = createMilkyWay(GALACTIC);
  scene.add(sky.group);

  const tilt = new Group(), spin = new Group();
  tilt.add(spin);
  scene.add(tilt);

  // ---- Tier 0 placeholders and shared uniforms ----
  const black = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  black.needsUpdate = true;
  const flat = new DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
  flat.needsUpdate = true;
  const shared = {
    uDay: { value: black as Texture },
    uNight: { value: black as Texture },
    uNormal: { value: flat as Texture },
    uSpec: { value: black as Texture },
    uSun: { value: new Vector3() },
    uFade: { value: 0 },
    uCloudShift: { value: 0 },
    uShadow: { value: 1 },
  };

  // ---- the 8 × 4 patches ----
  const patches: Patch[] = [];
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const geo = new SphereGeometry(1, SEG, SEG, (x * Math.PI) / 4, Math.PI / 4, (y * Math.PI) / 4, Math.PI / 4);
      // patch-local uv, 0…1 west to east and south to north (SphereGeometry nudges the pole rows; undo that)
      const uv = geo.getAttribute('uv');
      for (let iy = 0; iy <= SEG; iy++) for (let ix = 0; ix <= SEG; ix++) uv.setXY(iy * (SEG + 1) + ix, ix / SEG, 1 - iy / SEG);
      uv.needsUpdate = true;
      const uni = {
        uTileDay: { value: black as Texture },
        uTileNight: { value: black as Texture },
        uDayMix: { value: 0 },
        uNightMix: { value: 0 },
      };
      const material = new ShaderMaterial({
        uniforms: { ...shared, ...uni, uPatch: { value: new Vector2(x, y) } },
        vertexShader: EARTH_VERTEX,
        fragmentShader: EARTH_FRAGMENT,
      });
      const mesh = new Mesh(geo, material);
      spin.add(mesh);
      patches.push({ x, y, mesh, material, uni });
    }
  }

  // ---- the atmosphere ----
  const atmoUniforms = { uSun: shared.uSun, uFade: { value: 0 } };
  const atmoGeo = new SphereGeometry(ATMOSPHERE_RADIUS, 96, 64);
  const atmoMat = new ShaderMaterial({
    uniforms: atmoUniforms,
    vertexShader: ATMOSPHERE_VERTEX,
    fragmentShader: ATMOSPHERE_FRAGMENT,
    side: BackSide,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    ...ADD_KEEP_ALPHA,
    blendSrc: OneFactor,
  });
  tilt.add(new Mesh(atmoGeo, atmoMat));

  // ---- the beacon and the city pings ----
  const gDot = glowTexture(false, '255,200,103'), gRing = glowTexture(true, '255,200,103');
  const cDot = glowTexture(false, '92,200,255'), cRing = glowTexture(true, '92,200,255');
  const spriteMat = (map: Texture) =>
    new SpriteMaterial({ map, transparent: true, depthWrite: false, opacity: 0, ...ADD_KEEP_ALPHA, blendSrc: SrcAlphaFactor });
  const beaconDot = new Sprite(spriteMat(gDot));
  const beaconRing = new Sprite(spriteMat(gRing));
  const beaconRing2 = new Sprite(spriteMat(gRing));
  spin.add(beaconDot, beaconRing, beaconRing2);
  const placeBeacon = (lat: number, lon: number) => {
    ll(lat, lon, 1.009, beaconDot.position);
    beaconRing.position.copy(beaconDot.position);
    beaconRing2.position.copy(beaconDot.position);
  };
  placeBeacon(HOME_LIGHT.lat, HOME_LIGHT.lon);
  const pings = CITIES.map(([la, lo], n) => {
    const cyan = n % 3 === 0;
    const dot = new Sprite(spriteMat(cyan ? cDot : gDot));
    const ring = new Sprite(spriteMat(cyan ? cRing : gRing));
    ll(la, lo, 1.01, dot.position);
    ring.position.copy(dot.position);
    dot.scale.setScalar(0.032);
    dot.visible = ring.visible = false;
    spin.add(dot, ring);
    return { dot, ring, off: (n * 0.618) % 1, dur: 2.5 + (n % 4) * 0.55 };
  });

  // ---- the camera's state ----
  /** A searched place, and the stage's lon/lat that centre it (centreOn). */
  let focus: { lat: number; lon: number; dist: number; turnLon: number; turnLat: number } | null = null;
  let mode: GlobeMode | null = null;
  let dragLon = 0, dragLat = 0;
  let curLon = HERO.lon, curLat = HERO.lat, curDist = HERO.dist, curTilt = TILT;
  let first = true;
  let cloudAngle = 0;
  /** Seconds of ambient motion (sway, clouds), counted from the end of the hand-off so the first frame is the poster's. */
  let liveT = 0;
  let beaconPop = 1;

  function layout() {
    const { W, H, narrow } = view;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(W, H, false);
    // a window onto the posters' 3:2 frame, placed as the posters are (stageFrame)
    const { ax, ay, frameH } = stageFrame(W, H, narrow);
    const fullW = FRAME_ASPECT * frameH;
    camera.aspect = FRAME_ASPECT;
    camera.setViewOffset(fullW, frameH, FRAME_CENTER[0] * fullW - ax * W, FRAME_CENTER[1] * frameH - ay * H, W, H);
    camera.updateProjectionMatrix();
  }
  layout();

  // ---------------------------------------------------------------------------------------------------------------
  // Tier 0
  // ---------------------------------------------------------------------------------------------------------------
  let tier0Bytes = 0;
  let tier0ReadyAt = 0;
  const tier0 = async () => {
    // Phones keep the day picture and the relief at 2048 wide (the Retina tiles carry the detail); everyone gets the
    // glint/cloud/land map at 2048 (NASA's clouds are 2048 wide to begin with).
    const small: [number, number] | undefined = view.handheld ? [2048, 1024] : undefined;
    const upload = (bmp: ImageBitmap, colorSpace: ColorSpace, mipmaps = true) => {
      if (disposed) {
        bmp.close?.();
        throw new Error('disposed');
      }
      const w = bmp.width, h = bmp.height;
      const tex = bitmapTexture(bmp, colorSpace, { repeatS: true, mipmaps, anisotropy });
      renderer.initTexture(tex); // upload now, not inside a frame
      tier0Bytes += textureBytes(w, h, mipmaps);
      return tex;
    };
    // every fetch starts at once; each is marked handled so a failure or an abort never surfaces as an unhandled
    // rejection while an earlier one is still awaited
    const start = (file: string, size?: [number, number]) => {
      const pending = decode(`${opts.base}/${file}`, abort.signal, size);
      pending.catch(() => undefined);
      return pending;
    };
    const night = start('earth-night-4k.webp');
    const spec = start('earth-spec-clouds-4k.webp', [2048, 1024]);
    const day = start('earth-day-4k.webp', small);
    const normal = start('earth-normal-4k.webp', small);
    const milky = start('milkyway-2k.webp');
    // uploaded one after another as they arrive, the night first: it is the hero
    shared.uNight.value = upload(await night, SRGBColorSpace);
    shared.uSpec.value = upload(await spec, NoColorSpace);
    shared.uDay.value = upload(await day, SRGBColorSpace);
    shared.uNormal.value = upload(await normal, NoColorSpace);
    tier0ReadyAt = performance.now();
    milky
      .then((bmp) => sky.setTexture(upload(bmp, NoColorSpace, false)))
      .catch(() => {
        // the stars alone
      });
  };
  tier0().catch(() => {
    if (!disposed) setState('failed');
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Tier 1: the Retina tile streamer
  // ---------------------------------------------------------------------------------------------------------------
  const tiles = new Map<string, Tile>();
  let lastStream = 0;
  let firstWanted: string[] | null = null;
  let lastWanted: string[] = [];
  const qInv = new Quaternion(), dir = new Vector3(), oc = new Vector3(), hit = new Vector3();
  const SAMPLES = 9;

  /**
   * The tiles the screen needs now. A 9 × 9 grid of rays from the camera through the stage finds which patches are
   * on screen and how much of it each covers (so a patch that crosses the screen only along an edge still counts),
   * and where the sun is on each; the best-covered patches get the layer the sun leaves visible there: night lights
   * in the dark, the day picture in the light, both along the terminator.
   */
  function wantedTiles(): Array<{ key: string; layer: Layer; patch: Patch }> {
    const limit = maxTiles();
    if (!limit) return [];
    camera.updateMatrixWorld();
    tilt.updateMatrixWorld(true);
    spin.getWorldQuaternion(qInv).invert();
    const sun = shared.uSun.value;
    const centre = tilt.position;
    oc.copy(camera.position).sub(centre);
    const c = oc.lengthSq() - 1;
    const cover = new Map<Patch, { n: number; minSun: number; maxSun: number; sunSum: number }>();
    for (let j = 0; j < SAMPLES; j++) {
      for (let i = 0; i < SAMPLES; i++) {
        const sx = -0.96 + (1.92 * i) / (SAMPLES - 1), sy = -0.96 + (1.92 * j) / (SAMPLES - 1);
        dir.set(sx, sy, 0.5).unproject(camera).sub(camera.position).normalize();
        const b = oc.dot(dir), disc = b * b - c;
        if (disc < 0) continue; // this ray misses the Earth
        const t = -b - Math.sqrt(disc);
        hit.copy(camera.position).addScaledVector(dir, t).sub(centre); // the world-space normal there
        const sunDot = hit.dot(sun);
        hit.applyQuaternion(qInv); // into the globe's own frame
        const lat = 90 - Math.acos(clamp(hit.y, -1, 1)) / DEG;
        const lon = ((((Math.atan2(hit.z, -hit.x) / DEG - 180) % 360) + 540) % 360) - 180;
        const px = clamp(Math.floor((lon + 180) / 45), 0, COLS - 1), py = clamp(Math.floor((90 - lat) / 45), 0, ROWS - 1);
        const patch = patches[py * COLS + px];
        const e = cover.get(patch) ?? { n: 0, minSun: 1, maxSun: -1, sunSum: 0 };
        e.n++;
        e.minSun = Math.min(e.minSun, sunDot);
        e.maxSun = Math.max(e.maxSun, sunDot);
        e.sunSum += sunDot;
        cover.set(patch, e);
      }
    }
    const ranked = [...cover.entries()].sort((a, b) => b[1].n - a[1].n);
    const out: Array<{ key: string; layer: Layer; patch: Patch }> = [];
    for (const [patch, e] of ranked) {
      // night lights show wherever the day has not fully come (nl < 0.22), the day picture wherever it has begun
      const layers: Layer[] = [];
      if (e.minSun < 0.2) layers.push('night');
      if (e.maxSun > -0.1) layers.push('day');
      if (layers.length === 2 && e.sunSum / e.n > 0.05) layers.reverse();
      for (const layer of layers) {
        if (out.length >= limit) return out;
        out.push({ key: `${layer}/${patch.x}/${patch.y}`, layer, patch });
      }
    }
    return out;
  }

  function bind(tile: Tile, tex: Texture | null) {
    const u = tile.patch.uni;
    if (tile.layer === 'day') {
      u.uTileDay.value = tex ?? black;
      if (!tex) u.uDayMix.value = 0;
    } else {
      u.uTileNight.value = tex ?? black;
      if (!tex) u.uNightMix.value = 0;
    }
  }

  function release(tile: Tile) {
    if (tile.state === 'ready') bind(tile, null);
    tile.tex?.dispose();
    tile.bitmap?.close?.();
    tile.tex = null;
    tile.bitmap = null;
    tiles.delete(tile.key);
  }

  function load(want: { key: string; layer: Layer; patch: Patch }, now: number) {
    const tile: Tile = { key: want.key, layer: want.layer, patch: want.patch, state: 'loading', bitmap: null, tex: null, wantedAt: now };
    tiles.set(want.key, tile);
    decode(`${opts.base}/tiles/${want.layer}/z1_x${want.patch.x}_y${want.patch.y}.webp`, abort.signal)
      .then((bmp) => {
        if (disposed || tiles.get(tile.key) !== tile) {
          bmp.close?.();
          return;
        }
        tile.bitmap = bmp;
        tile.state = 'decoded';
      })
      .catch(() => {
        if (tiles.get(tile.key) === tile) tile.state = 'failed';
      });
  }

  function stream(now: number) {
    if (now - lastStream < 250) return;
    lastStream = now;
    const want = wantedTiles();
    lastWanted = want.map((w) => w.key);
    if (!firstWanted) firstWanted = lastWanted;
    const wantedKeys = new Set(want.map((w) => w.key));
    for (const t of tiles.values()) if (wantedKeys.has(t.key)) t.wantedAt = now;
    // let go of tiles no one has wanted for a while
    for (const t of [...tiles.values()]) if (!wantedKeys.has(t.key) && now - t.wantedAt > 3000) release(t);
    let inFlight = 0;
    for (const t of tiles.values()) if (t.state === 'loading') inFlight++;
    for (const w of want) {
      if (tiles.has(w.key)) continue;
      if (inFlight >= 2) break;
      let held = 0;
      for (const t of tiles.values()) if (t.state !== 'failed') held++;
      if (held >= maxTiles()) {
        // make room: the least recently wanted tile that is not wanted now
        let oldest: Tile | null = null;
        for (const t of tiles.values()) if (!wantedKeys.has(t.key) && (!oldest || t.wantedAt < oldest.wantedAt)) oldest = t;
        if (!oldest) break;
        release(oldest);
      }
      load(w, now);
      inFlight++;
    }
  }

  /** Uploads at most one decoded tile a frame, and fades tiles in. Returns true while any is still fading. */
  function settleTiles(dt: number) {
    let busy = false;
    for (const t of tiles.values()) {
      if (t.state === 'decoded' && t.bitmap) {
        t.tex = bitmapTexture(t.bitmap, SRGBColorSpace, { repeatS: false, mipmaps: true, anisotropy });
        t.bitmap = null; // closed by the texture once uploaded
        renderer.initTexture(t.tex);
        t.state = 'ready';
        bind(t, t.tex);
        busy = true;
        break;
      }
    }
    const step = dt / 0.5;
    for (const t of tiles.values()) {
      if (t.state !== 'ready') continue;
      const mix = t.layer === 'day' ? t.patch.uni.uDayMix : t.patch.uni.uNightMix;
      if (mix.value < 1) {
        mix.value = Math.min(1, mix.value + step);
        busy = true;
      }
    }
    return busy;
  }

  function firstTilesDone() {
    if (!firstWanted) return false;
    return firstWanted.every((k) => {
      const t = tiles.get(k);
      return !t || t.state === 'ready' || t.state === 'failed';
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Frames
  // ---------------------------------------------------------------------------------------------------------------
  const handoff = { earth: 0, sky: 0 };
  let slowFrames = 0, frameAvg = 16;

  function guardFrameTime(f: GlobeFrame) {
    // CONTRACT.md §3.3: a rolling frame time over 22 ms for 30 frames steps the pixel ratio down toward 1.25 and
    // drops the cloud shadows
    if (!f.fullRate || f.dt <= 0 || f.dt > 0.25) {
      slowFrames = 0;
      return;
    }
    frameAvg += (f.dt * 1000 - frameAvg) * 0.1;
    slowFrames = frameAvg > 22 ? slowFrames + 1 : 0;
    if (slowFrames >= 30 && pixelRatio > 1.25) {
      pixelRatio = Math.max(1.25, pixelRatio - 0.25);
      cloudShadows = 0;
      slowFrames = 0;
      frameAvg = 16;
      layout();
    }
  }

  function render(f: GlobeFrame): boolean {
    if (disposed || state === 'failed') return false;
    let busy = false;
    const ease = (rate: number) => (f.reduced || first ? 1 : 1 - Math.exp(-f.dt * rate));

    // ---- where the camera wants to be ----
    const dawn = mode === 'close-dawn' ? 1 : mode === 'hero-night' ? 0 : f.dawn;
    const lower = mode ? mode === 'close-dawn' : f.lower;
    let lonT: number, latT: number, distT: number, tiltT: number;
    if (lower) {
      const orbit = view.narrow ? NARROW_ORBIT : ORBIT;
      lonT = lerp(orbit.lon, DAWN.lon, dawn);
      latT = lerp(orbit.lat, DAWN.lat, dawn);
      distT = lerp(DIVE_DIST, lerp(orbit.dist, DAWN.dist, dawn), mode ? 1 : sstep(3.6, 4.75, f.u));
      tiltT = TILT;
    } else {
      const sway = f.reduced || focus ? 0 : Math.sin(liveT * 0.14) * 2.2;
      lonT = (focus ? focus.turnLon : HERO.lon) + dragLon + sway;
      latT = clamp((focus ? focus.turnLat : HERO.lat) + dragLat, -85, 85);
      distT = lerp(DIVE_DIST, focus ? focus.dist : HERO.dist, mode ? 1 : sstep(3.6, 4.9, f.u));
      tiltT = focus ? 1 : TILT;
    }
    const e = ease(4.5);
    const dLon = turnTo(curLon, lonT);
    curLon += dLon * e;
    curLat += (latT - curLat) * e;
    curDist += (distT - curDist) * e;
    curTilt += (tiltT - curTilt) * e;
    // a turn or a zoom under way wants every frame; the hero's slow sway (a lag under 0.1°) is ambient motion
    if (Math.abs(dLon) > 0.3 || Math.abs(latT - curLat) > 0.05 || Math.abs(distT - curDist) > 0.002 || Math.abs(tiltT - curTilt) > 0.002) busy = true;
    first = false;

    camera.position.set(0, 0, curDist);
    const half = Math.tan((FOV / 2) * DEG) * curDist;
    tilt.position.set((FRAME_CENTER[0] - 0.5) * 2 * half * FRAME_ASPECT, -(FRAME_CENTER[1] - 0.5) * 2 * half, 0);
    spin.rotation.y = -(curLon + 90) * DEG;
    tilt.rotation.x = curLat * curTilt * DEG;
    const sunTheta = lerp(HERO.sun, DAWN.sun, dawn) * DEG;
    shared.uSun.value.set(-Math.sin(sunTheta), SUN_Y, Math.cos(sunTheta)).normalize();

    // clouds drift east; ambient time only runs once the hand-off is done, so the first frame is the poster's
    if (!f.reduced && handoff.sky >= 1) {
      liveT += f.dt;
      cloudAngle = (cloudAngle + CLOUD_DRIFT * f.dt) % (Math.PI * 2);
    }
    shared.uCloudShift.value = cloudAngle / (Math.PI * 2);
    shared.uShadow.value = cloudShadows;

    // ---- Retina tiles ----
    const now = performance.now();
    if (tier0ReadyAt) stream(now);
    if (settleTiles(f.dt)) busy = true;

    // ---- the hand-off from the poster: the Earth first, then the sky ----
    if (state === 'loading' && tier0ReadyAt && (firstTilesDone() || now - tier0ReadyAt > TILE_PATIENCE_MS || !maxTiles())) setState('handoff');
    if (state === 'handoff') {
      if (handoff.earth < 1) handoff.earth = Math.min(1, handoff.earth + f.dt / FADE_SECONDS);
      else handoff.sky = Math.min(1, handoff.sky + f.dt / FADE_SECONDS);
      if (handoff.sky >= 1) setState('ready');
      busy = true;
    }
    if (state === 'loading') return true; // nothing to show yet; keep the streamer ticking

    guardFrameTime(f);
    shared.uFade.value = handoff.earth;
    atmoUniforms.uFade.value = handoff.sky;
    sky.update({ t: f.t, dt: f.dt, pointerX: f.pointerX, pointerY: f.pointerY, fade: handoff.sky, pixelRatio, reduced: f.reduced });

    // ---- the beacon: the home light, or the searched place ----
    // on a narrow screen the home light is always behind the hero's words, so only a searched place gets its beacon
    const beaconOn = lower || (view.narrow && !focus) ? 0 : handoff.earth;
    if (focus) {
      const arrived = Math.abs(turnTo(curLon, focus.turnLon)) < 4 && Math.abs(curLat - focus.turnLat) < 4;
      if (arrived && beaconPop < 1) {
        beaconPop = Math.min(1, beaconPop + f.dt / 0.6);
        busy = true;
      }
    }
    const pop = beaconPop < 1 ? Math.sin(beaconPop * Math.PI * 0.5) * (1 + 0.35 * Math.sin(beaconPop * Math.PI)) : 1;
    const pulse = f.reduced ? 0.5 : (f.t * 0.55) % 1;
    const pulse2 = f.reduced ? 0 : (f.t * 0.55 + 0.5) % 1;
    // smaller on a searched place, seen close up, so the city's own lights show through it
    const size = (focus ? (focus.dist < HERO.dist ? 0.018 : 0.03) : 0.044) * pop;
    beaconDot.scale.setScalar(size);
    beaconRing.scale.setScalar((0.035 + pulse * 0.11) * pop);
    beaconRing2.scale.setScalar((0.035 + pulse2 * 0.11) * pop);
    beaconDot.material.opacity = beaconOn * (beaconPop > 0 ? 1 : 0);
    beaconRing.material.opacity = (1 - pulse) * 0.85 * beaconOn;
    beaconRing2.material.opacity = focus ? (1 - pulse2) * 0.6 * beaconOn : 0;
    beaconDot.visible = beaconRing.visible = beaconOn > 0.01;
    beaconRing2.visible = beaconOn > 0.01 && !!focus;

    // ---- city pings ----
    const pingAmt = lower ? f.pings : 0;
    for (const pg of pings) {
      const a = f.reduced ? 0.5 : (f.t / pg.dur + pg.off) % 1;
      pg.ring.scale.setScalar(0.015 + a * 0.105);
      pg.ring.material.opacity = (1 - a) * pingAmt;
      pg.dot.material.opacity = pingAmt * 0.9;
      pg.dot.visible = pg.ring.visible = pingAmt > 0.01;
    }

    renderer.render(scene, camera);
    return busy;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The controller's half
  // ---------------------------------------------------------------------------------------------------------------
  return {
    get state() {
      return state;
    },
    handoff,
    resize(v: GlobeView) {
      view = v;
      pixelRatio = Math.min(pixelRatio, window.devicePixelRatio || 1, maxPixelRatio());
      if (pixelRatio < 1) pixelRatio = Math.min(window.devicePixelRatio || 1, maxPixelRatio());
      layout();
    },
    render,
    focus(lat, lon, zoom, at) {
      dragLon = dragLat = 0;
      mode = null;
      const la = clamp(lat, -80, 80);
      const dist = zoom === 'orbit' ? HERO.dist : REGION_DIST;
      const turn = turnOnto(la, lon, at ? groundAt(at, view, dist) : TO_CAMERA);
      focus = { lat: la, lon, dist, turnLon: turn.lon, turnLat: turn.lat };
      placeBeacon(lat, lon);
      beaconPop = 0;
    },
    aim(at) {
      if (!focus) return;
      const turn = turnOnto(focus.lat, focus.lon, at ? groundAt(at, view, focus.dist) : TO_CAMERA);
      focus.turnLon = turn.lon;
      focus.turnLat = turn.lat;
    },
    reset() {
      focus = null;
      mode = null;
      dragLon = dragLat = 0;
      placeBeacon(HOME_LIGHT.lat, HOME_LIGHT.lon);
      beaconPop = 1;
    },
    setMode(m) {
      mode = m;
    },
    drag(dx, dy) {
      dragLon -= dx * 0.22;
      dragLat = clamp(dragLat + dy * 0.16, -35, 35);
    },
    skipHandoff() {
      handoff.earth = handoff.sky = 1;
    },
    stats() {
      let tilesBytes = 0, loading = 0;
      const keys: string[] = [];
      for (const t of tiles.values()) {
        if (t.state === 'ready') {
          tilesBytes += TILE_BYTES;
          keys.push(t.key);
        } else if (t.state === 'loading' || t.state === 'decoded') loading++;
      }
      return {
        state,
        pixelRatio,
        tier0MB: Math.round((tier0Bytes / MB) * 10) / 10,
        tilesMB: Math.round((tilesBytes / MB) * 10) / 10,
        tiles: keys,
        wanted: lastWanted,
        tilesLoading: loading,
        maxTiles: maxTiles(),
        cloudShadows: cloudShadows > 0,
      };
    },
    dispose() {
      disposed = true;
      abort.abort();
      canvas.removeEventListener('webglcontextlost', onLost);
      for (const t of [...tiles.values()]) release(t);
      for (const patch of patches) {
        patch.mesh.geometry.dispose();
        patch.material.dispose();
      }
      for (const t of [shared.uDay.value, shared.uNight.value, shared.uNormal.value, shared.uSpec.value]) t.dispose();
      for (const t of [black, flat, gDot, gRing, cDot, cRing]) t.dispose();
      for (const s of [beaconDot, beaconRing, beaconRing2, ...pings.flatMap((pg) => [pg.dot, pg.ring])]) s.material.dispose();
      atmoGeo.dispose();
      atmoMat.dispose();
      sky.dispose();
      renderer.dispose();
    },
  };
}
