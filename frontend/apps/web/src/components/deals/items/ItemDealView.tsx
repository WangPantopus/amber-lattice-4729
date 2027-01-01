'use client';

// A buyer's search or a seller's comparison, whole (drawings 03B and 33; contract 07, sections 7 and 8): what it does now, the
// one Pantopus would look at first, the others with their full price, what a listing doesn't say, their own offers, and its
// terms and buttons. Nothing here ever offers to raise the total or the distance.

import { useState } from 'react';
import { dealItems, privateItems } from '@pantopus/api';
import AgeLine from '@/components/takenCareOf/AgeLine';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, FOCUS, QUIET_BUTTON, Row, RowList, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { useBeside } from '@/components/takenCareOf/useTwoColumns';
import { toast } from '@/components/ui/toast-store';
import { TAKEN_CARE_OF_PATH } from '@/lib/takenCareOf';
import Badge from '../Badge';
import ResultCard, { Picture, WhyThisOne, priceOf } from '../ResultCard';
import ClockNote from '../ClockNote';
import DealControls, { useDealsChanged } from '../DealControls';
import HomeShare from '../home/HomeShare';
import { privatePath } from '../private/handOffer';
import { PrivateMatchRow, PrivateProposalCard } from '../private/PrivateMatches';
import { Caption, InfoCard, Lines, Note, dollarsOf } from '../parts';
import { FIND_ITEM_PATH } from '../paths';
import { Face } from '../TalkView';
import { NOT_CONFIRMED, isRefusal, reasonOf } from '../words';
import TakeBack from '../hold/TakeBack';
import ItemOffer from './ItemOffer';
import { Receives } from './YouReceive';
import { itemTalkPath, listingPath, offerPath, offersPath } from './paths';
import Trail, { ProgressLine, StartedBy } from '../Trail';
import { useNotices } from '../useNotices';

interface Reviewing { listingId: string; terms: dealItems.ItemTerms; known: Record<string, string> }
const BOX = 'rounded-xl border border-app-border bg-app-surface px-3.5 py-3';

/** One that fits, or might: everything it would cost, and why it is here. */
function Match({ match, delivery, onReview, onAsk, asking }: { match: dealItems.ItemMatch; /** They need it brought. */ delivery: boolean; onReview: (match: dealItems.ItemMatch) => void; onAsk: (match: dealItems.ItemMatch) => void; asking: string | null }) {
  const fits = match.fit !== 'ask';
  // The item's own price is never shown as if it were all of it.
  const price = match.total_cents != null ? `${match.total_cents ? dollarsOf(match.total_cents) : 'Free'}${match.total_cents ? ' total' : ''}` : match.headline ? `${match.headline}${delivery ? ', before delivery' : ''}` : 'No price yet';
  return (
    <li className={BOX} data-testid={`deal.item.${match.fit}`}>
      <Link href={listingPath(match.listing_id)} className={`flex items-start gap-3 rounded-lg ${FOCUS}`}>
        <Picture url={match.card?.photo_url ?? match.photos?.[0]?.url} thing={match.card?.thing} />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[16px] font-bold leading-6 text-app-text">{fits ? match.headline ?? match.title : match.title}<span aria-hidden> ›</span></span>
          <span className="block break-words text-[14px] font-semibold leading-5 text-app-text">{fits ? match.title : price} · {match.place_line}</span>
          <span className="block break-words text-[14px] leading-5 text-app-text-secondary">{[match.when_line, match.condition].filter(Boolean).join(' · ')}</span>
          {match.has.map((one) => <span key={one.key} className="block text-[14px] leading-5 text-app-text-secondary">{one.line}</span>)}
          {match.why ? <span className="block text-[14px] leading-5 text-app-text-secondary">{match.why}</span> : null}
          {match.words_missing?.length ? <span className="block break-words text-[14px] leading-5 text-app-text-secondary">Not in the listing: {match.words_missing.join(', ')}</span> : null}
        </span>
      </Link>
      {fits && match.terms ? <button type="button" onClick={() => onReview(match)} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="deal.item.review">Review offer<span className="sr-only">: {match.title}</span></button> : null}
      {!fits && match.missing.length && !match.asked ? <button type="button" onClick={() => onAsk(match)} disabled={asking !== null} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="deal.item.ask">{asking === match.listing_id ? 'Sending…' : 'Ask the seller'}<span className="sr-only">: {match.missing.map((one) => one.question).join(' ')}</span></button> : null}
    </li>
  );
}

