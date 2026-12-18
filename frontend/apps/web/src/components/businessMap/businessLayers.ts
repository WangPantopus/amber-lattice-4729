'use client';

// The business map's listings and count bubbles, drawn by the map itself (the plan, section 4: "Listing pins are drawn by
// the map engine itself, so hundreds stay smooth"). On the globe they are Mapbox GL layers over one GeoJSON source each;
// on the flat map (where the globe can't load) the dots are circles on one canvas. Businesses on Pantopus are not here:
// they are the engine's own drawn pins (BusinessMapView), always above these.
// Loaded only through next/dynamic with `ssr: false` (Leaflet touches `window` at import).

import L from 'leaflet';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { GeoJSONSource, Map as GlMap, MapMouseEvent, SymbolLayerSpecification } from 'mapbox-gl';
import type { MapListing, MapListingCell } from '@pantopus/api';
import type { NativeMap } from '@/components/reinvented/pulse/pulseMapEngine';
import { GROUPS, groupOf } from './groups';

export interface LayerData {
  listings: MapListing[];
  cells: MapListingCell[];
  /** The listing whose card is open: drawn larger, with a soft halo, above the rest. */
  chosen: string | null;
}

export interface BusinessLayers {
  set(data: LayerData): void;
  remove(): void;
}

/** Leaflet's zoom from which a listing shows its group's icon, and from which its name (CONTRACT §1). GL's is one lower. */
export const ICON_ZOOM = 15;
export const NAME_ZOOM = 16;

