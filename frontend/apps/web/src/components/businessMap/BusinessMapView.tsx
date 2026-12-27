'use client';

// The map behind the business map's list: the Pulse map's own engine (pulseMapEngine.ts: Mapbox GL with the globe, or the
// flat Leaflet map where the globe can't load), with the business map's two kinds of pin on it. Listings and count bubbles
// are drawn by the map itself (businessLayers.ts); businesses on Pantopus are the engine's drawn pins, always above them.
// A tap on a pin opens its card in the list; the map never reloads and never jumps for it.
// Loaded only through next/dynamic with `ssr: false` (Leaflet touches `window` at import).

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { MapBusinessMarker, MapListingCell } from '@pantopus/api';
import type { Box, Point } from '@/components/reinvented/pulse/listApi';
import { globePossible, openFlat, openGlobe, type MapEngine, type Mark } from '@/components/reinvented/pulse/pulseMapEngine';
import { businessLayers, type BusinessLayers, type LayerData } from './businessLayers';

export interface MapState {
  /** The whole box in view: what the map's own read asks for. */
  box: Box;
  /** The part left open by the top line and the list: what the list follows. */
  open: Box;
  /** Leaflet's scale. */
  zoom: number;
  center: Point;
  /** The middle of the part left open: what is kept for the next visit (the map opens with it there). */
  openCenter: Point;
}

export interface FlyTarget extends Point {
  serial: number;
  /** Leaflet's scale; the zoom now when absent. */
  zoom?: number;
  /** Only when the point is under the list or the top line (a row chosen in the list): otherwise the map stays. */
  ifCovered?: boolean;
}

interface Props {
  /** Where the map opens (the view kept from the last visit, the home, or the country), in the middle of the part left open. */
  start: { center: Point; zoom: number };
  markers: MapBusinessMarker[];
  layer: LayerData;
  /** The chosen business on Pantopus (its `business_user_id`), drawn larger with a halo. */
  chosenBusiness: string | null;
  /** Gather the businesses on Pantopus into one pill per area ("14 on Pantopus"): the wide views, with count bubbles. */
  gather: boolean;
  /** Temporary pin for a street address selected from autocomplete (cleared when dismissed). */
  searchedPin?: { label: string; latitude: number; longitude: number } | null;
  flyTo: FlyTarget | null;
  /** Changes when the list's height or the layout changes: what the list covers is read again. */
  layoutKey: string;
  onState(state: MapState): void;
  onPickListing(id: string): void;
  onPickBusiness(marker: MapBusinessMarker): void;
  onMoving?(moving: boolean): void;
  /** Filled with the engine, for the screen's own zoom and locate. */
  engine?: MutableRefObject<MapEngine | null>;
}

/** How long after the map rests its state is reported: one read per stop. */
const STATE_WAIT_MS = 250;
/** Pantopus pins whose middles are nearer than this on screen gather into one pill. */
const GATHER_PX = 56;
/** How far inside the open part of the map a point must sit to count as seen. */
const CLEAR_PX = 44;

