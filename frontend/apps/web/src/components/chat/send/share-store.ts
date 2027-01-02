import type { chatItems } from '@pantopus/api';

/** What is being shared, over whatever screen it was shared from. One dialog for the whole app (`SendInChat`). */
export interface SharedThing {
  /** What it is to a chat (backend/services/chatItems/kinds.js). */
  kind: string;
  id: string;
  title?: string;
  /** Its public page, for "Copy link" and another app. Left out: it has none, and goes in a chat only. */
  url?: string;
  /** Words for another app, beside the link. */
  text?: string;
  /** The finished job this is shared from, as on a receipt: only for "Say that they did a job for me". Never sent on or shown. */
  job?: chatItems.RecommendJob;
  /** Asked before the link leaves Pantopus: throws or answers false when it may not. */
  mayLink?: () => Promise<boolean>;
  /** After it was sent, copied or handed to another app: the screen counts a share here. */
  onShared?: () => void;
}

let current: SharedThing | null = null;
const listeners = new Set<() => void>();
const set = (next: SharedThing | null) => { current = next; listeners.forEach((listen) => listen()); };

export const shareStore = {
  open: (thing: SharedThing) => set(thing),
  close: () => set(null),
  subscribe: (listen: () => void) => { listeners.add(listen); return () => { listeners.delete(listen); }; },
  snapshot: () => current,
};
