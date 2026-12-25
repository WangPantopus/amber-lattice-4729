'use client';

// Everything a person sells, public listings and private matches together (drawing 40; contract 08, section 5), in the server's order: what waits for an answer
// comes first. No list has a yes in it. A private offer opens over the list; a public one opens its own page, as it always did.

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import type { privateItems } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import AgeLine from '@/components/takenCareOf/AgeLine';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, FILLED_BUTTON, FOCUS, PageFrame, RowsWaiting } from '@/components/takenCareOf/parts';
import { useDealPrivate } from '@/lib/takenCareOf';
import { useDealPage } from '../guard';
import { listingPath, offerPath, offersPath } from '../items/paths';
import { InfoCard } from '../parts';
import { NOT_LOADED, codeOf } from '../words';
import { privatePath } from './handOffer';
import PrivateLabel from './PrivateLabel';
import PrivateOffer from './PrivateOffer';
import { useSelling } from './usePrivate';

const isPrivate = (item: privateItems.SellingItem) => item.ref.type === 'private';

function OfferLine({ item, offer, onOpen }: { item: privateItems.SellingItem; offer: privateItems.SellingOffer; onOpen: () => void }) {
  const pick = item.recommendation?.offer_id === offer.id;
  const look = `flex w-full flex-wrap items-center justify-between gap-x-3 rounded-xl border-2 p-3 text-left transition hover:bg-app-hover ${pick ? 'border-primary-600' : 'border-app-border'} ${FOCUS}`;
  const inside = (
    <>
      <span className="min-w-0 flex-1 basis-48">
        <span className="block break-words text-[16px] font-bold leading-6 text-app-text">{offer.title}</span>
        {offer.who_line ? <span className="block break-words text-[14px] leading-5 text-app-text-secondary">{offer.who_line}</span> : null}
        {offer.note_line ? <span className="block text-[14px] font-semibold leading-5 text-app-warning">{offer.note_line}</span> : null}
        {offer.status === 'accepted' && offer.note ? <span className="block text-[14px] font-semibold leading-5 text-app-warning">{offer.note}</span> : null}
        {offer.held_line ? <span className="block text-[14px] font-semibold leading-5 text-app-success">{offer.held_line}</span> : null}
      </span>
      <span className="text-[14px] font-semibold text-primary-600">{offer.status === 'pending' ? 'Review' : 'Look'}<span aria-hidden> ›</span></span>
    </>
  );
  return isPrivate(item) ? <button type="button" onClick={onOpen} className={look} data-testid="selling.offer" data-kind="private">{inside}</button>
    : <Link href={offerPath(item.ref.id, offer.id)} className={look} data-testid="selling.offer" data-kind="public">{inside}</Link>;
}

function Item({ item, onOpen }: { item: privateItems.SellingItem; onOpen: (offerId: string) => void }) {
  const href = isPrivate(item) ? privatePath(item.ref.id) : item.count || item.state === 'promised' ? offersPath(item.ref.id) : listingPath(item.ref.id);
  return (
    <li className="space-y-2.5 rounded-2xl border border-app-border bg-app-surface p-3.5" data-testid="selling.item" data-kind={item.ref.type}>
      <Link href={href} className={`flex items-start gap-3 rounded-lg ${FOCUS}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a private one is signed for a few minutes, never kept */}
        {item.photo ? <img src={item.photo} alt="" className="h-14 w-14 shrink-0 rounded-lg object-cover" /> : <span aria-hidden className="h-14 w-14 shrink-0 rounded-lg bg-app-surface-sunken" />}
        <span className="min-w-0 flex-1">
          {isPrivate(item) ? <PrivateLabel>{item.audience_line}</PrivateLabel> : <span className="mb-1 inline-block rounded-full bg-app-surface-sunken px-2 py-0.5 text-[13px] font-semibold leading-5 text-app-text-secondary">{item.audience_line}</span>}
          <span className="block break-words text-[17px] font-bold leading-6 text-app-text">{item.title}<span aria-hidden> ›</span></span>
          <span className="block break-words text-[14px] leading-5 text-app-text-secondary">{[item.asking_line, item.status_line].filter(Boolean).join(' · ')}</span>
        </span>
      </Link>
      {item.recommendation?.line ? <InfoCard title={item.recommendation.title} line={item.recommendation.line} /> : null}
      {item.no_pick ? <InfoCard tone="warn" title={item.no_pick} /> : null}
      {item.offers.length ? <ul className="space-y-2">{item.offers.map((offer) => <li key={offer.id}><OfferLine item={item} offer={offer} onOpen={() => onOpen(offer.id)} /></li>)}</ul> : null}
    </li>
  );
}

export default function SellingPage() {
  const client = useQueryClient();
  const allowed = useDealPage(useDealPrivate(), usePathname(), '/app/my-listings');
  const read = useSelling(allowed);
  const [open, setOpen] = useState<{ item: string; offer: string } | null>(null);
  const selling = read.data;
  const item = selling?.items.find((one) => one.ref.id === open?.item);
  const offer = item?.offers.find((one) => one.id === open?.offer);
  const changed = async () => { needsYouChanged(client); void client.invalidateQueries({ queryKey: ['dispatch'] }); return (await read.refetch()).data ?? null; };
  return (
    <PageFrame title="Selling" back="/app/marketplace" testId="selling.screen">
      {selling ? (
        <div className="space-y-4">
          <AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching} />
          {selling.empty ? <InfoCard tone="plain" title={selling.empty.title} line={selling.empty.line} testId="selling.empty" /> : (
            <>
              <h2 className="px-1 text-[19px] font-bold leading-7 text-app-text" data-testid="selling.count">{selling.count_line ?? 'What you sell'}</h2>
              <ul className="space-y-3">{selling.items.map((one) => <Item key={`${one.ref.type}:${one.ref.id}`} item={one} onOpen={(id) => setOpen({ item: one.ref.id, offer: id })} />)}</ul>
            </>
          )}
          <Link href="/app/marketplace?create=true" className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="selling.new">Sell something</Link>
        </div>
      ) : read.isError ? (codeOf(read.error) === 'PRIVATE_OFF' ? <InfoCard tone="plain" title="This isn’t available right now."><Link href="/app/my-listings" className="font-semibold text-primary-600 hover:underline">Your listings</Link></InfoCard>
        : <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="selling.error" />)
        : <RowsWaiting rows={4} label="Loading" />}
      <DecisionSheet onClose={() => setOpen(null)} opened={item && offer ? { kind: 'other', name: `private-offer:${offer.id}`, body: (id) => <PrivateOffer headingId={id} item={item} offer={offer} onChanged={changed} onClose={() => setOpen(null)} /> } : null} />
    </PageFrame>
  );
}
