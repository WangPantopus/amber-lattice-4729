// An item's clear touch area in the Studio yields to a Studio control under it (LEAD-9, 14:56, the same on the three apps).
// PHASE-6 C gives each stamp and dot a clear 44 px area round its drawing (in their stylesheets); the drawing itself still
// wins a touch over a small control it overlaps (PHASE-6 K). The items' layers stack over the controls, so the area is
// switched off (`data-pad-yields`) for as long as it would overlap the close button, the rail or the bar.

import { useLayoutEffect, type RefObject } from 'react';

const CONTROLS = ':is(.st-top, .st-rail, .st-foot) :is(button, a, input, select, [role="button"])';
const AREA = 44;

/** Marks each of `items` inside `layer` whose clear area would overlap a Studio control; checked again when `key` changes. */
export function usePadsYield(layer: RefObject<HTMLElement | null>, items: string, key: unknown): void {
  useLayoutEffect(() => {
    const root = layer.current;
    const studio = root?.closest('.st-studio');
    if (!root || !studio) return;
    const check = () => {
      const controls = [...studio.querySelectorAll<HTMLElement>(CONTROLS)]
        .map((c) => c.getBoundingClientRect())
        .filter((c) => c.width > 0 && c.height > 0);
      root.querySelectorAll<HTMLElement>(items).forEach((el) => {
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2,
          y = r.top + r.height / 2,
          w = Math.max(r.width, AREA) / 2,
          h = Math.max(r.height, AREA) / 2;
        const under = controls.some((c) => c.left < x + w && c.right > x - w && c.top < y + h && c.bottom > y - h);
        if (under) el.dataset.padYields = '';
        else delete el.dataset.padYields;
      });
    };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, [layer, items, key]);
}
