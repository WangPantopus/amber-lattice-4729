'use client';

// Compare bids (screens 02B and 18; contract, section 6): the poster's bids in the server's order, which one Pantopus would
// pick and why, and everything one bid includes. From 1,024 px the two stand side by side, below that the bid opens on its
// own page. A choice is only ever about the bid that is open, as it was read.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CircleHelp, X } from 'lucide-react';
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
import { useDealAgent, useGigScope } from '@/lib/takenCareOf';
import AskForChange from './AskForChange';
import { useDealPage } from './guard';
import { HandleItCard, TaskInstructions } from './Instructions';
import { COMPARE_KEY } from './keys';
import { InfoCard, Lines, Note } from './parts';
import { bidPath, bidsPath } from './paths';
import { DealStatusCard } from './PosterCard';
import { useCompare } from './useCompare';
import { NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf, statusOf } from './words';

const profileOf = (bid: deals.ComparedBid) => (bid.person.handle ? `/${encodeURIComponent(bid.person.handle)}` : null);
const BADGES = 'text-[14px] font-semibold leading-5 text-app-success';

function Face({ person, size = 44 }: { person: deals.ComparedBid['person']; size?: number }) {
  const look = 'shrink-0 rounded-full max-[260px]:hidden';
  return person.photo_url
    ? <Image src={person.photo_url} alt="" width={size} height={size} sizes={`${size}px`} className={`${look} object-cover`} style={{ width: size, height: size }} />
    : <span aria-hidden className={`${look} flex items-center justify-center bg-primary-100 text-[15px] font-bold text-primary-700`} style={{ width: size, height: size }}>{person.initials}</span>;
}

