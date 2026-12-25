'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { chatItems } from '@pantopus/api';
import type { ChatMessage } from '@pantopus/types';

type Card = chatItems.ChatItemCard;

/**
 * The cards of the messages on screen. A message brings its card with it; one that came in live, or is still being
 * sent, doesn't. Those are asked for here, a page at a time, and every card on screen is read again when the person
 * comes back to the tab and once a minute, so a plan that filled up or a price that changed shows.
 */
interface Entry { base: unknown; card: Card | null }
const entries = new Map<string, Entry>();
/** What was picked to send, by `kind:id`, for the bubble that is still on its way. */
const picked = new Map<string, Card>();
const shown = new Map<string, number>();
const listeners = new Set<() => void>();
const wanted = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let version = 0;

const changed = () => { version += 1; listeners.forEach((listen) => listen()); };
const subscribe = (listen: () => void) => { listeners.add(listen); return () => { listeners.delete(listen); }; };

async function read(ids: string[]) {
  for (let i = 0; i < ids.length; i += 100) {
    const page = ids.slice(i, i + 100);
    try {
      const { cards } = await chatItems.getCards(page);
      for (const id of page) entries.set(id, { base: entries.get(id)?.base, card: cards[id] ?? null });
    } catch {
      // Offline or busy: what is on screen stays, and the next look asks again.
    }
  }
  changed();
}

function ask(id: string) {
  wanted.add(id);
  timer ??= setTimeout(() => { timer = undefined; const ids = [...wanted]; wanted.clear(); void read(ids); }, 60);
}

/** Reads one card again now. */
export const readCard = (id: string): void => ask(id);
/** The message changed (a request was answered): its card, which the live copy doesn't bring, is read now. */
export function messageChanged(message: Pick<ChatMessage, 'has_item'>, id: string) { if (message.has_item) ask(id); }

const readAgain = () => { if (document.visibilityState === 'visible' && shown.size) void read([...shown.keys()]); };
let minute: ReturnType<typeof setInterval> | undefined;

function watch(id: string) {
  shown.set(id, (shown.get(id) || 0) + 1);
  if (!minute) {
    minute = setInterval(readAgain, 60_000);
    document.addEventListener('visibilitychange', readAgain);
  }
  return () => {
    const left = (shown.get(id) || 1) - 1;
    if (left) shown.set(id, left); else shown.delete(id);
    if (!shown.size) { clearInterval(minute); minute = undefined; document.removeEventListener('visibilitychange', readAgain); }
  };
}

const refKey = (ref?: { kind?: string; id?: string } | null) => (ref?.kind && ref.id ? `${ref.kind}:${ref.id}` : null);

export function rememberPicked(card: Card) { picked.set(`${card.kind}:${card.id}`, card); }
export function putCard(messageId: string, card: Card | null) { entries.set(messageId, { base: entries.get(messageId)?.base, card }); changed(); }

/** A message's card for the person reading: `undefined` while it is being read, null when it has none to show. */
export function useItemCard(msg: ChatMessage): Card | null | undefined {
  useSyncExternalStore(subscribe, () => version, () => 0);
  const pending = Boolean(msg._optimistic || msg._failed);
  const has = Boolean(msg.item || msg.has_item || msg.metadata?.item || msg.metadata?.ask);
  const entry = entries.get(msg.id);
  // A message read again since brings a newer card than the one asked for here.
  const card = entry && (!msg.item || entry.base === msg.item) ? entry.card : msg.item as Card | null | undefined;
  useEffect(() => {
    if (!has || pending) return;
    const known = entries.get(msg.id);
    if (!msg.item) { if (!known) ask(msg.id); } else if (known?.base !== msg.item) entries.set(msg.id, { base: msg.item, card: msg.item as Card });
    return watch(msg.id);
  }, [has, pending, msg.id, msg.item]);
  if (!has) return null;
  if (card) return card;
  const own = refKey(msg.metadata?.item);
  if (own && picked.has(own)) return picked.get(own);
  return pending ? undefined : entry ? entry.card : undefined;
}
