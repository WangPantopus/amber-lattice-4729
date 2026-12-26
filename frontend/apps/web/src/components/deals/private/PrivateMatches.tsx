'use client';

// A private match in a buyer's search (drawings 37 and 41B; contract 08, section 3). It stands in the same list as the public ones and says what it is; who
// offers it isn't anywhere. Its offer is made on its own page, at one of its owner's times.

import { useRouter } from 'next/navigation';
import type { privateItems } from '@pantopus/api';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, FOCUS, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { Lines, dollarsOf } from '../parts';
import ResultCard from '../ResultCard';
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
    <ResultCard kind="private" photo={proposal.photos?.[0]?.url} name={proposal.name} href={privatePath(proposal.ref.id)} title={proposal.title} badge={proposal.badge} difference={proposal.below_asking?.line} line={proposal.needs_line || proposal.needs_title} label={<PrivateLabel>{proposal.audience_line}</PrivateLabel>}
      why={<><p>{[proposal.needs_title === 'Matches your requirements' ? null : `${proposal.needs_title}.`, proposal.why].filter(Boolean).join(' ') || 'It fits, and it comes first by what matters most to you.'}</p><Lines rows={proposal.rows} testId="deal.proposal.rows" /><p className="text-app-text-secondary" data-testid="deal.proposal.note">{proposal.note}</p></>}>
      <button type="button" onClick={review} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="deal.proposal.go">{proposal.button}</button>
    </ResultCard>
  );
}
