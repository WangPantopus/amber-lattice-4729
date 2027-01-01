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
import { isPerson } from '../lostTap';
import { Busy, Card, Choice, Field, Problem, Rows, StateCard, TextArea, When, aboveFoot, besidePlus, besideRound, crewButton, dollars, privateTrip, footBar, quietButton, secondaryButton } from '../parts';
import { FEW_YET } from './CrewDaysTab';
import { RouteTeam, useRouteTeam } from './RouteTeam';
import DayStrip from './DayStrip';

const TONE: Record<crewDays.CrewDayMyOffer['status'], crewDays.Tone> = { pending: 'info', chosen: 'good', opened: 'good', expired: 'neutral', declined: 'neutral', withdrawn: 'neutral', closed: 'neutral' };

type Reading = crewDays.CrewDayOfferCheck & { holds?: crewDays.CrewDayList['hold_texts'] };

// An older calendar needs a match on the business list. Missing and conflicting entries differ.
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
const termsOf = (page: Reading) => JSON.stringify([page.business_user_id, page.offer, page.jobs, page.clash, page.can_confirm, page.text, page.holds]);
const positive = (n?: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
function canAnswer(page: Reading) {
  const { offer } = page;
  const { group } = offer;
  if (page.can_confirm !== true || (page.clash !== null && page.clash !== false)) return false;
  if (!group) return offer.status === 'pending'
    ? !privateTrip(offer) && offer.pooled === true && offer.can_open === true
    : offer.status === 'chosen' && !offer.waits_for_pantopus && offer.can.confirm === true;
  return offer.status === 'chosen' && !group.waits_for_pantopus && positive(group.stops) &&
    positive(group.total_cents) && typeof group.version === 'string' && !!group.version.trim() &&
    (group.can?.accept === true || (!privateTrip(offer) && group.can?.accept === false && group.can.guarantee === true));
}

/** What the crew weighs, in a few words. */
const countText = (n: number) => positive(n) ? `${n} ${n === 1 ? 'home' : 'homes'}` : 'No current count';
const inShort = (group: crewDays.CrewDayGroup) => countText(group.stops);

/** The homes that are ready, as the crew may know them: work and money, never whose. */
function Group({ group, clash, held, protectedTrip }: { protectedTrip: boolean; group: crewDays.CrewDayGroup; clash: boolean; /** When the homes' cards are held. */ held?: string | null }) {
  if (!positive(group.stops)) return <StateCard tone="warn" title="Check the group again" body="The current number of homes is unavailable." />;
  return (
    <>
      <StateCard tone={group.waits_for_pantopus ? 'info' : group.state === 'short' || clash || !group.can?.accept ? 'warn' : 'good'} title={group.title} body={group.text} deadline={group.short?.until_text ?? group.answer_by_text ?? null} />
      {group.changed_text && <p className="rounded-xl bg-app-warning-bg p-3 text-sm leading-5 text-app-text">{group.changed_text}</p>}
      {clash && <StateCard tone="warn" title="You already have work then" body="You can't say yes to these homes over it. Free that time, or let them know." />}
      {group.work && group.work.length > 0 && <Card title="The work"><Rows rows={group.work.map((one) => ({ label: one.label, value: countText(one.homes) }))} />{group.minutes_text && <p className="mt-3 text-sm leading-5 text-app-text-secondary">{group.minutes_text}</p>}</Card>}
      {(group.total_cents !== undefined || held) && <Card title="About the money">
        {positive(group.total_cents) && <Rows rows={[{ label: 'Total for the homes', value: dollars(group.total_cents) }]} />}
        <p className="mt-3 text-sm leading-5 text-app-text-secondary">
          {protectedTrip ? 'The amount left for you is unavailable. The day still needs its scheduled check.' : group.net_text || 'The amount left for you is unavailable.'}
        </p>
        {held && <p className="mt-3 text-sm leading-5 text-app-text-secondary">{held}</p>}
      </Card>}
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
    // Archived offers and streets outside the list can be read only with an explicit business.
    // A different or malformed business never falls back to an older list entry.
    const named = Object.hasOwn(page, 'business_user_id');
    if ((named ? page.business_user_id !== businessId : !requestId) || page.offer?.id !== offerId ||
        typeof page.offer.request_id !== 'string' || !page.offer.request_id.trim() ||
        (requestId && page.offer.request_id !== requestId) || !page.offer.can) {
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
      setNow(null);
      setSheet(null);
      setSeen(null);
      setProblem(apiError(error).message);
    });
  }, [begin, current, read, setNow]);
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
      // The refusal may contain another group. It never replaces an authorized fresh read.
      setNow(null);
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
  const protectedTrip = privateTrip(offer);
  if (offer.id !== offerId || (protectedTrip && !isPerson(null, team.actor))) {
    return <div className="px-4 py-4">{back}<Problem>Reload this offer to check your access.</Problem></div>;
  }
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
  const groupTeam = team.teams.find((one) => one.id === offer.team_id);
  const assignmentChanged = !!group && (team.assignment.team_id ?? null) !== (offer.team_id ?? null);
  const ready = canAnswer(now) && !changed && !team.why && !assignmentChanged;
  const confirm = () => calendar.check(async (checked) => {
    if (!ready || !current() || visible.current !== subject) throw changedError();
    // A calendar acknowledgement is another attempt, including the roster and the exact terms.
    await ask(team.verify);
    const page = await fresh();
    if (!canAnswer(page)) throw changedError();
    const latest = page.offer.group;
    const result = await ask(() => latest
      ? crewDays.confirmOffer(offerId, found, { ...checked, stops: latest.stops, total_cents: latest.total_cents,
        version: latest.version, ...(latest.can.accept ? {} : { guarantee: true as const }) })
      : crewDays.confirmOfferWithTeam(offerId, found, team.assignment.team_id, checked));
    if (!result.crew_day?.id || result.crew_day.status !== 'open' || result.crew_day.business_user_id !== businessId) throw changedError();
    return result;
  });
  // Chosen without a group: while Pantopus still looks for somebody the crew can look at its calendar, or say no.
  const deciding = !group && (offer.can.confirm || waits);
  const opens = !!pool && canAnswer(now);
  // Homes can reserve before this yes, and are on the day the moment it opens. How many is only said from two on, so the words hold for one, too.
  const reservable = offer.reserved_text !== undefined;
  return (
    <div className={`mx-auto max-w-5xl px-4 pt-4 ${deciding || opens || group ? `lg:pb-8 ${aboveFoot}` : 'pb-4'} ${besideRound}`}>
      {back}
      <h1 className="mb-1 mt-1 text-2xl font-bold tracking-tight text-app-text">{deciding ? 'Check your calendar' : 'Your offer'}</h1>
      <div className="mb-5"><When>{offer.date_text}, {offer.window_text}</When></div>
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-10">
        <div className="space-y-5">
          {group && <div ref={groupTop} tabIndex={-1} className="scroll-mt-20 space-y-5 outline-none"><Group protectedTrip={protectedTrip} group={group} clash={now.clash} held={held} />{stuck && <StateCard tone="warn" title="This day can't open now" body={now.text} />}</div>}
          {!group && <StateCard tone={pool?.enough && !now.clash ? 'good' : waits ? 'info' : TONE[offer.status] ?? 'info'} title={pool ? pool.works_text ?? 'Your offer is out' : offer.title} body={pool ? [pool.works_text ? null : FEW_YET, now.clash ? null : pool.open_text].filter(Boolean).join(' ') : offer.text} deadline={pool ? offer.expires_text : null} />}
          {!group && offer.reserved_text && <p className="px-1 text-sm font-semibold leading-5 text-app-text">{offer.reserved_text}</p>}
          {pool && now.clash && <StateCard tone="warn" title="You already have work then" body="You can't open this day over it. Offer another day, or take this one back." />}
          {(deciding || offer.status === 'pending') && <DayStrip date={offer.service_date} from={offer.window_start} to={offer.window_end} jobs={now.jobs} label="This trip" />}
          {deciding && (!waits || now.clash) && <StateCard tone={now.clash ? 'warn' : 'info'} title={now.clash ? 'You already have work then' : now.can_confirm ? 'Is your team really free?' : 'This day can\'t open'} body={now.text} />}
          {group && groupTeam && <p className="text-sm text-app-text">Team for this offer: {groupTeam.name}</p>}
          {group && (team.why || assignmentChanged) && <div>
            <Problem>{team.why || 'The team for this offer changed. Check the offer again.'}</Problem>
            {groupTeam && !team.error && !team.loading ? <button type="button" className={secondaryButton} onClick={() => team.setPicked({ team_id: groupTeam.id })}>Use {groupTeam.name}</button>
              : !team.loading && <button type="button" className={secondaryButton} onClick={() => { team.refresh(); load(); }}>Refresh</button>}
          </div>}
          {!group && (deciding || pool) && <RouteTeam route={team} change={() => setProblem('')} pressed />}
          {!group && team.team && team.team.id !== offer.team_id && <p className="text-sm text-app-text-secondary">The calendar above shows the original offer. We’ll check this team when you confirm.</p>}
          {!group && pool && !now.can_confirm && !now.clash && <p className="text-sm text-app-text-secondary">{now.text}</p>}
          {heard && (opens || ((deciding || group) && !waits)) && <div role="status"><StateCard tone="info" title="Pantopus looks for somebody on duty" body={heard} /></div>}
          {!deciding && !opens && !group && <Problem>{problem}</Problem>}
          {offer.status === 'opened' && offer.crew_day_id && <Link href={`/app/businesses/${businessId}/crew-days/d/${offer.crew_day_id}`} className={crewButton}>Open the day</Link>}
        </div>
        <div className="contents lg:sticky lg:top-20 lg:block lg:space-y-5">
          {Array.isArray(offer.worth_text) && offer.worth_text.length > 0 && (
            <Card title="Your private trip conditions"><ul className="space-y-2 text-sm text-app-text">{offer.worth_text.map((line, i) => <li key={i}>{line}</li>)}</ul></Card>
          )}
          <Card title="What you offered"><OfferTerms offer={offer} />{offer.note && <p className="mt-3 text-sm leading-5 text-app-text-strong">“{offer.note}”</p>}</Card>
          {offer.can.withdraw && <button type="button" className={`${quietButton} w-full`} disabled={Boolean(busy)} onClick={() => { setProblem(''); setSheet('back'); }}>Take this offer back</button>}
          {ready && <Choice crew type="checkbox" checked={found} onChange={() => setFound(!found)} title="Let people nearby on Pantopus find it too" detail="Without this, only the homes that asked and people with the link see the day." />}
          {group && (
            <div className={`${footBar} ${besidePlus} space-y-2.5`}>
              {changed ? <p role="alert" className="text-sm font-semibold leading-5 text-app-text">The group changed while you looked. {seen && seen.summary !== inShort(group) ? `Before: ${seen.summary}. Now: ${inShort(group)}.` : 'Read how it stands now before you answer.'}</p> : ready && <p className="text-sm leading-5 text-app-text-strong"><span className="font-semibold text-app-text">{inShort(group)}.</span>{!group.can.accept && ' Saying yes means you come, even if another home leaves.'}</p>}
              <Problem>{problem}</Problem>
              {changed && <button type="button" className={crewButton} disabled={Boolean(busy)} onClick={() => { setProblem(''); setReview(false); setSeen({ terms, summary: inShort(group) }); setResting(true); setTimeout(() => setResting(false), 900); groupTop.current?.scrollIntoView({ block: 'start' }); groupTop.current?.focus({ preventScroll: true }); }}>Read it again</button>}
              {ready && <button type="button" className={crewButton} disabled={Boolean(busy) || resting} onClick={() => void act('yes', async () => { const { crew_day: day } = await confirm(); toast.success('The day is open.'); router.replace(`/app/businesses/${businessId}/crew-days/d/${day.id}`); })}><Busy on={busy === 'yes'}>{group.can.accept ? 'Yes, I come' : `Come for ${group.stops} ${group.stops === 1 ? 'home' : 'homes'}`}</Busy></button>}
              {!changed && group.can?.decline === true && <button type="button" className={secondaryButton} disabled={Boolean(busy) || resting} onClick={() => { setProblem(''); setSheet('no'); }}>{group.state === 'short' ? 'Let it go' : "I can't come"}</button>}
            </div>
          )}
          {opens && !group && (
            <div className={`${footBar} ${besidePlus} space-y-2.5`}>
              <p className="text-sm leading-5 text-app-text-strong">{reservable ? 'Check your phone jobs too: we can\'t see those. Homes that reserved this day are on it at once.' : 'Check your phone jobs too. Opening it books nobody: homes that said yes hear it now, and each one confirms the work and the total for itself.'}</p>
              <Problem>{problem}</Problem>
              <button type="button" className={pool?.enough ? crewButton : secondaryButton} disabled={Boolean(busy) || !ready} onClick={() => void act('yes', async () => { const { crew_day: day } = await confirm(); toast.success(reservable ? 'The day is open.' : 'The day is open. Nobody is booked yet.'); router.replace(`/app/businesses/${businessId}/crew-days/d/${day.id}`); })}><Busy on={busy === 'yes'}>Open this day</Busy></button>
            </div>
          )}
          {deciding && (
            <div className={`${footBar} ${besidePlus} space-y-2.5`}>
              <Problem>{problem}</Problem>
              {canAnswer(now) && <button type="button" className={crewButton} disabled={Boolean(busy) || !ready} onClick={() => void act('yes', async () => { const { crew_day: day } = await confirm(); toast.success('The day is open. Nobody is booked yet.'); router.replace(`/app/businesses/${businessId}/crew-days/d/${day.id}`); })}><Busy on={busy === 'yes'}>We&apos;re free. Open the day</Busy></button>}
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
