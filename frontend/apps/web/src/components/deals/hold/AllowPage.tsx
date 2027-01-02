'use client';

// "Reserve one match for me" (07A), and apart from it "Allow one automatic hold" (07B): for one search, once (09-commitment-contract.md, section 10; the rules
// are in 13-spending-rules.md). Nothing is chosen when it opens. The exact words are read before they sign in again, and what is kept is what they read.
// Nothing here holds a card: only the server does, later, and only for what stands in those words. For a task (21-hiring-hold-contract.md, section 12) it books one helper: its first
// yes was "Handle everything", so it opens on the second.

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { dealHolds } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, QUIET_BUTTON, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import VerifyCard from '@/components/verify/VerifyCard';
import { forgetWayBack } from '@/components/verify/wayBack';
import { useMe } from '@/lib/me';
import { useAnyDeal } from '@/lib/takenCareOf';
import { useDealsChanged } from '../DealControls';
import { useDealPage } from '../guard';
import { useDeal } from '../DealView';
import { DEAL_KEY } from '../keys';
import { Choice, Dollars, FIELDS, FieldRow, InfoCard, Lines, Note, OpenRow, centsOf } from '../parts';
import { dropDraft, readDraft, saveDraft } from '../drafts';
import { dealPath } from '../paths';
import { useNotices } from '../useNotices';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf, statusOf } from '../words';
import ExactWords from './ExactWords';
import HoursFields, { bareHours, hasAnyTime, hoursText, nightLine } from './HoursFields';
import { allowForTaskPath, allowPath, instructionsPath } from './paths';
import TakeBack from './TakeBack';

/** What was read is no longer so: it is read again, and they choose anew. */
const STALE = ['SEARCH_CHANGED', 'TEXT_CHANGED', 'CARD_NOT_FOUND', 'CARD_NOT_CREDIT', 'SEARCH_PAUSED', 'SEARCH_OVER', 'AGREED', 'HOLD_OPEN', 'RESTING', 'REPEATS'];
type Step = 'reserve' | 'hold' | 'hours' | 'words';
/** Where a task's refusal can be changed, for a server that doesn't say it. Everything else is as it is. */
const FIX: Record<string, 'instructions' | 'task'> = { LIMIT_MISSING: 'instructions', NOT_HANDLING: 'instructions', TASK_CHANGED: 'instructions', SCOPE_UNSAID: 'task', NO_TIME: 'task' };
/** What the apps say around it, until the server does. */
const TASK_WORDS = { confirm: 'Allow one booking', allowed: 'Allowed, once. I tell you as soon as somebody is booked.', taken_back: 'Taken back. I reserve one helper, and you pay to book.' };

/** What was typed when they left to get verified: on this device alone, and once. The yes itself is never kept. */
interface KeptChoice { revision: number; card: string | null; purchase: string; month: string; hours: dealHolds.HoldHours }