/** The one Pantopus would look at first: the seller's own price, or terms from a discussion (drawing 80A). */
function ProposalCard({ proposal, onReview }: { proposal: dealItems.Proposal; onReview: () => void }) {
  const talk = proposal.talk ? itemTalkPath(proposal.listing_id, proposal.talk.id) : null;
  return (
    <ResultCard kind={proposal.kind} card={proposal.card} name={proposal.name} href={listingPath(proposal.listing_id)} title={proposal.title} badge={proposal.badge}
      more={<>{proposal.card ? null : <p>{proposal.why}</p>}<Lines rows={proposal.rows} testId="deal.proposal.rows" /><p className="text-app-text-secondary" data-testid="deal.proposal.note">{proposal.note}</p></>}>
      {talk ? <Link href={talk} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="deal.proposal.go">{proposal.button}</Link>
        : proposal.terms ? <button type="button" onClick={onReview} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="deal.proposal.go">{proposal.button}</button> : null}
    </ResultCard>
  );
}

/** Discussions it speaks in, or on the item it sells. */
export function ItemTalks({ talks, seller }: { talks: dealItems.ItemTalkItem[]; seller: boolean }) {
  if (!talks.length) return null;
  return (
    <section aria-label="For discussion" className="space-y-2.5" data-testid="deal.talks">
      <Caption>For discussion</Caption>
      <RowList>
        {talks.map((talk) => <Row key={talk.id} lead={<Face person={talk.with} size={40} />} title={seller ? talk.with.name : `${talk.title} · ${talk.with.name}`} href={itemTalkPath(talk.listing_id, talk.id)} testId="deal.talk"
          line={<><span className="font-semibold text-app-text">{talk.line}</span><br />{talk.status_line}<Badge badge={talk.badge} className="mt-1 !flex" /></>} />)}
      </RowList>
    </section>
  );
}

