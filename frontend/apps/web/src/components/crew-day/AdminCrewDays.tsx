'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError, formatCents, parseDollars } from '@/components/money/money';
import { toast } from '@/components/ui/toast-store';
import { Busy, Card, Chip, DollarInput, Field, Photos, Problem, Rows, StateCard, TextArea, TextInput, dollars, inputClass, noSums, primaryButton, quietButton, secondaryButton, whenIn, TAX_WITHHELD } from './parts';
import SentPhotos, { type TakeOut } from './SentPhotos';
import { CaseFacts, CaseHistory, OfferBody } from './Case';
import { AlarmOfCase, AlarmsLink, AlarmsWaiting, useAlarms } from './AdminAlarms';
import DutyList, { needsSomebody } from './AdminDuty';
import AdminLine from './AdminLine';
import AdminSponsors from './AdminSponsors';
import { dayOf } from './adminWords';
import { askingAs, isPerson, personOf } from './lostTap';
import Gates from './AdminGates';
import EconomicsLink, { CaseMinutes } from './AdminEconomics';
import Exposure from './AdminExposure';
import JourneyLink from './AdminJourney';
import MoneyCheckLink from './AdminMoneyCheck';
import PayoutsLink from './AdminPayouts';
import { LinkAgainCard } from './AdminPeople';
import PilotLink from './AdminPilot';
import HoldProof from './AdminProof';
import WhatIfLink from './AdminWhatIf';
import RiskLink from './AdminRisk';
import { Stopped } from './crew/Stop';
import DayForm, { blankForm } from './crew/DayForm';

type Tab = crewDays.AdminCrewDayTab | 'queue';
const HREF = '/app/admin/crew-days';
const ZONE = 'America/Los_Angeles';
const TABS: [Tab, string][] = [['queue', 'Queue'], ['waiting', 'Waiting'], ['problems', 'Problems'], ['payments', 'Payments'], ['open', 'Open'], ['requests', 'Asked for'], ['done', 'Done']];

type StaffVisit = crewDays.AdminCrewDayVisit;
const bankTerms = (visit: StaffVisit) => JSON.stringify([visit.id, visit.crew_day_id, visit.status, visit.price_cents,
  visit.refunded_cents, visit.bank?.state, visit.bank?.text, visit.bank?.account, visit.bank?.can_decide]);

