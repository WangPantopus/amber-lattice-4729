import { useEffect, useState, type RefObject } from 'react';

/** Buttons held in sight may take this much of the window; more than that, and they stand at the end of the page instead (17-founder-review.md, 1.6). */
const MOST = 1 / 3;

/** Whether what `ref` holds may stay pinned: measured, because large text, a turned phone and what stands over the buttons all change its height. */
export function usePinned(ref: RefObject<HTMLElement | null>, enabled = true): boolean {
  const [pinned, setPinned] = useState(true);
  useEffect(() => {
    const element = ref.current;
    if (!enabled || !element) return undefined;
    const measure = () => setPinned(element.getBoundingClientRect().height <= window.innerHeight * MOST);
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    window.addEventListener('resize', measure);
    return () => { watch.disconnect(); window.removeEventListener('resize', measure); };
  });
  return !enabled || pinned;
}
