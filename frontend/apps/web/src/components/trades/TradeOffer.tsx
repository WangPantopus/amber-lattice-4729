'use client';

// Offering a trade: which of my own things on sale, money if I like, and a note. Beside it stands the offer of money, as ever.
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeftRight, Banknote, Check, Clock, Info, Package, Search } from 'lucide-react';
import { listings as api, type Listing } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { FOCUS } from '@/components/takenCareOf/parts';
import { listingDollars } from '@/lib/listingPrice';
import { CARD, Hint, MAIN, Photo, QUIET, priceOf } from './parts';

type Way = 'money' | 'trade';
const FIELD = `w-full rounded-lg border border-app-border-strong bg-app-surface px-3 py-2 text-[16px] text-app-text placeholder:text-app-text-muted ${FOCUS}`;
const SEARCH_FROM = 9;

/** "Money | A trade": over the offer of money, and over the trade. */
export function OfferWay({ way, onChange }: { way: Way; onChange: (way: Way) => void }) {
  const one = (value: Way, Icon: typeof Banknote, label: string) => (
    <button type="button" role="radio" aria-checked={way === value} onClick={() => { if (way !== value) onChange(value); }}
      className={`flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg px-2 text-[15px] font-semibold ${way === value ? 'bg-app-surface text-app-text shadow-sm' : 'text-app-text-secondary hover:text-app-text'} ${FOCUS}`}>
      <Icon aria-hidden className="h-4 w-4" />{label}
    </button>
  );
  return <div role="radiogroup" aria-label="What do you offer?" className="flex flex-wrap gap-1 rounded-xl bg-app-surface-sunken p-1 dark:bg-app-surface-raised" data-testid="offer.way">{one('money', Banknote, 'Money')}{one('trade', ArrowLeftRight, 'A trade')}</div>;
}