/** The return is decided once. The staff view can still say settled until that decision is made. */
function ReturnedPayment({ visit, onChange }: { visit: StaffVisit; onChange: (visit: StaffVisit | null) => void }) {
  const [person] = useState(() => personOf(null));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const sent = useRef(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const bank = visit.bank;
  if (!bank) return null;
  const canDecide = bank.can_decide === true && ['settled', 'returned'].includes(bank.state)
    && visit.status === 'done' && Boolean(bank.text && bank.account);
  const decide = async (how: crewDays.CrewDayBankDecision) => {
    const note = reason.trim();
    if (!canDecide || sent.current || note.length < 3) return;
    const ours = askingAs(() => active.current && isPerson(null, person));
    sent.current = true;
    setBusy(how);
    setProblem('');
    try {
      const page = await ours(() => crewDays.adminDay(visit.crew_day_id));
      const fresh = page.visits.find((row) => row.id === visit.id);
      if (!fresh || bankTerms(fresh) !== bankTerms(visit)) {
        setProblem('This payment changed. Check the visit again.');
        onChange(null);
        return;
      }
      const decision = how === 'card' ? 'Use the household’s card instead?' : 'Let this visit go without payment?';
      if (!window.confirm([bank.text, decision, note, 'This cannot be undone.'].join('\n\n'))) {
        sent.current = false;
        setBusy('');
        return;
      }
      const answer = await ours(() => crewDays.adminBankReturned(visit.id, how, note));
      onChange(answer.visit);
      setProblem('Decision sent. Refresh to see the current payment.');
    } catch (error) {
      setProblem(apiError(error).message);
      if (active.current && isPerson(null, person)) onChange(null);
    } finally { setBusy(''); }
  };
  return <div className="mt-3 space-y-3 rounded-xl border border-app-border p-3">
    <h3 className="font-semibold text-app-text">Bank payment</h3>
    <p className="text-sm leading-5 text-app-text-strong">{bank.text}</p>
    {canDecide && <>
      <Field label="Reason for staff" hint="At least 3 characters. This decision is final.">{(p) => <TextArea {...p} rows={2} maxLength={500} value={reason} disabled={Boolean(busy || problem)} onChange={(e) => setReason(e.target.value)} />}</Field>
      {(['card', 'nobody'] as const).map((how) => <button key={how} type="button" className={secondaryButton}
        disabled={Boolean(busy || problem) || reason.trim().length < 3} onClick={() => void decide(how)}>
        <Busy on={busy === how}>{how === 'card' ? 'Use the card' : 'Nobody pays'}</Busy>
      </button>)}
      <Problem>{problem}</Problem>
      {problem && <button type="button" className={secondaryButton} onClick={() => window.location.reload()}>Reload the visit</button>}
    </>}
  </div>;
}

/** What Pantopus decides about one visit: a note, the charge, or money back. The words go to the household and the crew. */
export function VisitCase({ visit, staff = [], onChange }: { visit: crewDays.AdminCrewDayVisit; /** To whom it can be handed. */ staff?: crewDays.AdminCrewDayPerson[]; onChange: (visit: crewDays.AdminCrewDayVisit | null) => void }) {
  const [note, setNote] = useState('');
  const [cents, setCents] = useState<number | null>(null);
  // What stands in the amount's box, read or not: only an empty one means all of it.
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  // The visit as it was shown when a decision went out and no answer came. Nothing is decided again until it was read anew.
  const [unheard, setUnheard] = useState<StaffVisit | null>(null);
  const unread = unheard !== null && unheard === visit;
  const open = visit.problem?.status === 'open';
  const takeOut: TakeOut | null = visit.photo_out ? {
    id: visit.id, out: visit.photo_out, reload: () => onChange(null),
    read: async () => (await crewDays.adminDay(visit.crew_day_id)).visits.find((one) => one.id === visit.id),
    take: async (path) => {
      await crewDays.adminTakeOutPhoto(visit.id, path);
      return () => { toast.success('Photo taken out of the report.'); onChange(null); };
    },
  } : null;
  const charged = visit.status === 'paid';
  const bankWaits = Boolean(visit.bank && (visit.bank.can_decide || !charged || !['settled', 'failed', 'returned'].includes(visit.bank.state)));
  const canRefund = visit.can_refund && !bankWaits;
  // Stopped work is never charged in full: only a lower amount, or nothing, can close it.
  const halted = Boolean(visit.stop) && !charged;
  // A hold that ended is never charged from here: its household approves the payment first.
  const hold = visit.hold_ends ?? null;
  // Gone before the 24 hours are over: that charge can't come by itself either.
  const goneBy = Boolean(hold && (hold.ended || (visit.charge_due_at && Date.parse(hold.at) <= Date.parse(visit.charge_due_at))));
  // The server's line for the charge that comes by itself is a button's name; where none comes, it is a sentence.
  const alone = visit.charge_due_text && !visit.charge_due_text.startsWith('Close') ? visit.charge_due_text : null;
  const later = visit.status === 'done' && Boolean(visit.charge_due_text) && Date.parse(visit.charge_due_at ?? '') > Date.now();
  const waits = open && visit.stop?.urgent && !visit.stop.cleared;
  const act = async (action: 'note' | 'clear' | 'release' | 'refund' | 'resolve') => {
    const left = (visit.price_cents ?? 0) - visit.refunded_cents;
    if (action === 'refund' && typed.trim() && (!cents || cents > left)) { setProblem(`Enter an amount from $0.01 to ${formatCents(left)}, or leave it empty for all of it.`); return; }
    if (action === 'clear' && !window.confirm('Let work go on at this home? The crew hears it at once.')) return;
    if (action === 'release' && !window.confirm(charged ? 'Close this case for the crew? Its payout goes on, and the household gets nothing back.' : visit.status === 'done' && hold?.ended ? `Close this case? The hold has ended, so the household has to approve ${formatCents(left)} before it is charged.` : visit.status === 'done' ? `Charge the household ${formatCents(left)}? It said something was wrong, or the report came late. A late report is charged when its 24 hours are over.` : visit.status === 'payment_failed' ? `Close this case? The household still has to pay ${formatCents(left)}.` : 'Close this case?')) return;
    if (action === 'resolve' && (goneBy || alone) && !window.confirm(`Close this case? After their 24 hours the household has to approve ${formatCents(left)}.`)) return;
    if (action === 'refund' && !window.confirm(charged ? `Give back ${cents ? formatCents(cents) : `all of it, ${formatCents(left)},`} on this visit? This moves money and can't be undone.` : cents ? `Take ${formatCents(cents)} off? ${formatCents(left - cents)} stays due. If the card has to be asked again, the household approves that first.` : `Cancel the whole charge of ${formatCents(left)}? The household pays nothing.`)) return;
    setBusy(action);
    setProblem('');
    setUnheard(null);
    try {
      // The sum that was just confirmed, also when it is all of it: never an amount left for the server to fill in. `seen`: what it was decided from.
      const answer = await crewDays.adminProblem(visit.id, { action, note: note.trim(), ...(action === 'refund' ? { amount_cents: cents ?? left, seen: { price_cents: visit.price_cents, refunded_cents: visit.refunded_cents } } : {}) });
      onChange(answer.visit);
      // Sent twice, counted once. The case may leave this list now, so it is said where it stays; the note stays to be changed.
      if (answer.repeat_text) { toast.info(answer.repeat_text, 20_000); setBusy(''); return; }
      setNote('');
      toast.success(action === 'clear' ? 'Done. The crew was told.' : action === 'note' ? 'Sent to the household.' : 'Done. Both sides were told.');
    } catch (error) {
      const { status, code, message } = apiError(error);
      const unknown = !status || status === 408 || status >= 500;
      if (unknown) setUnheard(visit);
      setProblem(unknown ? `${status && code ? `${message} ` : ''}${action === 'note' ? "We don't know yet whether your note was sent." : "We don't know yet whether your decision counted."} Look at the visit as it stands now before you send anything again.` : message);
      // Refused, or not heard: this money may have moved meanwhile. The case is read again and shows what is so now; a new
      // sum is only ever sent after a new question about it.
      onChange(null);
    }
    setBusy('');
  };
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2"><div className="min-w-[min(16rem,100%)] flex-1"><p className="font-semibold leading-6 text-app-text">{visit.who.name ?? 'No name'} <span className="font-normal text-app-text-secondary">{visit.who.account ? 'account' : 'guest'}</span></p><p className="break-words text-sm leading-5 text-app-text-secondary">{[visit.who.email, visit.address].filter(Boolean).join(', ')}</p><p className="text-sm leading-5 text-app-text-secondary">{[visit.day_title, visit.visit_text, visit.details].filter(Boolean).join(', ')}</p>{visit.brought_by?.text && <p className="text-sm leading-5 text-app-text-secondary">How it came here: {visit.brought_by.text}</p>}{visit.guest_rating && <p className="text-sm leading-5 text-app-text-strong">The guest rated it {visit.guest_rating.stars} of 5{visit.guest_rating.changed ? ', changed later' : ''}{visit.guest_rating.comment ? `: “${visit.guest_rating.comment}”` : '.'}</p>}<Link href={`/app/admin/crew-days/people/${visit.id}?day=${visit.crew_day_id}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-app-link hover:underline">People and access</Link></div><Chip tone={visit.state.tone}>{visit.state.label}</Chip></div>
      <div className={open || canRefund ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] lg:gap-6' : ''}><div>
      {visit.price_cents !== null && <div className="mt-2"><Rows rows={[{ label: 'Total', value: formatCents(visit.price_cents) }, ...(visit.refunded_cents ? [{ label: 'Refunded', value: formatCents(visit.refunded_cents) }] : [])]} /></div>}
      {visit.problem && <div className="mt-3 rounded-xl bg-app-warning-bg p-3 text-sm leading-5 text-app-text"><p className="font-semibold">{visit.problem.kind_label}{open && visit.problem.due_text ? `, answer by ${visit.problem.due_text}` : ''}</p>{visit.problem.note && <p className="mt-1 whitespace-pre-wrap">{visit.problem.note}</p>}{visit.problem.resolution && <p className="mt-1 text-app-text-secondary">{open ? 'First decision' : 'Closed'}: {!charged && !visit.refunded_cents && visit.problem.resolution === 'partial_refund' ? 'price lowered' : visit.problem.resolution.replace('_', ' ')}</p>}</div>}
      {!bankWaits && hold && (hold.ended || hold.before_due ? <div className="mt-3"><StateCard tone="warn" title={hold.text} body={hold.ended ? 'The household has to approve the payment again.' : 'That is before our deadline. After it, the household has to approve the payment again.'} /></div> : <p className="mt-3 text-sm leading-5 text-app-text-strong">{hold.text}.</p>)}
      {(visit.proof || ['on_the_way', 'done'].includes(visit.status)) && <HoldProof visitId={visit.id} given={visit.proof} auto={visit.status === 'done'} />}
      {visit.bank && <ReturnedPayment key={bankTerms(visit)} visit={visit} onChange={onChange} />}
      {visit.payment_waits && <div className="mt-3"><StateCard tone={visit.payment_waits.unanswered ? 'warn' : 'info'} title={visit.payment_waits.text} body={visit.payment_waits.since_text} /></div>}
      {visit.case && <CaseFacts problem={{ ...visit.case, case_no: visit.case.case_no ?? visit.case_no, owner_text: null }} className="mt-3" />}
      {(visit.case?.can?.take || visit.case?.can?.hand_over || visit.case?.owner) && <CaseOwner visit={visit} staff={staff} onChange={onChange} />}
      {visit.stop && <div className="mt-3 space-y-3"><Stopped stop={visit.stop} /></div>}
      {visit.case && (
        <div className="mt-3 space-y-3">
          {(visit.case.offer || visit.case.return) && <div className="rounded-xl border border-app-border p-3"><p className="mb-2 text-sm font-bold leading-5 text-app-text">{visit.case.return?.status === 'booked' ? `The crew comes back ${visit.case.return.visit_text}` : visit.case.return?.status === 'reported' ? 'The crew came back and finished' : `The crew's answer${visit.case.offer?.status === 'open' ? ', waiting for the household' : visit.case.offer?.status === 'checking' ? ', waiting for us' : visit.case.offer?.status === 'no_cover' ? ', nobody was on duty then' : visit.case.offer ? `, ${visit.case.offer.status}` : ''}`}</p>{visit.case.return_insurance && <p className="mb-2 rounded-xl bg-app-warning-bg p-3 text-sm leading-5 text-app-text">{visit.case.return_insurance.text}</p>}{visit.case.return?.status !== 'booked' && <OfferBody problem={{ ...visit.case, kind_label: '', note: null }} side="crew" takeOut={takeOut} />}{visit.case.can?.cover && visit.case.offer && <Cover key={visit.case.offer.id} visit={visit} offer={visit.case.offer} onChange={onChange} />}</div>}
          {visit.refund_text && <StateCard tone="info" title="Money going back" body={visit.refund_text} />}
          {visit.case.money_text && <p className="text-sm font-medium leading-5 text-app-text">{visit.case.money_text}</p>}
          {visit.case.with_support && open && <Chip tone="warn">Asked Pantopus to decide</Chip>}
          {visit.case.history && visit.case.history.length > 0 && <details className="rounded-xl border border-app-border p-3" open={open}><summary className="min-h-6 cursor-pointer text-sm font-bold leading-6 text-app-text">What happened, {visit.case.history.length} {visit.case.history.length === 1 ? 'step' : 'steps'}</summary><div className="mt-3"><CaseHistory history={visit.case.history} /></div></details>}
        </div>
      )}
      <div className="mt-3 space-y-2">{visit.done_note && <p className="text-sm leading-5 text-app-text-strong">{visit.done_note}</p>}<SentPhotos photos={visit.photos ?? []} label="Photo of the work" takeOut={takeOut} /><Photos photos={visit.problem_photos ?? []} label="Photo from the report" />
        {visit.photos_out === null && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">What was taken out of this report can&apos;t be read right now.</p>}
        {Boolean(visit.photos_out?.length) && <ul className="space-y-1">{visit.photos_out?.map((one, i) => <li key={i} className="text-[0.8125rem] leading-6 text-app-text-secondary">Taken out by {one.by === 'pantopus' ? 'Pantopus' : 'the crew'}, {whenIn(one.at, ZONE)}. {one.photo ? <a href={one.photo} target="_blank" rel="noreferrer" aria-label={`See photo ${i + 1} that was taken out`} className="whitespace-nowrap font-semibold text-app-link underline">See it</a> : "It can't be opened right now."}</li>)}</ul>}</div>
      <CaseMinutes visitId={visit.id} />
      </div>
      {(open || canRefund) && (
        <div className="mt-3 space-y-3 border-t border-app-border pt-3 lg:mt-0 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
          {open && visit.case?.own_appeal_text && <p className="rounded-xl bg-app-warning-bg p-3 text-sm leading-5 text-app-text">{visit.case.own_appeal_text}</p>}
          <p className="text-sm font-bold leading-5 text-app-text">{open ? 'Your decision' : charged ? 'Money back' : 'Money off'}</p>
          <Field label="Your note" hint={visit.stop?.reason === 'wrong_home' ? 'This household may not know about the wrong home. A note goes to the household; "Work may go on" tells only the crew.' : waits ? 'Needed. A note goes to the household, and the crew can read it too. "Work may go on" tells only the crew.' : 'Needed for every decision. A note goes to the household, and the crew can read it too.'}>{(p) => <TextArea {...p} rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <Problem>{problem}</Problem>
          {unread && !busy && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => onChange(null)}>Read the visit again</button>}
          {open && !halted && !bankWaits && alone && <p className="text-sm leading-5 text-app-text-strong">{alone}</p>}
          {open && <div className="flex flex-wrap gap-2">{([['note', 'Send to the household'], ...(waits ? [['clear', 'Work may go on'] as const] : []), ...(halted || bankWaits ? [] : [['release', charged ? 'Close and pay the crew' : visit.status === 'done' && hold?.ended ? `Close and ask for ${dollars(visit.price_cents ?? 0)}` : visit.status === 'done' ? `Charge ${dollars(visit.price_cents ?? 0)}` : 'Close the case'] as const, ...(later ? [['resolve', goneBy || alone ? `Close. Ask for ${dollars(visit.price_cents ?? 0)} after their 24 hours` : visit.charge_due_text ?? ''] as const] : [])])] as const).map(([key, label]) => <button key={key} type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy) || unread || !note.trim()} onClick={() => void act(key)}><Busy on={busy === key}>{label}</Busy></button>)}</div>}
          {canRefund && <div className="flex flex-wrap items-end gap-2"><div className="w-40"><Field label={charged ? 'Money back' : 'Money off'} hint="Empty: all of it">{(p) => <DollarInput {...p} cents={cents} parse={(text) => { setTyped(text); setProblem(''); return parseDollars(text); }} onCents={setCents} />}</Field></div><button type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy) || unread || !note.trim()} onClick={() => void act('refund')}><Busy on={busy === 'refund'}>{charged ? 'Refund' : cents ? 'Take it off' : 'Cancel the charge'}</Busy></button></div>}
        </div>
      )}
      </div>
    </Card>
  );
}

