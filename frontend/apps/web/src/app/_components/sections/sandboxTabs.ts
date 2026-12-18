// Keyboard moves for the Stream 4 sandboxes' tab rows (Businesses, Plans, Pulse, Ask Pantopus), as the ARIA tabs pattern
// has them: arrow keys step to the next or previous tab and wrap, Home and End go to the first and last, and the chosen
// tab takes the focus. Each row puts the handler on its role="tablist" element; only the selected tab has tabIndex 0.

import type { KeyboardEvent } from 'react';

export function tabKeyDown<T extends string | number>(
  event: KeyboardEvent<HTMLElement>,
  keys: readonly T[],
  current: T,
  select: (key: T) => void,
): void {
  const at = keys.indexOf(current);
  let next = -1;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (at + 1) % keys.length;
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (at - 1 + keys.length) % keys.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = keys.length - 1;
  if (next < 0) return;
  event.preventDefault();
  select(keys[next]);
  event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
}
