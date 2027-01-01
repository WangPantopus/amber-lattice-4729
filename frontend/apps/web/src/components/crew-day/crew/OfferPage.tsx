'use client';

import { useCalendarCheck } from './CalendarCheck';
import { useCallback, useEffect, useRef, useState } from 'react';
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

/** What a crew's yes is for. Anything else in it, and the crew has to have seen it first. */
const groupKey = (group: crewDays.CrewDayGroup) => group.version ?? JSON.stringify([group.state, group.stops, group.total_cents, group.net_cents, group.minutes, group.minutes_text, group.work, group.can]);

/** What the crew weighs, in a few words. */
const countText = (n: number) => Number.isSafeInteger(n) && n > 0 ? `${n} ${n === 1 ? 'home' : 'homes'}` : 'No current count';
const inShort = (group: crewDays.CrewDayGroup) => countText(group.stops);

/** The homes that are ready, as the crew may know them: work and money, never whose. */
function Group({ group, clash, held, protectedTrip }: { protectedTrip: boolean; group: crewDays.CrewDayGroup; clash: boolean; /** When the homes' cards are held. */ held?: string | null }) {
  return (
    <>
      <StateCard tone={group.waits_for_pantopus ? 'info' : group.state === 'short' || clash ? 'warn' : 'good'} title={group.title} body={group.text} deadline={group.short?.until_text ?? group.answer_by_text ?? null} />
      {group.changed_text && <p className="rounded-xl bg-app-warning-bg p-3 text-sm leading-5 text-app-text">{group.changed_text}</p>}
      {clash && <StateCard tone="warn" title="You already have work then" body="You can't say yes to these homes over it. Free that time, or let them know." />}
      {group.work && group.work.length > 0 && <Card title="The work"><Rows rows={group.work.map((one) => ({ label: one.label, value: countText(one.homes) }))} />{group.minutes_text && <p className="mt-3 text-sm leading-5 text-app-text-secondary">{group.minutes_text}</p>}</Card>}
      {(group.total_cents !== undefined || held) && <Card title="About the money">
        {typeof group.total_cents === 'number' && <Rows rows={[{ label: 'Total for the homes', value: dollars(group.total_cents) }]} />}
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
  const router = useRouter();
  const [now, setNow, begin] = useShown<crewDays.CrewDayOfferCheck | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState('');
  const [sheet, setSheet] = useState<'no' | 'back' | null>(null);
  const [found, setFound] = useState(false);
  const team = useRouteTeam(businessId, { team_id: now?.offer.team_id ?? undefined }, true);
  const calendar = useCalendarCheck(businessId + ':' + offerId + ':' + (now?.offer.group ? groupKey(now.offer.group) : ''));
  const confirm = () => calendar.check((checked) => crewDays.confirmOfferWithTeam(offerId, found, team.assignment.team_id, checked));
  const [note, setNote] = useState('');
  // The group this crew has read. The page looks again by itself, and another group must not slip under its yes.
  const [seen, setSeen] = useState<crewDays.CrewDayGroup | null>(null);
  const groupTop = useRef<HTMLDivElement>(null);
  // Right after "Read it again" the yes stands where that was: a second tap of the same finger must not reach it.
  const [resting, setResting] = useState(false);
  const keepSeen = useCallback((next: crewDays.CrewDayOfferCheck) => { const { group } = next.offer; setSeen((was) => (group ? was ?? group : null)); }, []);
  const [heard, setHeard] = useState('');
  // When the homes' cards are held, in the server's words, by how the trip goes ahead. Without them nothing is said about it.
  const [holds, setHolds] = useState<crewDays.CrewDayList['hold_texts']>(null);
  const hasGroup = Boolean(now?.offer.group);
  useEffect(() => {
    if (!hasGroup) return undefined;
    let here = true;
    crewDays.crewList(businessId).then((list) => { if (here) setHolds(list.hold_texts); }).catch(() => {});
    return () => { here = false; };
  }, [hasGroup, businessId]);
  // Why it couldn't be read goes with the next reading that is answered; what a step here was refused for stays.
  const unread = useRef(false);
  const load = useCallback(() => {
    const turn = begin();
    crewDays.checkOffer(offerId).then((r) => { if (!turn.show(r)) return; keepSeen(r); if (unread.current) { unread.current = false; setProblem(''); } }).catch((error) => { if (turn.wanted()) { unread.current = true; setNow(null); setSeen(null); setProblem(apiError(error).message); } });
  }, [offerId, begin, keepSeen, setNow]);
  useEffect(() => { load(); const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30_000); return () => clearInterval(timer); }, [load]);
  const act = async (key: string, step: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setProblem('');
    setHeard('');
    try { await step(); } catch (error) {
      team.refused(error);
      const next = (error as { data?: { group?: crewDays.CrewDayGroup } })?.data?.group;
      if (apiError(error).code === 'GROUP_CHANGED' && next) setNow((was) => (was ? { ...was, offer: { ...was.offer, group: next } } : was));
      // Not a fault: the crew's yes was heard, and Pantopus looks for somebody for that day.
      else if (apiError(error).code === 'NEEDS_DUTY') setHeard(apiError(error).message); else setProblem(apiError(error).message);
      setSheet(null);
      load();
    }
    setBusy('');
  };
  const back = <Link href={businessTabHref(businessId, 'crew-days')} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Crew Days</Link>;
  if (!now) return <div className="mx-auto max-w-3xl px-4 py-4">{back}{problem ? <div className="py-4"><Problem>{problem}</Problem></div> : <p role="status" className="py-6 text-sm text-app-text-secondary">Opening your offer…</p>}</div>;
  const { offer } = now;
  const protectedTrip = privateTrip(offer);
  if (offer.id !== offerId || (protectedTrip && !isPerson(null, team.actor))) {
    return <div className="px-4 py-4">{back}<Problem>Reload this offer to check your access.</Problem></div>;
  }
  // In a pool nobody chooses: homes say yes for themselves, and the crew opens its day when it likes.
  const pool = offer.status === 'pending' && offer.pooled ? offer : null;
  // Homes reserved before this yes, and enough of them are ready: the crew says yes to exactly this group.
  const group = offer.group ?? null;
  // Its homes are ready, and the day still can't open: the server says why. A job at that time has its own words above.
  const waits = Boolean(group ? group.waits_for_pantopus : offer.waits_for_pantopus);
  const stuck = Boolean(group) && !waits && !now.can_confirm && !now.clash;
  // Coming for fewer than the trip needed is coming anyway.
  const held = group && holds?.[offer.commitment === 'conditional' && group.can.accept ? 'conditional' : 'guaranteed'];
  const changed = Boolean(group && seen !== null && groupKey(seen) !== groupKey(group));
  // Chosen without a group: while Pantopus still looks for somebody the crew can look at its calendar, or say no.
  const deciding = !group && (offer.can.confirm || waits);
  const opens = Boolean(pool?.can_open) && now.can_confirm && !now.clash;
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
          {(opens || (group && !now.clash && !stuck && !waits) || (deciding && offer.can.confirm && now.can_confirm)) && <Choice crew type="checkbox" checked={found} onChange={() => setFound(!found)} title="Let people nearby on Pantopus find it too" detail="Without this, only the homes that asked and people with the link see the day." />}
          {group && (
            <div className={`${footBar} ${besidePlus} space-y-2.5`}>
              {changed ? <p role="alert" className="text-sm font-semibold leading-5 text-app-text">The group changed while you looked. {seen && inShort(seen) !== inShort(group) ? `Before: ${inShort(seen)}. Now: ${inShort(group)}.` : 'Read how it stands now before you answer.'}</p> : !stuck && !waits && !now.clash && <p className="text-sm leading-5 text-app-text-strong"><span className="font-semibold text-app-text">{inShort(group)}.</span>{!group.can.accept && ' Saying yes means you come, even if another home leaves.'}</p>}
              <Problem>{problem}</Problem>
              {changed && <button type="button" className={crewButton} onClick={() => { setProblem(''); setSeen(group); setResting(true); setTimeout(() => setResting(false), 900); groupTop.current?.scrollIntoView({ block: 'start' }); groupTop.current?.focus({ preventScroll: true }); }}>Read it again</button>}
              {!changed && !stuck && !waits && group.stops > 0 && (group.can.accept === true || (!protectedTrip && group.can.guarantee === true)) && !now.clash && <button type="button" className={crewButton} disabled={Boolean(busy) || resting} onClick={() => void act('yes', async () => { const { crew_day: day } = await calendar.check((checked) => crewDays.confirmOffer(offerId, found, { ...checked, stops: group.stops, ...(group.total_cents === undefined ? {} : { total_cents: group.total_cents }), ...(group.version ? { version: group.version } : {}), ...(group.can.accept ? {} : { guarantee: true as const }) })); toast.success('The day is open.'); router.replace(`/app/businesses/${businessId}/crew-days/d/${day.id}`); })}><Busy on={busy === 'yes'}>{group.can.accept ? 'Yes, I come' : `Come for ${group.stops} ${group.stops === 1 ? 'home' : 'homes'}`}</Busy></button>}
              {!changed && group.can.decline && <button type="button" className={secondaryButton} disabled={Boolean(busy) || resting} onClick={() => { setProblem(''); setSheet('no'); }}>{group.state === 'short' ? 'Let it go' : "I can't come"}</button>}
            </div>
          )}
          {opens && !group && (
            <div className={`${footBar} ${besidePlus} space-y-2.5`}>
              <p className="text-sm leading-5 text-app-text-strong">{reservable ? 'Check your phone jobs too: we can\'t see those. Homes that reserved this day are on it at once.' : 'Check your phone jobs too. Opening it books nobody: homes that said yes hear it now, and each one confirms the work and the total for itself.'}</p>
              <Problem>{problem}</Problem>
              <button type="button" className={pool?.enough ? crewButton : secondaryButton} disabled={Boolean(busy || team.why)} onClick={() => void act('yes', async () => { const { crew_day: day } = await confirm(); toast.success(reservable ? 'The day is open.' : 'The day is open. Nobody is booked yet.'); router.replace(`/app/businesses/${businessId}/crew-days/d/${day.id}`); })}><Busy on={busy === 'yes'}>Open this day</Busy></button>
            </div>
          )}
          {deciding && (
            <div className={`${footBar} ${besidePlus} space-y-2.5`}>
              <Problem>{problem}</Problem>
              {offer.can.confirm && now.can_confirm && <button type="button" className={crewButton} disabled={Boolean(busy || team.why)} onClick={() => void act('yes', async () => { const { crew_day: day } = await confirm(); toast.success('The day is open. Nobody is booked yet.'); router.replace(`/app/businesses/${businessId}/crew-days/d/${day.id}`); })}><Busy on={busy === 'yes'}>We&apos;re free. Open the day</Busy></button>}
              <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => { setProblem(''); setSheet('no'); }}>We can&apos;t do it</button>
            </div>
          )}
        </div>
      </div>
      <BottomSheet open={sheet === 'no'} onClose={() => setSheet(null)} title="Tell them you can't do it">
        <div className="space-y-4 pb-4"><p className="text-sm leading-5 text-app-text-secondary">Nobody was booked. The homes can look at other offers right away.</p>
          <Field label="A short note (optional)" hint="The homes read this.">{(p) => <TextArea {...p} maxLength={300} value={note} placeholder="A phone job took that morning." onChange={(e) => setNote(e.target.value)} />}</Field>
          <button type="button" className={crewButton} disabled={Boolean(busy)} onClick={() => void act('no', async () => { await crewDays.declineOffer(offerId, note.trim()); setSheet(null); load(); })}><Busy on={busy === 'no'}>Tell them</Busy></button></div>
      </BottomSheet>
      <BottomSheet open={sheet === 'back'} onClose={() => setSheet(null)} title="Take this offer back?">
        <div className="space-y-4 pb-4"><p className="text-sm leading-5 text-app-text-secondary">The homes stop seeing it. You can send another one while the street is still looking.</p>
          <button type="button" className={crewButton} disabled={Boolean(busy)} onClick={() => void act('back', async () => { await crewDays.withdrawOffer(offerId); setSheet(null); load(); })}><Busy on={busy === 'back'}>Take it back</Busy></button>
          <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={() => setSheet(null)}>Keep it</button></div>
      </BottomSheet>
      {calendar.prompt}
    </div>
  );
}