/** A crew wants to come back outside the usual hours: only a person's word that somebody is there sends it to the household. */
function Cover({ visit, offer, onChange }: { visit: crewDays.AdminCrewDayVisit; offer: NonNullable<crewDays.CrewDayCase['offer']>; onChange: (visit: crewDays.AdminCrewDayVisit | null) => void }) {
  const [no, setNo] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const say = async (onDuty: boolean) => {
    if (busy) return;
    if (!onDuty && !note.trim()) { setProblem('Say when somebody is there, so that the crew can offer that.'); return; }
    setBusy(onDuty ? 'yes' : 'no');
    setProblem('');
    try { onChange((await crewDays.adminCover(visit.id, { offer_id: offer.id, on_duty: onDuty, ...(onDuty ? {} : { note: note.trim() }) })).visit); toast.success(onDuty ? 'The household was asked.' : 'The crew was told.'); } catch (error) {
      setProblem(apiError(error).message);
      // Replaced, answered or over meanwhile: what stands now is read again.
      if (apiError(error).code === 'OFFER_CLOSED') onChange(null);
    }
    setBusy('');
  };
  return (
    <div className="mt-3 space-y-2.5 border-t border-app-border pt-3">
      <p className="text-sm leading-5 text-app-text"><span className="font-bold">Is somebody at Pantopus on duty then?</span><span className="block text-app-text-secondary">{offer.visit_text}. The household is asked only after your yes.</span></p>
      {no ? <><Field label="When is somebody there?" hint="The crew reads this and offers another day.">{(p) => <TextArea {...p} autoFocus rows={2} maxLength={500} value={note} disabled={Boolean(busy)} onChange={(e) => { setProblem(''); setNote(e.target.value); }} />}</Field><Problem>{problem}</Problem>
        <div className="flex flex-wrap gap-2"><button type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)} onClick={() => void say(false)}><Busy on={busy === 'no'}>Tell the crew</Busy></button><button type="button" className={quietButton} disabled={Boolean(busy)} onClick={() => { setProblem(''); setNo(false); }}>Back</button></div></>
        : <><Problem>{problem}</Problem><div className="flex flex-wrap gap-2"><button type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)} onClick={() => void say(true)}><Busy on={busy === 'yes'}>Yes, ask the household</Busy></button><button type="button" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)} onClick={() => setNo(true)}>Nobody is</button></div></>}
    </div>
  );
}