/** "12.4k" for 12,400; "640"; "1.2M". */
export function shortCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, '')}k`;
  return String(n);
}

/** A bubble's width: 44 px for a few, up to 84 for the largest (the zoomed-out screen). */
export function bubbleSize(n: number): number {
  return Math.round(Math.min(84, 44 + Math.max(0, Math.log10(Math.max(1, n)) - 1) * 10));
}

// ── The pin pictures ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The pin is 26 pt round with a white ring (CONTRACT §1); drawn at twice the pixels, with room for its shadow. */
const PIN = 26;
const CHOSEN = 36;
const RATIO = 2;

/** A group's icon as SVG markup, white, drawn once by React into a detached element. */
function iconMarkup(key: string): string {
  const host = document.createElement('div');
  const root = createRoot(host);
  flushSync(() => root.render(createElement(groupOf(key).icon, { size: 24, color: '#FFFFFF', strokeWidth: 2.25, absoluteStrokeWidth: false })));
  const svg = host.innerHTML.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
  root.unmount();
  return svg;
}

function loadSvg(markup: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  });
}

/** One pin: a circle in the group's colour, a white ring, a soft shadow; its icon when given; a halo when chosen. */
function drawPin(color: string, icon: HTMLImageElement | null, chosen: boolean): ImageData {
  const d = chosen ? CHOSEN : PIN;
  const halo = chosen ? 8 : 3;
  const size = (d + halo * 2) * RATIO;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  c.scale(RATIO, RATIO);
  const mid = d / 2 + halo;
  if (chosen) {
    c.beginPath();
    c.arc(mid, mid, d / 2 + 5, 0, Math.PI * 2);
    c.fillStyle = `${color}40`;
    c.fill();
  }
  c.save();
  c.shadowColor = 'rgba(14,24,34,0.30)';
  c.shadowBlur = 4;
  c.shadowOffsetY = 1;
  c.beginPath();
  c.arc(mid, mid, d / 2, 0, Math.PI * 2);
  c.fillStyle = '#FFFFFF';
  c.fill();
  c.restore();
  c.beginPath();
  c.arc(mid, mid, d / 2 - (chosen ? 3 : 2), 0, Math.PI * 2);
  c.fillStyle = color;
  c.fill();
  if (icon) {
    const s = chosen ? 18 : 14;
    c.drawImage(icon, mid - s / 2, mid - s / 2, s, s);
  }
  return c.getImageData(0, 0, size, size);
}

interface PinImages {
  /** `dot-<group>`, `icon-<group>`, `chosen-<group>`. */
  [name: string]: ImageData;
}

let pictures: Promise<PinImages> | null = null;
/** Every group's three pictures, made once for the page (after the render that asked for them: React draws the icons). */
function pinImages(): Promise<PinImages> {
  pictures ??= new Promise<void>((resolve) => window.setTimeout(resolve, 0)).then(() => Promise.all(
    GROUPS.map(async (g) => {
      const icon = await loadSvg(iconMarkup(g.key));
      return [
        [`dot-${g.key}`, drawPin(g.color, null, false)],
        [`icon-${g.key}`, drawPin(g.color, icon, false)],
        [`chosen-${g.key}`, drawPin(g.color, icon, true)],
      ] as const;
    }),
  )).then((rows) => Object.fromEntries(rows.flat()));
  return pictures;
}

// ── The globe (Mapbox GL) ─────────────────────────────────────────────────────────────────────────────────────────────

// The words (names, counts) have sources of their own: a font that fails to load fails the whole tile of its source, and
// the pins and bubbles must never go with it.
const SRC_LISTINGS = 'bm-listings';
const SRC_NAMES = 'bm-listing-names';
const SRC_CELLS = 'bm-cells';
const SRC_COUNTS = 'bm-cell-counts';
const L_CELLS = 'bm-cells-circle';
const L_CELL_COUNT = 'bm-cells-count';
const L_LISTINGS = 'bm-listings-pins';
const L_CHOSEN = 'bm-listings-chosen';
const L_NAMES = 'bm-listings-names';
const L_CHOSEN_NAME = 'bm-listings-chosen-name';
const FONT = ['Open Sans Bold', 'Arial Unicode MS Bold'];

function listingFeatures(data: LayerData): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: data.listings.map((l) => ({
      type: 'Feature',
      id: l.id,
      properties: { id: l.id, name: l.name, group: groupOf(l.group).key, chosen: l.id === data.chosen },
      geometry: { type: 'Point', coordinates: [l.lng, l.lat] },
    })),
  };
}

function cellFeatures(data: LayerData): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: data.cells.map((c) => ({
      type: 'Feature',
      properties: { cell: c.cell, count: c.count, label: shortCount(c.count), r: bubbleSize(c.count) / 2 },
      geometry: { type: 'Point', coordinates: [c.lng, c.lat] },
    })),
  };
}

function glLayers(map: GlMap, onListing: (id: string) => void, onCell: (cell: MapListingCell) => void): BusinessLayers {
  let latest: LayerData = { listings: [], cells: [], chosen: null };
  let ready = false;
  let gone = false;
  const gl = (ICON_ZOOM - 1) as number;

  const put = () => {
    if (!ready || gone) return;
    const listings = listingFeatures(latest),
      cells = cellFeatures(latest);
    (map.getSource(SRC_LISTINGS) as GeoJSONSource | undefined)?.setData(listings);
    (map.getSource(SRC_NAMES) as GeoJSONSource | undefined)?.setData(listings);
    (map.getSource(SRC_CELLS) as GeoJSONSource | undefined)?.setData(cells);
    (map.getSource(SRC_COUNTS) as GeoJSONSource | undefined)?.setData(cells);
  };

  const pickListing = (e: MapMouseEvent) => {
    const id = e.features?.[0]?.properties?.id;
    if (typeof id === 'string') onListing(id);
  };
  const pickCell = (e: MapMouseEvent) => {
    const p = e.features?.[0];
    if (!p || p.geometry.type !== 'Point') return;
    const [lng, lat] = p.geometry.coordinates as [number, number];
    onCell({ cell: String(p.properties?.cell ?? ''), lat, lng, count: Number(p.properties?.count) || 0 });
  };
  const pointer = () => (map.getCanvas().style.cursor = 'pointer');
  const plain = () => (map.getCanvas().style.cursor = '');

  const build = async () => {
    const images = await pinImages();
    if (gone) return;
    for (const [name, data] of Object.entries(images)) if (!map.hasImage(`bm-${name}`)) map.addImage(`bm-${name}`, data, { pixelRatio: RATIO });
    for (const id of [SRC_CELLS, SRC_COUNTS]) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: cellFeatures(latest) });
    for (const id of [SRC_LISTINGS, SRC_NAMES]) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: listingFeatures(latest) });
    map.addLayer({
      id: L_CELLS,
      type: 'circle',
      source: SRC_CELLS,
      paint: {
        'circle-radius': ['get', 'r'],
        'circle-color': '#33424F',
        'circle-stroke-color': '#FFFFFF',
        'circle-stroke-width': 3,
        'circle-emissive-strength': 1,
      },
    });
    map.addLayer({
      id: L_CELL_COUNT,
      type: 'symbol',
      source: SRC_COUNTS,
      layout: {
        'text-field': ['get', 'label'],
        'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['get', 'r'], 22, 14, 42, 18],
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: { 'text-color': '#FFFFFF', 'text-emissive-strength': 1 },
    });
    map.addLayer({
      id: L_LISTINGS,
      type: 'symbol',
      source: SRC_LISTINGS,
      filter: ['!', ['get', 'chosen']],
      layout: {
        'icon-image': ['step', ['zoom'], ['concat', 'bm-dot-', ['get', 'group']], gl, ['concat', 'bm-icon-', ['get', 'group']]],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
      paint: { 'icon-emissive-strength': 1 },
    });
    map.addLayer({
      id: L_CHOSEN,
      type: 'symbol',
      source: SRC_LISTINGS,
      filter: ['get', 'chosen'],
      layout: {
        'icon-image': ['concat', 'bm-chosen-', ['get', 'group']],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
      paint: { 'icon-emissive-strength': 1 },
    });
    // Names from 16, the chosen one's always, beside the pin; a name with no room is left out, never a pin.
    const nameLayout = (chosen: boolean): SymbolLayerSpecification['layout'] => ({
      'text-field': ['get', 'name'],
      'text-font': FONT,
      'text-size': chosen ? 13 : 12,
      'text-anchor': 'left',
      'text-offset': chosen ? [1.7, 0] : [1.3, 0],
      'text-max-width': 10,
    });
    const namePaint: SymbolLayerSpecification['paint'] = { 'text-color': '#0E1822', 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.5, 'text-emissive-strength': 1 };
    map.addLayer({ id: L_NAMES, type: 'symbol', source: SRC_NAMES, minzoom: NAME_ZOOM - 1, filter: ['!', ['get', 'chosen']], layout: nameLayout(false), paint: namePaint });
    map.addLayer({ id: L_CHOSEN_NAME, type: 'symbol', source: SRC_NAMES, filter: ['get', 'chosen'], layout: nameLayout(true), paint: namePaint });
    for (const id of [L_LISTINGS, L_CHOSEN]) {
      map.on('click', id, pickListing);
      map.on('mouseenter', id, pointer);
      map.on('mouseleave', id, plain);
    }
    map.on('click', L_CELLS, pickCell);
    map.on('mouseenter', L_CELLS, pointer);
    map.on('mouseleave', L_CELLS, plain);
    ready = true;
    put();
  };

  // The style loads once; layers asked for before that are added at its load (or at the map's first rest, whichever is
  // first: a style that had loaded already fires neither again).
  let started = false;
  const start = () => {
    if (started || gone) return;
    started = true;
    void build();
  };
  if (map.isStyleLoaded()) start();
  else {
    map.once('style.load', start);
    map.once('idle', start);
  }

  return {
    set(data) {
      latest = data;
      put();
    },
    remove() {
      gone = true;
      try {
        for (const id of [L_CHOSEN_NAME, L_NAMES, L_CHOSEN, L_LISTINGS, L_CELL_COUNT, L_CELLS]) if (map.getLayer(id)) map.removeLayer(id);
        for (const id of [SRC_LISTINGS, SRC_NAMES, SRC_CELLS, SRC_COUNTS]) if (map.getSource(id)) map.removeSource(id);
      } catch {
        // The map itself is already gone.
      }
    },
  };
}

// ── The flat map (Leaflet) ────────────────────────────────────────────────────────────────────────────────────────────

function flatLayers(map: L.Map, onListing: (id: string) => void, onCell: (cell: MapListingCell) => void): BusinessLayers {
  const canvas = L.canvas({ padding: 0.3 });
  const dots = L.layerGroup().addTo(map);
  const icons = L.layerGroup().addTo(map);
  const bubbles = L.layerGroup().addTo(map);
  let gone = false;
  let latest: LayerData = { listings: [], cells: [], chosen: null };
  let images: PinImages | null = null;
  void pinImages().then((p) => {
    if (gone) return;
    images = p;
    draw();
  });
  const imageUrl = (name: string) => {
    const data = images?.[name];
    if (!data) return null;
    const c = document.createElement('canvas');
    c.width = data.width;
    c.height = data.height;
    c.getContext('2d')!.putImageData(data, 0, 0);
    return c.toDataURL();
  };
  const urls = new Map<string, string | null>();
  const url = (name: string) => {
    if (!urls.has(name)) urls.set(name, imageUrl(name));
    return urls.get(name) ?? null;
  };

  const draw = () => {
    if (gone) return;
    dots.clearLayers();
    icons.clearLayers();
    bubbles.clearLayers();
    const z = map.getZoom();
    // Names are drawn only where they don't run into one another (the globe's own labels do the same), the chosen first.
    const taken: Array<[number, number, number, number]> = [];
    const room = (l: MapListing, chosen: boolean) => {
      const at = map.latLngToContainerPoint([l.lat, l.lng]);
      const half = (chosen ? CHOSEN + 16 : PIN + 6) / 2;
      const box: [number, number, number, number] = [at.x + half - 2, at.y - 9, at.x + half + Math.min(160, l.name.length * 7) + 4, at.y + 9];
      if (taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) return false;
      taken.push(box);
      return true;
    };
    const ordered = [...latest.listings].sort((a, b) => Number(b.id === latest.chosen) - Number(a.id === latest.chosen));
    for (const c of latest.cells) {
      const size = bubbleSize(c.count);
      const el = document.createElement('span');
      el.className = 'bm-bubble';
      el.style.width = el.style.height = `${size}px`;
      el.textContent = shortCount(c.count);
      L.marker([c.lat, c.lng], {
        icon: L.divIcon({ html: el, className: 'bm-leaflet-icon', iconSize: [size, size], iconAnchor: [size / 2, size / 2] }),
        title: `${c.count.toLocaleString('en-US')} businesses, zoom in`,
        keyboard: true,
      })
        .on('click', () => onCell(c))
        .addTo(bubbles);
    }
    for (const l of ordered) {
      const g = groupOf(l.group);
      const chosen = l.id === latest.chosen;
      const picture = chosen ? url(`chosen-${g.key}`) : z >= ICON_ZOOM ? url(`icon-${g.key}`) : null;
      if (picture || chosen) {
        const d = chosen ? CHOSEN + 16 : PIN + 6;
        const el = document.createElement('span');
        el.className = 'bm-flat-pin';
        if (picture) {
          const img = document.createElement('img');
          img.src = picture;
          img.alt = '';
          img.draggable = false;
          img.width = img.height = d;
          el.appendChild(img);
        }
        if ((chosen || z >= NAME_ZOOM) && room(l, chosen)) {
          const name = document.createElement('span');
          name.className = 'bm-flat-name';
          name.textContent = l.name;
          el.appendChild(name);
        }
        L.marker([l.lat, l.lng], {
          icon: L.divIcon({ html: el, className: 'bm-leaflet-icon', iconSize: [d, d], iconAnchor: [d / 2, d / 2] }),
          title: l.name,
          zIndexOffset: chosen ? 900 : 0,
          keyboard: false,
        })
          .on('click', () => onListing(l.id))
          .addTo(icons);
      } else {
        L.circleMarker([l.lat, l.lng], {
          renderer: canvas,
          radius: PIN / 2 - 1,
          color: '#FFFFFF',
          weight: 2,
          fillColor: g.color,
          fillOpacity: 1,
        })
          .on('click', () => onListing(l.id))
          .addTo(dots);
      }
    }
  };
  let lastZoomBand = -1;
  const onZoom = () => {
    const band = map.getZoom() >= NAME_ZOOM ? 2 : map.getZoom() >= ICON_ZOOM ? 1 : 0;
    // Each zoom with names on works out again which names have room.
    if (band !== lastZoomBand || band === 2) {
      lastZoomBand = band;
      draw();
    }
  };
  map.on('zoomend', onZoom);

  return {
    set(data) {
      if (gone) return;
      latest = data;
      lastZoomBand = map.getZoom() >= NAME_ZOOM ? 2 : map.getZoom() >= ICON_ZOOM ? 1 : 0;
      draw();
    },
    remove() {
      gone = true;
      map.off('zoomend', onZoom);
      dots.remove();
      icons.remove();
      bubbles.remove();
    },
  };
}

export function businessLayers(native: NativeMap, onListing: (id: string) => void, onCell: (cell: MapListingCell) => void): BusinessLayers {
  return native.kind === 'globe' ? glLayers(native.map, onListing, onCell) : flatLayers(native.map, onListing, onCell);
}