/** One bid in the list. On a wide page the short lines, on a phone the whole ones. */
function BidRow({ gigId, bid, open, picked, wide, inPlace }: { gigId: string; bid: deals.ComparedBid; open: boolean; picked: boolean; wide: boolean; /** Another one is open beside the list: this takes its place, and Back still leaves the page. */ inPlace: boolean }) {
  const { person } = bid;
  const on = wide ? open : picked;
  return (
    <li>
      <Link href={bidPath(gigId, bid.id)} replace={inPlace} aria-current={open ? 'page' : undefined} data-bid={bid.id} data-testid="compare.bid"
        className={`block rounded-xl border-2 p-3 transition ${on ? 'border-primary-600 bg-primary-50' : 'border-app-border bg-app-surface hover:bg-app-hover'} ${FOCUS}`}>
        <span className="flex items-start gap-3">
          <Face person={person} />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="min-w-0 text-[16px] font-bold leading-6 text-app-text [overflow-wrap:anywhere]">{person.name}</span>
              {wide ? <span className="text-[15px] font-bold text-primary-700">{bid.total_short}</span> : null}
            </span>
            <span className="block text-[14px] leading-5 text-app-text-secondary">{wide ? person.rating_short : person.rating_line}</span>
            {person.badges.length ? <span className={`block ${BADGES}`}>{person.badges.join(' · ')}</span> : null}
          </span>
        </span>
        <span className="mt-2 block">
          {wide ? null : <span className={`flex items-center justify-between gap-3 text-[15px] font-bold leading-5 ${on ? 'text-primary-700' : 'text-app-text'}`}>{bid.total_line}{on ? <Check aria-hidden className="h-5 w-5 shrink-0" strokeWidth={2.75} /> : null}</span>}
          {(wide ? bid.scope_short : bid.scope_line) ? (
            <span className="mt-0.5 flex items-start gap-1.5 text-[14px] leading-5 text-app-text-secondary">
              {wide && bid.scope_state === 'complete' && bid.review.enabled ? <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-app-success" strokeWidth={2.75} /> : null}<span className="min-w-0 break-words">{wide ? bid.scope_short : bid.scope_line}</span>
            </span>
          ) : null}
          {bid.counter_line ? <span className="mt-0.5 block text-[14px] leading-5 text-app-text-secondary">{bid.counter_line}</span> : null}
          {bid.review.enabled || !bid.review.why ? null : <span className="mt-0.5 block text-[14px] font-semibold leading-5 text-app-warning">{bid.review.why}</span>}
        </span>
      </Link>
    </li>
  );
}

const MARKS: Record<string, { icon: typeof Check; look: string }> = { yes: { icon: Check, look: 'text-app-success' }, no: { icon: X, look: 'text-red-600' }, unknown: { icon: CircleHelp, look: 'text-app-warning' } };

/** Everything one bid includes, its total, and the way on. */
function BidDetail({ gigId, bid, onAsk }: { gigId: string; bid: deals.ComparedBid; onAsk: () => void }) {
  const router = useRouter();
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const [busy, setBusy] = useState(false);
  const profile = profileOf(bid);
  const takeBack = async () => {
    if (busy || !(await askFirst({ title: 'Take your change back?', description: `${bid.person.name}’s bid stands again as they sent it.`, confirmLabel: 'Take it back', cancelLabel: 'Leave it' }))) return;
    setBusy(true);
    try { await gigs.withdrawCounter(gigId, bid.id); toast.success('Taken back.'); } catch (error) { toast.error(reasonOf(error)); } finally {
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
        <p className="text-[15px] leading-6 text-app-text-secondary">{bid.person.rating_line}</p>
        {bid.time_line ? <p className="text-[16px] leading-6 text-app-text">{bid.time_line}</p> : null}
      </div>
      {bid.rows.length ? (
        <ul className="divide-y divide-app-border-subtle border-y border-app-border-subtle">
          {bid.rows.map((row) => {
            const mark = MARKS[row.mark] ?? MARKS.unknown;
            const Icon = mark.icon;
            return <li key={row.key} className="flex min-h-[44px] items-center gap-2.5 py-2 text-[16px] leading-6 text-app-text"><Icon aria-hidden className={`h-5 w-5 shrink-0 ${mark.look}`} strokeWidth={2.5} /><span className="min-w-0 break-words">{row.text}</span></li>;
          })}
        </ul>
      ) : bid.scope_line ? <p className="text-[15px] text-app-text">{bid.scope_line}</p> : null}
      {bid.message ? (
        <div>
          <h3 className="mb-1 text-[14px] font-semibold text-app-text-secondary">In their words</h3>
          <blockquote className="whitespace-pre-line break-words rounded-xl bg-app-surface-sunken p-3.5 text-[15px] leading-6 text-app-text dark:bg-app-surface-raised">{bid.message}</blockquote>
        </div>
      ) : null}
      <Lines rows={[...bid.extras, { ...bid.fee_line, strong: true }]} testId="compare.total" />
      {bid.counter_line ? <p className="px-1 text-[15px] leading-6 text-app-text" data-testid="compare.counterLine">{bid.counter_line}</p> : null}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button type="button" disabled={!bid.review.enabled || offline} aria-describedby={bid.review.why ? 'compare-why' : undefined} data-testid="compare.review"
            onClick={() => router.push(gigBidCheckoutUrl(gigId, bid.id, { amount_cents: bid.amount_cents, updated_at: bid.updated_at }))}
            className={bid.review.enabled ? `min-h-[52px] flex-1 basis-56 text-[17px] ${FILLED_BUTTON}` : 'inline-flex min-h-[52px] flex-1 basis-56 cursor-not-allowed items-center justify-center rounded-xl bg-app-border px-4 py-2 text-[17px] font-semibold text-app-text-secondary'}>{bid.review.label}</button>
          {bid.counter ? <button type="button" onClick={onAsk} className={TEXT_BUTTON} data-testid="compare.ask">{bid.counter.label}</button> : null}
        </div>
        {bid.review.why ? <p id="compare-why" role="status" className="text-[15px] font-semibold leading-6 text-app-warning" data-testid="compare.why">{bid.review.why}</p> : null}
        {bid.take_back ? <button type="button" onClick={() => { void takeBack(); }} disabled={busy || offline} className={QUIET_BUTTON} data-testid="compare.takeBack">{busy ? 'Saving…' : bid.take_back.label}</button> : null}
        {offline ? <Note>{OFFLINE_NOT_SENT}</Note> : null}
      </div>
    </article>
  );
}

export default function CompareBids({ gigId }: { gigId: string }) {
  const router = useRouter();
  const client = useQueryClient();
  const pathname = usePathname();
  const wide = useBeside();
  const named = decodeURIComponent(pathname.slice(bidsPath(gigId).length + 1).replace(/\/$/, '')) || null;
  const task = `/app/gigs/${encodeURIComponent(gigId)}`;
  const allowed = useDealPage(useGigScope(), pathname, task);
  const dealsOn = useDealAgent(allowed).on;
  const read = useCompare(gigId, allowed);
  const offline = !useOnlineStatus().isOnline;
  const page = read.data;
  const [asking, setAsking] = useState<string | null>(null);
  const [profiles, setProfiles] = useState(false);
  const [instructing, setInstructing] = useState(false);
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
  const list = useRef<HTMLUListElement>(null);
  const before = useRef<string | null>(null);
  const ready = !!page;
  useEffect(() => {
    if (!ready) return;
    const was = before.current;
    before.current = named;
    if (named && named !== was) { if (!wide) window.scrollTo(0, 0); document.getElementById('compare-bid')?.focus({ preventScroll: true }); }
    if (!named && was) list.current?.querySelector<HTMLElement>(`[data-bid="${CSS.escape(was)}"]`)?.focus();
  }, [named, ready, wide]);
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

  const paying = page?.bids.find((bid) => bid.status === 'pending_payment') ?? null;
  /** While one is being paid for, another can't be taken: said on it, instead of a refusal at the payment step. */
  const asItStands = (bid: deals.ComparedBid): deals.ComparedBid => (paying && paying.id !== bid.id && bid.review.enabled
    ? { ...bid, review: { ...bid.review, enabled: false, why: `Finish or cancel ${paying.person.name}’s booking first.` }, counter: null } : bid);
  const bids = (page?.bids ?? []).map(asItStands);
  const open = named ? bids.find((bid) => bid.id === named) ?? null : null;
  const pick = bids.find((bid) => bid.id === page?.recommendation?.bid_id) ?? null;
  const theList = !page ? null : page.empty ? (
    <div className="space-y-4" data-testid="compare.empty">
      <InfoCard tone="plain" title={page.empty.title} line={page.empty.line} />
      {!dealsOn ? null : page.deal ? <DealStatusCard deal={page.deal} bids={0} askAgain={() => setInstructing(true)} /> : <HandleItCard onPress={() => setInstructing(true)} />}
    </div>
  ) : (
    <div className="space-y-3.5">
      {wide ? <p className="px-1 text-[13px] font-bold uppercase tracking-wide text-app-text-secondary">{page.subject_line}</p> : <h2 className="px-1 text-[21px] font-bold leading-7 text-app-text">{page.title}</h2>}
      <ul ref={list} onKeyDown={arrows} className="space-y-3" aria-label={page.title}>{bids.map((bid) => <BidRow key={bid.id} gigId={gigId} bid={bid} open={bid.id === named} picked={bid.id === pick?.id} wide={wide} inPlace={wide && !!named} />)}</ul>
      {page.recommendation ? <InfoCard title={page.recommendation.title} line={page.recommendation.line} testId="compare.pick" /> : null}
      {page.no_pick ? <InfoCard tone="warn" title={page.no_pick} testId="compare.noPick" /> : null}
      {page.review_line ? <Note testId="compare.reviewBy">{page.review_line}</Note> : null}
      {!wide && pick ? (
        <button type="button" disabled={!pick.review.enabled || offline} onClick={() => router.push(gigBidCheckoutUrl(gigId, pick.id, { amount_cents: pick.amount_cents, updated_at: pick.updated_at }))} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="compare.reviewPick">{pick.review.label}</button>
      ) : null}
      {page.profiles_label ? <button type="button" onClick={() => { const only = page.bids.length === 1 ? profileOf(page.bids[0]) : null; if (only) router.push(only); else setProfiles(true); }} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="compare.profiles">{page.profiles_label}</button> : null}
      {!dealsOn ? null : page.deal ? <DealStatusCard deal={page.deal} bids={page.bids.length} askAgain={() => setInstructing(true)} /> : <HandleItCard onPress={() => setInstructing(true)} />}
    </div>
  );
  const detail = open ? <BidDetail key={open.id} gigId={gigId} bid={open} onAsk={() => setAsking(open.id)} />
    : page && named ? <InfoCard tone="plain" title={`This ${setPrice ? 'offer' : 'bid'} isn’t here any more.`} line="It ran out, was taken back, or you passed on it." status testId="compare.gone"><button type="button" onClick={() => router.replace(bidsPath(gigId))} className={`${TEXT_BUTTON} lg:hidden`}>See the others</button></InfoCard>
      : <p className="px-2 py-16 text-center text-[16px] text-app-text-secondary" data-testid="compare.choose">{setPrice ? 'Choose an offer to see everything it includes.' : 'Choose a bid to see everything it includes.'}</p>;
  const sideBySide = !!page && page.bids.length > 0;
  return (
    <div className={sideBySide ? 'lg:mx-auto lg:grid lg:max-w-6xl lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]' : ''}>
      <div className={named && !failed ? 'hidden lg:block' : ''}>
        <PageFrame title={name} back={task} testId="compare.screen" action={wide && sideBySide ? <span className="text-[15px] font-semibold text-primary-700" data-testid="compare.count">{page?.count_line}</span> : null}>
          {page ? <AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching} /> : null}
          {problem ?? (page ? theList : <RowsWaiting rows={3} label="Loading the bids" />)}
        </PageFrame>
      </div>
      {(sideBySide || (named && !failed)) ? (
        <div className={`${named ? '' : 'hidden lg:block'} lg:sticky lg:top-14 lg:max-h-[calc(100dvh-3.5rem)] lg:min-h-[calc(100dvh-3.5rem)] lg:self-start lg:overflow-y-auto lg:border-l lg:border-app-border`}>
          {wide ? <div className="mx-auto max-w-2xl px-6 py-8" data-testid="compare.pane">{page ? detail : <RowsWaiting rows={3} label="Loading" />}</div>
            : <PageFrame title={name} back={bidsPath(gigId)} onBack={toList} testId="compare.pane">{page ? <><AgeLine readAt={read.dataUpdatedAt} updating={read.isFetching} />{detail}</> : <RowsWaiting rows={3} label="Loading" />}</PageFrame>}
        </div>
      ) : null}
      <AskForChange gigId={gigId} bid={askingBid} onClose={() => setAsking(null)} />
      <DecisionSheet onClose={() => setProfiles(false)} opened={profiles && page ? {
        kind: 'other', name: 'profiles', body: (id) => (
          <div className="space-y-3">
            <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{setPrice ? 'Who made an offer' : 'Who sent a bid'}</h2>
            <RowList>{page.bids.map((bid) => <Row key={bid.id} lead={<Face person={bid.person} size={40} />} title={bid.person.name} line={bid.person.rating_line} href={profileOf(bid)} />)}</RowList>
          </div>
        ),
      } : null} />
      {dealsOn && gig.data ? <TaskInstructions gigId={gigId} category={(gig.data as unknown as { category?: string }).category} asked={asked} open={instructing} onClose={() => setInstructing(false)} /> : null}
    </div>
  );
}
