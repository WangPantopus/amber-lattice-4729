'use client';

// One trade that was offered for my item: both sides, their note, and what a yes does. On a wide window the other trades stay beside it.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Check, ChevronRight, Info, Lock, MessageCircle, Send, TriangleAlert, Undo2, X } from 'lucide-react';
import { formatTimeAgo } from '@pantopus/ui-utils';
import ErrorState from '@/components/ui/ErrorState';
import { FOCUS } from '@/components/takenCareOf/parts';
import { CARD, Hint, MAIN, QUIET, Sides, Standing } from './parts';
import TradeCard from './TradeCard';
import ListingOffers from './ListingOffers';
import { Person } from './TradeRows';
import InboxPage from '@/components/deals/items/InboxPage';
import { useBeside } from '@/components/takenCareOf/useTwoColumns';
import { useDealItems } from '@/lib/takenCareOf';
import { firstOf, titleOf, useTrades, useTradeSteps } from './trades';

export default function TradePage({ listingId, tradeId }: { listingId: string; tradeId: string }) {
  const router = useRouter();
  const wide = useBeside();
  const newOffers = useDealItems().on;
  const read = useTrades(listingId, true);
  const steps = useTradeSteps(listingId, () => {});
  const item = `/app/marketplace/${encodeURIComponent(listingId)}`;
  const trade = read.data?.find((one) => one.id === tradeId) ?? null;
  const name = trade ? firstOf(trade) : '';
  const back = (
    <div className="mb-4 flex items-center gap-2">
      <button type="button" aria-label="Back" onClick={() => router.back()} className={`-ml-2 flex h-11 w-11 items-center justify-center rounded-full text-app-text hover:bg-app-hover ${FOCUS}`}><ArrowLeft aria-hidden className="h-5 w-5" /></button>
      <h1 className="text-xl font-bold text-app-text">Trade offer</h1>
    </div>
  );
  if (!read.data) return <main className="mx-auto max-w-2xl px-4 py-6">{back}{read.isError ? <ErrorState message="We couldn’t load this trade. Please try again." onRetry={() => void read.refetch()} /> : <p role="status" className="py-16 text-center text-app-text-secondary">Loading…</p>}</main>;
  if (!trade) return <main className="mx-auto max-w-2xl px-4 py-6">{back}<div className={`p-5 ${CARD}`}><Standing icon={X} tone="over" title="This trade isn’t here" line="It may be between two other people." /></div></main>;

  const canAccept = trade.can.includes('accept');
  const waits = trade.side === 'owner' && trade.status === 'proposed';
  const mine = titleOf(trade.target_listing);
  const profile = trade.other_person as { href?: string } | null;
  const href = profile?.href?.startsWith('/') && !profile.href.startsWith('//') ? profile.href : null;
  const person = <Person trade={trade} line={`${formatTimeAgo(trade.created_at)}${href ? ' · See their profile' : ''}`} />;
  const look = (
    <div className="space-y-4 lg:pb-40" data-testid="trade.look">
      {!waits ? <TradeCard trade={trade} onChanged={() => {}} onReview={() => router.push(item)} /> : (
        <>
          <div className={`space-y-4 p-4 sm:p-5 ${CARD}`}>
            {href ? <Link href={href} className={`flex items-center justify-between gap-3 rounded-lg hover:bg-app-hover ${FOCUS}`}>{person}<ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-app-text-muted" /></Link> : person}
            <hr className="border-app-border" />
            <Sides trade={trade} open />
            {trade.message ? <blockquote className="break-words rounded-lg bg-app-surface-sunken px-3.5 py-2.5 text-[15px] leading-6 text-app-text">{`“${trade.message}”`}</blockquote> : null}
          </div>
          {canAccept ? (
            <section className={`space-y-3 p-4 sm:p-5 ${CARD}`}>
              <h2 className="text-[17px] font-bold text-app-text">If you accept</h2>
              <Hint icon={Lock}>Everything in this trade comes off sale and is kept for it.</Hint>
              <Hint icon={MessageCircle}>You two agree in a message where and when to meet.</Hint>
              <Hint icon={Undo2}>Either of you can still call it off.</Hint>
              <Hint icon={Info}>Look everything over before you swap. Pantopus doesn’t check it and can’t get it back for you.</Hint>
            </section>
          ) : (
            <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
              <Standing icon={TriangleAlert} tone="warn" title="This can’t be accepted right now" line={`Something in this trade isn’t on sale at the moment.${trade.target_listing.available ? ` ${mine} is still on sale.` : ''}`} />
            </div>
          )}
          {/* On a phone the two answers stay in sight, above the tab bar. */}
          <div className="flex flex-wrap gap-2 max-lg:pb-20">
            {trade.other_person ? <Link href={`/app/chat/conversation/${trade.other_person.id}`} className={`xl:!w-auto xl:flex-1 ${QUIET}`}><Send aria-hidden className="h-4 w-4" />{`Ask ${name} a question`}</Link> : null}
            <div className="flex w-full gap-2 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-[var(--fab-lift,0px)] max-lg:z-40 max-lg:border-t max-lg:border-app-border max-lg:bg-app-surface max-lg:px-4 max-lg:py-3 xl:w-auto xl:flex-[2]" data-testid="trade.answers">
              <button type="button" disabled={steps.busy} onClick={() => void steps.askDecline(trade).then((done) => { if (done && !wide) router.push(item); })} className={QUIET}><X aria-hidden className="h-4 w-4" />Decline</button>
              <button type="button" disabled={steps.busy || !canAccept} onClick={() => void steps.accept(trade).then((done) => { if (done) router.push(item); })} className={MAIN}><Check aria-hidden className="h-4 w-4" />Accept trade</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
  // Only its seller has a list of offers. With the newer offers page on, the trade opens beside that one.
  if (wide && trade.side === 'owner') {
    if (newOffers) return <InboxPage listingId={listingId} beside={{ row: trade.id, body: look }} />;
    return (
      <main className="mx-auto grid max-w-6xl grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-6 px-6 py-6">
        <ListingOffers listingId={listingId} title={mine} current={trade.id} />
        <div className="sticky top-20 self-start">{look}</div>
      </main>
    );
  }
  return <main className="mx-auto max-w-2xl px-4 py-6">{back}{look}</main>;
}
