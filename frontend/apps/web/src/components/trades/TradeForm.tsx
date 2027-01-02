'use client';

// "A trade" in the offer sheet: my own things on sale, money I hand over myself if I like, and a note. From 768 px the
// things stand on the left and the rest on the right.

import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Banknote, Check, Clock, Info, Plus } from 'lucide-react';
import { listings } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { InfoCard, FIELD, SheetButtons } from '@/components/deals/parts';
import { FILLED_BUTTON, FOCUS } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import ListSomething from './ListSomething';
import { Picture } from './TradeSides';
import { TRADES_KEY } from './useTrades';
import { cashOf, listed } from './words';

export interface TradeTarget {
  id: string; title: string; price?: number | string | null; is_free?: boolean; media_urls?: string[] | null; trade_preferences?: string | null;
  creator?: { displayName?: string; first_name?: string } | null;
}

export const sellerName = (listing: TradeTarget) => (listing.creator?.displayName || listing.creator?.first_name || '').split(' ')[0] || 'the seller';
const asks = (listing: TradeTarget, name: string) => (listing.is_free ? 'Free' : Number(listing.price) > 0 ? `${name === 'the seller' ? 'The seller' : name} asks ${cashOf(Number(listing.price))}` : '');

/** "Money" or "A trade": one of the two is always chosen. */
export function WaySwitch({ way, onChange }: { way: 'money' | 'trade'; onChange: (way: 'money' | 'trade') => void }) {
  return (
    <div role="group" aria-label="What you offer" className="grid grid-cols-2 gap-1 rounded-xl bg-app-surface-sunken p-1">
      {([['money', 'Money', Banknote], ['trade', 'A trade', ArrowRightLeft]] as const).map(([key, label, Icon]) => (
        <button key={key} type="button" aria-pressed={way === key} onClick={() => onChange(key)} data-testid={`offer.way.${key}`}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg text-[15px] font-semibold ${FOCUS} ${way === key ? 'bg-app-surface text-app-text shadow-sm' : 'text-app-text-secondary'}`}>
          <Icon aria-hidden className="h-4 w-4" />{label}
        </button>
      ))}
    </div>
  );
}

export default function TradeForm({ listing, headingId, switcher, onSent }: { listing: TradeTarget; headingId: string; switcher?: ReactNode; onSent: () => void }) {
  const client = useQueryClient();
  const [picked, setPicked] = useState<string[]>([]);
  const [cash, setCash] = useState('');
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [problem, setProblem] = useState('');
  const [sending, setSending] = useState(false);
  const [adding, setAdding] = useState(false);
  const first = sellerName(listing);
  const read = useQuery({ queryKey: ['tradeMine'], queryFn: async () => (await listings.getMyListings({ status: 'active', limit: 100 })).listings ?? [], staleTime: 0 });
  const mine = (read.data ?? []).filter((item) => item.id !== listing.id && !(item as { is_wanted?: boolean }).is_wanted && (item as { listing_type?: string }).listing_type !== 'wanted_request');
  const shown = search.trim() ? mine.filter((item) => item.title.toLowerCase().includes(search.trim().toLowerCase())) : mine;
  const chosen = mine.filter((item) => picked.includes(item.id));
  const money = Math.round((parseFloat(cash) || 0) * 100) / 100;
  const summary = chosen.length ? `You give ${listed([...chosen.map((item) => item.title), ...(money > 0 ? [cashOf(money)] : [])])}. You get ${listing.title}.` : 'Pick at least one thing.';

  const send = async () => {
    if (!chosen.length || sending) return;
    setSending(true); setProblem('');
    try {
      await listings.proposeTrade(listing.id, { offeredListingIds: chosen.map((item) => item.id), message: note.trim() || undefined, cashSupplement: money > 0 ? money : undefined });
      await client.invalidateQueries({ queryKey: TRADES_KEY });
      toast.success(`Sent. Your trade offer is with ${first}.`);
      onSent();
    } catch (error) {
      setProblem((error as Error)?.message || 'That didn’t go through. Try again.');
      void read.refetch();
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="trade.form">
      <h2 id={headingId} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">Make an offer</h2>
      {problem ? <InfoCard tone="warn" title={problem} status testId="trade.problem" /> : null}
      <div className="grid items-start gap-x-6 gap-y-4 md:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <div className="flex items-center gap-3 rounded-xl border border-app-border bg-app-surface p-3">
            <Picture thing={{ media_url: listing.media_urls?.[0] }} />
            <span className="min-w-0"><span className="block break-words text-[16px] font-bold leading-6 text-app-text">{listing.title}</span><span className="block text-[14px] leading-5 text-app-text-secondary">{asks(listing, first)}</span></span>
          </div>
          {switcher}
          {listing.trade_preferences ? <p className="break-words text-[14px] leading-5 text-app-text-secondary"><ArrowRightLeft aria-hidden className="mr-1.5 inline h-4 w-4 text-primary-600" /><span className="font-semibold text-app-text">{first === 'the seller' ? 'The seller' : first} would like:</span> {listing.trade_preferences}</p> : null}
          {read.isLoading ? <p role="status" className="text-[15px] text-app-text-secondary">Loading your things…</p>
            : read.isError ? <InfoCard tone="plain" title="We couldn’t load your things." status><button type="button" onClick={() => { void read.refetch(); }} className="text-[14px] font-semibold text-primary-600">Try again</button></InfoCard>
              : !mine.length ? (
                <InfoCard tone="plain" title="You have nothing on sale yet" line="You can trade things that are on sale under your own name. List something first, then come back here." testId="trade.nothing">
                  <button type="button" onClick={() => setAdding(true)} className={`w-full ${FILLED_BUTTON}`} data-testid="trade.listSomething"><Plus aria-hidden className="h-4 w-4" />List something</button>
                </InfoCard>
              ) : (
                <fieldset className="space-y-2">
                  <legend className="text-[16px] font-bold text-app-text">What do you give?</legend>
                  <p className="text-[14px] leading-5 text-app-text-secondary">One thing or more, from your own things on sale.</p>
                  {mine.length > 6 ? <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search your things" aria-label="Search your things" className={`w-full ${FIELD} !font-normal`} data-testid="trade.search" /> : null}
                  {shown.map((item) => {
                    const on = picked.includes(item.id);
                    return (
                      <label key={item.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border-2 p-3 focus-within:outline focus-within:outline-2 focus-within:outline-primary-500 ${on ? 'border-primary-600 bg-primary-50' : 'border-app-border bg-app-surface'}`} data-testid="trade.mine">
                        <input type="checkbox" checked={on} onChange={() => setPicked((now) => (on ? now.filter((id) => id !== item.id) : [...now, item.id]))} className="peer sr-only" />
                        <Picture thing={{ media_url: item.media_urls?.[0] }} />
                        <span className="min-w-0 flex-1"><span className="block break-words text-[16px] font-bold leading-6 text-app-text">{item.title}</span><span className="block text-[14px] leading-5 text-app-text-secondary">{item.is_free ? 'On sale for free' : item.price != null ? `On sale for ${cashOf(Number(item.price))}` : 'On sale'}</span></span>
                        <span aria-hidden className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-primary-600 bg-primary-600' : 'border-app-border-strong'}`}>{on ? <Check className="h-4 w-4 text-white" /> : null}</span>
                      </label>
                    );
                  })}
                  {!shown.length ? <p className="text-[14px] text-app-text-secondary">Nothing of yours has those words.</p> : null}
                </fieldset>
              )}
        </div>
        {mine.length ? (
          <div className="min-w-0 space-y-4">
            <label className="block text-[16px] font-bold text-app-text">Add money, if you like
              <span className="mt-1.5 flex w-40 items-center gap-1 rounded-lg border border-app-border-strong bg-app-surface px-3"><span aria-hidden className="text-app-text-secondary">$</span>
                <input type="text" inputMode="decimal" value={cash} onChange={(event) => setCash(event.target.value.replace(/[^0-9.]/g, ''))} className="min-h-[44px] w-full bg-transparent text-[16px] font-semibold text-app-text outline-none" data-testid="trade.money" />
              </span>
            </label>
            <p className="!mt-1.5 flex gap-2 text-[14px] leading-5 text-app-text-secondary"><Info aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />You hand it to {first} yourself when you meet. It doesn’t go through Pantopus.</p>
            <label className="block text-[16px] font-bold text-app-text">Note to {first}, if you like
              <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={3} className={`mt-1.5 w-full resize-none !font-normal ${FIELD}`} data-testid="trade.note" />
            </label>
            <p className="flex gap-2 text-[14px] leading-5 text-app-text-secondary"><Clock aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />What you offer stays on sale until {first} says yes. Until then you can take your offer back.</p>
          </div>
        ) : null}
      </div>
      {mine.length ? (
        <SheetButtons>
          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <p className="min-w-0 break-words text-[14px] leading-5 text-app-text-secondary" data-testid="trade.summary">{summary}</p>
            <button type="button" onClick={() => { void send(); }} disabled={!chosen.length || sending} className={`min-h-[52px] w-full text-[17px] md:w-auto md:shrink-0 ${FILLED_BUTTON}`} data-testid="trade.send">{sending ? 'Sending…' : 'Send trade offer'}</button>
          </div>
        </SheetButtons>
      ) : null}
      {adding ? <ListSomething onClose={() => setAdding(false)} onCreated={() => { void read.refetch(); }} /> : null}
    </div>
  );
}

/** The same form on its own: for who has an offer of money out, or can't make one. */
export function TradeSheet({ listing, open, onClose, onSent }: { listing: TradeTarget; open: boolean; onClose: () => void; onSent: () => void }) {
  return (
    <DecisionSheet onClose={onClose} className="md:max-w-3xl" opened={!open ? null : {
      kind: 'other', name: 'trade:form', body: (id) => <TradeForm listing={listing} headingId={id} onSent={() => { onClose(); onSent(); }} />,
    }} />
  );
}
