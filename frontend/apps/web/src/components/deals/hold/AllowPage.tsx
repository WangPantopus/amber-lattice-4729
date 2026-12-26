'use client';

// "Reserve one match for me" (07A), and apart from it "Allow one automatic hold" (07B): for one search, once (09-commitment-contract.md, section 10; the rules
// are in 13-spending-rules.md). Nothing is chosen when it opens. The exact words are read before they sign in again, and what is kept is what they read.
// Nothing here holds a card: only the server does, later, and only for what stands in those words.

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { auth, dealHolds } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import StepUpPasswordModal, { type StepUpRequest } from '@/components/settings/StepUpPasswordModal';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, FILLED_BUTTON, PageFrame, QUIET_BUTTON, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { useItemDeals } from '@/lib/takenCareOf';
import { useDealsChanged } from '../DealControls';
import { useDealPage } from '../guard';
import { DEAL_KEY } from '../keys';
import { Choice, Dollars, FIELDS, FieldRow, InfoCard, Lines, Note, OpenRow, centsOf } from '../parts';
import { dealPath } from '../paths';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf, statusOf } from '../words';
import HoursFields, { rangeText, sameHours } from './HoursFields';
import { allowPath } from './paths';
import TakeBack from './TakeBack';

/** What was read is no longer so: it is read again, and they choose anew. */
const STALE = ['SEARCH_CHANGED', 'TEXT_CHANGED', 'CARD_NOT_FOUND', 'CARD_NOT_CREDIT', 'SEARCH_PAUSED', 'SEARCH_OVER', 'AGREED', 'HOLD_OPEN', 'RESTING', 'REPEATS'];
type Step = 'reserve' | 'hold' | 'hours' | 'words';

