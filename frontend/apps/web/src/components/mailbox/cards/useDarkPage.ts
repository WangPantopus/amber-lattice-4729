import { useEffect, useRef } from 'react';

// Whoever asked for a dark page and is still up, the last to come last: a card's table over the scene it was opened from,
// say. The page wears the last one's colour, and its own again once they have all gone, in whatever order they go.
const asking: { color: string }[] = [];
let own: { metas: [Element, string | null][]; added: Element | null; root: string; body: string } | null = null;

function paint() {
  const last = asking[asking.length - 1];
  if (!last) {
    own?.metas.forEach(([meta, theme]) => { if (theme !== null) meta.setAttribute('content', theme); });
    own?.added?.remove();
    document.documentElement.style.background = own?.root ?? '';
    document.body.style.background = own?.body ?? '';
    own = null;
    return;
  }
  if (!own) {
    const metas = [...document.querySelectorAll('meta[name="theme-color"]')].map((meta): [Element, string | null] => [meta, meta.getAttribute('content')]);
    // Most pages name no colour of their own: this one does while it's up.
    const added = metas.length ? null : Object.assign(document.createElement('meta'), { name: 'theme-color' });
    if (added) document.head.append(added);
    own = { metas, added, root: document.documentElement.style.background, body: document.body.style.background };
  }
  own.metas.forEach(([meta]) => meta.setAttribute('content', last.color));
  own.added?.setAttribute('content', last.color);
  document.documentElement.style.background = last.color;
  document.body.style.background = last.color;
}

/** While the table is up, the browser's own bars and the page behind them go dark with it, as a photo viewer's do. */
export function useDarkPage(active: boolean, color: string) {
  const mine = useRef({ color });
  useEffect(() => {
    mine.current.color = color;
    if (asking.includes(mine.current)) paint();
  }, [color]);
  useEffect(() => {
    if (!active) return undefined;
    const me = mine.current;
    asking.push(me);
    paint();
    return () => { asking.splice(asking.indexOf(me), 1); paint(); };
  }, [active]);
}
