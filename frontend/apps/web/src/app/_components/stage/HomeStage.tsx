'use client';

// ============================================================
// The homepage's one continuous, fixed sci-fi stage (DESIGN.md §2, CONTRACT.md §3): the Retina Earth and the Milky
// Way (retinaGlobe.ts, milkyWay.ts), the night Home → Street → Town panorama (homeTownStage.ts), and the crisp
// posters that stand in for the Earth on first paint and wherever WebGL is not available.
//
// - First paint is the server-rendered hero poster (public/home/earth-hero-poster.avif/webp, fetchPriority high),
//   placed so its Earth sits exactly where the WebGL Earth will. Nothing here waits for JavaScript.
// - After the page has loaded, and only where WebGL2 works without a software fallback and the visitor has not asked
//   for reduced motion, three.js is imported and the Earth takes over from the poster in place (retinaGlobe.ts).
//   Otherwise the posters stay: the night hero, and the dawn close near the end of the page. No error is logged.
// - Scroll moves one camera scale `u` through the sections' keys: the hero 5 (the Earth), the proof strip 4.3,
//   Home & Day 1 (one home, 15 m), Mail & Cards 1.25, Businesses 2.1 (the street, 300 m), Plans 3 (the town, 5 km,
//   held until Pulse comes up),
//   Pulse, Atlas & AI 4.75 (the orbital Earth with city pings), the close 5.3 (dawn). Sections are found by the ids
//   CONTRACT.md §4 fixes; an element with `data-stage-scale` overrides them (the prototype's `data-scale`, renamed
//   because the cards' StyleFace already puts a `data-scale` of its own on the page).
// - Only the layer on screen is drawn: the Earth while its alpha is above 0.01, the town while its alpha is. When the
//   scale is still, the loop drops to gentle ambient motion (30 frames a second for the Earth, 12 for the town);
//   with reduced motion it draws only when the scroll changes something; it stops while the tab is hidden.
// - `homeGlobe` (below) is the page-wide RetinaGlobeController. The stage hands it to the hero's globeFocus.ts
//   (registerGlobe), so the address and business doors' focusGlobe() turns this Earth; a focus asked for before the
//   Earth is ready is applied once it is. Where only the posters show, a focus changes nothing on screen.
// - On a wide screen a searched place comes to rest at the hero's `data-globe-spot`, the open sky between the headline
//   and the result card, so its beacon is never behind the card; on a narrow one, at the Earth's centre.
// ============================================================

import { useEffect, useRef } from 'react';
import type { GlobeMode, GlobeState, GlobeView, GlobeZoom, RetinaGlobe, RetinaGlobeController, StagePoint } from './retinaGlobe';
import type { HomeTownStage } from './homeTownStage';
import { registerGlobe } from '../globeFocus';
import styles from './earthStage.module.css';

/** Where public/home is served (its README lists every source and credit). */
const MEDIA = '/home';
const NARROW_QUERY = '(max-width: 959.98px)';

/** The town, 5 km across. */
const PLANS_SCALE = 3;
/** The camera's scale where each section starts (CONTRACT.md §4 ids; the prototype's data-scale values). */
const SECTION_SCALES: Array<[string, number]> = [
  ['how-it-works', 4.3],
  ['place', 1],
  ['mail', 1.25],
  ['businesses', 2.1],
  ['plans', PLANS_SCALE],
  ['pulse', 4.75],
  ['get-the-app', 5.3],
];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const sstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------------------------------------------
// The page-wide handle
// ---------------------------------------------------------------------------------------------------------------

interface LiveStage {
  focus(lat: number, lon: number, zoom: GlobeZoom): void;
  reset(): void;
  setMode(mode: GlobeMode): void;
  pause(): void;
  resume(): void;
  dispose(): void;
}

let live: LiveStage | null = null;
/** The last request made through `homeGlobe`, applied when the stage (or its Earth) comes up. */
let wanted: { focus: [number, number, GlobeZoom] | null; mode: GlobeMode | null } = { focus: null, mode: null };

/**
 * The homepage Earth's controller (CONTRACT.md §3.2), safe to call from any client component at any time: before
 * the stage has started, while the Earth is still loading, or where only the posters show.
 */
