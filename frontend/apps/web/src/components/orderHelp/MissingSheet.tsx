'use client';

import { useState } from 'react';
import type { BuyerOrder } from '@pantopus/api/endpoints/storefrontOrders';
import CountLines from '@/components/storefront/CountLines';
import BottomSheet from '@/components/ui/BottomSheet';

/**
 * "What was missing?": chosen from what was brought, for a day after a sealed order was delivered. It is the note or the request every order has
 * (OrderHelp), so who sees it, what happens then and the buttons are the server's.
 */
export default function MissingSheet({ order, busy, problem, offline, words, onWords, onSend, onClose }: {
  order: BuyerOrder;
  /** "ask" or "tell": on its way. */
  busy: string | null;
  problem: string | null;
  offline: string | null;
  words: string;
  onWords: (words: string) => void;
  onSend: (items: { id: string; quantity: number }[], ask: boolean) => void;
  onClose: () => void;
}) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const help = order.help!;
  // What was left out was never brought, and its money went back already.
  const out = (id: string) => ((order.delivery ?? order.shipping)?.left_out ?? []).flatMap((entry) => entry.items).filter((item) => item.line_id === id).reduce((sum, item) => sum + item.quantity, 0);
  const lines = order.items.map((line) => ({ ...line, most: line.quantity - out(line.id) })).filter((line) => line.most > 0).map((line) => ({ ...line, detail: `${line.most} delivered` }));
  const items = lines.filter((line) => counts[line.id] > 0).map((line) => ({ id: line.id, quantity: counts[line.id] }));
  const can = (kind: string) => help.actions.find((action) => action.kind === kind);
  const [asking, telling] = [can('ask_refund'), can('tell_shop')];
  const ask = asking ? help.ask : null;
  const ready = items.length > 0 && !offline && busy === null;
  const warning = offline ?? problem;
  return (
    <BottomSheet open overTable onClose={() => { if (!busy) onClose(); }} title="What was missing?" subhead={ask?.line}
      footer={(
        <div className="flex flex-wrap gap-3">
          {telling && <button type="button" disabled={!ready} onClick={() => onSend(items, false)} data-testid="missing-tell" className={`min-h-11 flex-1 basis-40 rounded-xl px-3 text-sm font-semibold disabled:opacity-50 ${asking ? 'border border-app-border text-app-text hover:bg-app-hover' : 'bg-violet-600 text-white hover:bg-violet-700'}`}>{busy === 'tell' ? 'Sending…' : telling.label}</button>}
          {asking && <button type="button" disabled={!ready} onClick={() => onSend(items, true)} data-testid="missing-ask" className="min-h-11 flex-1 basis-40 rounded-xl bg-violet-600 px-3 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">{busy === 'ask' ? 'Sending…' : asking.label}</button>}
        </div>
      )}>
      <CountLines lines={lines} counts={counts} word="missing" less="One % less missing" more="One more % missing" disabled={busy !== null} onCount={(id, count) => setCounts({ ...counts, [id]: count })} />
      <label className="mt-4 block text-sm font-semibold text-app-text">Anything to add?<span className="font-normal text-app-text-secondary"> (optional)</span>
        <textarea rows={2} maxLength={200} value={words} readOnly={busy !== null} placeholder="In your own words" onChange={(event) => onWords(event.target.value)} data-testid="missing-words" className="mt-1 w-full rounded-xl border border-app-border-strong bg-app-surface px-3 py-2 text-base font-normal text-app-text focus:border-violet-600 focus:outline-none focus:ring-2 focus:ring-violet-600/30 sm:text-sm" />
      </label>
      <div className="mt-3 space-y-1 text-sm text-app-text-secondary">
        <p>{ask?.seen_by ?? `Only ${order.business.name} sees this`}</p>
        {ask?.after && <p>{ask.after}</p>}
        {help.told_line && <p>{help.told_line}</p>}
      </div>
      {warning && <p role="alert" className="mt-3 text-sm font-semibold text-app-text">{warning}</p>}
    </BottomSheet>
  );
}
