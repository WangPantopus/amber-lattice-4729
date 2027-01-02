'use client';

import { useCalendarCheck } from './CalendarCheck';
import { useCrewAccess } from './useCrewAccess';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { businessTabHref } from '@/components/business/workspaceTabs';
import { apiError } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { OfferTerms } from '../Offers';
import { useShown } from '../newest';
import { Busy, Card, Choice, Field, Problem, Rows, StateCard, TextArea, When, aboveFoot, besidePlus, besideRound, crewButton, dollars, footBar, quietButton, secondaryButton } from '../parts';
import { FEW_YET } from './CrewDaysTab';
import { RouteTeam, useRouteTeam } from './RouteTeam';
import DayStrip from './DayStrip';
import YesAhead from './YesAhead';

const TONE: Record<crewDays.CrewDayMyOffer['status'], crewDays.Tone> = { pending: 'info', chosen: 'good', opened: 'good', expired: 'neutral', declined: 'neutral', withdrawn: 'neutral', closed: 'neutral' };

type Reading = crewDays.CrewDayOfferCheck & { holds?: crewDays.CrewDayList['hold_texts'] };

// Undefined: not in the list, as for an older offer. Null: the list says something else about it.
// A pooled street may collect several requests under a different street representative.
function listedRequest(list: crewDays.CrewDayList, offerId: string) {
  if (list.can_edit !== true || !Array.isArray(list.requests)) return null;
  let requestId: string | undefined;
  for (const street of list.requests) {
    if (street.my_offers != null && !Array.isArray(street.my_offers)) return null;
    for (const offer of [street.my_offer, ...(street.my_offers ?? [])]) {
      if (!offer || offer.id !== offerId) continue;
      if (typeof offer.request_id !== 'string' || !offer.request_id.trim() ||
          (requestId && requestId !== offer.request_id)) return null;
      requestId = offer.request_id;
    }
  }
  return requestId;
}

// The version identifies the members. It does not replace checking what the person actually saw.
// A yes from before changes nothing of what is offered: a colleague who gives one or takes it back leaves this answer as it is.
const termsOf = (page: Reading) => JSON.stringify([page.business_user_id, { ...page.offer, yes_ahead: undefined }, page.jobs, page.clash, page.can_confirm, page.text, page.holds]);
const ready = (group: crewDays.CrewDayGroup) => Number.isSafeInteger(group.stops) && group.stops > 0 && (group.can?.accept === true || group.can?.guarantee === true);
function canAnswer({ offer, can_confirm: can, clash }: Reading) {
  if (can !== true || clash) return false;
  if (offer.group) return !offer.group.waits_for_pantopus && ready(offer.group);
  return offer.status === 'pending' ? offer.pooled === true && offer.can_open === true
    : offer.status === 'chosen' && !offer.waits_for_pantopus && offer.can.confirm === true;
}

/** What the crew weighs, in a few words. */
const inShort = (group: crewDays.CrewDayGroup) => `${group.stops} ${group.stops === 1 ? 'home' : 'homes'}${group.net_cents === undefined || group.net_cents === null ? '' : `, ${dollars(group.net_cents)} left for you`}`;

/** The homes that are ready, as the crew may know them: work and money, never whose. */
function Group({ group, clash, held }: { group: crewDays.CrewDayGroup; clash: boolean; /** When the homes' cards are held. */ held?: string | null }) {
  return (
    <>
      <StateCard tone={group.waits_for_pantopus ? 'info' : group.state === 'short' || clash ? 'warn' : 'good'} title={group.title} body={group.text} deadline={group.short?.until_text ?? group.answer_by_text ?? null} />
      {group.changed_text && <p className="rounded-xl bg-app-warning-bg p-3 text-sm leading-5 text-app-text">{group.changed_text}</p>}
      {clash && <StateCard tone="warn" title="You already have work then" body="You can't say yes to these homes over it. Free that time, or let them know." />}
      {group.work && group.work.length > 0 && <Card title="The work"><Rows rows={group.work.map((one) => ({ label: one.label, value: `${one.homes} ${one.homes === 1 ? 'home' : 'homes'}` }))} />{group.minutes_text && <p className="mt-3 text-sm leading-5 text-app-text-secondary">{group.minutes_text}</p>}</Card>}
      {(group.total_cents !== undefined || held) && <Card title="About the money">{group.total_cents !== undefined && <><Rows rows={[{ label: 'Homes pay', value: dollars(group.total_cents) }, ...(group.net_cents === undefined ? [] : [{ label: 'Left for you', value: dollars(group.net_cents), strong: true }])]} /><p className="mt-3 text-sm leading-5 text-app-text-secondary">{group.net_cents === undefined && group.net_text ? `${group.net_text}. ` : 'After fees. '}Nothing is paid before the work.</p></>}{held && <p className="mt-3 text-sm leading-5 text-app-text-secondary">{held}</p>}</Card>}
    </>
  );
}

