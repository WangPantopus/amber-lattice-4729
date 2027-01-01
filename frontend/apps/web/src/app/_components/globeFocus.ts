// ============================================================
// The hero's hand-off to the Earth behind the page (docs/product/homepage-redesign/CONTRACT.md, section 3.2).
//
// When the hero's address or business door gets a place, it calls `focusGlobe`, and the stage's Earth rotates to it
// and drops its pin. The two sides never import each other: the stage registers its controller here when it is ready
// (`registerGlobe`, from stage/retinaGlobe.ts or whatever draws the Earth), and a focus asked for before that waits
// and is applied on registration. Every focus is also announced as a window event, so the nav's scale pill can say
// where the camera went without knowing about the Earth.
//
// Nothing here loads a map or costs anything: it only moves the page's own Earth.
// ============================================================

export type GlobeZoom = 'orbit' | 'region';

/** What the hero needs of the stage's Earth: a part of RetinaGlobeController (CONTRACT.md, section 3.2). */
export interface GlobeFocusTarget {
  focusLatLon(lat: number, lon: number, zoomLevel?: GlobeZoom): void;
  resetView(): void;
}

export interface GlobeFocus {
  lat: number;
  lon: number;
  zoom: GlobeZoom;
  /** A short place name for the nav's scale pill, e.g. "Camas, WA". */
  label: string;
}

/** Fired on window with the focus as `detail`, or null when the view goes back to the whole Earth. */
export const GLOBE_FOCUS_EVENT = 'pantopus:globe-focus';

let target: GlobeFocusTarget | null = null;
let current: GlobeFocus | null = null;

const announce = (focus: GlobeFocus | null) => {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<GlobeFocus | null>(GLOBE_FOCUS_EVENT, { detail: focus }));
};

const valid = (lat: number, lon: number) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/** Turn the Earth to a place. A focus asked for before the Earth is ready is applied once it is. */
export function focusGlobe(focus: GlobeFocus): void {
  if (!valid(focus.lat, focus.lon)) return;
  current = focus;
  target?.focusLatLon(focus.lat, focus.lon, focus.zoom);
  announce(focus);
}

/** Back to the whole Earth (the hero's result was closed). */
export function resetGlobe(): void {
  if (!current) return;
  current = null;
  target?.resetView();
  announce(null);
}

/** The place the hero last focused, or null. */
export function currentGlobeFocus(): GlobeFocus | null {
  return current;
}

/**
 * For the stage: hand over the Earth's controller once it can move. Applies a focus the hero asked for while it was
 * loading. Returns the function to call when the Earth goes away.
 */
export function registerGlobe(controller: GlobeFocusTarget): () => void {
  target = controller;
  if (current) controller.focusLatLon(current.lat, current.lon, current.zoom);
  return () => {
    if (target === controller) target = null;
  };
}