function BuyerPart({ deal, onChanged }: { deal: dealItems.BuyerDeal; onChanged: () => void }) {
  const [reviewing, setReviewing] = useState<Reviewing | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const delivery = deal.terms.handoff === 'delivery';
  const { proposal } = deal;
  // What stands in the frame isn't repeated under it.
  const idOf = (one: { listing_id: string | null; ref?: privateItems.ItemRef }) => one.listing_id ?? one.ref?.id;
  const others = deal.matches.filter((match) => !(proposal?.kind === 'match' && idOf(match) === idOf(proposal)));
  const ask = async (match: dealItems.AnyMatch) => {
    const keys = match.missing.map((one) => one.key);
    const hidden = match.audience === 'private';
    setAsking(hidden ? match.ref.id : match.listing_id);
    try {
      const { answers } = await (hidden ? privateItems.askOwner(match.ref.id, keys) : dealItems.askSeller(match.listing_id, keys));
      toast.success(answers.length === 1 ? answers[0].line : `Asked. You’ll hear when the ${hidden ? 'owner' : 'seller'} answers.`);
    } catch (error) {
      toast.error(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED);
    } finally {
      setAsking(null);
      onChanged();
    }
  };
  const review = (match: { listing_id: string; terms: dealItems.ItemTerms | null }) => {
    if (!match.terms) return;
    const shown = deal.matches.find((one) => one.audience !== 'private' && one.listing_id === match.listing_id);
    // What this page said about it, to stand beside a change.
    setReviewing({ listingId: match.listing_id, terms: match.terms, known: { price: `They asked ${dollarsOf(match.terms.item_cents)}.`, ...(shown?.condition ? { condition: shown.condition } : {}), ...Object.fromEntries((shown?.has ?? []).map((one) => [one.key, one.line])) } });
  };
  const row = (match: dealItems.AnyMatch) => (match.audience === 'private' ? <PrivateMatchRow key={match.ref.id} match={match} asking={asking} onAsk={(one) => { void ask(one); }} />
    : <Match key={match.listing_id} match={match} delivery={delivery} asking={asking} onReview={review} onAsk={(one) => { void ask(one); }} />);
  return (
    <>
      {!proposal ? null : proposal.audience === 'private' ? <PrivateProposalCard proposal={proposal} /> : <ProposalCard proposal={proposal} onReview={() => review(proposal)} />}
      {deal.none ? (
        <section aria-labelledby="deal-none" className="space-y-1" data-testid="deal.none">
          <h3 id="deal-none" className="px-1 text-[19px] font-bold leading-7 text-app-text">{deal.none.title}</h3>
          <p className="px-1 text-[16px] leading-6 text-app-text">{deal.none.line}</p>
        </section>
      ) : null}
      {deal.offers.length ? (
        <section aria-label="Your offers" className="space-y-2.5" data-testid="deal.offers">
          <Caption>Your offers</Caption>
          <RowList>{deal.offers.map((offer) => <Row key={offer.id} title={offer.title} line={<>{`${offer.audience_line ? `${offer.audience_line} · ` : ''}${offer.line}.${offer.badge ? '' : ` ${{ pending: `Waiting for the ${offer.listing_id ? 'seller' : 'owner'}.`, countered: 'They asked for another price.', accepted: 'They said yes.', completed: 'Yours.' }[offer.status] ?? ''}`}${offer.note ? ` ${offer.note}` : ''}`}<Badge badge={offer.badge} className="mt-1 !flex" /></>} href={offer.listing_id ? listingPath(offer.listing_id) : offer.ref ? privatePath(offer.ref.id) : undefined} />)}</RowList>
        </section>
      ) : null}
      {others.length ? (
        <section aria-label="Compare others" className="space-y-2.5" data-testid="deal.others">
          <Caption>{proposal?.kind === 'match' ? 'Compare others' : deal.matches_line ?? 'What fits'}</Caption>
          <ul className="space-y-2.5">{others.map(row)}</ul>
        </section>
      ) : null}
      {deal.ask.length ? (
        <section aria-label="Would fit, but it isn’t said" className="space-y-2.5" data-testid="deal.ask">
          <Caption>Would fit, but it isn’t said</Caption>
          <ul className="space-y-2.5">{deal.ask.map(row)}</ul>
        </section>
      ) : null}
      {deal.matches_note ? <Note testId="deal.matchesNote">{deal.matches_note}</Note> : null}
      {deal.private_line ? <Note testId="deal.privateLine">{deal.private_line}</Note> : null}
      <ItemOffer listingId={reviewing?.listingId ?? ''} open={!!reviewing} start={reviewing?.terms ?? null} known={reviewing?.known} onClose={() => { setReviewing(null); /* It may have changed under them. */ onChanged(); }} onSent={onChanged} onGone={(words) => { toast.error(words); onChanged(); }} />
    </>
  );
}

function SellerPart({ deal }: { deal: dealItems.SellerDeal }) {
  const { best } = deal;
  /** Something only people it fits can see: its offers are on its own page. */
  const hidden = deal.ref?.type === 'private' ? privatePath(deal.ref.id) : null;
  return (
    <>
      {best ? (
        <section aria-labelledby="deal-best" className="space-y-3 rounded-2xl border-2 border-primary-600 bg-app-surface p-4" data-testid="deal.best">
          <div>
            <p className="text-[15px] leading-5 text-app-text-secondary">{best.buyer?.displayName ?? (hidden ? (best as { who_line?: string }).who_line : null) ?? 'Someone'}</p>
            <h3 id="deal-best" className="break-words text-[34px] font-bold leading-10 tracking-tight text-app-text">{priceOf(best.title)[0]}<span className="text-[16px] font-semibold tracking-normal text-app-text-secondary"> {priceOf(best.title)[1]}</span></h3>
            <Receives money={best.money} className="!text-[16px]" />
            <Badge badge={best.badge} className="mt-1" />
          </div>
          {deal.recommendation?.line ? <WhyThisOne testId="deal.best.why"><p>{deal.recommendation.line}</p></WhyThisOne> : null}
          <Link href={hidden ?? offerPath(deal.listing_id, best.id)} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="deal.best.go">Review {best.total_cents ? `${dollarsOf(best.total_cents)} ` : 'the '}offer</Link>
        </section>
      ) : null}
      {deal.no_pick ? <InfoCard tone="warn" title={deal.no_pick} testId="deal.noPick" /> : null}
      {deal.none ? <InfoCard tone="plain" title={deal.none.title} line={deal.none.line} testId="deal.none" /> : null}
      {deal.link ? <Link href={hidden ?? offersPath(deal.listing_id)} className={`w-full ${QUIET_BUTTON}`} data-testid="deal.allOffers">{deal.count_line ? `${deal.count_line}: see them all` : 'See your offers'}</Link> : null}
      {deal.evidence?.line && deal.state === 'on' ? <div className="space-y-1"><Caption>Prices around here</Caption><Note testId="deal.evidence">{deal.evidence.line}</Note></div> : null}
    </>
  );
}

