'use client';

// Compare bids (screens 02B and 18; contract, section 6): the poster's bids in the server's order, which one Pantopus would
// pick and why, and everything one bid includes. From 1,024 px the two stand side by side, below that the bid opens on its
// own page. A choice is only ever about the bid that is open, as it was read. Offers for discussion stand with their bid, or
// under "For discussion" when there is none yet, and open where a bid does (drawings 26 and 27).

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { deals, gigs } from '@pantopus/api';
import { gigBidCheckoutUrl } from '@/components/gig-detail/GigBidCheckout';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import AgeLine from '@/components/takenCareOf/AgeLine';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, FILLED_BUTTON, FOCUS, PageFrame, QUIET_BUTTON, Row, RowList, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { useBeside } from '@/components/takenCareOf/useTwoColumns';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { webPathForAppLink } from '@/lib/appLinks';
import { useMe } from '@/lib/me';
import { useDealAgent, useGigScope } from '@/lib/takenCareOf';
import AskForChange from './AskForChange';
import { takeAsked } from './asked';
import ClockNote from './ClockNote';
import { useDealPage } from './guard';
import AutomaticBooking, { BeforeBooking } from './hold/AutomaticBooking';
import { HandleItCard, TaskInstructions } from './Instructions';
import Badge from './Badge';
import { COMPARE_KEY } from './keys';
import MarkedRows from './MarkedRows';
import OfferSheet, { type OfferStart } from './OfferSheet';
import { Caption, InfoCard, Lines, Note } from './parts';
import { By } from './OfferCard';
import { EndedReservation, GoneBid, ReceiptLink, ReservedCard, ReservedLines, useEndedReservation, useReceipt } from './Reserved';
import { bidPath, bidsPath, talkPath } from './paths';
import { DealStatusCard } from './PosterCard';
import { WhyThisOne } from './ResultCard';
import { AskSheet } from './QuestionSheets';
import { TalkPane } from './TalkPane';
import { Face } from './TalkView';
import { useCompare } from './useCompare';
import { useHeld } from './useHeld';
import { useTalkStep } from './useTalk';
import { NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf, statusOf } from './words';

const profileOf = (bid: deals.ComparedBid) => (bid.person.handle ? `/${encodeURIComponent(bid.person.handle)}` : null);
const BADGES = 'text-[14px] font-semibold leading-5 text-app-success';

const LIVE_TALK = ['open', 'agreed'];
const talkName = (state: string) => (LIVE_TALK.includes(state) ? 'For discussion' : 'Discussion ended');
/** The way to a discussion: under its bid, and on the bid's own page. */
export function TalkCard({ href, line, state, badge, testId = 'compare.talk' }: { href: string; line: ReactNode; state: string; badge?: deals.Badge | null; testId?: string }) {
  return (
    <Link href={href} className={`block rounded-xl border border-l-4 border-app-border border-l-primary-600 bg-app-surface px-3.5 py-2.5 transition hover:bg-app-hover ${FOCUS}`} data-testid={testId}>
      <span className="block text-[15px] font-bold leading-5 text-primary-700">{talkName(state)}<span aria-hidden> ›</span></span>
      <span className="mt-0.5 block break-words text-[14px] leading-5 text-app-text-secondary">{line}</span>
      <Badge badge={badge} className="mt-1" />
    </Link>
  );
}

/** Someone who suggested terms and has no bid yet. */
function TalkRow({ gigId, item, open, wide, inPlace }: { gigId: string; item: deals.TalkItem; open: boolean; wide: boolean; inPlace: boolean }) {
  return (
    <li>
      <Link href={talkPath(gigId, item.id)} replace={inPlace} aria-current={open ? 'page' : undefined} data-bid={`talk:${item.id}`} data-testid="compare.forDiscussion"
        className={`flex items-start gap-3 rounded-xl border-2 p-3 transition ${open ? 'border-primary-600 bg-primary-50' : 'border-app-border bg-app-surface hover:bg-app-hover'} ${FOCUS}`}>
        <Face person={item.with} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="min-w-0 text-[16px] font-bold leading-6 text-app-text [overflow-wrap:anywhere]">{item.with.name}</span>
            <span className="text-[15px] font-bold text-primary-700">{item.line}</span>
          </span>
          <span className="block text-[14px] leading-5 text-app-text-secondary">{wide ? item.with.rating_short : item.with.rating_line}</span>
          {item.with.badges?.length ? <span className={`block ${BADGES}`}>{item.with.badges.join(' · ')}</span> : null}
          <span className="mt-1 block break-words text-[14px] leading-5 text-app-text">{item.status_line}</span>
          <Badge badge={item.badge} className="mt-1" />
        </span>
      </Link>
    </li>
  );
}

