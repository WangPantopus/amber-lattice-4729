'use client';

import { useEffect, useRef, useState } from 'react';
import { chatItems, geo } from '@pantopus/api';
import { useQuoteDialogs } from '@/components/quotes/QuoteContext';
import { apiError } from '@/components/money/money';
import { chatPersonName } from '../../../hooks/useChatMessages';
import type { ChatMessageView } from '../messages/types';
import ItemCard, { itemIcon } from './ItemCard';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { putCard, readCard, useItemCard } from './itemCards';
import { ChatDialog, HomeChoice, ItemSearch, SmallForm, TimeField, firstTime, timeZone } from './ItemPickers';

type Action = chatItems.ChatItemAction;

/** Where the person is now, with a readable place name when there is one. */
async function whereIAm() {
  const at = await new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, () => reject(new Error('Allow your location in the browser, then try again.')), { enableHighAccuracy: true, timeout: 15_000 });
  });
  const { latitude, longitude } = at.coords;
  const named = await geo.reverseGeocode(latitude, longitude).catch(() => null) as { normalized?: { label?: string; address?: string } } | null;
  return { latitude, longitude, address: named?.normalized?.label || named?.normalized?.address || 'My location' };
}

/** A card in a conversation, with its answers. */
export default function ItemMessage({ view }: { view: ChatMessageView }) {
  const { msg, isMine, text } = view;
  const card = useItemCard(msg);
  const quotes = useQuoteDialogs();
  const [asking, setAsking] = useState<Action | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [time, setTime] = useState('');
  // Answered after all, or by now: the line about failing goes with the buttons it was about.
  const stands = card ? `${card.title}|${card.detail ?? ''}|${card.note ?? ''}|${card.actions.map((action) => action.id).join()}` : null;
  const standsNow = useRef(stands);
  useEffect(() => {
    if (standsNow.current === stands) return;
    standsNow.current = stands;
    setProblem(null);
  }, [stands]);

  if (card === undefined) {
    const Icon = itemIcon('');
    return (
      <div className="flex w-72 max-w-full items-center gap-2.5 rounded-2xl border border-app-border bg-app-surface px-4 py-3 text-sm text-app-text-secondary">
        <Icon className="h-4 w-4 shrink-0 animate-pulse" aria-hidden /> {text.split(': http')[0] || 'Loading…'}
      </div>
    );
  }
  // The card can't be read now: the message's own words, and its link, say what it is.
  if (card === null) {
    return <div className="max-w-full rounded-2xl border border-app-border bg-app-surface px-3.5 py-2 text-sm text-app-text [overflow-wrap:anywhere]">{text}</div>;
  }

  const answer = async (action: Action, input?: Record<string, unknown>) => {
    const at = standsNow.current;
    setBusy(action.id);
    setProblem(null);
    try {
      const { card: now } = await chatItems.act(msg.id, action.id, input);
      putCard(msg.id, now);
      setAsking(null);
    } catch (error) {
      const status = (error as { statusCode?: number } | null)?.statusCode;
      // The card may have been faster than the answer: then it says itself how it stands.
      if (standsNow.current === at) setProblem(apiError(error).message);
      // Answered, taken back or closed meanwhile, or only the answer was lost: the card says how it stands now.
      if (!status || status >= 500 || status === 408 || status === 409) readCard(msg.id);
    } finally {
      setBusy(null);
    }
  };
  const press = async (action: Action) => {
    setProblem(null);
    const { confirm } = action;
    if (confirm && !(await askFirst({ title: confirm.title, description: confirm.body ?? undefined, confirmLabel: confirm.yes, cancelLabel: confirm.no, givesUp: true }))) return;
    if (action.needs === 'location') {
      setBusy(action.id);
      whereIAm().then((input) => answer(action, input)).catch((error: Error) => { setBusy(null); setProblem(error.message); });
    } else if (action.needs === 'quote') {
      const businessId = msg.metadata?.ask?.asked;
      if (businessId && msg.user_id) quotes.open({ kind: 'new', businessId, customer: { id: msg.user_id, name: chatPersonName(msg.sender) || 'Customer' } });
    } else if (action.needs) {
      if (action.needs === 'time') setTime(firstTime(card.starts_at));
      setAsking(action);
    } else void answer(action);
  };

  return (
    <>
      <div className={`flex ${isMine ? 'justify-end' : ''} ${msg._optimistic ? 'opacity-60' : ''}`}>
        <ItemCard card={card} isMine={isMine} busy={busy} problem={asking ? null : problem} onAction={msg._optimistic || msg._failed ? undefined : (action) => { void press(action); }} />
      </div>
      {asking && (
        <ChatDialog title={asking.needs === 'home' ? 'Which address?' : asking.needs === 'business' ? 'Recommend a business' : 'Change the time'} onClose={() => setAsking(null)}>
          {asking.needs === 'home' && <HomeChoice onPick={(id) => { void answer(asking, { id }); }} />}
          {asking.needs === 'business' && (
            <ItemSearch roomId={msg.room_id} kind="business" pickLabel="Recommend" placeholder="Search businesses" emptyText="Type a business’s name."
              onPick={(picked) => { void answer(asking, { id: picked.id }); }} />
          )}
          {asking.needs === 'time' && (
            <SmallForm submitLabel="Suggest this time" busy={busy !== null} problem={problem}
              onSubmit={() => { void answer(asking, { starts_at: new Date(time).toISOString(), time_zone: timeZone() }); }}>
              <TimeField label="When works for you?" value={time} onChange={setTime} />
            </SmallForm>
          )}
          {asking.needs !== 'time' && problem && <p role="alert" className="px-5 pb-4 text-sm text-red-600">{problem}</p>}
        </ChatDialog>
      )}
    </>
  );
}