export default function ItemDealView({ deal, titled, busy, readAt, updating, onGone, onForget, forgetting }: {
  deal: dealItems.ItemDeal; titled: boolean; busy: boolean; readAt: number; updating: boolean; onGone: () => void; /** Deletes it, once it is over. */ onForget: (() => void) | null; forgetting: { label: string } | null;
}) {
  const changed = useDealsChanged();
  const wide = useBeside();
  const buyer = deal.role === 'buyer';
  const over = deal.state === 'over';
  // What it may do by itself it does while they look: a hold, or one that can't be.
  useNotices(deal.role === 'buyer' && !!deal.permission?.take_back && !over, changed);
  const withAll = deal.state === 'paused' && !deal.controls.some((control) => control.kind === 'deal_resume');
  const listing = buyer ? null : deal.ref?.type === 'private' ? privatePath(deal.ref.id) : listingPath(deal.listing_id);
  const now = (
    <>
      <ItemTalks talks={deal.talks} seller={!buyer} />
      {deal.role === 'buyer' ? <BuyerPart deal={deal} onChanged={changed} /> : <SellerPart deal={deal} />}
    </>
  );
  const terms = (
    <>
      <Caption>{buyer ? 'What I’m looking for' : 'Your instructions'}</Caption>
      <Lines rows={deal.summary.length ? deal.summary : deal.rows} testId="deal.terms" />
      {deal.promise ? <Note testId="deal.promise">{deal.promise}{buyer ? ' Nobody sees your limit.' : ''}</Note> : null}
      {deal.role === 'buyer' && deal.permission && !over ? <TakeBack dealId={deal.id} permission={deal.permission} opens onChanged={changed} /> : null}
      {deal.role === 'buyer' && deal.household && !over ? <HomeShare dealId={deal.id} household={deal.household} onChanged={changed} /> : null}
      <div className="flex flex-wrap gap-2.5">
        <DealControls controls={deal.controls} dealId={deal.id} revision={deal.revision} about={deal.title} role={deal.role} skipOpen first={buyer && deal.none ? 'deal_edit' : null} busy={busy} onGone={onGone} listingId={buyer ? null : deal.listing_id} />
        {over && buyer ? <Link href={FIND_ITEM_PATH} className={`flex-1 basis-40 text-center ${FILLED_BUTTON}`} data-testid="deal.again">Buy with Pantopus</Link> : null}
        {onForget && forgetting ? <button type="button" onClick={onForget} disabled={busy} className={`flex-1 basis-40 ${QUIET_BUTTON} border-red-300 text-red-600`} data-testid="deal.delete">{forgetting.label}</button> : null}
      </div>
    </>
  );
  return (
    <div className="space-y-4" data-testid="deal" data-role={deal.role}>
      <AgeLine readAt={readAt} updating={updating} />
      <div>
        <p className="text-[13px] font-bold uppercase tracking-wide text-app-text-secondary" data-testid="deal.status">{deal.status_line}</p>
        {titled ? null : <h2 className="break-words text-[22px] font-bold leading-8 text-app-text">{deal.title}</h2>}
        {/* "Nothing fits yet." stands below, whole. */}
        {buyer && deal.none ? null : <p className="mt-0.5 break-words text-[16px] leading-6 text-app-text" data-testid="deal.line">{deal.line}</p>}
        {listing ? <Link href={listing} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="deal.listing">{deal.role === 'seller' && deal.ref ? 'See the private match' : 'See the listing'}</Link> : null}
        {withAll ? <Link href={TAKEN_CARE_OF_PATH} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="deal.resumeAll">Resume in Taken care of</Link> : null}
      </div>
      <StartedBy repeat={deal.repeat} />
      <ProgressLine progress={deal.progress} />
      <ClockNote zone={deal.terms.zone} where={buyer ? 'at your home' : 'where it is'} />
      {wide && !buyer ? <>{terms}{now}</> : <>{now}{terms}</>}
      <Trail history={deal.history} />
    </div>
  );
}