/** Who at Pantopus has the case. Taking it changes nothing for the home or the crew, and stops no deadline. */
function CaseOwner({ visit, staff, onChange }: { visit: crewDays.AdminCrewDayVisit; staff: crewDays.AdminCrewDayPerson[]; onChange: (visit: crewDays.AdminCrewDayVisit | null) => void }) {
  const [giving, setGiving] = useState(false);
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const { owner, can } = visit.case ?? {};
  const others = staff.filter((person) => person.name !== owner?.name || staff.filter((one) => one.name === person.name).length > 1);
  const give = async (person?: string) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try { onChange((await crewDays.adminTakeCase(visit.id, person)).visit); setGiving(false); setTo(''); toast.success(person ? 'Handed over.' : 'You have it.'); } catch (error) {
      setProblem(apiError(error).message);
      // Somebody was faster: who has it now is read again.
      if (apiError(error).status) onChange(null);
    }
    setBusy(false);
  };
  return (
    <div className="mt-3 space-y-2.5 rounded-xl border border-app-border p-3">
      <p className="text-sm leading-5 text-app-text"><span className="font-bold">{owner ? (owner.you ? 'You have this case' : `${owner.name} has this case`) : 'Nobody has this case yet'}</span>{owner?.since_text && <span className="block text-[0.8125rem] text-app-text-secondary">Since {owner.since_text}</span>}</p>
      <Problem>{problem}</Problem>
      {(can?.take || can?.hand_over) && !giving && <div className="flex flex-wrap gap-2">{can.take && <button type="button" className={`${secondaryButton} !w-auto`} disabled={busy} onClick={() => void give()}><Busy on={busy}>Take it</Busy></button>}
        {can.hand_over && others.length > 0 && <button type="button" className={`${secondaryButton} !w-auto`} disabled={busy} onClick={() => setGiving(true)}>Hand it over</button>}</div>}
      {giving && <div className="flex flex-wrap items-end gap-2"><div className="min-w-[min(12rem,100%)] flex-1"><Field label="To whom?">{(p) => <select {...p} className={inputClass} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Pick a person</option>{others.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select>}</Field></div>
        <button type="button" className={`${secondaryButton} !w-auto`} disabled={busy || !to} onClick={() => void give(to)}><Busy on={busy}>Hand it over</Busy></button><button type="button" className={quietButton} disabled={busy} onClick={() => setGiving(false)}>Keep it</button></div>}
    </div>
  );
}

const NUMBERS: [string, string, 'n' | 'money' | 'min'][] = [['invitations_opened', 'Invitations opened', 'n'], ['quotes_sent', 'Quotes', 'n'], ['reserved', 'Reserved', 'n'], ['jobs_done', 'Jobs done', 'n'], ['problems', 'Problems', 'n'], ['collected_cents', 'Collected', 'money'], ['fee_cents', 'Pantopus fee', 'money'], ['card_fees_cents', 'Card fees', 'money'], ['travel_minutes_saved', 'Crew travel saved', 'min'], ['support_minutes', 'Support time', 'min'], ['outreach_minutes', 'Outreach time', 'min']];

type Queue = { problems: crewDays.AdminCrewDayVisit[]; /** Those nobody answered for a day, and holds or notices a person has to look at. */ payments: crewDays.AdminCrewDayVisit[]; waiting: crewDays.AdminCrewDayCard[]; requests: crewDays.AdminCrewDayRequest[] };

/** One line of the queue: what it is, by when, and where it is answered. */
function QueueRow({ href, title, line, chip, tone, mark = null }: { href: string; title: string; line: string; chip: string | null; tone: crewDays.Tone; /** What comes before everything else here. */ mark?: string | null }) {
  const inside = <><span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="font-semibold leading-6 text-app-text">{title}</span>{chip && <Chip tone={tone}>{chip}</Chip>}</span>{mark && <span className="block break-words text-sm font-semibold leading-5 text-app-warning">{mark}</span>}<span className="block break-words text-sm leading-5 text-app-text-secondary">{line}</span></span><ChevronRight className="h-5 w-5 flex-none text-app-text-muted" aria-hidden /></>;
  const look = 'flex w-full items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 text-left hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500';
  return <li><Link href={href} className={look}>{inside}</Link></li>;
}

const matchHref = (requestId: string) => `/app/admin/crew-days/requests/${requestId}`;
/** Streets that wait for us: their homes are due to hear from us, the soonest first. A server that doesn't say so yet: nobody was asked. */
const unheard = (queue: Queue) => queue.requests.filter((request) => request.status === 'requested' && (request.next_update === undefined ? !request.crews_told : request.next_update !== null)).sort((a, b) => (a.next_update?.due_at ?? '').localeCompare(b.next_update?.due_at ?? ''));