function Sheets({ user, dealId, back, sheet, notice, onNotice, onAgain }: { user: string | null; dealId: string; /** Where they came from. */ back: string; sheet: dealHolds.HoldSheet; /** Why they choose anew: it outlives the sheet it was said on. */ notice: string | null; onNotice: (words: string | null) => void; onAgain: () => Promise<dealHolds.HoldSheet | null> }) {
  const router = useRouter();
  const changed = useDealsChanged();
  const offline = !useOnlineStatus().isOnline;
  const { reserve, hold, labels } = sheet;
  const task = sheet.for === 'task';
  const first: Step = reserve ? 'reserve' : 'hold';
  /** This very page, as they come back to it from getting verified, and what they had typed before that was asked. */
  const from = useSearchParams().get('task');
  const here = from ? allowForTaskPath(dealId, from) : allowPath(dealId);
  const name = `allow.${dealId}`;
  const keep = () => { if (user) saveDraft<KeptChoice>(name, user, { revision: sheet.revision, card, purchase, month, hours }); };
  const gigId = useDeal(dealId, task && !!sheet.blocked).data?.terms.gig_id ?? null;
  const [step, setStep] = useState<Step>(first);
  // By hand is what it opens with, every time.
  const [one, setOne] = useState(false);
  const [automatic, setAutomatic] = useState(false);
  const [kept] = useState(() => { const was = user ? readDraft<KeptChoice>(`allow.${dealId}`, user)?.data : null; return was?.revision === sheet.revision ? was : null; });
  useEffect(() => { if (!sheet.blocked) { dropDraft(`allow.${dealId}`); forgetWayBack(); } }, [sheet.blocked, dealId]);
  const [card, setCard] = useState<string | null>(kept?.card ?? null);
  const [purchase, setPurchase] = useState(kept?.purchase ?? String(hold.per_purchase.cents / 100));
  const [month, setMonth] = useState(kept?.month ?? String(hold.month.cents / 100));
  const [hours, setHours] = useState(() => kept?.hours ?? bareHours(hold.hours));
  const [words, setWords] = useState<{ choice: dealHolds.HoldChoice; read: dealHolds.HoldWords } | null>(null);
  const [busy, setBusy] = useState<'words' | 'allow' | null>(null);
  const [problem, setTrouble] = useState<string | null>(null);
  const setProblem = (words: string | null) => { setTrouble(words); if (!words) onNotice(null); };
  const moved = useRef(false);
  // The next sheet begins at its title, with the keyboard too.
  useEffect(() => { if (!moved.current) return; window.scrollTo({ top: 0 }); document.getElementById(step === 'hours' ? 'hold-hours' : 'hold-title')?.focus({ preventScroll: true }); }, [step]);
  const go = (next: Step, keep = false) => { moved.current = true; if (!keep) setProblem(null); setStep(next); };

  const chosenCard = hold.cards.find((one_) => one_.id === card && one_.can) ?? null;
  const [purchaseCents, monthCents] = [centsOf(purchase), centsOf(month)];
  const wrongPurchase = !purchaseCents || purchaseCents < 100 ? 'Check this amount.' : purchaseCents > hold.per_purchase.most_cents ? `At most ${hold.per_purchase.text}.` : undefined;
  const wrongMonth = !monthCents || monthCents < 100 ? 'Check this amount.' : monthCents > hold.month.most_cents ? `At most ${hold.month.text}.` : purchaseCents && monthCents < purchaseCents ? labels?.too_little ?? 'The month can’t be less than one purchase.' : undefined;

  const isStale = (error: unknown) => STALE.includes(codeOf(error) ?? '') || (task && statusOf(error) === 409);
  /** The very words for what they chose. Reading them allows nothing. */
  const readWords = async (withHold: boolean) => {
    if (busy || offline) return;
    if (withHold && (!chosenCard || wrongPurchase || wrongMonth || !purchaseCents || !monthCents)) { setProblem(!chosenCard ? 'Choose a card first.' : 'Check the amounts above first.'); return; }
    const choice: dealHolds.HoldChoice = { revision: sheet.revision, reserve: true, hold: withHold && chosenCard && purchaseCents && monthCents ? { card_id: chosenCard.id, per_purchase_cents: purchaseCents, month_cents: monthCents, text_version: hold.text_version, hours } : null };
    setBusy('words'); setProblem(null);
    try {
      const read = await dealHolds.readHoldWords(dealId, choice);
      setWords({ choice, read }); go('words');
    } catch (error) {
      if (isStale(error)) { onNotice(reasonOf(error)); await onAgain(); go(first, true); } else setProblem(isRefusal(error) ? reasonOf(error) : NOT_LOADED);
    } finally { setBusy(null); }
  };
  const allow = async (proof: string) => {
    if (!words) return;
    setBusy('allow'); setProblem(null);
    const done = () => { changed(); toast.success(words.choice.hold ? labels?.allowed ?? (task ? TASK_WORDS.allowed : 'Allowed, once. I tell you as soon as something is held.') : 'I may reserve one. I ask before anything is held on your card.'); router.replace(dealPath(dealId)); };
    try {
      await dealHolds.allowHold(dealId, words.choice, words.read.text_key, proof);
      done();
    } catch (error) {
      // The words they read are not the ones that count any more: nothing was allowed, and they choose anew.
      const stale = isStale(error);
      if (stale) onNotice(reasonOf(error));
      const now = await onAgain();
      if (isRefusal(error)) {
        if (stale) { setWords(null); go(first, true); } else setProblem(reasonOf(error));
      // Only the answer may have got lost: what stands now says so. A new try takes a new proof.
      } else if (now?.given?.state === (words.choice.hold ? 'hold' : 'reserve') && sheet.given?.state !== now.given.state) done();
      else setProblem(NOT_CONFIRMED);
    } finally { setBusy(null); }
  };

  const off = busy !== null || offline;
  const said = (
    <>
      {problem ?? notice ? <InfoCard tone="warn" title={problem ?? notice ?? ''} status testId="hold.problem" /> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
    </>
  );
  if (step === 'hours') return <HoursFields words={hold.hours} value={hours} onSave={(next) => { setHours(next); go('hold'); }} onBack={() => go('hold')} />;
  if (step === 'words' && words) return (
    <ExactWords read={words.read} heading={labels?.words} title={task ? labels?.proof ?? 'Allow one automatic booking' : words.choice.hold ? labels?.proof ?? 'Allow one automatic hold' : 'Let Pantopus reserve one'} confirm={task ? labels?.confirm ?? TASK_WORDS.confirm : words.choice.hold ? labels?.confirm ?? 'Allow one hold' : 'Allow it'} saving={busy === 'allow'} off={off} onProof={(proof) => { void allow(proof); }} onBack={() => go(words.choice.hold ? 'hold' : first)}>{said}</ExactWords>
  );
  /** By hand again, while something stands: that is asked first, as "Take this back" is. */
  const endFirst = async () => {
    const stands = sheet.given?.take_back;
    if (!stands || busy || !(await askFirst({ title: stands.confirm.title, description: stands.confirm.body, confirmLabel: stands.confirm.yes, cancelLabel: stands.confirm.no }))) return;
    setBusy('words'); setProblem(null);
    try { await dealHolds.takeBackHold(dealId); changed(); toast.success(labels?.taken_back ?? TASK_WORDS.taken_back); router.replace(back); } catch (error) { setProblem(isRefusal(error) ? reasonOf(error) : NOT_CONFIRMED); await onAgain(); } finally { setBusy(null); }
  };
  const byHand = sheet.given ? <button type="button" onClick={() => { void endFirst(); }} disabled={off} className={`w-full ${QUIET_BUTTON}`} data-testid="hold.askFirst">{hold.ask}</button>
    : <Link href={back} className={`w-full text-center ${QUIET_BUTTON}`} data-testid="hold.askFirst">{hold.ask}</Link>;
  // What stands, and what they allowed with it: over the first of the steps.
  const given = (
    <>
      {sheet.given ? <TakeBack dealId={dealId} permission={sheet.given} done={labels?.taken_back ?? (task ? TASK_WORDS.taken_back : undefined)} onChanged={() => { changed(); void onAgain(); }} /> : null}
      {sheet.given?.text ? <div className={FIELDS}><OpenRow label="What you allowed" value="" testId="hold.given"><p className="whitespace-pre-line break-words px-1 text-[15px] leading-6 text-app-text">{sheet.given.text}</p></OpenRow></div> : null}
    </>
  );
  // This task can't have one, or not now: the line in the place of everything that would be chosen.
  const no = task ? sheet.blocked ?? hold.blocked ?? null : null;
  if (no) {
    const fix = no.fix !== undefined ? no.fix : FIX[no.code] ?? null;
    return (
      <div className="space-y-4" data-testid="hold.taskBlocked">
        <h2 id="hold-title" tabIndex={-1} className="px-1 text-[22px] font-bold leading-8 text-app-text outline-none [overflow-wrap:anywhere]">{hold.title}</h2>
        {given}
        {no.needs?.length ? <VerifyCard blocked={no} back={here} onLeave={keep} /> : <InfoCard tone="warn" title={no.line} status testId="hold.blocked" />}
        {said}
        <div className="space-y-2.5">
          {fix === 'instructions' ? <Link href={instructionsPath(dealId)} className={`w-full text-center ${FILLED_BUTTON}`} data-testid="hold.fix">{labels?.change ?? 'Change instructions'}</Link>
            : fix === 'task' && gigId ? <Link href={`/app/gigs/${encodeURIComponent(gigId)}/edit`} className={`w-full text-center ${FILLED_BUTTON}`} data-testid="hold.fix">Change the task</Link> : null}
          <Link href={dealPath(dealId)} className={`w-full text-center ${QUIET_BUTTON}`} data-testid="hold.backToDeal">Back to your instructions</Link>
        </div>
      </div>
    );
  }
  // After two late cancellations: nothing about a card is asked, and reserving one goes on.
  if (step === 'hold' && hold.blocked) return (
    <div className="space-y-4" data-testid="hold.resting">
      <h2 id="hold-title" tabIndex={-1} className="px-1 text-[22px] font-bold leading-8 text-app-text outline-none [overflow-wrap:anywhere]">{hold.title}</h2>
      <InfoCard tone="warn" title={hold.blocked.line} testId="hold.restingLine" />
      {said}
      <div className="space-y-2.5">
        <button type="button" onClick={() => { void readWords(false); }} disabled={off} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="hold.askFirst">{busy === 'words' ? 'One moment…' : hold.ask}</button>
        <button type="button" onClick={() => go('reserve')} disabled={busy !== null} className={`w-full justify-center ${TEXT_BUTTON}`}>Back</button>
      </div>
    </div>
  );
  if (step === 'hold') return (
    <div className="space-y-4" data-testid="hold.hold">
      <h2 id="hold-title" tabIndex={-1} className="px-1 text-[22px] font-bold leading-8 text-app-text outline-none [overflow-wrap:anywhere]">{hold.title}</h2>
      {task ? given : null}
      <div className={FIELDS}>
        <OpenRow label="Payment method" value={chosenCard?.label ?? (hold.no_card ? 'None that fits' : 'Choose')} startOpen testId="hold.card">
          <div role="radiogroup" aria-label="Payment method" className="space-y-2.5">
            {hold.cards.map((one_) => <Choice key={one_.id} type="radio" name="hold-card" on={card === one_.id} disabled={!one_.can} title={one_.label} line={one_.can ? card === one_.id ? one_.line : undefined : one_.why} onChange={() => { setProblem(null); setCard(one_.id); }} testId={`hold.card.${one_.id}`} />)}
          </div>
          {hold.no_card ? <Note testId="hold.noCard">{hold.no_card} <Link href="/app/settings/payments?tab=methods" className={TEXT_BUTTON}>Your cards</Link></Note> : null}
        </OpenRow>
        <FieldRow label={labels?.per_purchase ?? 'Per purchase'} note={`${hold.per_purchase.text} at most. You can choose less.`} hint={wrongPurchase}>{(id) => <Dollars id={id} value={purchase} onChange={setPurchase} testId="hold.purchase" />}</FieldRow>
        <FieldRow label={labels?.month ?? 'Monthly cap'} note={`${hold.month.text} at most.`} hint={wrongMonth}>{(id) => <Dollars id={id} value={month} onChange={setMonth} testId="hold.month" />}</FieldRow>
      </div>
      <Lines rows={[{ label: 'Used this month', value: hold.used.text }, { label: 'Hours', value: hoursText(hours), onPress: () => go('hours'), testId: 'hold.openHours' }]} />
      <Note testId="hold.about">{hold.hours.about ?? hold.hours.line}</Note>
      {hold.hours.any && hasAnyTime(hours) ? <InfoCard tone="warn" title={hold.hours.any.title} line={hold.hours.any.line} testId="hold.anyLine" /> : nightLine(hold.hours, hours) ? <InfoCard tone="warn" title={nightLine(hold.hours, hours) ?? ''} testId="hold.nightLine" /> : null}
      <Choice on={automatic} title={hold.option.title} line={hold.option.line} onChange={(on) => { setProblem(null); setAutomatic(on); }} testId="hold.option" />
      {hold.notes.filter((note) => note.key !== 'hours' || !hold.hours.about).map((note) => (note.title ? <InfoCard key={note.line} tone="plain" title={note.title} line={note.line} /> : <Note key={note.line}>{note.line}</Note>))}
      {hold.used.line ? <InfoCard tone="warn" title={hold.used.line} testId="hold.monthLine" /> : null}
      {said}
      <div className="space-y-2.5">
        <button type="button" onClick={() => { void readWords(true); }} disabled={off || !automatic} aria-describedby={automatic ? undefined : 'hold-why-not'} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="hold.allow">{busy === 'words' && automatic ? 'One moment…' : hold.allow}</button>
        {automatic ? null : <p id="hold-why-not" className="px-1 text-center text-[14px] leading-5 text-app-text-secondary">Choose “{hold.option.title}” first.</p>}
        {/* For a task nothing is sent: it goes on as "Handle everything" is. */}
        {task ? byHand : <>
          <button type="button" onClick={() => { void readWords(false); }} disabled={off} className={`w-full ${QUIET_BUTTON}`} data-testid="hold.askFirst">{hold.ask}</button>
          <button type="button" onClick={() => go('reserve')} disabled={busy !== null} className={`w-full justify-center ${TEXT_BUTTON}`}>Back</button>
        </>}
      </div>
    </div>
  );
  if (!reserve) return null;
  return (
    <div className="space-y-4" data-testid="hold.reserve">
      <h2 id="hold-title" tabIndex={-1} className="px-1 text-[22px] font-bold leading-8 text-app-text outline-none [overflow-wrap:anywhere]">{reserve.title}</h2>
      {given}
      <Lines rows={reserve.rows} testId="hold.rows" />
      {sheet.blocked ? (
        <InfoCard tone="warn" title={sheet.blocked.line} status testId="hold.blocked"><Link href={['NOT_NEGOTIATING', 'KIND_MISSING', 'LIMIT_MISSING'].includes(sheet.blocked.code) ? `${dealPath(dealId)}/edit` : dealPath(dealId)} className={TEXT_BUTTON}>{['NOT_NEGOTIATING', 'KIND_MISSING', 'LIMIT_MISSING'].includes(sheet.blocked.code) ? 'Change search' : 'Your search'}</Link></InfoCard>
      ) : (
        <>
          <Choice on={one} title={reserve.option.title} line={reserve.option.line} onChange={(on) => { setProblem(null); setOne(on); }} testId="hold.one" />
          <InfoCard tone="plain" title={reserve.note.title} line={reserve.note.line} />
          <Note>{reserve.footer}</Note>
          {said}
          <div className="space-y-2.5">
            <button type="button" onClick={() => go('hold')} disabled={!one || off} aria-describedby={one ? undefined : 'hold-why-not'} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="hold.next">{reserve.next}</button>
            {one ? null : <p id="hold-why-not" className="px-1 text-center text-[14px] leading-5 text-app-text-secondary">Choose “{reserve.option.title}” first.</p>}
            {/* What stands already is only ended by "Take this back" above. */}
            {sheet.given ? null : <Link href={dealPath(dealId)} className={`w-full text-center ${QUIET_BUTTON}`} data-testid="hold.byHand">{reserve.ask}</Link>}
          </div>
        </>
      )}
      {sheet.blocked ? said : null}
    </div>
  );
}

export default function AllowPage({ dealId }: { dealId: string }) {
  const router = useRouter();
  const from = useSearchParams().get('task');
  const back = from ? `/app/gigs/${encodeURIComponent(from)}` : dealPath(dealId);
  const [notice, setNotice] = useState<string | null>(null);
  const allowed = useDealPage(useAnyDeal(), allowPath(dealId), dealPath(dealId));
  const read = useQuery({ queryKey: [...DEAL_KEY, dealId, 'hold'], queryFn: () => dealHolds.getHoldSheet(dealId), enabled: allowed, staleTime: 0, gcTime: 0, refetchOnWindowFocus: (now) => !!now.state.data?.blocked?.needs, retry: (count, error) => count < 1 && (statusOf(error) ?? 500) >= 500 });
  const me = useMe();
  // Verified on another device, or Stripe was done: it is said by a notice, and when they come back to the page.
  useNotices(allowed && !!read.data?.blocked?.needs, () => { void read.refetch(); });
  // Without its switch there is nothing here: back to the search, without a word about it.
  const none = read.isError && statusOf(read.error) === 404;
  useEffect(() => { if (none) router.replace(dealPath(dealId)); }, [none, router, dealId]);
  return (
    <PageFrame title={read.data?.labels?.page ?? 'Handle everything'} back={back} testId="hold.screen">
      {read.data && !me.isLoading ? <Sheets key={read.data.revision} user={me.data?.id ?? null} dealId={dealId} back={back} sheet={read.data} notice={notice} onNotice={setNotice} onAgain={async () => (await read.refetch()).data ?? null} />
        : read.isError && !none ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us. Nothing was allowed." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="hold.error" /> : <RowsWaiting rows={4} label="Loading" />}
    </PageFrame>
  );
}