function Sheets({ dealId, sheet, notice, onNotice, onAgain }: { dealId: string; sheet: dealHolds.HoldSheet; /** Why they choose anew: it outlives the sheet it was said on. */ notice: string | null; onNotice: (words: string | null) => void; onAgain: () => Promise<dealHolds.HoldSheet | null> }) {
  const router = useRouter();
  const changed = useDealsChanged();
  const offline = !useOnlineStatus().isOnline;
  const { reserve, hold } = sheet;
  const [step, setStep] = useState<Step>('reserve');
  // By hand is what it opens with, every time.
  const [one, setOne] = useState(false);
  const [automatic, setAutomatic] = useState(false);
  const [card, setCard] = useState<string | null>(null);
  const [purchase, setPurchase] = useState(String(hold.per_purchase.cents / 100));
  const [month, setMonth] = useState(String(hold.month.cents / 100));
  const [hours, setHours] = useState<dealHolds.HoldHours>({ week: { from: hold.hours.week.from, to: hold.hours.week.to }, weekend: { from: hold.hours.weekend.from, to: hold.hours.weekend.to } });
  const [words, setWords] = useState<{ choice: dealHolds.HoldChoice; read: dealHolds.HoldWords } | null>(null);
  const [busy, setBusy] = useState<'words' | 'allow' | null>(null);
  const [problem, setTrouble] = useState<string | null>(null);
  const setProblem = (words: string | null) => { setTrouble(words); if (!words) onNotice(null); };
  const [asks, setAsks] = useState<StepUpRequest | null>(null);
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const moved = useRef(false);
  // The next sheet begins at its title, with the keyboard too.
  useEffect(() => { if (!moved.current) return; window.scrollTo({ top: 0 }); document.getElementById(step === 'hours' ? 'hold-hours' : 'hold-title')?.focus({ preventScroll: true }); }, [step]);
  const go = (next: Step, keep = false) => { moved.current = true; if (!keep) setProblem(null); setStep(next); };

  const chosenCard = hold.cards.find((one_) => one_.id === card && one_.can) ?? null;
  const [purchaseCents, monthCents] = [centsOf(purchase), centsOf(month)];
  const wrongPurchase = !purchaseCents || purchaseCents < 100 ? 'Check this amount.' : purchaseCents > hold.per_purchase.most_cents ? `At most ${hold.per_purchase.text}.` : undefined;
  const wrongMonth = !monthCents || monthCents < 100 ? 'Check this amount.' : monthCents > hold.month.most_cents ? `At most ${hold.month.text}.` : purchaseCents && monthCents < purchaseCents ? 'The month can’t be less than one purchase.' : undefined;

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
      if (STALE.includes(codeOf(error) ?? '')) { onNotice(reasonOf(error)); await onAgain(); go('reserve', true); } else setProblem(isRefusal(error) ? reasonOf(error) : NOT_LOADED);
    } finally { setBusy(null); }
  };
  const verify = async () => {
    if (busy || offline || !words) return;
    setProblem(null);
    setAsks({ purpose: 'allow_item_hold', title: words.choice.hold ? 'Allow one automatic hold' : 'Let Pantopus reserve one', description: 'Sign in again, so that only you can allow this.', confirmLabel: words.choice.hold ? 'Allow one hold' : 'Allow it' });
    auth.getAuthMethods().then((methods) => setHasPassword(methods.hasPassword), () => setHasPassword(null));
  };
  const allow = async (proof: string) => {
    if (!words) return;
    setBusy('allow'); setProblem(null);
    const done = () => { changed(); toast.success(words.choice.hold ? 'Allowed, once. I tell you as soon as something is held.' : 'I may reserve one. I ask before anything is held on your card.'); router.replace(dealPath(dealId)); };
    try {
      await dealHolds.allowHold(dealId, words.choice, words.read.text_key, proof);
      done();
    } catch (error) {
      // The words they read are not the ones that count any more: nothing was allowed, and they choose anew.
      const stale = STALE.includes(codeOf(error) ?? '');
      if (stale) onNotice(reasonOf(error));
      const now = await onAgain();
      if (isRefusal(error)) {
        if (stale) { setWords(null); go('reserve', true); } else setProblem(reasonOf(error));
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
    <div className="space-y-4" data-testid="hold.words">
      <h2 id="hold-title" tabIndex={-1} className="px-1 text-[22px] font-bold leading-8 text-app-text outline-none [overflow-wrap:anywhere]">This is what you allow</h2>
      <p className="whitespace-pre-line break-words rounded-xl border border-app-border bg-app-surface p-4 text-[16px] leading-7 text-app-text" data-testid="hold.text">{words.read.text}</p>
      <Note>These words are kept with it, exactly as they stand here.</Note>
      {words.read.line ? <InfoCard tone="warn" title={words.read.line} testId="hold.monthLeft" /> : null}
      {said}
      <div className="space-y-2.5">
        <button type="button" onClick={() => { void verify(); }} disabled={off} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="hold.verify">{busy === 'allow' ? 'Saving…' : words.read.button}</button>
        <button type="button" onClick={() => go(words.choice.hold ? 'hold' : 'reserve')} disabled={busy !== null} className={`w-full ${QUIET_BUTTON}`} data-testid="hold.back">Change something</button>
      </div>
      <StepUpPasswordModal request={asks} hasPassword={hasPassword} onResolve={(proof) => { setAsks(null); if (proof) void allow(proof); }} />
    </div>
  );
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
      <div className={FIELDS}>
        <OpenRow label="Payment method" value={chosenCard?.label ?? (hold.no_card ? 'None that fits' : 'Choose')} startOpen testId="hold.card">
          <div role="radiogroup" aria-label="Payment method" className="space-y-2.5">
            {hold.cards.map((one_) => <Choice key={one_.id} type="radio" name="hold-card" on={card === one_.id} disabled={!one_.can} title={one_.label} line={one_.can ? card === one_.id ? one_.line : undefined : one_.why} onChange={() => { setProblem(null); setCard(one_.id); }} testId={`hold.card.${one_.id}`} />)}
          </div>
          {hold.no_card ? <Note testId="hold.noCard">{hold.no_card} <Link href="/app/settings/payments?tab=methods" className={TEXT_BUTTON}>Your cards</Link></Note> : null}
        </OpenRow>
        <FieldRow label="Per purchase" note={`${hold.per_purchase.text} at most. You can choose less.`} hint={wrongPurchase}>{(id) => <Dollars id={id} value={purchase} onChange={setPurchase} testId="hold.purchase" />}</FieldRow>
        <FieldRow label="Monthly cap" note={`${hold.month.text} at most.`} hint={wrongMonth}>{(id) => <Dollars id={id} value={month} onChange={setMonth} testId="hold.month" />}</FieldRow>
      </div>
      <Lines rows={[{ label: 'Used this month', value: hold.used.text }, { label: 'Hours', value: sameHours(hours.week, hours.weekend) ? rangeText(hours.week) : <><span className="block">Mon–Fri {rangeText(hours.week)}</span><span className="block">Sat–Sun {rangeText(hours.weekend)}</span></>, onPress: () => go('hours'), testId: 'hold.openHours' }]} />
      <Choice on={automatic} title={hold.option.title} line={hold.option.line} onChange={(on) => { setProblem(null); setAutomatic(on); }} testId="hold.option" />
      {hold.notes.map((note) => (note.title ? <InfoCard key={note.line} tone="plain" title={note.title} line={note.line} /> : <Note key={note.line}>{note.line}</Note>))}
      {hold.used.line ? <InfoCard tone="warn" title={hold.used.line} testId="hold.monthLine" /> : null}
      {said}
      <div className="space-y-2.5">
        <button type="button" onClick={() => { void readWords(true); }} disabled={off || !automatic} aria-describedby={automatic ? undefined : 'hold-why-not'} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="hold.allow">{busy === 'words' && automatic ? 'One moment…' : hold.allow}</button>
        {automatic ? null : <p id="hold-why-not" className="px-1 text-center text-[14px] leading-5 text-app-text-secondary">Choose “{hold.option.title}” first.</p>}
        <button type="button" onClick={() => { void readWords(false); }} disabled={off} className={`w-full ${QUIET_BUTTON}`} data-testid="hold.askFirst">{hold.ask}</button>
        <button type="button" onClick={() => go('reserve')} disabled={busy !== null} className={`w-full justify-center ${TEXT_BUTTON}`}>Back</button>
      </div>
    </div>
  );
  return (
    <div className="space-y-4" data-testid="hold.reserve">
      <h2 id="hold-title" tabIndex={-1} className="px-1 text-[22px] font-bold leading-8 text-app-text outline-none [overflow-wrap:anywhere]">{reserve.title}</h2>
      {sheet.given ? <TakeBack dealId={dealId} permission={sheet.given} onChanged={() => { changed(); void onAgain(); }} /> : null}
      {sheet.given?.text ? <div className={FIELDS}><OpenRow label="What you allowed" value="" testId="hold.given"><p className="whitespace-pre-line break-words px-1 text-[15px] leading-6 text-app-text">{sheet.given.text}</p></OpenRow></div> : null}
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
  const [notice, setNotice] = useState<string | null>(null);
  const allowed = useDealPage(useItemDeals(), allowPath(dealId), dealPath(dealId));
  const read = useQuery({ queryKey: [...DEAL_KEY, dealId, 'hold'], queryFn: () => dealHolds.getHoldSheet(dealId), enabled: allowed, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, retry: (count, error) => count < 1 && (statusOf(error) ?? 500) >= 500 });
  // Without its switch there is nothing here: back to the search, without a word about it.
  const none = read.isError && statusOf(read.error) === 404;
  useEffect(() => { if (none) router.replace(dealPath(dealId)); }, [none, router, dealId]);
  return (
    <PageFrame title="Handle everything" back={dealPath(dealId)} testId="hold.screen">
      {read.data ? <Sheets key={read.data.revision} dealId={dealId} sheet={read.data} notice={notice} onNotice={setNotice} onAgain={async () => (await read.refetch()).data ?? null} />
        : read.isError && !none ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us. Nothing was allowed." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="hold.error" /> : <RowsWaiting rows={4} label="Loading" />}
    </PageFrame>
  );
}