/** One bid in the list (drawing 80B): the whole price, who, when and whether everything is in it. On a wide page it opens beside the list. */
function BidRow({ gigId, bid, open, wide, inPlace }: { gigId: string; bid: deals.ComparedBid; open: boolean; wide: boolean; /** Another one is open beside the list: this takes its place, and Back still leaves the page. */ inPlace: boolean }) {
  const { person } = bid;
  const scope = wide ? bid.scope_short : bid.scope_line;
  return (
    <li>
      <Link href={bidPath(gigId, bid.id)} replace={inPlace} aria-current={open ? 'page' : undefined} data-bid={bid.id} data-testid="compare.bid"
        className={`flex items-start gap-3 rounded-xl border-2 p-3 transition ${open ? 'border-primary-600 bg-primary-50' : 'border-app-border bg-app-surface hover:bg-app-hover'} ${FOCUS}`}>
        <Face person={person} />
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-bold leading-6 text-app-text">{bid.total_short}</span>
          <span className="block text-[15px] leading-5 text-app-text [overflow-wrap:anywhere]">{person.name} · {person.rating_short}</span>
          {person.badges.length ? <span className={`block ${BADGES}`}>{person.badges.join(' · ')}</span> : null}
          {scope ? (
            <span className="mt-0.5 flex items-start gap-1.5 text-[14px] leading-5 text-app-text-secondary">
              {bid.scope_state === 'complete' && bid.review.enabled ? <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-app-success" strokeWidth={2.75} /> : null}<span className="min-w-0 break-words">{scope}</span>
            </span>
          ) : null}
          {bid.by_line ? <span className="mt-0.5 block text-[14px] leading-5 text-app-text-secondary" data-testid="compare.by"><By automatic>{bid.by_line}</By></span> : null}
          {bid.counter_line ? <span className="mt-0.5 block text-[14px] leading-5 text-app-text-secondary">{bid.counter_line}</span> : null}
          {bid.review.enabled || !bid.review.why ? null : <span className="mt-0.5 block text-[14px] font-semibold leading-5 text-app-warning">{bid.review.why}</span>}
          {wide && bid.talk ? <span className="mt-0.5 block text-[14px] font-semibold leading-5 text-primary-700">{talkName(bid.talk.state)}: {bid.talk.line}</span> : null}
          <Badge badge={bid.badge} className="mt-1" />
        </span>
        <span aria-hidden className="self-center text-[17px] text-app-text-muted">›</span>
      </Link>
      {!wide && bid.talk ? <div className="mt-2"><TalkCard href={talkPath(gigId, bid.talk.id)} line={bid.talk.line} state={bid.talk.state} badge={bid.talk.badge} /></div> : null}
    </li>
  );
}

/** The one Pantopus would pick: the person, the whole price, where it stands, one line of what matters, and one button. On a wide page it opens beside the list. */
function BestBid({ gigId, bid, why, offline, open, inPlace }: { open: boolean; inPlace: boolean; gigId: string; bid: deals.ComparedBid; why: { title: string; line: string }; offline: boolean }) {
  const router = useRouter();
  const { person } = bid;
  const price = bid.card?.price ?? bid.total_short.replace(/ total$/, '');
  return (
    <section aria-labelledby="best-bid" className="space-y-3 rounded-2xl border-2 border-primary-600 bg-app-surface p-4" data-testid="compare.best">
      <Link href={bidPath(gigId, bid.id)} replace={inPlace} aria-current={open ? 'page' : undefined} data-bid={bid.id} className={`flex items-center gap-3 rounded-lg ${FOCUS}`} data-testid="compare.bestOpen">
        <Face person={person} size={64} />
        <span className="min-w-0">
          <span className="block text-[17px] font-bold leading-6 text-app-text [overflow-wrap:anywhere]">{person.name}<span aria-hidden> ›</span></span>
          <span className="block text-[14px] leading-5 text-app-text-secondary">{person.rating_line}</span>
          {person.badges.length ? <span className={`block ${BADGES}`}>{person.badges.join(' · ')}</span> : null}
        </span>
      </Link>
      <div>
        <p id="best-bid" className="text-[34px] font-bold leading-10 tracking-tight text-app-text">{price}{price === bid.total_short ? null : <span className="text-[16px] font-semibold tracking-normal text-app-text-secondary"> total</span>}</p>
        <Badge badge={bid.badge} className="mt-1" />
      </div>
      <p className="text-[15px] leading-6 text-app-text">{bid.card?.when ?? bid.time_line ? <>{bid.card?.when ?? bid.time_line}<br /></> : null}{bid.card?.complete_line ?? (bid.scope_state === 'complete' ? 'Everything you asked for' : bid.scope_line)}</p>
      {bid.by_line ? <p className="text-[14px] leading-5 text-app-text-secondary"><By automatic>{bid.by_line}</By></p> : null}
      <WhyThisOne testId="compare.why"><p>{bid.card?.why ?? why.line}</p></WhyThisOne>
      <button type="button" disabled={!bid.review.enabled || offline} onClick={() => router.push(gigBidCheckoutUrl(gigId, bid.id, { amount_cents: bid.amount_cents, updated_at: bid.updated_at }))} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="compare.reviewPick">{bid.review.label}</button>
      {bid.review.enabled || !bid.review.why ? null : <p role="status" className="text-[15px] font-semibold leading-6 text-app-warning">{bid.review.why}</p>}
    </section>
  );
}

/** Everything one bid includes, its total, and the way on. */
function BidDetail({ gigId, bid, kept, reservable, onAsk, onPropose, onQuestion }: { gigId: string; bid: deals.ComparedBid; /** Its own card, above or beside, has the way on. */ kept: boolean; /** `deal_reserve` is on, and nobody is reserved. */ reservable: boolean; onAsk: () => void; /** An offer for discussion, in place of a change by message; and a question about what the bid leaves open. */ onPropose: () => void; onQuestion: () => void }) {
  const router = useRouter();
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const [busy, setBusy] = useState(false);
  const profile = profileOf(bid);
  // Without what its sheet starts with, the change is asked for as before.
  const proposes = !!bid.propose?.form;
  // Kept before: its receipt stays. One that never was answers 404.
  const receipt = useReceipt(gigId, bid.id, reservable);
  const takeBack = async () => {
    if (busy || !(await askFirst({ title: 'Withdraw your change?', description: `${bid.person.name}’s bid stands again as they sent it.`, confirmLabel: 'Withdraw offer', cancelLabel: 'Leave it' }))) return;
    setBusy(true);
    try { await gigs.withdrawCounter(gigId, bid.id); toast.success('Withdrawn.'); } catch (error) { toast.error(reasonOf(error)); } finally {
      await client.invalidateQueries({ queryKey: [...COMPARE_KEY, gigId] });
      setBusy(false);
    }
  };
  return (
    <article className="space-y-4" data-testid="compare.detail">
      <div>
        {bid.person.badges.length ? <p className="text-[13px] font-bold uppercase tracking-wide text-app-text-secondary">{bid.person.badges.join(' · ')}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <h2 id="compare-bid" tabIndex={-1} className="min-w-0 text-[22px] font-bold leading-8 text-app-text outline-none [overflow-wrap:anywhere]">{bid.person.name}</h2>
          {profile ? <Link href={profile} className={TEXT_BUTTON} data-testid="compare.profile">View profile</Link> : null}
        </div>
        {bid.by_line ? <p className="text-[15px] leading-6 text-app-text-secondary"><By automatic>{bid.by_line}</By></p> : null}
        <p className="text-[15px] leading-6 text-app-text-secondary">{bid.person.rating_line}</p>
        <Badge badge={bid.badge} className="my-1" />
        {bid.time_line ? <p className="text-[16px] leading-6 text-app-text">{bid.time_line}</p> : null}
      </div>
      {bid.rows.length ? <MarkedRows rows={bid.rows} /> : bid.scope_line ? <p className="text-[15px] text-app-text">{bid.scope_line}</p> : null}
      {bid.message ? (
        <div>
          <h3 className="mb-1 text-[14px] font-semibold text-app-text-secondary">In their words</h3>
          <blockquote className="whitespace-pre-line break-words rounded-xl bg-app-surface-sunken p-3.5 text-[15px] leading-6 text-app-text dark:bg-app-surface-raised">{bid.message}</blockquote>
        </div>
      ) : null}
      <Lines rows={[...bid.extras, { ...bid.fee_line, strong: true }]} testId="compare.total" />
      {bid.talk ? <TalkCard href={talkPath(gigId, bid.talk.id)} line={bid.talk.line} state={bid.talk.state} badge={bid.talk.badge} testId="compare.detailTalk" /> : null}
      {bid.counter_line ? <p className="px-1 text-[15px] leading-6 text-app-text" data-testid="compare.counterLine">{bid.counter_line}</p> : null}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {kept ? null : <button type="button" disabled={!bid.review.enabled || offline} aria-describedby={bid.review.why ? 'compare-why' : undefined} data-testid="compare.review"
            onClick={() => router.push(gigBidCheckoutUrl(gigId, bid.id, { amount_cents: bid.amount_cents, updated_at: bid.updated_at }))}
            className={bid.review.enabled ? `min-h-[52px] flex-1 basis-56 text-[17px] ${FILLED_BUTTON}` : 'inline-flex min-h-[52px] flex-1 basis-56 cursor-not-allowed items-center justify-center rounded-xl bg-app-border px-4 py-2 text-[17px] font-semibold text-app-text-secondary'}>{bid.review.label}</button>}
          {proposes ? <button type="button" onClick={onPropose} className={TEXT_BUTTON} data-testid="compare.propose">{bid.propose?.label}</button>
            : bid.counter && !(bid.talk && LIVE_TALK.includes(bid.talk.state)) ? <button type="button" onClick={onAsk} className={TEXT_BUTTON} data-testid="compare.ask">{bid.counter.label}</button> : null}
          {proposes && bid.propose?.can_ask?.length ? <button type="button" onClick={onQuestion} className={TEXT_BUTTON} data-testid="compare.question">Ask what’s missing</button> : null}
        </div>
        {receipt.data ? <ReceiptLink gigId={gigId} bidId={bid.id} name={bid.person.name.split(' ')[0]} /> : null}
        {bid.review.why ? <p id="compare-why" role="status" className="text-[15px] font-semibold leading-6 text-app-warning" data-testid="compare.why">{bid.review.why}</p> : null}
        {bid.take_back ? <button type="button" onClick={() => { void takeBack(); }} disabled={busy || offline} className={QUIET_BUTTON} data-testid="compare.takeBack">{busy ? 'Saving…' : bid.take_back.label}</button> : null}
        {offline ? <Note>{OFFLINE_NOT_SENT}</Note> : null}
      </div>
    </article>
  );
}

/** It may also book: when stands above the bids. */
const BOOKS = { line: 'See or change your instructions.' };

/** `talkId`: a discussion that is open beside the list, where there is room for both. */
export default function CompareBids({ gigId, talkId = null }: { gigId: string; talkId?: string | null }) {
  const router = useRouter();
  const client = useQueryClient();
  const pathname = usePathname();
  const wide = useBeside();
  const named = talkId ? null : decodeURIComponent(pathname.slice(bidsPath(gigId).length + 1).replace(/\/$/, '')) || null;
  /** What is open beside the list, as its row is marked. */
  const shown = talkId ? `talk:${talkId}` : named;
  const task = `/app/gigs/${encodeURIComponent(gigId)}`;
  const allowed = useDealPage(useGigScope(), pathname, task);
  const dealsOn = useDealAgent(allowed).on;
  const me = useMe({ enabled: allowed }).data?.id ?? null;
  const read = useCompare(gigId, allowed, false);
  const offline = !useOnlineStatus().isOnline;
  const page = read.data;
  const [asking, setAsking] = useState<string | null>(null);
  const [offering, setOffering] = useState<{ bidId: string; name: string; start: OfferStart } | null>(null);
  const [question, setQuestion] = useState<{ bidId: string; name: string; line: string; items: deals.AskItem[] } | null>(null);
  const step = useTalkStep(gigId);
  const [profiles, setProfiles] = useState(false);
  // From a card in "Ask Pantopus" about this task: its sheet opens with everything the card had.
  const [askedFor] = useState(() => takeAsked('poster', gigId));
  const [instructing, setInstructing] = useState(!!askedFor);
  const gig = useQuery({ queryKey: [...COMPARE_KEY, gigId, 'task'], queryFn: () => gigs.getGigById(gigId), enabled: allowed });
  // On a set price people make offers, not bids.
  const setPrice = (gig.data as unknown as { price_style?: string } | undefined)?.price_style === 'set_price';
  const name = setPrice ? 'Compare helpers' : 'Compare bids';
  const asked = ((gig.data as unknown as { requirements?: deals.RequirementRow[] } | undefined)?.requirements ?? []).filter((row) => row.by !== 'poster');
  const lostTask = instructing && gig.isError;
  useEffect(() => { if (lostTask) { setInstructing(false); toast.error(NOT_LOADED); } }, [lostTask]);
  const refused = codeOf(read.error) === 'GIG_SCOPE_OFF';
  useEffect(() => { if (refused) void client.invalidateQueries({ queryKey: ['featureFlag', 'gig_scope'] }); }, [refused, client]);

  const askingBid = page?.bids.find((bid) => bid.id === asking) ?? null;

  // The keyboard goes to the opened bid's name, and back to its row.
  const list = useRef<HTMLDivElement>(null);
  const before = useRef<string | null>(null);
  const ready = !!page;
  useEffect(() => {
    if (!ready) return;
    const was = before.current;
    before.current = shown;
    if (named && named !== was) { if (!wide) window.scrollTo(0, 0); document.getElementById('compare-bid')?.focus({ preventScroll: true }); }
    if (!shown && was) list.current?.querySelector<HTMLElement>(`[data-bid="${CSS.escape(was)}"]`)?.focus();
  }, [named, shown, ready, wide]);
  const [fromList, setFromList] = useState(false);
  const last = useRef(named);
  useEffect(() => { if (last.current !== named) setFromList(!!named && !last.current); last.current = named; }, [named]);
  const toList = () => (fromList ? router.back() : router.replace(bidsPath(gigId)));
  const arrows = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-bid]') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (!step || at < 0) return;
    event.preventDefault();
    rows[Math.min(Math.max(at + step, 0), rows.length - 1)].focus();
  };

  const failed = !page && (read.isError || read.fetchStatus === 'paused');
  const hidden = failed && [403, 404].includes(statusOf(read.error) ?? 0);
  const problem = !failed ? null : hidden || (isRefusal(read.error) && statusOf(read.error) === 409) ? (
    <InfoCard tone="plain" title={hidden ? 'This isn’t here.' : reasonOf(read.error)} line={hidden ? 'It may be someone else’s task, or it’s gone.' : undefined} testId="compare.hidden"><Link href={hidden ? '/app/my-gigs' : task} className={TEXT_BUTTON}>{hidden ? 'Your tasks' : 'Back to the task'}</Link></InfoCard>
  ) : <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="compare.error" />;

  const bids = page?.bids ?? [];
  /** One is reserved: its card stands above the list, and beside it on a wide page. */
  const reservation = page?.reservation ?? null;
  const held = useHeld(page ? (reservation ? `${reservation.bid_id}:${reservation.state}` : 'none') : undefined);
  const keptBid = bids.find((bid) => bid.id === reservation?.bid_id) ?? null;
  const ended = useEndedReservation(gigId, reservation);
  const over = reservation ? null : page?.ended_reservation ?? null;
  const readAgain = () => client.fetchQuery({ queryKey: [...COMPARE_KEY, gigId], queryFn: () => deals.compareBids(gigId), staleTime: 0 }).catch(() => null);
  const reservedCard = reservation ? <ReservedCard gigId={gigId} reservation={reservation} bid={keptBid} held={held} onChanged={readAgain} /> : null;
  const talks = page?.talks ?? [];
  const open = named ? bids.find((bid) => bid.id === named) ?? null : null;
  const pick = bids.find((bid) => bid.id === page?.recommendation?.bid_id) ?? null;
  /** It stands large, over the others (80B). While one is reserved, that one does. */
  const best = !reservation ? pick : null;
  const rest = best ? bids.filter((bid) => bid.id !== best.id) : bids;
  const forDiscussion = talks.length ? (
    <section className="space-y-2.5" aria-label="For discussion">
      <Caption>For discussion</Caption>
      <ul className="space-y-3">{talks.map((item) => <TalkRow key={item.id} gigId={gigId} item={item} open={item.id === talkId} wide={wide} inPlace={wide && !!shown} />)}</ul>
    </section>
  ) : null;
  const mine = page?.automatic_booking ?? null;
  const booked = !!page?.booked || !!mine || ended?.state === 'booked';
  /** When it books, or what that waits for: above the bids, while nobody is booked. */
  const waits = page?.before_booking && page.deal && !booked && !reservation ? <BeforeBooking dealId={page.deal.id} waits={page.before_booking} /> : null;
  const bookedCard = mine ? (
    <div className="space-y-2"><AutomaticBooking gigId={gigId} booking={mine} badge={page?.booked?.badge ?? null} isPoster actorId={me} onChanged={() => { void readAgain(); }} /><Link href={task} className={TEXT_BUTTON}>See the task<span aria-hidden className="ml-1">›</span></Link></div>
  ) : page?.booked ? <InfoCard tone="good" title={page.booked.title} line={page.booked.line} testId="compare.bookedCard"><Badge badge={page.booked.badge} className="mt-1 !flex" /><Link href={webPathForAppLink(page.booked.link) ?? task} className={`-ml-2 ${TEXT_BUTTON}`}>{page.booked.button}<span aria-hidden> ›</span></Link></InfoCard> : null;
  const theList = !page ? null : page.empty ? (
    <div ref={list} onKeyDown={arrows} className="space-y-4" data-testid="compare.empty">
      {bookedCard ?? <EndedReservation gigId={gigId} ended={ended} said={over} />}
      {waits}
      {booked ? null : <InfoCard tone="plain" title={page.empty.title} line={page.empty.line} />}
      {forDiscussion}
      {!dealsOn || booked ? null : page.deal ? <DealStatusCard deal={page.deal} bids={0} waits={waits && BOOKS} askAgain={() => setInstructing(true)} /> : <HandleItCard onPress={() => setInstructing(true)} />}
    </div>
  ) : (
    <div ref={list} onKeyDown={arrows} className="space-y-3.5">
      {!wide && !shown ? reservedCard : null}
      {wide ? <p className="px-1 text-[13px] font-bold uppercase tracking-wide text-app-text-secondary">{page.subject_line}</p> : <h2 className="px-1 text-[21px] font-bold leading-7 text-app-text">{page.title}</h2>}
      {mine ? bookedCard : null}
      {waits}
      {best && page.recommendation ? <BestBid gigId={gigId} bid={best} why={page.recommendation} offline={offline} open={best.id === named} inPlace={wide && !!shown} /> : null}
      {best && rest.length ? <Caption>{rest.every((bid) => bid.scope_state === 'complete' && bid.review.enabled) ? 'Also fits' : 'Others'}</Caption> : null}
      {reservation && wide ? (
        <Link href={bidPath(gigId, reservation.bid_id)} replace={!!shown} aria-current={named === reservation.bid_id ? 'page' : undefined} className={`block space-y-0.5 rounded-xl border-2 border-primary-600 bg-primary-50 p-3 ${FOCUS}`} data-testid="compare.reserved"><ReservedLines reservation={reservation} /></Link>
      ) : null}
      {mine ? null : bookedCard}
      <EndedReservation gigId={gigId} ended={bookedCard ? null : ended} said={bookedCard ? null : over} stands={(id) => bids.some((bid) => bid.id === id && bid.review.enabled)} />
      {rest.length ? <ul className="space-y-3" aria-label={page.title}>{rest.map((bid) => <BidRow key={bid.id} gigId={gigId} bid={bid} open={bid.id === named || (!!talkId && bid.talk?.id === talkId)} wide={wide} inPlace={wide && !!shown} />)}</ul> : null}
      {forDiscussion}
      {page.recommendation && !best ? <InfoCard title={page.recommendation.title} line={page.recommendation.line} testId="compare.pick" /> : null}
      {page.no_pick ? <InfoCard tone="warn" title={page.no_pick} testId="compare.noPick" /> : null}
      {page.review_line ? <Note testId="compare.reviewBy">{page.review_line}</Note> : null}
      <ClockNote zone={(gig.data as unknown as { time_zone?: string } | undefined)?.time_zone} />
      {page.profiles_label ? <button type="button" onClick={() => { const only = page.bids.length === 1 ? profileOf(page.bids[0]) : null; if (only) router.push(only); else setProfiles(true); }} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="compare.profiles">{page.profiles_label}</button> : null}
      {!dealsOn ? null : page.deal ? <DealStatusCard deal={page.deal} bids={page.bids.length} waits={waits && BOOKS} askAgain={() => setInstructing(true)} /> : <HandleItCard onPress={() => setInstructing(true)} />}
    </div>
  );
  const propose = (bid: deals.ComparedBid) => {
    const first = bid.person.name.split(' ')[0];
    if (bid.propose?.form) setOffering({ bidId: bid.id, name: first, start: { form: bid.propose.form, about: { bid_id: bid.id }, title: `Suggest a change to ${first}`, poster: true, table: { label: `${first}’s bid`, value: [bid.total_short.replace(/ total$/, ''), bid.rows.length && /\d/.test(bid.scope_line?.split(' · ')[0] ?? '') && bid.scope_line?.includes(' · ') ? bid.scope_line.split(' · ')[0] : null].filter(Boolean).join(' · ') } } });
  };
  /** The first step on a bid: it opens the discussion it began. */
  const begin = async (bidId: string, name: string, body: { terms: deals.TalkTerms } | { about: string[] }) => {
    const went = await step({
      what: [bidId, body], send: (request_id) => deals.beginTalk(gigId, { request_id, bid_id: bidId, ...body }),
      lookUp: async () => { const talk = (await deals.compareBids(gigId)).bids.find((bid) => bid.id === bidId)?.talk; return talk ? deals.getTalk(gigId, talk.id) : null; },
    });
    const opens = went.words ? went.other : went.talk?.id;
    if (opens) {
      setOffering(null); setQuestion(null);
      if (went.words) toast.info(went.words); else toast.success(`Sent to ${name}.`);
      if (wide && shown) router.replace(talkPath(gigId, opens)); else router.push(talkPath(gigId, opens));
    }
    return went;
  };
  const closeWith = (words: string) => { setOffering(null); setQuestion(null); toast.error(words); void client.invalidateQueries({ queryKey: [...COMPARE_KEY, gigId] }); };
  const detail = talkId ? <TalkPane key={talkId} gigId={gigId} talkId={talkId} scoped />
    : open ? <div className="space-y-5">{open.id === reservation?.bid_id ? reservedCard : null}<BidDetail key={open.id} gigId={gigId} bid={open} kept={open.id === reservation?.bid_id || (wide && open.id === best?.id)} reservable={page?.reservation === null} onAsk={() => setAsking(open.id)} onPropose={() => propose(open)}
      onQuestion={() => setQuestion({ bidId: open.id, name: open.person.name.split(' ')[0], line: `${open.person.name.split(' ')[0]}’s ${open.total_short.replace(/ total$/, '')} bid doesn’t say ${open.propose?.can_ask?.length === 1 ? 'this' : 'these'} yet.`, items: open.propose?.can_ask ?? [] })} /></div>
    : page && named ? <GoneBid gigId={gigId} bidId={named}><InfoCard tone="plain" title={`This ${setPrice ? 'offer' : 'bid'} isn’t here any more.`} line="It ran out, was withdrawn, or you passed on it." status testId="compare.gone"><button type="button" onClick={() => router.replace(bidsPath(gigId))} className={`${TEXT_BUTTON} lg:hidden`}>See the others</button></InfoCard></GoneBid>
      : (wide && reservedCard) || <p className="px-2 py-16 text-center text-[16px] text-app-text-secondary" data-testid="compare.choose">{setPrice ? 'Choose an offer to see everything it includes.' : 'Choose a bid to see everything it includes.'}</p>;
  const sideBySide = !!page && (page.bids.length > 0 || talks.length > 0);
  return (
    <div className={sideBySide ? 'lg:mx-auto lg:grid lg:max-w-6xl lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]' : ''}>
      <div className={shown && !failed ? 'hidden lg:block' : ''}>
        <PageFrame title={name} back={task} testId="compare.screen" action={wide && sideBySide ? <span className="text-[15px] font-semibold text-primary-700" data-testid="compare.count">{page?.count_line}</span> : null}>
          {page ? <AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching} /> : null}
          {problem ?? (page ? theList : <RowsWaiting rows={3} label="Loading the bids" />)}
        </PageFrame>
      </div>
      {(sideBySide || (shown && !failed)) ? (
        <div className={`${shown ? '' : 'hidden lg:block'} lg:sticky lg:top-14 lg:max-h-[calc(100dvh-3.5rem)] lg:min-h-[calc(100dvh-3.5rem)] lg:self-start lg:overflow-y-auto lg:border-l lg:border-app-border`}>
          {wide ? <div className="mx-auto max-w-2xl px-6 py-8" data-testid="compare.pane">{page ? detail : <RowsWaiting rows={3} label="Loading" />}</div>
            : <PageFrame title={name} back={bidsPath(gigId)} onBack={toList} testId="compare.pane">{page ? <><AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching} />{detail}</> : <RowsWaiting rows={3} label="Loading" />}</PageFrame>}
        </div>
      ) : null}
      <AskForChange gigId={gigId} bid={askingBid} onClose={() => setAsking(null)} />
      <OfferSheet gigId={gigId} start={offering?.start ?? null} onClose={() => setOffering(null)} onStale={closeWith} onSend={(terms) => begin(String(offering?.bidId), offering?.name ?? '', { terms })} />
      <AskSheet name={question?.name ?? ''} line={question?.line ?? ''} items={question?.items ?? []} open={!!question} onClose={() => setQuestion(null)} onStale={closeWith} onSend={(about) => begin(String(question?.bidId), question?.name ?? '', { about })} />
      <DecisionSheet onClose={() => setProfiles(false)} opened={profiles && page ? {
        kind: 'other', name: 'profiles', body: (id) => (
          <div className="space-y-3">
            <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{setPrice ? 'Who made an offer' : 'Who sent a bid'}</h2>
            <RowList>{page.bids.map((bid) => <Row key={bid.id} lead={<Face person={bid.person} size={40} />} title={bid.person.name} line={bid.person.rating_line} href={profileOf(bid)} />)}</RowList>
          </div>
        ),
      } : null} />
      {dealsOn && gig.data ? <TaskInstructions gigId={gigId} category={(gig.data as unknown as { category?: string }).category} asked={asked} start={askedFor?.terms as deals.PosterTerms | undefined} said={askedFor?.said} open={instructing} onClose={() => setInstructing(false)} /> : null}
    </div>
  );
}