export default function TradeOffer({ listing, seller, open, onClose, onMoney, onSent }: {
  listing: { id: string; title: string; price?: number | string | null; is_free?: boolean; media_urls?: string[]; trade_preferences?: string | null };
  /** "Theo" */
  seller: string; open: boolean; onClose: () => void; onMoney: () => void; onSent: () => void;
}) {
  const [mine, setMine] = useState<Listing[] | null>(null);
  const [lost, setLost] = useState(false);
  const [round, setRound] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [find, setFind] = useState('');
  const [money, setMoney] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    setLost(false);
    // Only what is on sale can be offered: what somebody wants isn't a thing of theirs.
    api.getMyListings({ status: 'active', limit: 100 }).then(({ listings }) => {
      if (!current) return;
      const all = listings.filter((one) => !one.is_wanted);
      setMine(all); setPicked((now) => now.filter((id) => all.some((one) => one.id === id)));
    }, () => { if (current) setLost(true); });
    return () => { current = false; };
  }, [open, round]);

  const shown = useMemo(() => { const words = find.trim().toLowerCase(); return (mine ?? []).filter((one) => !words || one.title.toLowerCase().includes(words) || picked.includes(one.id)); }, [mine, find, picked]);
  const chosen = (mine ?? []).filter((one) => picked.includes(one.id));
  const dollars = Number(money) || 0;
  const wrongMoney = !!money && (!/^\d*\.?\d{0,2}$/.test(money) || dollars > 1_000_000);
  const names = chosen.map((one) => one.title);
  const gives = [...names, ...(dollars > 0 ? [listingDollars(dollars)] : [])];

  const send = async () => {
    if (!chosen.length || wrongMoney || sending) return;
    setSending(true); setProblem(null);
    try {
      await api.proposeTrade(listing.id, { offeredListingIds: chosen.map((one) => one.id), message: note.trim() || undefined, cashSupplement: dollars || undefined });
      toast.success(`Sent. Your trade offer is with ${seller}.`);
      setPicked([]); setMoney(''); setNote(''); setFind('');
      onClose(); onSent();
    } catch (error) {
      const status = (error as { statusCode?: number } | null)?.statusCode;
      setProblem(status && error instanceof Error && error.message ? error.message : 'It wasn’t sent. Check your connection and try again.');
      if (status === 400) setRound((now) => now + 1);
      if (status === 409) onSent();
    } finally {
      setSending(false);
    }
  };

  const nothing = mine?.length === 0;
  const target = (
    <div className={`flex items-center gap-3 p-3 ${CARD}`}>
      <Photo src={listing.media_urls?.[0]} size={56} />
      <div className="min-w-0 flex-1">
        <p className="break-words text-[15px] font-semibold text-app-text">{listing.title}</p>
        <p className="text-[14px] text-app-text-secondary">{listing.is_free ? 'Free' : Number(listing.price) ? `${seller} asks ${listingDollars(Number(listing.price))}` : 'No price set'}</p>
      </div>
    </div>
  );
  const things = (
    <div className="space-y-3">
      <div>
        <h4 className="text-[17px] font-bold text-app-text" id="trade-give">What do you give?</h4>
        <p className="text-[14px] text-app-text-secondary">One thing or more, from your own things on sale.</p>
      </div>
      {mine && mine.length >= SEARCH_FROM ? (
        <label className="relative block"><span className="sr-only">Search your things</span><Search aria-hidden className="absolute left-3 top-3.5 h-4 w-4 text-app-text-muted" />
          <input value={find} onChange={(event) => setFind(event.target.value)} placeholder="Search your things" className={`pl-9 ${FIELD}`} /></label>
      ) : null}
      {lost ? <div className={`space-y-3 p-4 ${CARD}`} role="alert"><p className="text-[15px] text-app-text">Your things didn’t load.</p><button type="button" onClick={() => setRound((now) => now + 1)} className={QUIET}>Try again</button></div>
        : !mine ? <p role="status" className="py-6 text-center text-[14px] text-app-text-secondary">Loading your things…</p> : (
          <ul aria-labelledby="trade-give" className="space-y-2">
            {shown.map((one) => {
              const on = picked.includes(one.id);
              return (
                <li key={one.id}>
                  <label className={`flex cursor-pointer items-center gap-3 rounded-xl border-2 p-2.5 transition has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary-500 ${on ? 'border-primary-600 bg-primary-50 dark:bg-primary-950/40' : 'border-app-border bg-app-surface hover:bg-app-hover'}`}>
                    <input type="checkbox" className="sr-only" checked={on} onChange={() => { setProblem(null); setPicked((now) => (on ? now.filter((id) => id !== one.id) : [...now, one.id])); }} />
                    <Photo src={one.media_urls?.[0]} size={52} />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[15px] font-semibold text-app-text">{one.title}</span>
                      <span className="block text-[14px] text-app-text-secondary">{priceOf({ is_free: one.is_free, price: Number(one.price) || null }, 'On sale for') ?? 'On sale'}</span>
                    </span>
                    <span aria-hidden className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-primary-600 bg-primary-600 text-white' : 'border-app-border-strong'}`}>{on ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}</span>
                  </label>
                </li>
              );
            })}
            {!shown.length ? <li className="py-4 text-center text-[14px] text-app-text-secondary">Nothing of yours matches that.</li> : null}
          </ul>
        )}
    </div>
  );
  const rest = (
    <div className="space-y-5">
      <div className="space-y-2">
        <label htmlFor="trade-money" className="block text-[17px] font-bold text-app-text">Add money, if you like</label>
        <div className="relative w-40"><span className="absolute left-3 top-2.5 text-[16px] font-semibold text-app-text-secondary">$</span>
          <input id="trade-money" inputMode="decimal" value={money} onChange={(event) => setMoney(event.target.value.replace(/[^0-9.]/g, ''))} aria-invalid={wrongMoney} aria-describedby="trade-money-hint" className={`pl-7 font-semibold ${FIELD}`} /></div>
        {wrongMoney ? <p role="alert" className="text-[14px] font-semibold text-red-700 dark:text-red-400">Write an amount like 20 or 20.50.</p> : null}
        <div id="trade-money-hint"><Hint icon={Info}>{`You hand it to ${seller} yourself when you meet. It doesn’t go through Pantopus.`}</Hint></div>
      </div>
      <div className="space-y-2">
        <label htmlFor="trade-note" className="block text-[17px] font-bold text-app-text">{`Note to ${seller}, if you like`}</label>
        <textarea id="trade-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={3} className={FIELD} />
      </div>
      <Hint icon={Clock}>{`${names.length === 1 ? `${names[0]} stays` : 'Your things stay'} on sale until ${seller} says yes. Until then you can take your offer back.`}</Hint>
    </div>
  );
  return (
    <BottomSheet open={open} onClose={onClose} title="Make an offer" tall className="lg:!max-w-4xl" footer={nothing ? undefined : (
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <p className="text-[14px] leading-5 text-app-text-secondary" aria-live="polite">{chosen.length ? `You give ${gives.length > 1 ? `${gives.slice(0, -1).join(', ')} and ${gives[gives.length - 1]}` : gives[0]}. You get ${listing.title}.` : 'Pick at least one thing.'}</p>
        <button type="button" onClick={() => void send()} disabled={!chosen.length || wrongMoney || sending} className={`sm:!w-auto sm:min-w-[14rem] sm:shrink-0 ${MAIN}`}>{sending ? 'Sending…' : 'Send trade offer'}</button>
      </div>
    )}>
      <div data-testid="trade.offer">
        {problem ? <p role="alert" className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-[15px] font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300">{problem}</p> : null}
        <div className={nothing ? 'space-y-4' : 'gap-6 space-y-5 lg:grid lg:grid-cols-2 lg:space-y-0'}>
          <div className="space-y-4">
            {target}
            <OfferWay way="trade" onChange={onMoney} />
            {listing.trade_preferences ? <Hint icon={ArrowLeftRight}><strong className="font-semibold text-app-text">{`${seller} would like: `}</strong>{listing.trade_preferences}</Hint> : null}
            {nothing ? (
              <div className={`flex flex-col items-center gap-3 px-5 py-7 text-center ${CARD}`}>
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary-50 text-primary-600 dark:bg-primary-950/40 dark:text-primary-300"><Package aria-hidden className="h-6 w-6" /></span>
                <h4 className="text-[17px] font-bold text-app-text">You have nothing on sale yet</h4>
                <p className="text-[15px] text-app-text-secondary">You can trade things that are on sale under your own name. List something first, then come back here.</p>
                <Link href="/app/marketplace?create=true" className={MAIN}>List something</Link>
              </div>
            ) : things}
          </div>
          {/* Beside a long list it stays in sight. */}
          {nothing ? null : <div className="lg:sticky lg:top-0 lg:self-start">{rest}</div>}
        </div>
      </div>
    </BottomSheet>
  );
}