export const homeGlobe: RetinaGlobeController = {
  focusLatLon(lat, lon, zoomLevel = 'region') {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    wanted = { focus: [lat, lon, zoomLevel], mode: null };
    live?.focus(lat, lon, zoomLevel);
  },
  resetView() {
    wanted = { focus: null, mode: null };
    live?.reset();
  },
  setMode(mode) {
    wanted = { ...wanted, mode };
    live?.setMode(mode);
  },
  pause() {
    live?.pause();
  },
  resume() {
    live?.resume();
  },
  dispose() {
    live?.dispose();
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------------------------------------------

export default function HomeStage() {
  const stage = useRef<HTMLDivElement>(null);
  const heroPoster = useRef<HTMLPictureElement>(null);
  const closePoster = useRef<HTMLPictureElement>(null);
  const earth = useRef<HTMLCanvasElement>(null);
  const town = useRef<HTMLCanvasElement>(null);
  const scrim = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const els = { stage: stage.current, heroPoster: heroPoster.current, closePoster: closePoster.current, earth: earth.current, town: town.current, scrim: scrim.current };
    if (!els.stage || !els.heroPoster || !els.closePoster || !els.earth || !els.town || !els.scrim) return;
    return startStage(els as StageElements);
  }, []);

  return (
    <div ref={stage} className={styles.stage} aria-hidden="true">
      <picture ref={heroPoster} className={styles.poster}>
        <source type="image/avif" srcSet={`${MEDIA}/earth-hero-poster.avif`} />
        {/* A fixed, pre-made 2× still (scripts/build-retina-earth-tiles.mjs), placed to match the WebGL camera. */}
        <img src={`${MEDIA}/earth-hero-poster.webp`} alt="" width={2400} height={1600} fetchPriority="high" decoding="async" />
      </picture>
      {/* The dawn still, for browsers without WebGL; its pictures are set only when the close comes near. */}
      <picture ref={closePoster} className={styles.poster} data-close="">
        <source type="image/avif" />
        <img alt="" width={2400} height={1600} decoding="async" />
      </picture>
      <canvas ref={earth} className={styles.earth} />
      <canvas ref={town} className={styles.town} />
      <div ref={scrim} className={styles.scrim} />
      <div className={styles.vignette} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The driver
// ---------------------------------------------------------------------------------------------------------------

interface StageElements {
  stage: HTMLDivElement;
  heroPoster: HTMLPictureElement;
  closePoster: HTMLPictureElement;
  earth: HTMLCanvasElement;
  town: HTMLCanvasElement;
  scrim: HTMLDivElement;
}

function startStage(els: StageElements): () => void {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const narrowMq = window.matchMedia(NARROW_QUERY);
  const coarseMq = window.matchMedia('(pointer: coarse)');
  const debug = new URLSearchParams(window.location.search).has('stage-debug');
  const cleanups: Array<() => void> = [];
  const listen = <T extends EventTarget>(target: T, type: string, fn: (e: Event) => void, opts?: AddEventListenerOptions) => {
    target.addEventListener(type, fn, opts);
    cleanups.push(() => target.removeEventListener(type, fn, opts));
  };

  let disposed = false, paused = false;
  let W = 1, H = 1, narrow = false, handheld = false;
  // the camera's scale and the orbital section's two dials: targets from the scroll, eased toward
  let u = 5, uT = 5, dawn = 0, dawnT = 0, pings = 0, pingsT = 0, lower = false;
  let keys: Array<[number, number]> = [[0, 5]];
  let lowerFrom = Infinity, closeTop = Infinity;
  let pointerX = 0, pointerY = 0;
  let town: HomeTownStage | null = null;
  let globe: RetinaGlobe | null = null;
  let webgl: 'pending' | 'on' | 'off' = reduced ? 'off' : 'pending';
  const t0 = performance.now();
  let last = t0, raf = 0, timer = 0, fullRate = false;
  /** Frames drawn per layer (for ?stage-debug). */
  const drawn = { loop: 0, town: 0, globe: 0 };

  // ---------- sizes and section keys ----------
  const view = (): GlobeView => ({ W, H, narrow, handheld });
  function measure() {
    const w = els.stage.clientWidth, h = els.stage.clientHeight;
    const n = narrowMq.matches, hh = coarseMq.matches;
    if (w === W && h === H && n === narrow && hh === handheld) return false;
    W = Math.max(1, w);
    H = Math.max(1, h);
    narrow = n;
    handheld = hh;
    town?.resize(W, H);
    globe?.resize(view());
    globe?.aim(openSpot());
    return true;
  }

  /** Where a searched place should come to rest: the hero's open spot, kept on screen; null for the Earth's centre. */
  function openSpot(): StagePoint | null {
    const spot = narrow ? null : document.querySelector('[data-globe-spot]');
    if (!spot?.getClientRects().length) return null;
    const { left, top } = spot.getBoundingClientRect();
    return { x: left, y: clamp(top, H * 0.2, H * 0.6) };
  }

  function buildKeys() {
    const y0 = window.scrollY;
    const top = (el: Element) => el.getBoundingClientRect().top + y0;
    const byId = (id: string) => document.getElementById(id);
    // the hero holds the Earth's full view (the posters' camera) until it starts to scroll away
    keys = [[0, 5], [window.innerHeight * 0.35, 5]];
    const marked = Array.from(document.querySelectorAll<HTMLElement>('[data-stage-scale]'));
    if (marked.length) for (const el of marked) keys.push([top(el), Number(el.dataset.stageScale) || 5]);
    else for (const [id, s] of SECTION_SCALES) {
      const el = byId(id);
      if (el) keys.push([top(el), s]);
    }
    const plans = byId('plans'), pulse = byId('pulse'), close = byId('get-the-app');
    // the town holds all through Plans & Support Train (DESIGN.md §3.2); the climb back to orbit is Pulse's arrival
    if (!marked.length && plans && pulse) {
      const leave = top(pulse) - window.innerHeight * 0.9;
      if (leave > top(plans)) keys.push([leave, PLANS_SCALE]);
    }
    keys.sort((a, b) => a[0] - b[0]);
    lowerFrom = plans ? top(plans) : pulse ? top(pulse) - window.innerHeight : Infinity;
    closeTop = close ? top(close) : Infinity;
  }

  function scaleAt(probe: number) {
    if (probe <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      if (probe <= keys[i][0]) {
        const [y0, v0] = keys[i - 1], [y1, v1] = keys[i];
        return y1 === y0 ? v1 : lerp(v0, v1, (probe - y0) / (y1 - y0));
      }
    }
    return keys[keys.length - 1][1];
  }

  // ---------- the scroll ----------
  function onScroll() {
    const y = window.scrollY, vh = window.innerHeight;
    const probe = y + vh * 0.35;
    uT = scaleAt(probe);
    lower = probe >= lowerFrom;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - vh);
    if (Number.isFinite(closeTop)) {
      const from = closeTop - vh * 0.9;
      dawnT = sstep(from, Math.max(from + 1, Math.min(closeTop - vh * 0.25, maxScroll)), y);
    }
    else dawnT = sstep(0.78, 0.96, y / maxScroll);
    pingsT = lower ? sstep(3.9, 4.75, uT) * (1 - dawnT * 0.45) : 0;
    wake();
  }

  // ---------- what shows, written only when it changes ----------
  const shown = new Map<HTMLElement, number>();
  function show(el: HTMLElement, a: number) {
    const v = a < 0.005 ? 0 : a > 0.995 ? 1 : Math.round(a * 1000) / 1000;
    if (shown.get(el) === v) return;
    shown.set(el, v);
    el.style.opacity = String(v);
    el.style.visibility = v === 0 ? 'hidden' : 'visible';
  }
  let closeLoaded = false;
  function loadClosePoster() {
    if (closeLoaded) return;
    closeLoaded = true;
    const source = els.closePoster.querySelector('source'), img = els.closePoster.querySelector('img');
    source?.setAttribute('srcset', `${MEDIA}/earth-close-poster.avif`);
    img?.setAttribute('src', `${MEDIA}/earth-close-poster.webp`);
  }

  // ---------- the loop ----------
  /** `ambient`: what is on screen moves by itself (the Earth's sway and clouds, the town's lights). */
  function schedule(busy: boolean, globeOn: boolean, ambient: boolean) {
    if (disposed || paused || document.hidden || raf || timer) return;
    fullRate = busy;
    if (busy) raf = requestAnimationFrame(frame);
    else if (ambient && !reduced) {
      timer = window.setTimeout(() => {
        timer = 0;
        if (!raf) raf = requestAnimationFrame(frame);
      }, globeOn ? 24 : 70); // about 30 and 12 frames a second, after the wait for the next display frame
    }
  }
  function wake() {
    if (disposed || paused || raf) return;
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }
    fullRate = true;
    raf = requestAnimationFrame(frame);
  }

  function frame(now: number) {
    raf = 0;
    if (disposed || paused || document.hidden) return;
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    const t = (now - t0) / 1000;
    const ease = reduced ? 1 : 1 - Math.exp(-dt * 5.5);
    u += (uT - u) * ease;
    dawn += (dawnT - dawn) * ease;
    pings += (pingsT - pings) * ease;
    let busy = Math.abs(uT - u) > 0.002 || Math.abs(dawnT - dawn) > 0.002 || Math.abs(pingsT - pings) > 0.002;
    if (!busy) {
      u = uT;
      dawn = dawnT;
      pings = pingsT;
    }

    const globeAlpha = sstep(3.15, 3.85, u);
    const townAlpha = 1 - sstep(3.25, 3.95, u);

    // the town, only while it shows
    drawn.loop++;
    if (town && townAlpha > 0.01) {
      town.draw(u, t, reduced);
      drawn.town++;
    }
    show(els.town, town ? townAlpha : 0);

    // the Earth, only while it shows
    const state: GlobeState | 'none' = globe ? globe.state : 'none';
    const earthOn = !!globe && state !== 'failed' && webgl === 'on';
    if (earthOn && globe && globeAlpha > 0.01) {
      busy = globe.render({ t, dt, u, lower, pings, dawn, pointerX, pointerY, reduced, fullRate }) || busy;
      drawn.globe++;
    }
    show(els.earth, earthOn && state !== 'loading' ? globeAlpha : 0);
    els.stage.toggleAttribute('data-drag', earthOn && state === 'ready' && globeAlpha > 0.5);

    // the posters: under the Earth until it has taken over; on their own where there is no WebGL
    if (webgl === 'off') {
      if (dawn > 0.01 || lower) loadClosePoster();
      show(els.heroPoster, globeAlpha * (1 - dawn));
      show(els.closePoster, globeAlpha * dawn);
    } else {
      const handed = state === 'ready' ? 1 : state === 'handoff' && globe ? globe.handoff.sky : 0;
      show(els.heroPoster, globeAlpha * (1 - handed));
      show(els.closePoster, 0);
    }

    // the scrim is full behind the hero's words over the Earth, lighter where the page's glass panels carry their own
    // backing (the town, the orbital sections)
    show(els.scrim, lower ? 0.85 : lerp(0.62, 1, sstep(3.2, 4.3, u)));

    const globeOnScreen = globeAlpha > 0.01 && earthOn;
    schedule(busy, globeOnScreen, globeOnScreen || (!!town && townAlpha > 0.01));
  }

  // ---------- sizes ----------
  let relayout = 0;
  function onResize() {
    if (relayout) return;
    relayout = requestAnimationFrame(() => {
      relayout = 0;
      measure();
      buildKeys();
      onScroll();
    });
  }

  // ---------- pointer: sky parallax and dragging the open globe ----------
  let dragging = false, lx = 0, ly = 0;
  listen(window, 'pointermove', (ev) => {
    const e = ev as PointerEvent;
    if (e.pointerType === 'mouse') {
      pointerX = (e.clientX / window.innerWidth - 0.5) * 2;
      pointerY = (e.clientY / window.innerHeight - 0.5) * 2;
    }
    if (dragging && globe) {
      globe.drag(e.clientX - lx, e.clientY - ly);
      lx = e.clientX;
      ly = e.clientY;
    }
    // only the Earth's sky follows the pointer
    if (webgl === 'on' && (dragging || sstep(3.15, 3.85, u) > 0.01)) wake();
  }, { passive: true });
  listen(els.earth, 'pointerdown', (ev) => {
    const e = ev as PointerEvent;
    if (!els.stage.hasAttribute('data-drag')) return;
    dragging = true;
    lx = e.clientX;
    ly = e.clientY;
    els.stage.setAttribute('data-dragging', '');
    try {
      els.earth.setPointerCapture(e.pointerId);
    } catch {
      // the pointer is already gone
    }
  });
  const endDrag = () => {
    dragging = false;
    els.stage.removeAttribute('data-dragging');
  };
  listen(els.earth, 'pointerup', endDrag);
  listen(els.earth, 'pointercancel', endDrag);

  // ---------- page events ----------
  listen(window, 'scroll', onScroll, { passive: true });
  listen(window, 'resize', onResize);
  listen(document, 'visibilitychange', () => {
    if (!document.hidden) {
      last = performance.now();
      wake();
    }
  });
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;
  // the page itself, not <body>: the site's styles hold <body> at the screen's height, so it never grows with a result
  ro?.observe(els.stage.parentElement ?? document.body);
  cleanups.push(() => ro?.disconnect());

  // ---------- the town (light, at once) and the Earth (after the page has loaded) ----------
  measure();
  buildKeys();
  onScroll();
  import('./homeTownStage')
    .then(({ createHomeTownStage }) => {
      if (disposed) return;
      town = createHomeTownStage(els.town);
      town?.resize(W, H);
      wake();
    })
    .catch(() => {
      // the stage keeps its gradient and posters
    });

  function onGlobeState(s: GlobeState) {
    if (s === 'failed') {
      // lost context or pictures that would not load: back to the posters
      webgl = 'off';
      const g = globe;
      globe = null;
      window.setTimeout(() => g?.dispose(), 0);
    }
    wake();
  }

  function applyWanted() {
    if (!globe) return;
    globe.setMode(wanted.mode);
    if (wanted.focus) globe.focus(...wanted.focus, openSpot());
  }

  let booting = false;
  function boot() {
    if (disposed || webgl !== 'pending' || booting) return;
    booting = true;
    let gl: WebGL2RenderingContext | null = null;
    try {
      // no context where WebGL2 is missing, blocked, or only in software: the posters stay, and nothing is logged
      gl = els.earth.getContext('webgl2', {
        alpha: true,
        // multisampling only where pixels are big enough to show a jagged limb: at 2× and 3× it would cost a phone
        // about 100 MB of framebuffer for an edge no one can see
        antialias: (window.devicePixelRatio || 1) < 2,
        premultipliedAlpha: true,
        depth: true,
        stencil: false,
        powerPreference: 'high-performance',
        failIfMajorPerformanceCaveat: true,
      });
    } catch {
      gl = null;
    }
    if (!gl || typeof createImageBitmap !== 'function') {
      webgl = 'off';
      wake();
      return;
    }
    const context = gl;
    import('./retinaGlobe')
      .then(({ createRetinaGlobe }) => {
        if (disposed) return;
        try {
          globe = createRetinaGlobe(els.earth, context, { base: MEDIA, view: view(), onState: onGlobeState });
          webgl = 'on';
          applyWanted();
        } catch {
          globe = null;
          webgl = 'off';
        }
        wake();
      })
      .catch(() => {
        webgl = 'off';
        wake();
      });
  }

  let bootTimer = 0, idleId = 0;
  const idle = (fn: () => void) => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    if (w.requestIdleCallback) idleId = w.requestIdleCallback(fn, { timeout: 1500 });
    else bootTimer = window.setTimeout(fn, 1);
  };
  if (webgl === 'pending') {
    if (document.readyState === 'complete') idle(boot);
    else listen(window, 'load', () => idle(boot), { once: true });
    // a page whose load event is slow (a long video, a slow font) still gets its Earth
    const fallbackTimer = window.setTimeout(() => idle(boot), 3500);
    cleanups.push(() => window.clearTimeout(fallbackTimer));
  }

  // ---------- the handle ----------
  const stageHandle: LiveStage = {
    focus(lat, lon, zoom) {
      globe?.focus(lat, lon, zoom, openSpot());
      wake();
    },
    reset() {
      globe?.reset();
      wake();
    },
    setMode(mode) {
      globe?.setMode(mode);
      wake();
    },
    pause() {
      paused = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      raf = timer = 0;
    },
    resume() {
      if (!paused) return;
      paused = false;
      last = performance.now();
      wake();
    },
    dispose,
  };
  live = stageHandle;
  if (wanted.focus) stageHandle.focus(...wanted.focus);
  // the hero's doors reach this Earth through globeFocus.ts
  const unregister = registerGlobe({
    focusLatLon: (lat, lon, zoom) => homeGlobe.focusLatLon(lat, lon, zoom),
    resetView: () => homeGlobe.resetView(),
  });
  cleanups.push(unregister);

  if (debug) {
    (window as Window & { __homeStage?: unknown }).__homeStage = {
      stats: () => ({ webgl, u, lower, dawn, pings, drawn: { ...drawn }, globe: globe?.stats() ?? null }),
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    cancelAnimationFrame(relayout);
    window.clearTimeout(timer);
    window.clearTimeout(bootTimer);
    const w = window as Window & { cancelIdleCallback?: (id: number) => void };
    if (idleId) w.cancelIdleCallback?.(idleId);
    for (const c of cleanups) c();
    globe?.dispose();
    town?.dispose();
    globe = null;
    town = null;
    if (live === stageHandle) live = null;
  }
  return dispose;
}