/** Everything waiting for a person at Pantopus, the soonest deadline first. */
function QueueList({ queue }: { queue: Queue }) {
  // The server's order: urgent ones, then whatever comes first, the end of a hold or our own time.
  const { problems, payments } = queue;
  const asked = unheard(queue);
  if (!problems.length && !payments.length && !queue.waiting.length && !asked.length) return <p className="rounded-2xl border border-app-border bg-app-surface p-6 text-center text-sm text-app-text-secondary">Nothing waits for you.</p>;
  const part = (title: string, rows: ReactNode[]) => rows.length > 0 && <section className="space-y-2.5"><h3 className="text-base font-bold text-app-text">{title} <span className="font-medium text-app-text-secondary">{rows.length}</span></h3><ul className="space-y-2">{rows}</ul></section>;
  return (
    <div className="space-y-6">
      {part('Reports', problems.map((visit) => <QueueRow key={visit.id} href={`/app/admin/crew-days/d/${visit.crew_day_id}#visit-${visit.id}`} title={`${visit.stop ? `Crew stopped: ${visit.stop.reason_text}` : visit.problem?.kind_label ?? 'Report'}, ${visit.who.name ?? 'no name'}`} chip={[visit.urgent ? 'Now' : null, visit.problem?.due_text ? `by ${visit.problem.due_text}` : null].filter(Boolean).join(', ').replace(/^b/, 'B') || null} tone="warn" mark={[visit.hold_ends && (visit.hold_ends.ended || visit.hold_ends.before_due) ? `${visit.hold_ends.text}${visit.hold_ends.ended ? '' : ', before our deadline'}` : null, visit.case?.return_insurance?.text].filter(Boolean).join('. ') || null}
        line={[visit.day_title, visit.case?.offer?.status === 'checking' ? 'the crew asks whether somebody is on duty' : visit.case?.with_support ? 'waiting for us to decide' : visit.case?.return?.status === 'booked' ? 'the crew comes back' : visit.case?.return?.status === 'reported' || visit.case?.offer?.status === 'open' ? 'waiting for the household' : visit.problem?.note ? 'waiting for the crew or us' : 'waiting for us', visit.price_cents !== null ? formatCents(visit.price_cents) : null, visit.hold_ends && !visit.hold_ends.ended && !visit.hold_ends.before_due ? visit.hold_ends.text.replace(/^T/, 't') : null].filter(Boolean).join(', ')} />))}
      {part('Holds and notices to check', payments.filter((visit) => visit.proof).map((visit) => <QueueRow key={visit.id} href={`/app/admin/crew-days/d/${visit.crew_day_id}#visit-${visit.id}`} title={`${visit.proof?.untold ? "Home doesn't know the work is done" : 'Card hold'}, ${visit.who.name ?? 'no name'}`} chip={visit.proof?.sum?.ends_text ?? null} tone="warn" mark={visit.proof?.sum && visit.proof.sum.verdict !== 'covers' ? visit.proof.sum.text : null} line={[visit.day_title, visit.case_no].filter(Boolean).join(', ')} />))}
      {part('Payments not answered', payments.filter((visit) => !visit.proof).map((visit) => <QueueRow key={visit.id} href={`/app/admin/crew-days/d/${visit.crew_day_id}#visit-${visit.id}`} title={`Payment, ${visit.who.name ?? 'no name'}`} chip={visit.payment_waits?.since_text ?? null} tone="warn" line={[visit.day_title, visit.payment_waits?.text].filter(Boolean).join('. ')} />))}
      {part('Days to look at', queue.waiting.map((day) => <QueueRow key={day.id} href={`/app/admin/crew-days/d/${day.id}`} title={day.title} chip={day.state.label} tone={day.state.tone} line={[day.crew?.name, day.city, day.date_text].filter(Boolean).join(', ')} />))}
      {part('Homes that want a crew', asked.map((request) => <QueueRow key={request.id} href={matchHref(request.id)} title={`${request.title}, ${request.city}`} chip={request.next_update ? `${request.next_update.late ? 'Late: ' : ''}${request.next_update.text}` : null} tone={request.next_update?.late ? 'warn' : 'neutral'} line={request.crews_told ? `${request.crews_told} ${request.crews_told === 1 ? 'crew' : 'crews'} told` : 'No crew asked yet.'} />))}
    </div>
  );
}

/** Stored photos that no report, price or message names. To be read: nothing deletes them. */
function UnusedPhotos({ found }: { found: crewDays.AdminCrewDayList['photos_not_named'] }) {
  if (!found) return null;
  if (!found.photos.length) return <p className="text-sm leading-5 text-app-text-secondary">{found.text}</p>;
  return (
    <details className="group rounded-2xl border border-app-border bg-app-surface p-4"><summary className="flex min-h-6 cursor-pointer list-none items-start gap-2 text-sm leading-5 text-app-text [&::-webkit-details-marker]:hidden"><ChevronRight className="h-5 w-5 flex-none text-app-text-muted transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden /><span><span className="font-semibold">Unused photos.</span> {found.text}</span></summary>
      <ul className="mt-2 divide-y divide-app-border-subtle border-t border-app-border-subtle">{found.photos.map((one, i) => <li key={i}><Link href={`/app/admin/crew-days/d/${one.crew_day_id}#visit-${one.booking_id}`} className="block min-h-11 py-2 text-sm leading-5 text-app-link hover:underline"><span className="font-semibold">{one.title ?? 'A visit that was removed'}</span><span className="block text-app-text-secondary">{[one.sent_for, `since ${one.since}`].filter(Boolean).join(', ')}</span></Link></li>)}</ul></details>
  );
}

/** Reminders for next season whose sending nobody knows the end of. They are never sent again, so there is only their visit to look at. */
function SeasonsNotKnown({ seasons }: { seasons: crewDays.AdminCrewDayList['seasons_not_known'] }) {
  if (!seasons?.text) return null;
  if (!seasons.visits.length) return <p className="text-sm leading-5 text-app-text-secondary">{seasons.text}</p>;
  return (
    <details className="group rounded-2xl border border-app-border bg-app-surface p-4"><summary className="flex min-h-6 cursor-pointer list-none items-start gap-2 text-sm leading-5 text-app-text [&::-webkit-details-marker]:hidden"><ChevronRight className="h-5 w-5 flex-none text-app-text-muted transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />{seasons.text}</summary>
      <ul className="mt-2 divide-y divide-app-border-subtle border-t border-app-border-subtle">{seasons.visits.map((one) => <li key={one.booking_id}><Link href={`/app/admin/crew-days/d/${one.day_id}#visit-${one.booking_id}`} className="flex min-h-11 items-center text-sm font-semibold text-app-link hover:underline">Reminder of {dayOf(one.at)}</Link></li>)}</ul></details>
  );
}