interface Cover {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** The phone sheet's top at the rest it is sliding to (as the Pulse map reads it). */
function settledTop(sheet: HTMLElement, r: DOMRect): number {
  const to = /translate3d\(\s*0(?:px)?,\s*(-?[\d.]+)px/.exec(sheet.style.transform);
  if (!to) return r.top;
  const now = getComputedStyle(sheet).transform;
  const at = now && now !== 'none' ? new DOMMatrixReadOnly(now).m42 : 0;
  return r.top - at + parseFloat(to[1]);
}

/** How far the top line, the sheet (a phone), the panel (700 px wide) or the window (1,024 px) reach into the map. */
function covered(mapEl: HTMLElement | null): Cover {
  const board = mapEl?.closest('.bm-board');
  if (!mapEl || !board) return { top: 0, bottom: 0, left: 0, right: 0 };
  const m = mapEl.getBoundingClientRect();
  const overlaps = (r: DOMRect) => r.width > 0 && r.left < m.right - 1 && r.right > m.left + 1;
  let top = 0,
    bottom = 0,
    left = 0,
    right = 0;
  const above = board.querySelector('.bm-top');
  if (above) {
    const r = above.getBoundingClientRect();
    if (overlaps(r)) top = Math.max(0, Math.min(m.height, r.bottom - m.top));
  }
  const sheet = board.querySelector<HTMLElement>('.rp-sheet');
  if (sheet) {
    const r = sheet.getBoundingClientRect();
    if (sheet.dataset.float !== undefined) {
      if (sheet.dataset.folded === undefined && overlaps(r)) {
        if (m.right - r.right >= r.left - m.left) left = Math.max(0, Math.min(m.width, r.right - m.left));
        else right = Math.max(0, Math.min(m.width, m.right - r.left));
      }
    } else if (sheet.dataset.wide !== undefined) {
      if (sheet.dataset.folded === undefined && overlaps(r)) left = Math.max(0, Math.min(m.width, r.right - m.left));
    } else {
      const t = settledTop(sheet, r);
      if (overlaps(r) && t < m.bottom) bottom = Math.max(0, Math.min(m.height, m.bottom - t));
    }
  }
  return { top, bottom, left, right };
}

const initial = (name: string) => (name.trim()[0] || '?').toUpperCase();

/** A business on Pantopus: a pill in the brand colour, its logo or first letter in a white circle, its name, a tick when verified. */
function pinElement(m: MapBusinessMarker, chosen: boolean): HTMLElement {
  const el = document.createElement('span');
  el.className = 'bm-pin' + (chosen ? ' bm-pin-chosen' : '');
  const mark = document.createElement('span');
  mark.className = 'bm-pin-mark';
  mark.setAttribute('aria-hidden', 'true');
  if (m.profile_picture_url) {
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.src = m.profile_picture_url;
    img.onerror = () => {
      img.remove();
      mark.textContent = initial(m.name);
    };
    mark.appendChild(img);
  } else mark.textContent = initial(m.name);
  el.appendChild(mark);
  const name = document.createElement('span');
  name.className = 'bm-pin-name';
  name.textContent = m.name;
  el.appendChild(name);
  if (m.verified) {
    el.insertAdjacentHTML(
      'beforeend',
      '<svg class="bm-pin-tick" role="img" aria-label="Verified" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>',
    );
  }
  return el;
}

function gatherElement(count: number, below: boolean): HTMLElement {
  const el = document.createElement('span');
  // In the wide views it hangs just under its point, so the count bubble there stays readable.
  el.className = 'bm-pin bm-pin-gather' + (below ? ' bm-pin-below' : '');
  el.textContent = `${count} on Pantopus`;
  return el;
}

export default function BusinessMapView({
  start,
  markers,
  layer,
  chosenBusiness,
  gather,
  searchedPin,
  flyTo,
  layoutKey,
  onState,
  onPickListing,
  onPickBusiness,
  onMoving,
  engine: engineOut,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapEngine | null>(null);
  const layers = useRef<BusinessLayers | null>(null);
  const [tilesMissing, setTilesMissing] = useState(false);
  // The latest props, for the engine's own callbacks.
  const live = useRef({ onState, onPickListing, onPickBusiness, onMoving, markers, chosenBusiness, gather });
  live.current = { onState, onPickListing, onPickBusiness, onMoving, markers, chosenBusiness, gather };
  const startRef = useRef(start);
  const [redraw, setRedraw] = useState(0);

  // The engine: the globe where it can load, else the flat map; the globe falling back to flat while loading.
  useEffect(() => {
    const el = host.current;
    if (!el) return undefined;
    let engine: MapEngine | null = null;
    let gone = false;
    const flat = () => {
      if (gone) return;
      engine = openFlat(el, (missing) => setTilesMissing(missing));
      ready(engine);
    };
    const ready = (e: MapEngine) => {
      const s = startRef.current;
      e.show(s.center, s.zoom);
      // The start is the middle of the part the list and the top line leave open, not of the whole map.
      const c0 = covered(host.current);
      if (c0.left || c0.right || c0.top || c0.bottom) e.panBy(-(c0.left - c0.right) / 2, -(c0.top - c0.bottom) / 2);
      layers.current = businessLayers(
        e.native(),
        (id) => live.current.onPickListing(id),
        (cell: MapListingCell) => {
          // A bubble flies in: three steps closer, to at least a town.
          const z = Math.max(e.zoom() + 3, Math.min(13, e.zoom() + 5));
          e.flyTo({ latitude: cell.lat, longitude: cell.lng }, Math.min(z, 16), 0, false);
        },
      );
      let timer = 0;
      e.onMoveStart(() => {
        window.clearTimeout(timer);
        live.current.onMoving?.(true);
      });
      e.onSettled(() => {
        live.current.onMoving?.(false);
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          if (gone) return;
          const c = covered(host.current);
          const el = host.current;
          const openCenter = el
            ? e.pointAt(c.left + (el.clientWidth - c.left - c.right) / 2, c.top + (el.clientHeight - c.top - c.bottom) / 2)
            : e.center();
          live.current.onState({ box: e.box(), open: e.openBox(c), zoom: e.zoom(), center: e.center(), openCenter });
          setRedraw((n) => n + 1);
        }, STATE_WAIT_MS);
      });
      if (engineOut) engineOut.current = e;
      setMap(e);
      e.settle();
    };
    if (globePossible()) {
      void openGlobe(
        el,
        () => {
          // The basemap failed: the flat map in its place.
          setMap(null);
          layers.current = null;
          flat();
        },
        'day',
      ).then((g) => {
        if (gone) return g?.remove();
        if (!g) return flat();
        engine = g;
        ready(g);
      });
    } else flat();
    return () => {
      gone = true;
      layers.current?.remove();
      layers.current = null;
      engine?.remove();
      if (engineOut) engineOut.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The listings and bubbles.
  useEffect(() => {
    layers.current?.set(layer);
  }, [layer, map]);

  // The businesses on Pantopus: one pill each, or gathered where they crowd (or in the wide views).
  useEffect(() => {
    if (!map) return;
    const marks: Mark[] = [];
    const placed: { x: number; y: number; members: MapBusinessMarker[] }[] = [];
    const reach = gather ? GATHER_PX * 2 : GATHER_PX;
    for (const m of markers) {
      const at = map.spot({ latitude: m.latitude, longitude: m.longitude });
      if (!at) continue;
      // The chosen one always stands alone.
      const near = m.business_user_id === chosenBusiness ? null : placed.find((p) => Math.hypot(p.x - at.x, p.y - at.y) < reach && p.members[0].business_user_id !== chosenBusiness);
      if (near) near.members.push(m);
      else placed.push({ x: at.x, y: at.y, members: [m] });
    }
    for (const p of placed) {
      if (p.members.length === 1) {
        const m = p.members[0];
        const chosen = m.business_user_id === chosenBusiness;
        marks.push({
          point: { latitude: m.latitude, longitude: m.longitude },
          el: pinElement(m, chosen),
          size: null,
          className: 'bm-leaflet-icon bm-mark',
          z: chosen ? 900 : 500,
          title: `${m.name}, on Pantopus${m.verified ? ', verified' : ''}`,
          onClick: () => live.current.onPickBusiness(m),
        });
      } else {
        const lat = p.members.reduce((s, m) => s + m.latitude, 0) / p.members.length;
        const lng = p.members.reduce((s, m) => s + m.longitude, 0) / p.members.length;
        const points = p.members.map((m) => ({ latitude: m.latitude, longitude: m.longitude }));
        marks.push({
          point: { latitude: lat, longitude: lng },
          el: gatherElement(p.members.length, gather),
          size: null,
          className: 'bm-leaflet-icon bm-mark',
          z: 600,
          title: `${p.members.length} businesses on Pantopus here, zoom in`,
          onClick: () => {
            const c = covered(host.current);
            map.fit(points, { top: c.top + 40, bottom: c.bottom + 40, side: 40, left: c.left, right: c.right }, 16, 600);
          },
        });
      }
    }
    if (searchedPin) {
      const el = document.createElement('span');
      el.className = 'bm-pin-searched';
      el.setAttribute('aria-label', searchedPin.label);
      el.innerHTML = '<span class="bm-pin-searched-dot"></span>';
      marks.push({
        point: { latitude: searchedPin.latitude, longitude: searchedPin.longitude },
        el,
        size: null,
        className: 'bm-leaflet-icon bm-mark',
        z: 950,
        title: searchedPin.label,
        onClick: () => {},
      });
    }
    map.draw('pins', marks);
  }, [map, markers, chosenBusiness, gather, searchedPin, redraw]);

  // A fly asked for by the screen: a row chosen in the list, the locate button, a place.
  useEffect(() => {
    if (!map || !flyTo) return;
    const c = covered(host.current);
    const z = flyTo.zoom ?? map.zoom();
    if (flyTo.ifCovered) {
      const at = map.spot(flyTo);
      const el = host.current;
      if (at && el) {
        const w = el.clientWidth,
          h = el.clientHeight;
        const seen = at.x > c.left + CLEAR_PX && at.x < w - c.right - CLEAR_PX && at.y > c.top + CLEAR_PX && at.y < h - c.bottom - CLEAR_PX;
        if (seen && z <= map.zoom() + 0.01) return;
      }
    }
    // To the middle of the part left open.
    const dx = (c.left - c.right) / 2,
      dy = (c.bottom - c.top) / 2;
    map.flyTo(flyTo, z, dy, false, dx, 700);
  }, [map, flyTo]);

  // The list moved or the window changed: the map is told its new size, and the state is read again.
  useEffect(() => {
    if (!map) return;
    map.resize();
    map.settle();
  }, [map, layoutKey]);

  return (
    <div className="rp-map bm-map">
      <div ref={host} className="rp-leaflet" role="application" aria-label="Map of businesses" />
      {tilesMissing && <p className="rp-map-note">Map pictures can’t load here</p>}
    </div>
  );
}
