'use client';

// One deal, whole (screens 15, 16 and the right side of page 29; contract, section 10): what it does now, the jobs that fit
// and why, its private terms, what it did, and its buttons. The same on its own page and beside the list on Taken care of.
// What it discusses stands first; for a poster who only compares, what it would have offered, and didn't (drawing 25).

import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ai, deals, getAuthToken, type dealItems } from '@pantopus/api';
import { CouldNotLoad, DANGER_BUTTON, FILLED_BUTTON, FOCUS, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import AgeLine from '@/components/takenCareOf/AgeLine';
import Link from '@/components/takenCareOf/OnlineLink';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { useBeside } from '@/components/takenCareOf/useTwoColumns';
import { toast } from '@/components/ui/toast-store';
import VerifyCard from '@/components/verify/VerifyCard';
import { webPathForAppLink } from '@/lib/appLinks';
import { TAKEN_CARE_OF_PATH, useDealPrivate } from '@/lib/takenCareOf';
import ClockNote from './ClockNote';
import DealControls, { useDealsChanged } from './DealControls';
import { BeforeBooking } from './hold/AutomaticBooking';
import TakeBack from './hold/TakeBack';
import ItemDealView from './items/ItemDealView';
import DealTalks from './DealTalks';
import RepeatView, { type Repeating } from './learn/RepeatView';
import Schedule from './learn/Schedule';
import WouldOffer from './WouldOffer';
import { DEAL_KEY } from './keys';
import { Caption, InfoCard, Lines, Note } from './parts';
import { FIND_WORK_PATH, dealPath } from './paths';
import { NOT_LOADED, codeOf, reasonOf, statusOf } from './words';
import { useNotices } from './useNotices';
import Trail, { ProgressLine, StartedBy } from './Trail';
import { weekendLabel } from './learn/PlanWeekend';

/** Pantopus waits, asks, was refused, booked: the task's poster hears each at once. */
const TASK_CHANGED = ['gig:status-change'] as const;

export function useDeal(id: string | null, enabled = true) {
  // This page draws private matches; without that switch the server says nothing of them.
  const drawsPrivate = useDealPrivate(enabled).on;
  return useQuery({
    queryKey: [...DEAL_KEY, id, drawsPrivate], queryFn: () => deals.getDeal(String(id), { drawsPrivate }), placeholderData: (before) => (before?.id === id ? before : undefined), enabled: enabled && !!id && typeof window !== 'undefined' && !!getAuthToken(), staleTime: 0, refetchOnWindowFocus: true,
    retry: (count, error) => count < 1 && (statusOf(error) ?? 500) >= 500,
  });
}

function Match({ match }: { match: deals.DealMatch }) {
  const href = webPathForAppLink(match.link);
  const inside = (
    <>
      <span className="block break-words text-[16px] font-bold leading-6 text-app-text">{match.title}{href ? <span aria-hidden> ›</span> : null}</span>
      <span className="block text-[14px] leading-5 text-app-text-secondary">{match.when_line} · {match.place_line}</span>
      {match.fit === 'ask' ? <span className="block text-[14px] leading-5 text-app-text-secondary">{match.why}</span> : (
        <span className="block text-[14px] leading-5 text-app-text-secondary">{match.price_line}{match.pay_line ? <>. <span className="font-semibold text-app-success">{match.pay_line}</span></> : null}</span>
      )}
    </>
  );
  const look = 'block rounded-xl border border-app-border bg-app-surface px-3.5 py-3';
  return <li>{href ? <Link href={href} className={`${look} transition hover:bg-app-hover ${FOCUS}`} data-testid={`deal.match.${match.fit}`}>{inside}</Link> : <div className={look}>{inside}</div>}</li>;
}

/** `titled`: its name is on the page already. */
export default function DealView({ id, changing = false, titled = false, busy = false, job = null, onJob, onGone }: { id: string; /** "Change instructions" led here: its sheet opens. */ changing?: boolean; titled?: boolean; busy?: boolean; /** A weekend's job that is open beside the page. */ job?: string | null; onJob?: (gigId: string) => void; /** It was deleted, here or elsewhere. */ onGone: () => void }) {
  const client = useQueryClient();
  const changed = useDealsChanged();
  // With room for both, what it may do and its buttons stand first, and the jobs under them; on a phone the jobs lead.
  const wide = useBeside();
  const read = useDeal(id);
  const deal = read.data;
  const off = codeOf(read.error) === 'DEALS_OFF';
  // Pantopus may book somebody while this is open: a poster's is read again then.
  useNotices(deal?.role === 'poster' && !!deal.permission, changed, TASK_CHANGED);
  useEffect(() => { if (off) void client.invalidateQueries({ queryKey: ['featureFlag', 'deal_agent'] }); }, [off, client]);
  if (!deal) {
    if (!read.isError && read.fetchStatus !== 'paused') return <RowsWaiting rows={3} label="Loading" />;
    if (statusOf(read.error) === 404) return <InfoCard tone="plain" title="This isn’t here any more." line="It was deleted, or it belongs to someone else." testId="deal.gone" />;
    return <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="deal.error" />;
  }
  const helper = deal.role === 'helper';
  const negotiating = deal.level === 'negotiate';
  // Paused with everything else: it has no way of its own to go on, the page that lists it has.
  const withAll = deal.state === 'paused' && !deal.controls.some((control) => control.kind === 'deal_resume');
  const over = deal.state === 'over';
  const fits = (deal.matches ?? []).filter((match) => match.fit !== 'ask');
  const ask = (deal.matches ?? []).filter((match) => match.fit === 'ask');
  const remove = deal.controls.find((control) => control.kind === 'delete_rule');
  const forget = async () => {
    if (!remove?.confirm || !(await askFirst({ title: remove.confirm.title, description: remove.confirm.body, confirmLabel: remove.confirm.yes, cancelLabel: remove.confirm.no, variant: 'destructive' }))) return;
    try {
      await ai.deleteRule(deal.id).catch((error) => { if (statusOf(error) !== 404) throw error; });
      toast.success('Deleted');
      onGone();
    } catch (error) {
      toast.error(reasonOf(error));
    }
    changed();
  };
  // Something that repeats has a page of its own kind, whoever it is for.
  if (deal.repeats) return <RepeatView deal={deal as unknown as Repeating} titled={titled} busy={busy} readAt={read.dataUpdatedAt} updating={read.isFetching} onGone={onGone} onForget={remove ? () => { void forget(); } : null} forgetting={remove ?? null} />;
  // Something bought or sold: the same address, another page.
  const other = deal as unknown as dealItems.ItemDeal;
  if (other.role === 'buyer' || other.role === 'seller') return <ItemDealView deal={other} titled={titled} busy={busy} readAt={read.dataUpdatedAt} updating={read.isFetching} onGone={onGone} onForget={remove ? () => { void forget(); } : null} forgetting={remove ?? null} />;
  const gigId = deal.terms.gig_id;
  // What it said yes to stands first, also while it is paused or over: the poster may still pick (drawing 53).
  const yeses = deal.yeses?.length ? (
    <section aria-labelledby="deal-yeses" className="space-y-2.5" data-testid="deal.yeses">
      <h3 id="deal-yeses" className="px-1 text-[19px] font-bold leading-7 text-app-text">Offers I’ve accepted for you</h3>
      <ul className="space-y-2.5">
        {deal.yeses.map((one) => (
          <li key={one.bid_id}>
            <Link href={webPathForAppLink(one.link) ?? `/app/gigs/${encodeURIComponent(one.gig_id)}`} className={`block rounded-xl border border-app-border bg-app-surface px-3.5 py-3 transition hover:bg-app-hover ${FOCUS}`} data-testid="deal.yes" data-state={one.state}>
              <span className="block break-words text-[16px] font-bold leading-6 text-app-text">{one.title}<span aria-hidden> ›</span></span>
              <span className="block text-[14px] leading-5 text-app-text-secondary">{one.line}</span>
              <span className={`mt-0.5 block text-[14px] font-semibold leading-5 ${one.state === 'booked' ? 'text-app-success' : one.state === 'asked' ? 'text-app-warning' : 'text-primary-700'}`}>{one.state_line}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  ) : null;
  const talking = (
    <>
      {yeses}
      {deal.schedule ? <Schedule schedule={deal.schedule} picked={job} onPick={onJob} /> : null}
      {deal.talks?.length ? <DealTalks talks={deal.talks} helper={helper} /> : null}
      {deal.would_offer?.length && gigId ? <WouldOffer gigId={gigId} items={deal.would_offer} /> : null}
    </>
  );
  const found = (
    <>
      {fits.length ? (
        <section aria-labelledby="deal-fits" className="space-y-2.5">
          <h3 id="deal-fits" className="px-1 text-[19px] font-bold leading-7 text-app-text">{deal.schedule ? 'Everything that fits' : deal.matches_line}</h3>
          <ul className="space-y-2.5">{fits.map((match) => <Match key={match.gig_id} match={match} />)}</ul>
        </section>
      ) : null}
      {/* A plan says it in its own line, beside what is booked. */}
      {deal.none && !deal.schedule ? (
        <section aria-labelledby="deal-none" className="space-y-2.5" data-testid="deal.none">
          <h3 id="deal-none" className="px-1 text-[19px] font-bold leading-7 text-app-text">{deal.yeses?.length && deal.none.title === 'Nothing fits yet.' ? 'Nothing else fits yet.' : deal.none.title}</h3>
          <InfoCard title={deal.none.line} line="You hear of new jobs at most once a day, and only when something new fits." />
        </section>
      ) : null}
      {ask.length ? (
        <section aria-label="Ask first" className="space-y-2.5">
          <Caption>Ask first</Caption>
          <ul className="space-y-2.5">{ask.map((match) => <Match key={match.gig_id} match={match} />)}</ul>
        </section>
      ) : null}
      {fits.length && deal.matches_note ? <Note testId="deal.matchesNote">{deal.matches_note}</Note> : null}
    </>
  );
  // Whether it may also book a helper by itself, and what that waits for (21-hiring-hold-contract.md).
  const booking = helper || over ? null : (
    <>
      {deal.before_booking ? <BeforeBooking dealId={deal.id} waits={deal.before_booking} /> : null}
      {deal.permission ? <TakeBack dealId={deal.id} permission={deal.permission} opens done="Taken back. I reserve one helper, and you pay to book." onChanged={changed} /> : null}
    </>
  );
  const terms = (
    <>
      {deal.none && deal.summary.length ? (
        <>
          <Caption>Your search</Caption>
          <Lines rows={deal.summary} testId="deal.terms" />
          <Note>I never widen the distance or lower your minimum by myself.</Note>
        </>
      ) : <Lines rows={over || helper || !deal.summary.length ? deal.rows : deal.summary} testId="deal.terms" />}
      {!deal.promise || (fits.length && deal.matches_note && !wide) ? null : <Note testId="deal.promise">{deal.promise}</Note>}
      <div className="flex flex-wrap gap-2.5">
        <DealControls controls={deal.controls} dealId={deal.id} revision={deal.revision} about={deal.title} role={deal.role} skipOpen={helper} first={deal.none ? 'deal_edit' : null} changing={changing && !helper} busy={busy} onGone={onGone} />
        {over && helper ? <Link href={FIND_WORK_PATH} className={`flex-1 basis-40 text-center ${FILLED_BUTTON}`} data-testid="deal.again">Find work with Pantopus</Link> : null}
        {remove ? <button type="button" onClick={() => { void forget(); }} disabled={busy} className={`flex-1 basis-40 ${DANGER_BUTTON}`} data-testid="deal.delete">{remove.label}</button> : null}
      </div>
    </>
  );
  return (
    <div className="space-y-4" data-testid="deal">
      <AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching} />
      <div>
        <p className="text-[13px] font-bold uppercase tracking-wide text-app-text-secondary" data-testid="deal.status">{deal.status_line}</p>
        {titled ? null : <h2 className="break-words text-[22px] font-bold leading-8 text-app-text">{deal.title}</h2>}
        <p className="mt-0.5 break-words text-[16px] leading-6 text-app-text" data-testid="deal.sentence">{deal.sentence}</p>
        {(deal.state !== 'on' || !helper || negotiating || yeses) && deal.line !== deal.before_booking?.line ? <p className="mt-0.5 text-[15px] leading-6 text-app-text-secondary" data-testid="deal.line">{deal.line}</p> : null}
        {withAll ? <Link href={TAKEN_CARE_OF_PATH} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="deal.resumeAll">Resume in Taken care of</Link> : null}
      </div>
      {deal.terms.plan?.weekend_of ? <p className="px-1 text-[17px] font-bold leading-6 text-app-text" data-testid="deal.weekend">{weekendLabel(deal.terms.plan.weekend_of)}</p> : null}
      <StartedBy repeat={deal.repeat} />
      <ProgressLine progress={deal.progress} />
      {helper && !over && deal.blocked?.needs?.length ? <VerifyCard title="Handle everything" blocked={deal.blocked} back={dealPath(deal.id)} /> : null}
      <ClockNote zone={deal.terms.zone} />
      {talking}
      {booking}
      {wide ? <>{terms}{found}</> : <>{found}{terms}</>}
      <Trail history={deal.history} />
    </div>
  );
}

