'use client';

// A private match in a buyer's search (drawings 37 and 41B; contract 08, section 3). It stands in the same list as the public ones and says what it is; who
// offers it isn't anywhere. Its offer is made on its own page, at one of its owner's times.

import { useRouter } from 'next/navigation';
import type { privateItems } from '@pantopus/api';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, FOCUS, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { InfoCard, Lines, Note, dollarsOf } from '../parts';
import { handOffer, privatePath } from './handOffer';
import PrivateLabel from './PrivateLabel';

function useReview(id: string, offer: privateItems.PrivateOfferStart | null) {
  const router = useRouter();
  return () => { if (offer) handOffer(id, offer); router.push(privatePath(id)); };
}

export function PrivateMatchRow({ match, asking, onAsk }: { match: privateItems.PrivateMatch; asking: string | null; onAsk: (match: privateItems.PrivateMatch) => void }) {
  const fits = match.fit !== 'ask';
  const review = useReview(match.ref.id, match.offer);
  const [photo] = match.photos;
  const price = match.total_cents ? `${dollarsOf(match.total_cents)} total` : 'Free';
  return (
    <li className="rounded-xl border border-app-border bg-app-surface px-3.5 py-3" data-testid={`deal.privateMatch.${match.fit}`}>
      <Link href={privatePath(match.ref.id)} className={`flex items-start gap-3 rounded-lg ${FOCUS}`}>
        <span className="min-w-0 flex-1">
          <PrivateLabel>{match.audience_line}</PrivateLabel>
          <span className="block break-words text-[16px] font-bold leading-6 text-app-text">{fits ? match.headline ?? match.title : match.title}<span aria-hidden> ›</span></span>
          <span className="block break-words text-[14px] font-semibold leading-5 text-app-text">{fits ? match.title : price} · {match.place_line}</span>
          <span className="block break-words text-[14px] leading-5 text-app-text-secondary">{[match.when_line, match.condition].filter(Boolean).join(' · ')}</span>
          <span className="block text-[14px] leading-5 text-app-text-secondary">{match.owner_line}</span>
          {match.has.map((one) => <span key={one.key} className="block text-[14px] leading-5 text-app-text-secondary">{one.line}</span>)}
          {match.why ? <span className="block text-[14px] leading-5 text-app-text-secondary">{match.why}</span> : null}
        </span>
        {/* Its picture says nothing the words don't. */}
        {/* eslint-disable-next-line @next/next/no-img-element -- signed for a few minutes, never kept */}
        {photo ? <img src={photo.url} alt="" className="h-16 w-16 shrink-0 rounded-lg object-cover" /> : null}
      </Link>
      {fits && match.offer ? <button type="button" onClick={review} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="deal.private.review">Review offer<span className="sr-only">: {match.title}</span></button> : null}
      {!fits && match.missing.length && !match.asked ? <button type="button" onClick={() => onAsk(match)} disabled={asking !== null} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="deal.private.ask">{asking === match.ref.id ? 'Sending…' : 'Ask the owner'}<span className="sr-only">: {match.missing.map((one) => one.question).join(' ')}</span></button> : null}
    </li>
  );
}

/** The one Pantopus would look at first, when it is a private one. */
export function PrivateProposalCard({ proposal }: { proposal: privateItems.PrivateProposal }) {
  const review = useReview(proposal.ref.id, proposal.offer);
  return (
    <section aria-labelledby="deal-proposal" className="space-y-3 rounded-2xl border-2 border-primary-600 bg-app-surface p-4" data-testid="deal.proposal" data-kind="private">
      <div>
        <PrivateLabel>{proposal.audience_line}</PrivateLabel>
        <Link href={privatePath(proposal.ref.id)} className={`block break-words text-[15px] font-semibold leading-5 text-primary-600 hover:underline ${FOCUS}`}>{proposal.name}</Link>
        <h3 id="deal-proposal" className="mt-0.5 break-words text-[24px] font-bold leading-8 tracking-tight text-app-text">{proposal.title}</h3>
      </div>
      <InfoCard tone="good" title={proposal.needs_title} line={proposal.needs_line || undefined} />
      <Lines rows={proposal.rows} testId="deal.proposal.rows" />
      <InfoCard tone="plain" title={proposal.why_title} line={proposal.why} testId="deal.proposal.why" />
      <Note testId="deal.proposal.note">{proposal.note}</Note>
      <button type="button" onClick={review} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="deal.proposal.go">{proposal.button}</button>
    </section>
  );
}
