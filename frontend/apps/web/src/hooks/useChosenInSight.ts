import { useEffect, useRef } from 'react';

/**
 * For a strip of tabs that scrolls sideways on a narrow screen: the chosen one (aria-selected, or aria-current in a list of
 * pages) is brought into sight when it changes, so a link to the last of them opens with it showing. Only the strip moves,
 * never the page.
 */
export function useChosenInSight<T extends HTMLElement = HTMLDivElement>(chosen: unknown) {
  const strip = useRef<T>(null);
  useEffect(() => {
    const bar = strip.current;
    const on = bar?.querySelector<HTMLElement>('[aria-selected="true"], [aria-current="page"]');
    if (!bar || !on) return;
    const left = on.getBoundingClientRect().left - bar.getBoundingClientRect().left + bar.scrollLeft;
    if (left < bar.scrollLeft || left + on.offsetWidth > bar.scrollLeft + bar.clientWidth) {
      bar.scrollLeft = left - (bar.clientWidth - on.offsetWidth) / 2;
    }
  }, [chosen]);
  return strip;
}
