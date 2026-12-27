'use client';

// On a poster's own task: the way to Compare bids, and to "Let Pantopus handle it" or to what it is doing. The list below
// it stays as it was.

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { deals } from '@pantopus/api';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { useDealAgent } from '@/lib/takenCareOf';
import { HandleItCard, TaskInstructions } from './Instructions';
import { InfoCard, Note, numberWord } from './parts';
import { bidsPath, dealPath } from './paths';
import { askedBid, useCompare } from './useCompare';
import { NOT_LOADED, codeOf } from './words';

/** What the instruction for this task does now, as a card. */
export function DealStatusCard({ deal, bids, waits = null, askAgain }: { /** It may also book: when, or what that waits for, where that doesn't stand on the page already. */ waits?: { line: string } | null; deal: { id: string; state: string; level?: string; chosen_level?: string }; bids: number; askAgain: () => void }) {
  if (deal.state === 'over') return <HandleItCard onPress={askAgain} line="It ended. Set a limit and start it again." />;
  const both = deal.level === 'negotiate';
  if (waits && deal.state === 'on') return <InfoCard title="Pantopus books one for you" line={waits.line} href={dealPath(deal.id)} testId="dealStatus" />;
  if (deal.chosen_level === 'handle' && deal.state === 'on') return <InfoCard title="Pantopus reserves one for you" line="See or change your instructions. You pay to book." href={dealPath(deal.id)} testId="dealStatus" />;
  return <InfoCard title={deal.state === 'on' ? (bids ? `Pantopus is comparing ${both ? 'and negotiating' : 'them'} for you` : `Pantopus will compare${both ? ' and negotiate' : ' them'} as they come in`) : both ? 'Negotiating is paused' : 'Comparing is paused'} line={deal.state === 'on' ? 'See or change your instructions. You pick and pay.' : 'Review it to start again.'} href={dealPath(deal.id)} testId="dealStatus" />;
}

export default function PosterCard({ gigId, setPrice = false, category, rows, open, onAsked }: { /** The bid that Pantopus asks this poster's bank for by itself, or null; undefined until it is known. The older lists and the checkout on the page only know that somebody is paying. */ onAsked?: (bid: deals.ComparedBid | null | undefined) => void; gigId: string; /** People make offers here, not bids. */ setPrice?: boolean; category?: string | null; rows: unknown; /** The task still takes bids. */ open: boolean }) {
  const client = useQueryClient();
  const dealsOn = useDealAgent().on;
  const compare = useCompare(gigId, open, false);
  const [sheet, setSheet] = useState(false);
  const page = compare.data;
  const paid = askedBid(page);
  const paying = page ? page.bids.find((bid) => bid.id === paid) ?? null : compare.isError ? null : undefined;
  useEffect(() => { onAsked?.(paying); }, [paying, onAsked]);
  const off = codeOf(compare.error) === 'GIG_SCOPE_OFF';
  useEffect(() => { if (off) void client.invalidateQueries({ queryKey: ['featureFlag', 'gig_scope'] }); }, [off, client]);
  if (!open || off) return null;
  // Discussions that wait for this person: the way to them is Compare bids.
  const discussed = [...(page?.bids ?? []).flatMap((bid) => (bid.talk && ['open', 'agreed'].includes(bid.talk.state) ? [bid.talk] : [])), ...(page?.talks ?? [])];
  const yours = discussed.filter((talk) => talk.waiting_on === 'you').length;
  const talks = !discussed.length ? null : `${numberWord(discussed.length)} for discussion${yours ? `, ${yours === discussed.length ? '' : `${numberWord(yours).toLowerCase()} `}waiting for your answer` : ''}.`;
  const asked = (Array.isArray(rows) ? rows as deals.RequirementRow[] : []).filter((row) => row.by !== 'poster');
  return (
    <section className="space-y-3 rounded-xl border border-app-border bg-app-surface p-5" aria-label={setPrice ? 'Compare helpers' : 'Compare bids'} data-testid="posterCard">
      <h3 className="text-lg font-semibold text-app-text">{page?.bids.length ? page.title : page?.empty?.title ?? (setPrice ? 'Compare helpers' : 'Compare bids')}</h3>
      {page ? (
        <>
          {page.no_pick ? <Note>{page.no_pick}</Note> : page.recommendation ? <Note>{page.recommendation.title}. {page.recommendation.line}</Note> : page.empty ? <Note>{page.empty.line}</Note> : page.review_line ? <Note>{page.review_line}</Note> : null}
          {talks ? <Note testId="posterCard.talks">{talks}</Note> : null}
          {page.bids.length || page.talks?.length ? <Link href={bidsPath(gigId)} className={`w-full ${FILLED_BUTTON}`} data-testid="posterCard.compare">{setPrice ? 'Compare helpers' : 'Compare bids'}</Link> : null}
          {!dealsOn ? null : page.deal ? <DealStatusCard deal={page.deal} bids={page.bids.length} waits={page.before_booking} askAgain={() => setSheet(true)} /> : <HandleItCard onPress={() => setSheet(true)} />}
        </>
      ) : compare.isError ? <Note>{NOT_LOADED} <button type="button" onClick={() => { void compare.refetch(); }} className={TEXT_BUTTON}>Try again</button></Note>
        : <p role="status" className="text-[15px] text-app-text-secondary">Loading the bids…</p>}
      {dealsOn ? <TaskInstructions gigId={gigId} category={category} asked={asked} open={sheet} onClose={() => setSheet(false)} /> : null}
    </section>
  );
}
