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
import { Busy, Card, Choice, Field, Problem, StateCard, TextArea, When, aboveFoot, besidePlus, besideRound, crewButton, footBar, quietButton, secondaryButton } from '../parts';
import { FEW_YET } from './CrewDaysTab';
import { RouteTeam, useRouteTeam } from './RouteTeam';
import DayStrip from './DayStrip';

const TONE: Record<crewDays.CrewDayMyOffer['status'], crewDays.Tone> = { pending: 'info', chosen: 'good', opened: 'good', expired: 'neutral', declined: 'neutral', withdrawn: 'neutral', closed: 'neutral' };

/** One offer for its crew: where it stands, and, once a home picked it, the calendar to check before a yes opens the day. */
export default function OfferPage({ businessId, offerId }: { businessId: string; offerId: string }) {
  const router = useRouter();
  const [now, , begin] = useShown<crewDays.CrewDayOfferCheck | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState('');
  const [sheet, setSheet] = useState<'no' | 'back' | null>(null);
  const [found, setFound] = useState(false);
  const team = useRouteTeam(businessId, { team_id: now?.offer.team_id ?? undefined }, true);
  const calendar = useCalendarCheck(businessId + ':' + offerId);
  const confirm = () => calendar.check((checked) => crewDays.confirmOfferWithTeam(offerId, found, team.assignment.team_id, checked));
  const [note, setNote] = useState('');
  const [heard, setHeard] = useState('');
  // Why it couldn't be read goes with the next reading that is answered; what a step here was refused for stays.
  const unread = useRef(false);
  const load = useCallback(() => {
    const turn = begin();
    crewDays.checkOffer(offerId).then((r) => { if (turn.show(r) && unread.current) { unread.current = false; setProblem(''); } }).catch((error) => { if (turn.wanted()) { unread.current = true; setProblem(apiError(error).message); } });
  }, [offerId, begin]);
  useEffect(() => { load(); const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30_000); return () => clearInterval(timer); }, [load]);
  const act = async (key: string, step: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setProblem('');
    setHeard('');
    try { await step(); } catch (error) {
      team.refused(error);
      // Not a fault: the crew's yes was heard, and Pantopus looks for somebody for that day.
      if (apiError(error).code === 'NEEDS_DUTY') setHeard(apiError(error).message); else setProblem(apiError(error).message);
      setSheet(null);
      load();
    }
    setBusy('');
  };
  const back = <Link href={businessTabHref(businessId, 'crew-days')} className={`${quietButton} -ml-3`}><ArrowLeft className="h-4 w-4" aria-hidden />Crew Days</Link>;
  if (!now) return <div className="mx-auto max-w-3xl px-4 py-4">{back}{problem ? <div className="py-4"><Problem>{problem}</Problem></div> : <p role="status" className="py-6 text-sm text-app-text-secondary">Opening your offer…</p>}</div>;
  const { offer } = now;
  // In a pool nobody chooses: homes say yes for themselves, and the crew opens its day when it likes.
  const pool = offer.status === 'pending' && offer.pooled ? offer : null;
  // Chosen, and Pantopus still looks for somebody on duty: the crew can look at its calendar, or say no, and answers later.
  const waits = Boolean(offer.waits_for_pantopus);
  const deciding = offer.can.confirm || waits;
  const opens = Boolean(pool?.can_open) && now.can_confirm && !now.clash;
  return (
    <div className={`mx-auto max-w-5xl px-4 pt-4 ${deciding || opens ? `lg:pb-8 ${aboveFoot}` : 'pb-4'} ${besideRound}`}>
      {back}
      <h1 className="mb-1 mt-1 text-2xl font-bold tracking-tight text-app-text">{deciding ? 'Check your calendar' : 'Your offer'}</h1>
      <div className="mb-5"><When>{offer.date_text}, {offer.window_text}</When></div>
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:gap-10">
        <div className="space-y-5">
          <StateCard tone={pool?.enough && !now.clash ? 'good' : waits ? 'info' : TONE[offer.status] ?? 'info'} title={pool ? pool.works_text ?? 'Your offer is out' : offer.title} body={pool ? [pool.works_text ? null : FEW_YET, now.clash ? null : pool.open_text].filter(Boolean).join(' ') : offer.text} deadline={pool ? offer.expires_text : null} />
          {pool && now.clash && <StateCard tone="warn" title="You already have work then" body="You can't open this day over it. Offer another day, or take this one back." />}
          {(deciding || offer.status === 'pending') && <DayStrip date={offer.service_date} from={offer.window_start} to={offer.window_end} jobs={now.jobs} label="This trip" />}
          {deciding && (!waits || now.clash) && <StateCard tone={now.clash ? 'warn' : 'info'} title={now.clash ? 'You already have work then' : now.can_confirm ? 'Is your team really free?' : 'This day can\'t open'} body={now.text} />}
          {(deciding || pool) && <RouteTeam route={team} change={() => setProblem('')} pressed />}
          {team.team && team.team.id !== offer.team_id && <p className="text-sm text-app-text-secondary">The calendar above shows the original offer. We’ll check this team when you confirm.</p>}
          {pool && !now.can_confirm && !now.clash && <p className="text-sm text-app-text-secondary">{now.text}</p>}
          {heard && (opens || (deciding && !waits)) && <div role="status"><StateCard tone="info" title="Pantopus looks for somebody on duty" body={heard} /></div>}
          {!deciding && !opens && <Problem>{problem}</Problem>}
          {offer.status === 'opened' && offer.crew_day_id && <Link href={`/app/businesses/${businessId}/crew-days/d/${offer.crew_day_id}`} className={crewButton}>Open the day</Link>}
        </div>
        <div className="contents lg:sticky lg:top-20 lg:block lg:space-y-5">
          <Card title="What you offered"><OfferTerms offer={offer} />{offer.note && <p className="mt-3 text-sm leading-5 text-app-text-strong">“{offer.note}”</p>}</Card>
          {offer.can.withdraw && <button type="button" className={`${quietButton} w-full`} disabled={Boolean(busy)} onClick={() => { setProblem(''); setSheet('back'); }}>Take this offer back</button>}
          {(opens || (offer.can.confirm && now.can_confirm)) && <Choice crew type="checkbox" checked={found} onChange={() => setFound(!found)} title="Let people nearby on Pantopus find it too" detail="Without this, only the homes that asked and people with the link see the day." />}
          {opens && (
            <div className={`${footBar} ${besidePlus} space-y-2.5`}>
              <p className="text-sm leading-5 text-app-text-strong">Check your phone jobs too. Opening it books nobody: homes that said yes hear it now, and each one confirms the work and the total for itself.</p>
              <Problem>{problem}</Problem>
              <button type="button" className={pool?.enough ? crewButton : secondaryButton} disabled={Boolean(busy || team.why)} onClick={() => void act('yes', async () => { const { crew_day: day } = await confirm(); toast.success('The day is open. Nobody is booked yet.'); router.replace(`/app/businesses/${businessId}/crew-days/d/${day.id}`); })}><Busy on={busy === 'yes'}>Open this day</Busy></button>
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
