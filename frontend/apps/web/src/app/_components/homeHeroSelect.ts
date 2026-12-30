// ============================================================
// Lightweight event bus between the homepage's nav/sections and the 6-choice HeroLookup launcher.
// Keeps sections decoupled (server components stay server-rendered) while letting nav buttons,
// "Need help?" on Home, or "Choose another starting point" in Close focus the active hero task
// without losing unfinished work.
// ============================================================

export type HeroDoorKey = 'address' | 'explore' | 'help' | 'shop' | 'plan' | 'card';

export interface HeroSelectDetail {
  door: HeroDoorKey;
  /** Optional prefill for the chosen door (never clears unrelated doors' drafts). */
  prefill?: string;
  /** Whether to scroll the hero launcher into view. Defaults to true. */
  scroll?: boolean;
  /** Whether to focus the active door's primary input after selecting. */
  focusInput?: boolean;
}

export const HERO_SELECT_EVENT = 'pantopus:home-hero-select';
export const HOME_AREA_EVENT = 'pantopus:home-area-selected';

/** Select one of the hero's six starting points from any homepage section or the nav bar. */
export function selectHeroDoor(detail: HeroSelectDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<HeroSelectDetail>(HERO_SELECT_EVENT, { detail }));
  if (detail.scroll !== false) {
    const el = document.getElementById('try-pantopus') ?? document.getElementById('top');
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
  }
}

/** Announce a deliberately selected area so the proof band can offer a slim "Explore [area]" return link. */
export function announceSelectedArea(area: string | null): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<string | null>(HOME_AREA_EVENT, { detail: area }));
}