/** Pantopus's Crew Days: what waits for an answer, and what the pilot is judged by. */
export default function AdminCrewDays() {
  const [tab, setTab] = useState<Tab>('queue');
  const [queue, setQueue] = useState<Queue | null>(null);
  const [list, setList] = useState<crewDays.AdminCrewDayList | null>(null);
  const [problem, setProblem] = useState('');
  const [answering, setAnswering] = useState<crewDays.AdminCrewDayRequest | null>(null);
  const [text, setText] = useState('');
  // A case by its number, closed ones too. Null: the whole list.
  const [found, setFound] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const [looking, setLooking] = useState(false);
  const asked = useRef(0);
  const router = useRouter();
  const alarms = useAlarms();
  // The number in the address, as in the link of an alarm: that case stands here, also after signing in and after a reload.
  const wanted = useSearchParams().get('find')?.trim() ?? '';
  const load = useCallback((next: Tab, number = '', /** Read again for the case that stands open: it stays, with its note, what was said about it and its lock. */ keep = false) => {
    setTab(next);
    setFound(number || null);
    // Only the newest question counts, and what was found before is not there to be decided on by mistake.
    asked.current += 1;
    const mine = asked.current;
    if (number) { setLooking(true); if (!keep) setList((now) => now && { ...now, items: [] }); } else setLooking(false);
    const failed = (error: unknown) => { if (asked.current !== mine) return; setLooking(false); setProblem(apiError(error).message); };
    if (next !== 'queue') { crewDays.adminList(next, number || undefined).then((r) => { if (asked.current !== mine) return; setList(r); setLooking(false); setProblem(''); }).catch(failed); return; }
    Promise.all([crewDays.adminList('problems'), crewDays.adminList('waiting'), crewDays.adminList('requests')]).then(async ([problems, waiting, requests]) => {
      // An older server doesn't know this list, and would answer with another.
      const payments = problems.counts.payments ? (await crewDays.adminList('payments')).items as crewDays.AdminCrewDayVisit[] : [];
      if (asked.current !== mine) return;
      setList(problems);
      setQueue({ problems: problems.items as Queue['problems'], payments: payments.filter((visit) => visit.proof || visit.payment_waits?.unanswered), waiting: waiting.items as Queue['waiting'], requests: requests.items as Queue['requests'] });
      setProblem('');
    }).catch(failed);
  }, []);
  const began = useRef(false);
  useEffect(() => {
    // A test alarm carries a number too, and no case stands behind it.
    if (/^test-/i.test(wanted)) { router.replace('/app/admin/crew-days/alarms'); return; }
    if (wanted) { setFind(wanted); load('problems', wanted); } else if (!began.current) load('queue');
    began.current = true;
  }, [wanted, load, router]);
  /** Another list: the number leaves the address, or a reload would bring its case back. */
  const go = (next: Tab) => { if (wanted) router.replace(HREF, { scroll: false }); load(next); };
  const search = (number: string) => { if (number && number !== wanted) router.replace(`${HREF}?find=${encodeURIComponent(number)}`, { scroll: false }); else load('problems', number); };
  const answer = async () => {
    if (!answering) return;
    try { await crewDays.adminAnswerRequest(answering.id, { action: 'no_crew', note: text.trim() }); setAnswering(null); load(tab); } catch (error) { toast.error(apiError(error).message); }
  };
  if (!list) return problem ? <Problem>{problem}</Problem> : <p role="status" className="text-sm text-app-text-secondary">Loading…</p>;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold text-app-text">Street days</h2><Link href="/app/admin/crew-days/prepare" className={`${secondaryButton} !w-auto`}>Set one up for a crew</Link></div>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Crew Days">{TABS.filter(([key]) => key !== 'payments' || list.counts.payments !== undefined).map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => go(key)} className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${tab === key ? 'border-primary-600 bg-app-info-bg text-app-text' : 'border-app-border-strong text-app-text-secondary'}`}>{label} {key === 'queue' ? list.counts.problems + list.counts.waiting + (queue ? queue.payments.length + unheard(queue).length : 0) : list.counts[key]}</button>)}</div>
      {problem && <Problem>{problem}</Problem>}
      {tab === 'problems' && list.tab === tab && list.staff && (
        <form role="search" className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); search(find.trim()); }}>
          <div className="min-w-[min(14rem,100%)] flex-1"><Field label="Find a case by its number" hint="Closed ones too.">{(p) => <TextInput {...p} autoComplete="off" autoCapitalize="characters" value={find} placeholder="CD-1F2E-3D4C" onChange={(e) => setFind(e.target.value)} />}</Field></div>
          <button type="submit" className={`${secondaryButton} !w-auto mb-6`} disabled={!find.trim()}>Find it</button>{found && <button type="button" className={`${quietButton} mb-6`} onClick={() => { setFind(''); go('problems'); }}>Show all</button>}</form>
      )}
      {found && list.tab === tab && list.items.length > 0 && <p role="status" className="text-sm font-semibold text-app-text">{list.items.length} {list.items.length === 1 ? 'case' : 'cases'} found.</p>}
      {found && list.tab === tab && <AlarmOfCase key={found} number={found} alarms={alarms} onTold={() => load('problems', found)} />}
      {list.tab === tab && list.items.length === 0 && <p role="status" className="py-6 text-center text-sm text-app-text-secondary">{looking ? 'Looking…' : problem ? '' : found ? `No case has the number ${found}.` : 'Nothing here.'}{found && !looking && !problem && <Link href="/app/admin/crew-days/alarms" className={`${quietButton} mx-auto mt-1 flex w-fit`}>See the alarms</Link>}</p>}
      {list.tab === tab && list.items.map((item) => {
        if (tab === 'problems' || tab === 'payments') return <VisitCase key={item.id} visit={item as crewDays.AdminCrewDayVisit} staff={list.staff} onChange={() => load(tab, found ?? '', true)} />;
        if (tab === 'requests') {
          const request = item as crewDays.AdminCrewDayRequest;
          return <Card key={request.id}><p className="font-semibold text-app-text">{request.title}, {request.city}</p><p className="text-sm text-app-text-secondary">{request.months.join(', ')}{request.note ? `. ${request.note}` : ''}</p><p className="text-sm text-app-text-secondary">{request.crews_told ? `${request.crews_told} local ${request.crews_told === 1 ? 'crew' : 'crews'} told, ${request.crews_started} setting up a day, ${request.crews_passed} passed` : 'No crew asked yet.'}{request.next_update ? ` ${request.next_update.text}.` : ''}</p>{request.status === 'requested' ? <div className="mt-3 flex flex-wrap gap-2"><Link href={matchHref(request.id)} className={`${primaryButton} !w-auto`}>Match it to crews</Link><button type="button" className={`${secondaryButton} !w-auto`} onClick={() => { setText(''); setAnswering(request); }}>Close: no crew this time</button></div> : <p className="mt-1 text-sm text-app-text-secondary">Answered</p>}</Card>;
        }
        const day = item as crewDays.AdminCrewDayCard;
        return <Link key={day.id} href={`/app/admin/crew-days/d/${day.id}`} className="block rounded-2xl border border-app-border bg-app-surface p-4 hover:bg-app-hover"><span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-app-text">{day.title}</span><Chip tone={day.state.tone}>{day.state.label}</Chip></span><span className="block text-sm leading-5 text-app-text-secondary">{[day.crew?.name, day.city, day.date_text, `${day.committed} of ${day.capacity} homes`].filter(Boolean).join(', ')}</span>{day.still_working && <span className="mt-1 block text-sm font-semibold leading-5 text-app-text">{day.still_working.text}</span>}</Link>;
      })}
      {tab === 'queue' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start lg:gap-10">
          <div className="space-y-6">
            <AlarmsWaiting now={alarms.now} unread={alarms.unread} />
            <DutyList linked duty={(list?.duty ?? []).filter(needsSomebody)} staff={list?.staff} onDuty={() => load('queue')} />
            {queue && <QueueList queue={queue} />}
            <SeasonsNotKnown seasons={list.seasons_not_known} />
            <UnusedPhotos found={list.photos_not_named} />
            <AdminSponsors />
            <DutyList linked duty={(list?.duty ?? []).filter((one) => !needsSomebody(one))} staff={list?.staff} onDuty={() => load('queue')} />
          </div>
          <div className="space-y-4">
            <AlarmsLink now={alarms.now} unread={alarms.unread} />
            <Exposure />
            <PayoutsLink />
            <LinkAgainCard />
            <PilotLink />
            <EconomicsLink />
            <MoneyCheckLink />
            <JourneyLink />
            <WhatIfLink />
            <RiskLink />
            <h3 className="text-base font-bold text-app-text">The pilot so far</h3>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2">{NUMBERS.map(([key, label, kind]) => <div key={key} className="rounded-xl border border-app-border bg-app-surface p-3"><dt className="text-xs leading-4 text-app-text-secondary">{label}</dt><dd className="mt-0.5 text-lg font-bold tabular-nums text-app-text">{kind === 'money' ? formatCents(list.summary[key]) : kind === 'min' ? `${list.summary[key]} min` : list.summary[key]}</dd></div>)}</dl>
          </div>
        </div>
      )}
      <BottomSheet open={answering !== null} onClose={() => setAnswering(null)} title="Close this request?"><div className="space-y-4 pb-4"><p className="text-sm leading-5 text-app-text-strong">It ends the request, and whoever asked hears that no crew comes this time. To keep looking, use Match it to crews instead.</p><Field label="A note to whoever asked">{(p) => <TextArea {...p} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />}</Field><button type="button" className={primaryButton} disabled={!text.trim()} onClick={() => void answer()}>Close it and tell them</button></div></BottomSheet>
    </section>
  );
}

/** One day for Pantopus: its offer, its money, every visit, and the minutes a person writes down. */
export function AdminCrewDay({ dayId }: { dayId: string }) {
  const [page, setPage] = useState<crewDays.AdminCrewDayDetail | null>(null);
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [pilot, setPilot] = useState<Record<string, string>>({});
  const take = (next: crewDays.AdminCrewDayDetail) => { setPage(next); setPilot(Object.fromEntries(Object.entries(next.day.pilot ?? {}).map(([k, v]) => [k, String(v ?? '')]))); };
  const load = useCallback(() => { crewDays.adminDay(dayId).then(take).catch((error) => setProblem(apiError(error).message)); }, [dayId]);
  useEffect(load, [load]);
  const run = async (key: string, call: () => Promise<crewDays.AdminCrewDayDetail>) => { setBusy(key); setProblem(''); try { take(await call()); setNote(''); } catch (error) { setProblem(apiError(error).message); } setBusy(''); };
  // From the queue: straight to the visit it named, once the day is drawn.
  const arrived = Boolean(page);
  useEffect(() => { if (arrived && window.location.hash.startsWith('#visit-')) { const at = document.getElementById(window.location.hash.slice(1)); at?.scrollIntoView(); at?.focus({ preventScroll: true }); } }, [arrived]);
  if (!page) return <div className="p-4">{problem ? <Problem>{problem}</Problem> : <p role="status" className="text-sm text-app-text-secondary">Loading…</p>}</div>;
  const { day, money, visits } = page;
  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4">
      <Link href="/app/admin/crew-days" className={`${quietButton} -ml-3`}>Back to Crew Days</Link>
      <div><h1 className="text-2xl font-bold text-app-text">{day.title}</h1><p className="text-sm text-app-text-secondary">{[day.crew?.name, day.date_text, day.window_text].filter(Boolean).join(', ')}</p></div>
      <Card title={day.state.title} aside={<Chip tone={day.state.tone}>{day.state.label}</Chip>}>
        <Rows rows={[{ label: 'Crew', value: day.crew ? `${day.crew.name}: ${day.crew.verified ? 'documents verified' : 'documents not verified'}, ${day.crew.payouts_enabled ? 'payouts on' : 'no payouts'}` : 'Unknown' }, { label: 'Goes ahead', value: day.commitment === 'guaranteed' ? 'Guaranteed' : `With ${day.min_homes} homes by ${day.decide_by_text}` }, { label: 'Homes', value: `${day.committed} of ${day.capacity}` },
          ...day.price_options.map((o) => ({ label: o.label, value: o.needs_look ? 'Private quote' : dollars(o.price_cents ?? 0) })), ...day.add_ons.map((o) => ({ label: `Extra: ${o.label}`, value: o.needs_look ? 'Private quote' : dollars(o.price_cents ?? 0) })), { label: 'Included', value: day.included.join('; ') || 'Nothing listed' }, { label: 'Before the visit', value: day.prep_note || 'Nothing' }]} />
      </Card>
      {day.status === 'pending_review' && <Card title="Open this day?"><div className="space-y-3"><Field label="Note to the crew" hint="Needed when you ask for changes.">{(p) => <TextArea {...p} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}</Field><Problem>{problem}</Problem><div className="flex gap-2.5"><button type="button" className={primaryButton} disabled={Boolean(busy)} onClick={() => void run('yes', () => crewDays.adminReview(day.id, true, note.trim()))}><Busy on={busy === 'yes'}>Approve and open</Busy></button><button type="button" className={secondaryButton} disabled={Boolean(busy) || !note.trim()} onClick={() => void run('no', () => crewDays.adminReview(day.id, false, note.trim()))}><Busy on={busy === 'no'}>Ask for changes</Busy></button></div></div></Card>}
      <Card title="Money">{!noSums(money) && <Rows rows={([['Homes pay', money.customer_total_cents], ...(money.commission_cents === undefined || money.card_fee_cents === undefined ? [['Pantopus fee and card fees', money.fee_cents]] : [['Pantopus fee', money.commission_cents], ['Card fees the crew pays', money.card_fee_cents]]) as [string, number][], ...(money.tax_withheld_cents && money.tax_withheld_cents > 0 ? [[TAX_WITHHELD, money.tax_withheld_cents] as [string, number]] : []), ['Projected to the crew', money.projected_net_cents], ['Collected', money.collected_cents], ['Awaiting payout', money.awaiting_payout_cents], ['Paid out', money.paid_out_cents], ['Refunded', money.refunded_cents]] as const).map(([label, cents]) => ({ label, value: formatCents(cents) }))} />}{money.working?.text && <p className="mt-2 text-sm leading-5 text-app-text-secondary">{money.working.text}</p>}{money.waiting?.text && <p className="mt-2 text-sm leading-5 text-app-text-secondary">{money.waiting.text}</p>}</Card>
      <Link href={`/app/admin/crew-days/economics?day=${day.id}`} className={`${secondaryButton} !w-auto`}>What this day leaves Pantopus</Link>
      <AdminSponsors key={day.id} day={day} />
      <Card title="Pilot notes"><form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setBusy('pilot'); crewDays.adminPilot(day.id, { travel_minutes_saved: Number(pilot.travel_minutes_saved || 0), support_minutes: Number(pilot.support_minutes || 0), outreach_minutes: Number(pilot.outreach_minutes || 0), note: pilot.note || '' }).then(() => toast.success('Saved.')).catch((error) => toast.error(apiError(error).message)).finally(() => setBusy('')); }}>
        <div className="grid gap-3 sm:grid-cols-3">{([['travel_minutes_saved', 'Crew travel saved, min'], ['support_minutes', 'Support, min'], ['outreach_minutes', 'Outreach, min']] as const).map(([key, label]) => <Field key={key} label={label}>{(p) => <TextInput {...p} type="number" min={0} value={pilot[key] ?? ''} onChange={(e) => setPilot({ ...pilot, [key]: e.target.value })} />}</Field>)}</div>
        <Field label="What the crew said">{(p) => <TextArea {...p} rows={2} maxLength={1000} value={pilot.note ?? ''} onChange={(e) => setPilot({ ...pilot, note: e.target.value })} />}</Field><button type="submit" className={`${secondaryButton} !w-auto`} disabled={Boolean(busy)}>Save notes</button></form></Card>
      {page.gates === null ? <p className="text-sm leading-5 text-app-text-secondary">We couldn&apos;t read whether this day may take new homes.</p> : <Gates gates={page.gates ?? []} title="Before this day takes new homes" />}
      <DutyList duty={page.duty ?? []} staff={page.staff} onDuty={load} />
      {page.line === null ? <p className="text-sm leading-5 text-app-text-secondary">We couldn&apos;t read this day&apos;s waiting line.</p> : page.line && <AdminLine line={page.line} visits={visits} onChange={(line) => setPage((now) => now && { ...now, line })} />}
      <h2 className="text-lg font-bold text-app-text">Visits {visits.length}</h2>
      {visits.map((visit) => <div key={visit.id} id={`visit-${visit.id}`} tabIndex={-1} className="scroll-mt-20 outline-none"><VisitCase visit={visit} staff={page.staff} onChange={load} /></div>)}
      {['open', 'in_progress', 'pending_review', 'awaiting_crew'].includes(day.status) && <Card title="Call off this day"><div className="space-y-3"><Field label="Why, for the crew and the homes">{(p) => <TextArea {...p} rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />}</Field><Problem>{problem}</Problem><button type="button" className={secondaryButton} disabled={Boolean(busy) || !note.trim()} onClick={() => { if (window.confirm('Call off this day? Every home is told and nobody is charged.')) void run('cancel', () => crewDays.adminCancel(day.id, note.trim())); }}><Busy on={busy === 'cancel'}>Call it off</Busy></button></div></Card>}
    </div>
  );
}

/** What a day for a street that asked still leaves open: everything but the work and the street. */
const OF_ITS_OWN = ['service_date', 'capacity', 'commitment', 'min_homes', 'decide_by', 'show_count', 'discoverable', 'rain_date', 'tax_rate_bp'];

/** A day set up for a verified crew, which approves it before anyone can open the link. */
export function PrepareCrewDay({ requestId = null }: { requestId?: string | null }) {
  const router = useRouter();
  const [crew, setCrew] = useState('');
  // For a street that asked: the work and the place are its own, and the day answers it once the crew says yes.
  const [request, setRequest] = useState<crewDays.AdminCrewDayMatch | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => { if (requestId) crewDays.adminMatch(requestId).then((r) => setRequest(r.request)).catch((error) => setProblem(apiError(error).message)); }, [requestId]);
  const services: crewDays.CrewDayList['services'] = [['gutter_cleaning', 'Gutter cleaning'], ['leaf_cleanup', 'Leaf cleanup'], ['roof_moss', 'Roof moss'], ['window_washing', 'Window washing'], ['pressure_washing', 'Pressure washing'], ['holiday_lights', 'Holiday lights'], ['other', 'Something else']].map(([key, label]) => ({ key, label, day_title: label, included: [] }));
  const place = request?.set_up;
  const back = <Link href={requestId ? `/app/admin/crew-days/requests/${encodeURIComponent(requestId)}` : '/app/admin/crew-days'} className={`${quietButton} -ml-3`}>{requestId ? 'Back to the request' : 'Back to Crew Days'}</Link>;
  // Without its street no form: a day sent from here would answer nothing.
  if (requestId && !place) return <div className="mx-auto max-w-2xl space-y-5 p-4">{back}<h1 className="text-2xl font-bold text-app-text">Set up a day for a crew</h1>{problem ? <Problem>{problem}</Problem> : request ? <StateCard tone="info" title="No day can be set up now" heading="h2" body={request.set_up_text ?? 'Set one up from Crew Days. It won\'t answer this request by itself.'} /> : <p role="status" className="text-sm text-app-text-secondary">Loading…</p>}</div>;
  const gutters = ['Clears every gutter by hand', 'Flushes each downspout', 'Hauls away the debris'];
  const { months: _months, ...where } = place ?? { months: [] };
  const service = place?.service ?? 'gutter_cleaning';
  return (
    <div className="mx-auto max-w-2xl space-y-5 p-4">
      {back}
      <div><h1 className="text-2xl font-bold text-app-text">Set up a day for a crew</h1><p className="mt-1 text-sm leading-5 text-app-text-secondary">For a verified crew. It checks the date, homes, scope, price and fee, and nobody can open the link until it says yes.</p></div>
      {place && <Card title="For a street that asked"><Rows rows={[{ label: 'Work', value: request.service_label }, { label: 'Street', value: `${place.street_label}, ${place.city}` }, { label: 'When', value: request.months_text }]} /><p className="mt-2 text-[0.8125rem] leading-5 text-app-text-secondary">Once the crew says yes, this answers the request and its homes get their invitation.</p></Card>}
      <Card><Field label="The crew's business username">{(p) => <TextInput {...p} autoCapitalize="none" value={crew} onChange={(e) => setCrew(e.target.value)} placeholder="mikes_gutters" />}</Field></Card>
      <DayForm businessId="" pantopus start={{ ...blankForm(service, service === 'gutter_cleaning' ? gutters : []), ...where }} editable={place ? OF_ITS_OWN : null} list={{ services, usual_prices: [], fee_pct: null, limits: { capacity: 8, horizon_days: 30, decide_before_hours: 48 } }} submitLabel="Send to the crew"
        onSubmit={async (form) => { const { id } = await crewDays.adminPrepare({ ...form, crew: crew.trim(), ...(requestId ? { request_id: requestId } : {}) }); router.replace(`/app/admin/crew-days/d/${id}`); }} />
    </div>
  );
}