/** One offer for its crew: where it stands, and, once a home picked it, the calendar to check before a yes opens the day. */
export default function OfferPage({ businessId, offerId }: { businessId: string; offerId: string }) {
  return <OfferAnswer key={businessId + ':' + offerId} businessId={businessId} offerId={offerId} />;
}

function OfferAnswer({ businessId, offerId }: { businessId: string; offerId: string }) {
  const router = useRouter();
  const [now, setNow, begin] = useShown<Reading | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState('');
  const pending = useRef(false);
  const [sheet, setSheet] = useState<'no' | 'back' | null>(null);
  const [note, setNote] = useState('');
  const [heard, setHeard] = useState('');
  const [seen, setSeen] = useState<{ terms: string; summary: string } | null>(null);
  const [review, setReview] = useState(false);
  const groupTop = useRef<HTMLDivElement>(null);
  // Right after "Read it again" the yes stands where that was: a second tap must not reach it.
  const [resting, setResting] = useState(false);
  const denied = useCallback(() => {
    setNow(null);
    setSheet(null);
    setSeen(null);
    setNote('');
    setProblem('You no longer have access to this offer.');
  }, [setNow]);
  const { ask, current, revoke } = useCrewAccess(denied);
  const team = useRouteTeam(businessId, { team_id: now?.offer.team_id ?? undefined }, true);
  const terms = now ? termsOf(now) : '';
  const [lastTerms, setLastTerms] = useState(terms);
  const [found, setFound] = useState(false);
  if (terms !== lastTerms) {
    setLastTerms(terms);
    setFound(false);
    setSheet(null);
    setNote('');
  }
  const subject = JSON.stringify([offerId, businessId, terms, team.version, found]);
  const calendar = useCalendarCheck(subject);
  const visible = useRef<string | null>(null);
  useLayoutEffect(() => {
    visible.current = subject;
    return () => { visible.current = null; };
  }, [subject]);

  const read = useCallback(async (): Promise<Reading> => {
    const list = await ask(() => crewDays.crewList(businessId));
    const requestId = listedRequest(list, offerId);
    if (requestId === null) {
      revoke();
      throw new Error('Check this offer in the business that sent it.');
    }
    const page = await ask(() => crewDays.checkOffer(offerId));
    // A server that names no business still answers for an older offer that has left the list: that one is shown.
    if ((Object.hasOwn(page, 'business_user_id') && page.business_user_id !== businessId) || page.offer?.id !== offerId ||
        (requestId && page.offer.request_id !== requestId)) {
      revoke();
      throw new Error('Check your access to this offer.');
    }
    return { ...page, holds: list.hold_texts };
  }, [ask, revoke, offerId, businessId]);
  const unread = useRef(false);
  const load = useCallback(() => {
    if (!current()) return;
    const turn = begin();
    read().then((page) => {
      if (!current() || !turn.show(page)) return;
      const { group } = page.offer;
      setSeen((was) => group ? was ?? { terms: termsOf(page), summary: inShort(group) } : null);
      if (unread.current) { unread.current = false; setProblem(''); }
    }).catch((error) => {
      if (!current() || !turn.wanted()) return;
      unread.current = true;
      setProblem(apiError(error).message);
    });
  }, [begin, current, read]);
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30_000);
    return () => clearInterval(timer);
  }, [load]);
  const changedError = () => Object.assign(new Error('This offer changed. Check the current terms before answering.'), { code: 'GROUP_CHANGED' });
  const fresh = async () => {
    if (!current() || visible.current !== subject) throw changedError();
    const page = await read();
    if (visible.current !== subject || termsOf(page) !== terms) throw changedError();
    return page;
  };
  const act = async (key: string, step: () => Promise<void>) => {
    if (pending.current || !current() || visible.current !== subject) return;
    pending.current = true;
    setBusy(key);
    setProblem('');
    setHeard('');
    try { await step(); } catch (error) {
      if (!current()) return;
      team.refused(error);
      const { code, message } = apiError(error);
      // The refusal may contain another group. Only a reading of its own replaces the one on the page.
      setSheet(null);
      if (code === 'NEEDS_DUTY') setHeard(message);
      else {
        setProblem(message);
        if (code === 'GROUP_CHANGED') setReview(true);
      }
      load();
    } finally {
      pending.current = false;
      if (current()) setBusy('');
    }
  };
  const back = <Link href={businessTabHref(businessId, 'crew-days')} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Crew Days</Link>;
  if (!now) return <div className="mx-auto max-w-3xl px-4 py-4">{back}{problem ? <div className="py-4"><Problem>{problem}</Problem></div> : <p role="status" className="py-6 text-sm text-app-text-secondary">Opening your offer…</p>}</div>;
  const { offer } = now;
  const decline = async () => {
    const { offer: latest } = await fresh();
    if ((latest.group ? latest.group.can?.decline : latest.can.decline) !== true) throw changedError();
    await ask(() => crewDays.declineOffer(offerId, note.trim()));
    setSheet(null);
    load();
  };
  const withdraw = async () => {
    if ((await fresh()).offer.can.withdraw !== true) throw changedError();
    await ask(() => crewDays.withdrawOffer(offerId));
    setSheet(null);
    load();
  };
  const openDay = (dayId: string) => { toast.success('The day is open.'); router.replace(`/app/businesses/${businessId}/crew-days/d/${dayId}`); };
  // What is refused is said beside its button. A 404 here can mean that this part was switched off: reading the offer again tells whether it is the access.
  const ahead = (key: string, call: () => Promise<{ offer: crewDays.CrewDayMyOffer }>, refused: (error: unknown) => void) => void act(key, async () => {
    try {
      const { offer: latest } = await ask(call, () => true);
      if (!current()) return;
      if (latest.status === 'opened' && latest.crew_day_id) { openDay(latest.crew_day_id); return; }
      setNow((was) => was && { ...was, offer: { ...was.offer, yes_ahead: latest.yes_ahead } });
    } catch (error) {
      if (!current()) return;
      const opened = (error as { data?: { crew_day_id?: string } })?.data?.crew_day_id;
      if (apiError(error).code === 'DAY_OPEN' && opened) { openDay(opened); return; }
      refused(error);
    }
    load();
  });
  // In a pool nobody chooses: homes say yes for themselves, and the crew opens its day when it likes.
  const pool = offer.status === 'pending' && offer.pooled ? offer : null;
  // Homes reserved before this yes, and enough of them are ready: the crew says yes to exactly this group.
  const group = offer.group ?? null;
  // Its homes are ready, and the day still can't open: the server says why. A job at that time has its own words above.
  const waits = Boolean(group ? group.waits_for_pantopus : offer.waits_for_pantopus);
  const stuck = Boolean(group) && !waits && !now.can_confirm && !now.clash;
  // Coming for fewer than the trip needed is coming anyway.
  const held = group && canAnswer(now) ? now.holds?.[offer.commitment === 'conditional' && group.can.accept ? 'conditional' : 'guaranteed'] : null;
  const changed = !!group && (review || !seen || seen.terms !== terms);
  const answerable = canAnswer(now) && !changed && !team.why;
  const confirm = () => calendar.check(async (checked) => {
    if (!answerable || !current() || visible.current !== subject) throw changedError();
    // A calendar acknowledgement is another attempt, including the roster and the exact terms.
    await ask(team.verify);
    const page = await fresh();
    if (!canAnswer(page)) throw changedError();
    const latest = page.offer.group;
    const result = await ask(() => latest
      ? crewDays.confirmOffer(offerId, found, { ...checked, ...team.assignment, stops: latest.stops,
        ...(latest.total_cents === undefined ? {} : { total_cents: latest.total_cents }), ...(latest.version ? { version: latest.version } : {}), ...(latest.can.accept ? {} : { guarantee: true as const }) })
      : crewDays.confirmOfferWithTeam(offerId, found, team.assignment.team_id, checked));
    if (!result.crew_day?.id || result.crew_day.status !== 'open' || result.crew_day.business_user_id !== businessId) throw changedError();
    return result;
  });
  // Chosen without a group: while Pantopus still looks for somebody the crew can look at its calendar, or say no.
  const deciding = !group && (offer.can.confirm || waits);
  const opens = !!pool && canAnswer(now);
  // Who goes is said with every yes that opens a day, a group's too: its offer may name no team, or one that is gone.
  const picksTeam = group ? !waits && !now.clash : Boolean(deciding || pool);
  // Homes can reserve before this yes, and are on the day the moment it opens. How many is only said from two on, so the words hold for one, too.
  const reservable = offer.reserved_text !== undefined;
  return (
    <div className={`mx-auto max-w-5xl px-4 pt-4 ${deciding || opens || group ? `lg:pb-8 ${aboveFoot}` : 'pb-4'} ${besideRound}`}>
      {back}
      <h1 className="mb-1 mt-1 text-2xl font-bold tracking-tight text-app-text">{deciding ? 'Check your calendar' : 'Your offer'}</h1>
      <div className="mb-5"><When>{offer.date_text}, {offer.window_text}</When></div>
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-10">
        <div className="space-y-5">
          {group && <div ref={groupTop} tabIndex={-1} className="scroll-mt-20 space-y-5 outline-none"><Group group={group} clash={now.clash} held={held} />{stuck && <StateCard tone="warn" title="This day can't open now" body={now.text} />}</div>}
          {!group && <StateCard tone={pool?.enough && !now.clash ? 'good' : waits ? 'info' : TONE[offer.status] ?? 'info'} title={pool ? pool.works_text ?? 'Your offer is out' : offer.title} body={pool ? [pool.works_text ? null : FEW_YET, now.clash ? null : pool.open_text].filter(Boolean).join(' ') : offer.text} deadline={pool ? offer.expires_text : null} />}
          {!group && offer.reserved_text && <p className="px-1 text-sm font-semibold leading-5 text-app-text">{offer.reserved_text}</p>}
          {pool && now.clash && <StateCard tone="warn" title="You already have work then" body="You can't open this day over it. Offer another day, or take this one back." />}
          {(deciding || offer.status === 'pending') && <DayStrip date={offer.service_date} from={offer.window_start} to={offer.window_end} jobs={now.jobs} label="This trip" />}
          {deciding && (!waits || now.clash) && <StateCard tone={now.clash ? 'warn' : 'info'} title={now.clash ? 'You already have work then' : now.can_confirm ? 'Is your team really free?' : 'This day can\'t open'} body={now.text} />}
          {picksTeam && <RouteTeam route={team} change={() => setProblem('')} pressed />}
          {picksTeam && team.team && team.team.id !== offer.team_id && <p className="text-sm text-app-text-secondary">{group ? '' : 'The calendar above shows the original offer. '}We’ll check this team when you confirm.</p>}
          {!group && pool && !now.can_confirm && !now.clash && <p className="text-sm text-app-text-secondary">{now.text}</p>}
          {heard && (opens || ((deciding || group) && !waits)) && <div role="status"><StateCard tone="info" title="Pantopus looks for somebody on duty" body={heard} /></div>}
          {!deciding && !opens && !group && <Problem>{problem}</Problem>}
          {offer.status === 'opened' && offer.crew_day_id && <Link href={`/app/businesses/${businessId}/crew-days/d/${offer.crew_day_id}`} className={crewButton}>Open the day</Link>}
        </div>
        <div className="contents lg:sticky lg:top-20 lg:block lg:space-y-5">
          <Card title="What you offered"><OfferTerms offer={offer} />{offer.note && <p className="mt-3 text-sm leading-5 text-app-text-strong">“{offer.note}”</p>}</Card>
          {offer.yes_ahead && <YesAhead businessId={businessId} ahead={offer.yes_ahead} busy={busy} onSay={(most, refused) => { const { version } = offer.yes_ahead!; ahead('ahead', () => crewDays.sayYesAhead(offerId, version, most), refused); }} onBack={(refused) => ahead('ahead-back', () => crewDays.takeBackYesAhead(offerId), refused)} />}
          {offer.can.withdraw && <button type="button" className={`${quietButton} w-full`} disabled={Boolean(busy)} onClick={() => { setProblem(''); setSheet('back'); }}>Take this offer back</button>}
          {answerable && <Choice crew type="checkbox" checked={found} onChange={() => setFound(!found)} title="Let people nearby on Pantopus find it too" detail="Without this, only the homes that asked and people with the link see the day." />}
          {group && (
            <div className={`${footBar} ${besidePlus} space-y-2.5`}>
              {changed ? <p role="alert" className="text-sm font-semibold leading-5 text-app-text">The group changed while you looked. {seen && seen.summary !== inShort(group) ? `Before: ${seen.summary}. Now: ${inShort(group)}.` : 'Read how it stands now before you answer.'}</p> : answerable && <p className="text-sm leading-5 text-app-text-strong"><span className="font-semibold text-app-text">{inShort(group)}.</span>{!group.can.accept && ' Saying yes means you come, even if another home leaves.'}</p>}
              <Problem>{problem}</Problem>
              {changed && <button type="button" className={crewButton} disabled={Boolean(busy)} onClick={() => { setProblem(''); setReview(false); setSeen({ terms, summary: inShort(group) }); setResting(true); setTimeout(() => setResting(false), 900); groupTop.current?.scrollIntoView({ block: 'start' }); groupTop.current?.focus({ preventScroll: true }); }}>Read it again</button>}
              {answerable && <button type="button" className={crewButton} disabled={Boolean(busy) || resting} onClick={() => void act('yes', async () => { const { crew_day: day } = await confirm(); toast.success('The day is open.'); router.replace(`/app/businesses/${businessId}/crew-days/d/${day.id}`); })}><Busy on={busy === 'yes'}>{group.can.accept ? 'Yes, I come' : `Come for ${group.stops} ${group.stops === 1 ? 'home' : 'homes'}`}</Busy></button>}
              {!changed && group.can?.decline === true && <button type="button" className={secondaryButton} disabled={Boolean(busy) || resting} onClick={() => { setProblem(''); setSheet('no'); }}>{group.state === 'short' ? 'Let it go' : "I can't come"}</button>}
            </div>
          )}
          {opens && !group && (
            <div className={`${footBar} ${besidePlus} space-y-2.5`}>
              <p className="text-sm leading-5 text-app-text-strong">{reservable ? 'Check your phone jobs too: we can\'t see those. Homes that reserved this day are on it at once.' : 'Check your phone jobs too. Opening it books nobody: homes that said yes hear it now, and each one confirms the work and the total for itself.'}</p>
              <Problem>{problem}</Problem>
              <button type="button" className={pool?.enough ? crewButton : secondaryButton} disabled={Boolean(busy) || !answerable} onClick={() => void act('yes', async () => { const { crew_day: day } = await confirm(); toast.success(reservable ? 'The day is open.' : 'The day is open. Nobody is booked yet.'); router.replace(`/app/businesses/${businessId}/crew-days/d/${day.id}`); })}><Busy on={busy === 'yes'}>Open this day</Busy></button>
            </div>
          )}
          {deciding && (
            <div className={`${footBar} ${besidePlus} space-y-2.5`}>
              <Problem>{problem}</Problem>
              {canAnswer(now) && <button type="button" className={crewButton} disabled={Boolean(busy) || !answerable} onClick={() => void act('yes', async () => { const { crew_day: day } = await confirm(); toast.success('The day is open. Nobody is booked yet.'); router.replace(`/app/businesses/${businessId}/crew-days/d/${day.id}`); })}><Busy on={busy === 'yes'}>We&apos;re free. Open the day</Busy></button>}
              {offer.can.decline && <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => { setProblem(''); setSheet('no'); }}>We can&apos;t do it</button>}
            </div>
          )}
        </div>
      </div>
      <BottomSheet open={sheet === 'no'} onClose={() => setSheet(null)} title="Tell them you can't do it">
        <div className="space-y-4 pb-4"><p className="text-sm leading-5 text-app-text-secondary">Nobody was booked. The homes can look at other offers right away.</p>
          <Field label="A short note (optional)" hint="The homes read this.">{(p) => <TextArea {...p} maxLength={300} value={note} placeholder="A phone job took that morning." onChange={(e) => setNote(e.target.value)} />}</Field>
          <button type="button" className={crewButton} disabled={Boolean(busy)} onClick={() => void act('no', decline)}><Busy on={busy === 'no'}>Tell them</Busy></button></div>
      </BottomSheet>
      <BottomSheet open={sheet === 'back'} onClose={() => setSheet(null)} title="Take this offer back?">
        <div className="space-y-4 pb-4"><p className="text-sm leading-5 text-app-text-secondary">The homes stop seeing it. You can send another one while the street is still looking.</p>
          <button type="button" className={crewButton} disabled={Boolean(busy)} onClick={() => void act('back', withdraw)}><Busy on={busy === 'back'}>Take it back</Busy></button>
          <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => setSheet(null)}>Keep it</button></div>
      </BottomSheet>
      {calendar.prompt}
    </div>
  );
}
