'use client';

// An item changing hands with its buyer's card held (the founder's page 3 in 13-spending-design.html, and drawings 59 to 62;
// contract 09, section 5.1). Drawn from `reservation.now` alone: every sentence, button and time is the server's. Only the
// buyer's own yes charges the card: here, or as a code they give the seller at a door without a connection.

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { dealItems, listings } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { needsYouChanged } from '@/components/takenCareOf/keys';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, DANGER_BUTTON, FILLED_BUTTON, PageFrame, QUIET_BUTTON, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { toast } from '@/components/ui/toast-store';
import { launchFeatures } from '@/lib/featureFlags';
import { useMe } from '@/lib/me';
import { useDealItems } from '@/lib/takenCareOf';
import PurchaseReceipt from '../hold/PurchaseReceipt';
import Badge from '../Badge';
import ClockNote from '../ClockNote';
import { ALWAYS, useDealPage } from '../guard';
import { DEAL_KEY } from '../keys';
import { Caption, Choice, FIELD, InfoCard, Lines, Note, SheetButtons, TONES, dollarsOf } from '../parts';
import { useHeld } from '../useHeld';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf, statusOf, wordsIn } from '../words';
import SafetyWays from '../SafetyWays';
import HandoverTime, { OpenTime, type TimeSteps } from './HandoverTime';
import HoldCard from './HoldCard';
import { handoverPath, listingPath, offerPath } from './paths';
import { useHandover } from './useHandover';
import { INBOX_KEY } from './useItems';

// Loaded when it is needed: it shows this file's card, too.
const MyOffer = dynamic(() => import('./MyOffer'), { ssr: false });

const TONE: Record<string, 'info' | 'warn' | 'good' | 'plain'> = { held: 'info', asked: 'info', problem: 'warn', checking: 'info', hold_ended: 'warn', paid: 'good', canceled: 'plain' };
/** A seller who is asked something has to answer. */
const toneFor = (state: string, seller: boolean) => (seller && state === 'asked' ? 'warn' : TONE[state] ?? 'info');
/** Nothing has happened, and the server's sentence says so. */
const NOTHING_HAPPENED = ['TRY_AGAIN', 'PAYMENT_CHECK_FAILED'];
/** These answer "Do you have it?" by themselves. */
const WITHOUT_IT = ['no_show', 'not_received'];
/** True when it went, false when it didn't, null when nothing was sent. */
type Act = (what: string, send: () => Promise<unknown>) => Promise<boolean | null>;

/** What is wrong, and whether they took it. The sentence under it says what follows, before it is sent. */
function ProblemSheet({ problem, open, busy, onClose, onSend }: { problem: NonNullable<dealItems.HandoverNow['problem']>; open: boolean; busy: boolean; onClose: () => void; onSend: (what: string, hasIt: boolean) => void }) {
  const offline = !useOnlineStatus().isOnline;
  const [what, setWhat] = useState<string | null>(null);
  const [hasIt, setHasIt] = useState<boolean | null>(null);
  useEffect(() => { if (open) { setWhat(null); setHasIt(null); } }, [open]);
  const asks = !!what && !WITHOUT_IT.includes(what);
  const ready = !!what && (!asks || hasIt !== null);
  return (
    <DecisionSheet onClose={() => { if (!busy) onClose(); }} opened={!open ? null : {
      kind: 'other', name: 'problem', body: (id) => (
        <form className="space-y-3.5" data-testid="handover.problemSheet" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); if (ready) onSend(String(what), asks && hasIt === true); }}>
          <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{problem.title}</h2>
          {problem.warning ? <InfoCard tone="warn" title={problem.warning} testId="handover.problem.warning" /> : null}
          <div role="radiogroup" aria-labelledby={id} className="space-y-2">{problem.choices.map((one) => <Choice key={one.key} type="radio" name="handover-problem" on={what === one.key} title={one.label} onChange={() => setWhat(one.key)} testId={`handover.problem.${one.key}`} />)}</div>
          {asks ? (
            <div role="radiogroup" aria-labelledby="handover-has-it" className="space-y-2">
              <h3 id="handover-has-it" className="px-1 pt-1 text-[17px] font-bold leading-6 text-app-text">{problem.has_it.question}</h3>
              <Choice type="radio" name="handover-has-it" on={hasIt === true} title={problem.has_it.yes} onChange={() => setHasIt(true)} testId="handover.hasIt.yes" />
              <Choice type="radio" name="handover-has-it" on={hasIt === false} title={problem.has_it.no} onChange={() => setHasIt(false)} testId="handover.hasIt.no" />
            </div>
          ) : null}
          {ready ? <InfoCard tone="plain" title={(hasIt && asks ? problem.has_it.yes_line : problem.has_it.no_line) ?? problem.line} status testId="handover.problem.follows" /> : null}
          {/* What follows is read before it is sent. */}
          <SheetButtons after>
            {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
            <button type="submit" disabled={!ready || busy || offline} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="handover.problem.send">{busy ? 'Sending…' : 'Send'}</button>
            <button type="button" onClick={onClose} disabled={busy} className={`w-full justify-center ${TEXT_BUTTON}`}>Not now</button>
          </SheetButtons>
        </form>
      ),
    }} />
  );
}

/** Why it is canceled, once the first thirty minutes are over. Nothing is promised before the answer. */
function CancelSheet({ cancel, personId, price, seller, open, busy, onClose, onSend }: { cancel: NonNullable<dealItems.HandoverNow['cancel']>; /** The other one, to block or report. */ personId: string | null; /** "$230" */ price: string; seller: boolean; open: boolean; busy: boolean; onClose: () => void; onSend: (reason: string) => void }) {
  const offline = !useOnlineStatus().isOnline;
  const [reason, setReason] = useState<string | null>(null);
  useEffect(() => { if (open) setReason(null); }, [open]);
  const own = cancel.private_reasons ?? null;
  const told = cancel.reasons?.find((one) => one.key === reason) ?? null;
  const hidden = own?.choices.find((one) => one.key === reason) ?? null;
  const them = seller ? 'buyer' : 'seller';
  return (
    <DecisionSheet onClose={() => { if (!busy) onClose(); }} opened={!open || !cancel.reasons ? null : {
      kind: 'other', name: 'cancel', body: (id) => (
        <form className="space-y-3.5" data-testid="handover.cancelSheet" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); if (reason) onSend(reason); }}>
          <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">Why are you canceling?</h2>
          <div role="radiogroup" aria-labelledby={id} className="space-y-3">
            {[{ title: `The ${them} reads this`, list: cancel.reasons ?? [] }, { title: own?.line.replace(/\.$/, '') ?? '', list: own?.choices ?? [] }].map((group) => (group.list.length ? (
              <div key={group.title} className="space-y-2">{own ? <Caption>{group.title}</Caption> : null}{group.list.map((one) => <Choice key={one.label} type="radio" name="handover-reason" on={reason === one.key} title={one.label} onChange={() => setReason(one.key)} testId={`handover.reason.${one.key}`} />)}</div>
            ) : null))}
          </div>
          {told || hidden ? <Note testId="handover.reads">The {them} reads: “{told ? `${told.label}.` : 'This was canceled.'}”</Note> : null}
          {hidden?.safety ? <InfoCard tone="warn" title={hidden.safety.line} status testId="handover.safety"><SafetyWays safety={hidden.safety} personId={personId} /></InfoCard> : null}
          <Note testId="handover.cancelLine">{cancel.line}</Note>
          {cancel.late_line ? <InfoCard tone="warn" title={cancel.late_line} /> : null}
          <SheetButtons>
            {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
            <button type="submit" disabled={!reason || busy || offline} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="handover.cancel.send">{busy ? 'Saving…' : seller ? 'Cancel this sale' : cancel.asks_seller ? 'Cancel and ask the seller' : `Cancel and release ${price}`}</button>
            <button type="button" onClick={onClose} disabled={busy} className={`w-full justify-center ${TEXT_BUTTON}`}>Keep it</button>
          </SheetButtons>
        </form>
      ),
    }} />
  );
}

/**
 * The buyer's code, for a door without a connection: fetched while there is one, in memory alone (never in this browser's storage),
 * and shown from the handover time on without asking the server. It leaves the screen when the page goes to the background.
 */
function CodeSheet({ code, held, looking, none, open, onClose, onProblem }: { /** Whether it still counts is being asked. */ looking: boolean; /** Why there is none. */ none: string; code: NonNullable<dealItems.HandoverNow['code']>; held: dealItems.HandoverCode | null; open: boolean; onClose: () => void; onProblem: (() => void) | null }) {
  const [, tick] = useState(0);
  const from = Date.parse(held?.show_from ?? code.show_from ?? '');
  const shown = !!held && !looking && Date.now() >= from;
  useEffect(() => {
    if (!open) return undefined;
    const hide = () => { if (document.hidden) onClose(); };
    document.addEventListener('visibilitychange', hide);
    const timer = setInterval(() => tick((n) => n + 1), 5000);
    return () => { document.removeEventListener('visibilitychange', hide); clearInterval(timer); };
  }, [open, onClose]);
  return (
    <DecisionSheet onClose={onClose} opened={!open ? null : {
      kind: 'other', name: 'code', body: (id) => (
        <div className="space-y-3.5" data-testid="handover.codeSheet">
          <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">Pay with a code instead</h2>
          <InfoCard tone="warn" title={held?.warning ?? code.warning ?? ''} testId="handover.codeWarning" />
          {shown ? <p className="rounded-2xl border border-app-border bg-app-surface py-5 text-center text-[34px] font-bold tabular-nums leading-10 tracking-[0.12em] text-app-text" data-testid="handover.digits" aria-label={held.code.split('').join(' ')}>{held.code.slice(0, 3)} {held.code.slice(3)}</p>
            : looking ? <p role="status" className="py-5 text-center text-[15px] text-app-text-secondary">One moment…</p> : <InfoCard tone="plain" title={held ? code.why ?? 'It isn’t time yet.' : none} status testId="handover.noCode" />}
          <Note>It works once. Nobody from Pantopus ever asks for it. If someone asks before you have it in front of you, don’t give it.</Note>
          <SheetButtons>
            <button type="button" onClick={onClose} className={`w-full ${QUIET_BUTTON}`}>Confirm on this phone instead</button>
            {onProblem ? <button type="button" onClick={onProblem} className={`w-full justify-center ${TEXT_BUTTON}`}>Something is wrong</button> : null}
          </SheetButtons>
        </div>
      ),
    }} />
  );
}

/** What the buyer looks at before their yes. The button works from the handover time on, once each is ticked. */
function ConfirmPart({ confirm, why, off, busy, onYes }: { confirm: listings.CardConfirm; why: string | null; off: boolean; busy: boolean; onYes: () => void }) {
  const checks = confirm.checks ?? [];
  const [ticked, setTicked] = useState<string[]>([]);
  const open = confirm.enabled !== false;
  const all = checks.every((one) => ticked.includes(one.key));
  return (
    <section aria-labelledby="handover-confirm" className="space-y-2.5 rounded-2xl border border-app-border bg-app-surface p-4" data-testid="handover.confirm">
      <h3 id="handover-confirm" className="text-[19px] font-bold leading-7 text-app-text">{confirm.title}</h3>
      {checks.map((one) => <Choice key={one.key} on={ticked.includes(one.key)} disabled={!open} title={one.label} onChange={(on) => setTicked(on ? [...ticked, one.key] : ticked.filter((key) => key !== one.key))} testId={`handover.check.${one.key}`} />)}
      <p className="px-1 text-[15px] leading-6 text-app-text-secondary">{confirm.body} Nobody else can confirm it for you.</p>
      <button type="button" onClick={onYes} disabled={off || !open || !all} aria-describedby="handover-yes-why" className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="handover.yes">{busy ? 'Checking payment…' : confirm.yes}</button>
      <p id="handover-yes-why" className="px-1 text-center text-[14px] leading-5 text-app-text-secondary">{!open ? why : all ? '' : 'Look at each of these first.'}</p>
    </section>
  );
}

/** A quiet button that may have to wait, with when. */
function Quiet({ label, enabled = true, why, off, onPress, testId, danger = false }: { label: string; enabled?: boolean; why?: string | null; off: boolean; onPress: () => void; testId: string; danger?: boolean }) {
  return (
    <div>
      <button type="button" onClick={onPress} disabled={off || !enabled} aria-describedby={why ? `${testId}-why` : undefined} className={`w-full ${danger ? DANGER_BUTTON : QUIET_BUTTON}`} data-testid={testId}>{label}</button>
      {why ? <p id={`${testId}-why`} className="px-1 pt-1 text-center text-[14px] leading-5 text-app-text-secondary">{why}</p> : null}
    </div>
  );
}

function BuyerPart({ listingId, title, offer, now, act, busy, off, onRead }: { title: string; /** The page as the server has it now. */ onRead: () => Promise<unknown>; listingId: string; offer: dealItems.SeenOffer; now: dealItems.HandoverNow; act: Act; busy: string | null; off: boolean }) {
  const { isOnline } = useOnlineStatus();
  const confirm = offer.checkout?.confirm ?? null;
  const price = dollarsOf(confirm?.total_cents ?? Math.round(Number(offer.amount ?? 0) * 100));
  const [sheet, setSheet] = useState<'problem' | 'cancel' | 'code' | null>(null);
  const [againOpen, setAgainOpen] = useState(false);
  // The code is theirs for this hold and these terms, on this page alone. A yes that didn't go through uses it up.
  const [held, setHeld] = useState<{ key: string; code: dealItems.HandoverCode } | null>(null);
  const [used, setUsed] = useState(0);
  const key = now.code?.fetch && confirm?.terms_key ? `${confirm.terms_key}:${confirm.total_cents}:${used}` : null;
  const mine = held && held.key === key ? held.code : null;
  const [looking, setLooking] = useState(false);
  const asking = useRef<string | null>(null);
  /** The one that counts now. A refusal takes the old one away; without a connection it stays. */
  const fetchCode = useCallback(async () => {
    if (!key || !confirm?.terms_key) return;
    try { const code = await dealItems.getHandoverCode(listingId, offer.id, { total_cents: confirm.total_cents, terms_key: confirm.terms_key }); setHeld({ key, code }); } catch (error) { if (isRefusal(error)) setHeld(null); asking.current = null; }
  }, [key, confirm, listingId, offer.id]);
  useEffect(() => {
    if (!key || mine || !isOnline || asking.current === key) return;
    asking.current = key;
    void fetchCode();
  }, [key, mine, isOnline, fetchCode]);
  // The seller may have typed it while the bank was away: it is used up then, and another one counts. Asked for each time, for a few
  // seconds at most, so that a poor connection at the door still shows the one that is here.
  const openCode = () => {
    setSheet('code');
    if (!isOnline || !key) return;
    setLooking(true);
    void Promise.race([fetchCode(), new Promise((done) => { setTimeout(done, 3000); })]).finally(() => setLooking(false));
  };
  const noCode = offer.view?.outdated ? 'The seller corrected something. Look at your offer again first.' : isOnline ? 'We couldn’t load the code. Try again in a moment, or confirm here.' : 'The code isn’t on this device yet. It comes as soon as you’re connected.';
  const early = now.problem?.why ?? now.code?.why ?? null;
  const pay = async () => { if (confirm && !(await act('yes', () => listings.completeTransaction(listingId, offer.id, { confirm })))) setUsed((n) => n + 1); };
  const cancel = async () => {
    if (!now.cancel) return;
    if (now.cancel.reasons) { setSheet('cancel'); return; }
    // From the handover time on the seller is asked first, also without a reason: the server's line says what follows.
    if (await askFirst({ title: 'Cancel this purchase?', description: now.cancel.line, confirmLabel: now.cancel.asks_seller ? 'Cancel and ask the seller' : `Cancel and release ${price}`, cancelLabel: 'Keep it', variant: 'destructive' })) await act('cancel', () => dealItems.letGo(listingId, offer.id));
  };
  const goWithout = async () => {
    const asks = now.dont_have;
    if (asks && await askFirst({ title: asks.title ?? asks.label, description: asks.body ?? '', confirmLabel: asks.yes ?? 'Yes', cancelLabel: asks.no ?? 'No' })) await act('dontHave', () => dealItems.dontHaveItem(listingId, offer.id));
  };
  return (
    <>
      {offer.view?.outdated ? <InfoCard tone="warn" title="Look at your offer again" line={offer.view.outdated.line} {...(launchFeatures.marketplace ? { href: listingPath(listingId) } : { onPress: () => setAgainOpen(true) })} testId="handover.outdated" /> : null}
      {/* While the Marketplace is hidden the listing's page isn't there to do it on. */}
      {launchFeatures.marketplace ? null : <MyOffer listingId={listingId} title={title} offer={offer} zone={offer.view?.terms?.window?.zone ?? null} sellerId={offer.seller_id ?? null} onSale open={againOpen && !!offer.view?.outdated} onClose={() => setAgainOpen(false)} onChanged={async () => { await onRead(); }} />}
      {confirm ? <ConfirmPart key={confirm.terms_key} confirm={confirm} why={early} off={off} busy={busy === 'yes'} onYes={() => { void pay(); }} /> : null}
      <div className="space-y-2.5">
        {now.code ? <Quiet label={now.code.label} enabled={now.code.enabled || (!!mine && Date.now() >= Date.parse(mine.show_from))} why={confirm && !now.code.enabled && early === now.code.why ? null : now.code.why} off={busy !== null} onPress={openCode} testId="handover.code" /> : null}
        {now.problem ? <Quiet label={now.problem.label} enabled={now.problem.enabled !== false} why={now.problem.why} off={off} onPress={() => setSheet('problem')} testId="handover.problem" /> : null}
        {now.way_out && now.dont_have ? <Note testId="handover.wayOut">{now.way_out}</Note> : null}
        {now.dont_have ? <Quiet label={now.dont_have.label} off={off} onPress={() => { void goWithout(); }} testId="handover.dontHave" /> : null}
        {now.cancel ? <Quiet label={busy === 'cancel' ? 'Saving…' : now.cancel.label} why={null} off={off} danger onPress={() => { void cancel(); }} testId="handover.cancel" /> : null}
      </div>
      <PurchaseReceipt offer={offer} month={!!now.cancel} className="w-full justify-center" />
      {now.problem ? <ProblemSheet problem={now.problem} open={sheet === 'problem'} busy={busy === 'problem'} onClose={() => setSheet(null)} onSend={(what, hasIt) => { void act('problem', () => dealItems.reportItemProblem(listingId, offer.id, what, hasIt)).then((went) => { if (went !== null) setSheet(null); }); }} /> : null}
      {now.cancel ? <CancelSheet cancel={now.cancel} personId={offer.seller_id ?? null} price={price} seller={false} open={sheet === 'cancel'} busy={busy === 'cancel'} onClose={() => setSheet(null)} onSend={(reason) => { void act('cancel', () => dealItems.letGo(listingId, offer.id, reason)).then((went) => { if (went !== null) setSheet(null); }); }} /> : null}
      {now.code ? <CodeSheet code={now.code} held={mine} looking={looking} none={noCode} open={sheet === 'code'} onClose={() => setSheet(null)} onProblem={now.problem?.enabled ? () => setSheet('problem') : null} /> : null}
    </>
  );
}

function SellerPart({ listingId, offer, now, act, busy, off, said }: { listingId: string; offer: dealItems.SeenOffer; now: dealItems.HandoverNow; act: Act; busy: string | null; off: boolean; said: string | null }) {
  const [sheet, setSheet] = useState(false);
  const [typing, setTyping] = useState(false);
  const [code, setCode] = useState('');
  const field = useRef<HTMLInputElement>(null);
  /** Somebody stands at the door: the field is ready as soon as it is there, and again after a wrong code. */
  const toField = () => setTimeout(() => field.current?.focus(), 0);
  const ask = async (asks: { label: string; title?: string; body?: string; yes?: string; no?: string }) => !asks.title || askFirst({ title: asks.title, description: asks.body ?? '', confirmLabel: asks.yes ?? asks.label, cancelLabel: asks.no ?? 'Not now' });
  const still = async () => { if (now.still_have && await ask(now.still_have)) await act('still', () => dealItems.stillHaveItem(listingId, offer.id)); };
  const theyHaveIt = async () => { if (now.handed_over && await ask(now.handed_over)) await act('handed', () => dealItems.handedOver(listingId, offer.id)); };
  const cancel = async () => {
    if (!now.cancel) return;
    if (now.cancel.reasons) { setSheet(true); return; }
    if (await askFirst({ title: 'Cancel this sale?', description: now.cancel.line, confirmLabel: 'Cancel this sale', cancelLabel: 'Keep it', variant: 'destructive' })) await act('cancel', () => dealItems.letGo(listingId, offer.id));
  };
  const enter = async () => { if (code.length === 6) { await act('code', () => dealItems.confirmHandoverCode(listingId, offer.id, code)); setCode(''); toField(); } };
  return (
    <>
      {now.way_out && now.still_have ? <Note testId="handover.wayOut">{now.way_out}</Note> : null}
      {now.still_have ? <button type="button" onClick={() => { void still(); }} disabled={off} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="handover.still">{busy === 'still' ? 'Saving…' : now.still_have.label}</button> : null}
      {now.handed_over ? <Quiet label={busy === 'handed' ? 'Saving…' : now.handed_over.label} enabled={now.handed_over.enabled} why={now.handed_over.why} off={off} onPress={() => { void theyHaveIt(); }} testId="handover.handedOver" /> : null}
      {now.code ? (
        <div className="space-y-2">
          {typing && now.code.enabled ? (
            <form className="space-y-2.5 rounded-2xl border border-app-border bg-app-surface p-4" data-testid="handover.codeForm" onSubmit={(event) => { event.preventDefault(); void enter(); }}>
              <label className="block text-[15px] font-semibold text-app-text">The buyer’s six digits
                <input ref={field} inputMode="numeric" autoComplete="off" maxLength={7} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} aria-describedby="handover-code-note" className={`mt-1.5 w-full text-center !text-[24px] tracking-[0.2em] ${FIELD}`} data-testid="handover.codeField" />
              </label>
              <p id="handover-code-note" className="px-1 text-[14px] leading-5 text-app-text-secondary">{said ?? `It charges their card. ${now.code.tries_left === 1 ? 'One try is' : `${now.code.tries_left ?? 5} tries are`} left.`}</p>
              <button type="submit" disabled={off || code.length !== 6} className={`w-full ${FILLED_BUTTON}`} data-testid="handover.codeSend">{busy === 'code' ? 'Checking payment…' : 'Confirm with this code'}</button>
            </form>
          ) : (
            <div className="text-center">
              <button type="button" onClick={() => { setTyping(true); toField(); }} disabled={off || !now.code.enabled} aria-describedby={now.code.why ? 'handover-code-why' : undefined} className={TEXT_BUTTON} data-testid="handover.enterCode">{now.code.label}</button>
              {now.code.why ? <p id="handover-code-why" className="px-1 text-[14px] leading-5 text-app-text-secondary">{now.code.why}</p> : null}
            </div>
          )}
        </div>
      ) : null}
      {now.cancel ? <Quiet label={busy === 'cancel' ? 'Saving…' : now.cancel.label} why={null} off={off} danger onPress={() => { void cancel(); }} testId="handover.cancel" /> : null}
      {now.cancel ? <CancelSheet cancel={now.cancel} personId={offer.buyer_id ?? null} price="" seller open={sheet} busy={busy === 'cancel'} onClose={() => setSheet(false)} onSend={(reason) => { void act('cancel', () => dealItems.letGo(listingId, offer.id, reason)).then((went) => { if (went !== null) setSheet(false); }); }} /> : null}
    </>
  );
}

/** The hold has ended and it is still kept for them: the button the server's sentence speaks of, and the way to let it go. */
function HoldAgain({ listingId, offer, title, act, busy, off, onRead }: { listingId: string; offer: dealItems.SeenOffer; title: string; act: Act; busy: string | null; off: boolean; /** The page as the server has it now. */ onRead: () => void }) {
  const [open, setOpen] = useState(false);
  // (None while the Marketplace is closed: no card is held anew then. What is reserved can still be let go.)
  const pay = offer.reservation?.pay ?? null;
  const release = offer.reservation?.cancel ?? null;
  const letGo = async () => {
    if (release && await askFirst({ title: 'Release this reservation?', description: 'It’s on sale again, and the seller is told. Nothing was charged.', confirmLabel: release.label, cancelLabel: 'Keep it', variant: 'destructive' })) await act('letGo', () => dealItems.letGo(listingId, offer.id));
  };
  if ((!pay && !release) || offer.view?.outdated) return null;
  return (
    <div className="space-y-2.5">
      {pay ? <>
      <p className="px-1 text-[16px] leading-6 text-app-text" data-testid="handover.holdBefore">{pay.line}</p>
      <button type="button" onClick={() => setOpen(true)} disabled={off || offer.checkout?.can_continue === false} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="handover.holdAgain">{pay.button}</button>
      <p className="px-1 text-center text-[14px] leading-5 text-app-text-secondary">{pay.note}</p>
      </> : null}
      {release ? <Quiet label={busy === 'letGo' ? 'Saving…' : release.label} off={off} danger onPress={() => { void letGo(); }} testId="handover.release" /> : null}
      {pay ? <HoldCard listingId={listingId} offerId={offer.id} title={title} rows={offer.view?.rows ?? []} pay={pay} warning={offer.reservation?.before_hold} open={open} onClose={() => setOpen(false)}
        onHeld={() => { toast.success(`${dollarsOf(Math.round(Number(offer.amount ?? 0) * 100))} is held on your card. Nothing was charged.`); onRead(); }} onOver={(words) => { toast.info(words); setOpen(false); onRead(); }} /> : null}
    </div>
  );
}

/** No card is held, or not any more. It never reads as if anything was paid. */
function Nothing({ listingId, offer, seller, said }: { listingId: string; offer: dealItems.SeenOffer | null; seller: boolean; said: string | null }) {
  const kept = offer?.status === 'accepted';
  const [title, line] = !offer ? ['There’s nothing to hand over here.', 'It may be someone else’s, or it’s gone.'] : kept ? ['No card is held for this right now.', seller ? 'You haven’t been paid in Pantopus. Don’t hand it over unless you were paid another way.' : 'Nothing was charged. Agree with the seller on how you pay before you take it.']
    : offer.status === 'completed' ? ['This sale is done.', undefined] : ['This isn’t agreed any more.', seller ? 'Don’t hand it over.' : 'Your card isn’t charged for it.'];
  return (
    <div className="space-y-3">
      {said ? <InfoCard tone="warn" title={said} status testId="handover.said" /> : null}
      <InfoCard tone={kept && seller ? 'warn' : 'plain'} title={title} line={line} status testId="handover.none"><span className="flex flex-wrap gap-x-3">{launchFeatures.marketplace ? <Link href={listingPath(listingId)} className={TEXT_BUTTON}>See the listing</Link> : null}{offer && !seller ? <PurchaseReceipt offer={offer} /> : null}</span></InfoCard>
    </div>
  );
}

/** The state, and what can still be said in it: that something is wrong, or, while a payment is checked, who has the item. */
const asks = (now: dealItems.HandoverNow) => `${now.state}:${[now.problem, now.dont_have, now.still_have].map((one) => (one ? 'open' : '')).join()}`;

export default function HandoverPage({ listingId, offerId }: { listingId: string; offerId: string }) {
  const client = useQueryClient();
  const pathname = usePathname();
  const router = useRouter();
  const items = useDealItems();
  const allowed = useDealPage(ALWAYS, pathname, listingPath(listingId));
  const me = useMe().data?.id ?? null;
  const offline = !useOnlineStatus().isOnline;
  const { query, offer, again } = useHandover(listingId, allowed, offerId);
  const listing = useQuery({ queryKey: ['items', 'title', listingId], queryFn: () => listings.getListing(listingId).then((answer) => (((answer as { listing?: { title?: string } }).listing ?? answer) as { title?: string }).title ?? null), enabled: allowed, staleTime: 5 * 60_000 });
  const [busy, setBusy] = useState<string | null>(null);
  /** Why a step didn't happen, in the server's words: in the page's own place, for being second is no failure. */
  const [said, setSaid] = useState<{ what: string; words: string } | null>(null);
  const now = offer?.reservation?.now ?? null;
  /** What stands: the state, what they can still tell us in it ("We’re looking at it" and "Checking payment" have the same name before and after), and the one suggestion of another time that waits. */
  const standing = (one: dealItems.HandoverNow | null | undefined, aboutTime = true) => (one ? `${asks(one)}:${one.handed_over?.done ? 'given' : ''}:${one.title}:${aboutTime ? one.time?.open?.id ?? '' : ''}` : 'gone');
  const held = useHeld(now ? standing(now) : query.data ? 'gone' : undefined);
  /** The same without a time that was suggested: that moves the page, and changes nothing about a question that is open over it. */
  const moved = useHeld(now ? standing(now, false) : query.data ? 'gone' : undefined);
  const seller = !!offer && !!me && offer.seller_id === me;
  // What is held keeps this page while items are switched off. Without it there is no trace of the page then.
  const nothing = query.data ? !now && !offer?.receipt : [403, 404].includes(statusOf(query.error) ?? 0);
  const away = nothing && !items.on;
  // Up from here: the item and its offers, or, while the Marketplace is hidden, their own money.
  const up = !launchFeatures.marketplace ? '/app/wallet' : seller ? offerPath(listingId, offerId) : listingPath(listingId);
  const elsewhere = launchFeatures.marketplace ? listingPath(listingId) : '/app/wallet';
  useEffect(() => { if (away && items.known) router.replace(elsewhere); }, [away, items.known, router, elsewhere]);
  /** One step, then the page as the server has it. True when it went. */
  const act: Act = async (what, send) => {
    // A suggestion that came or went in the meantime is no proof that something else went through.
    const aboutTime = what.startsWith('time_');
    if (busy) return null;
    if (aboutTime ? held : moved) { setSaid({ what, words: 'This changed a moment ago, so nothing was sent. Look at it once more.' }); return null; }
    setBusy(what); setSaid(null);
    const before = standing(now, aboutTime);
    let went = true;
    try { await send(); } catch (error) {
      went = false;
      const words = isRefusal(error) || NOTHING_HAPPENED.includes(codeOf(error) ?? '') ? wordsIn(error) : NOT_CONFIRMED;
      const next = (await again())?.reservation?.now;
      // Somebody was first, or only the answer got lost: then the page as it is now says it all. Unless there is nothing left to say it.
      // A no about another time is always said: the old one stands, and the page alone wouldn't say why.
      if (!next || standing(next, aboutTime) === before || (aboutTime && isRefusal(error))) setSaid({ what, words }); else went = true;
    }
    if (went) await again();
    for (const queryKey of [[...INBOX_KEY, listingId], DEAL_KEY]) void client.invalidateQueries({ queryKey });
    needsYouChanged(client);
    setBusy(null);
    return went;
  };
  const top = useRef<HTMLHeadingElement>(null);
  const drawn = useRef<string | null>(null);
  useEffect(() => {
    if (!now) return;
    if (drawn.current && drawn.current !== asks(now)) top.current?.focus({ preventScroll: false });
    drawn.current = asks(now);
  }, [now]);

  const other = (offer as unknown as { buyer?: { displayName?: string } } | null)?.buyer?.displayName?.split(' ')[0] ?? 'the buyer';
  const title = !offer ? 'Handover' : seller ? `Handover to ${other}` : listing.data ?? 'Handover';
  const partner = offer ? (seller ? offer.buyer_id : offer.seller_id) : null;
  const zone = offer?.view?.terms?.window?.zone ?? null;
  const failed = !query.data && (query.isError || query.fetchStatus === 'paused');
  const off = busy !== null || held || offline;
  const time: TimeSteps = {
    suggest: (from, to) => act('time_suggest', () => dealItems.suggestHandoverTime(listingId, offerId, from, to)),
    answer: (what, id) => act(`time_${what}`, () => dealItems.answerHandoverTime(listingId, offerId, what, id)),
  };
  // Why a time couldn't be suggested is said in its sheet, as long as that can be open.
  const inSheet = said?.what === 'time_suggest' && !!now?.time?.suggest;
  // A wrong code is said at its field, as long as that is there.
  const atField = said?.what === 'code' && !!now?.code?.enabled;
  return (
    <PageFrame title={title} back={up} testId="handover.screen">
      {failed && ![403, 404].includes(statusOf(query.error) ?? 0) ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us." trying={query.isFetching} onRetry={() => { void query.refetch(); }} testId="handover.error" />
        : away || (!query.data && !failed) ? <RowsWaiting rows={3} label="Loading the handover" />
          : !offer || !now ? <Nothing listingId={listingId} offer={offer} seller={seller} said={said?.words ?? null} />
            : (
              <div className="space-y-4" data-testid="handover" data-state={now.state} data-side={seller ? 'seller' : 'buyer'}>
                <OpenTime time={now.time} steps={time} busy={busy} off={off} />
                <div role="status" className={`rounded-2xl border px-4 py-3.5 ${TONES[toneFor(now.state, seller)].box}`}>
                  <Badge badge={offer.badge} className="mb-1.5" />
                  <h2 ref={top} tabIndex={-1} className="break-words text-[21px] font-bold leading-7 text-app-text outline-none" data-testid="handover.title">{now.title}</h2>
                  <p className="mt-0.5 break-words text-[16px] leading-6 text-app-text" data-testid="handover.line">{now.line}</p>
                  {now.note ? <p className="mt-0.5 text-[15px] leading-6 text-app-text-secondary" data-testid="handover.note">{now.note}</p> : null}
                </div>
                {now.warning ? <InfoCard tone="warn" title={now.warning} testId="handover.warning" /> : null}
                {said && !atField && !inSheet ? <InfoCard tone="plain" title={said.words} status testId="handover.said" /> : null}
                {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
                {offer.view?.rows.length ? <><Caption>{listing.data ?? 'The item'}</Caption><Lines rows={seller && now.you_receive_cents ? offer.view.rows.flatMap((row) => (row.strong ? [row, { label: 'You receive after the card fee', value: dollarsOf(now.you_receive_cents ?? 0) }] : [row])) : offer.view.rows} testId="handover.rows" /><ClockNote zone={zone} where="where it is" /></> : <Lines rows={[{ label: 'Payment total', value: dollarsOf(Math.round(Number(offer.amount ?? 0) * 100)) }]} testId="handover.rows" />}
                {!seller && now.state === 'hold_ended' ? <HoldAgain listingId={listingId} offer={offer} title={listing.data ?? 'The item'} act={act} busy={busy} off={off} onRead={() => { void again(); }} /> : null}
                {seller ? <SellerPart listingId={listingId} offer={offer} now={now} act={act} busy={busy} off={off} said={atField ? said?.words ?? null : null} /> : <BuyerPart listingId={listingId} title={listing.data ?? 'The item'} onRead={again} offer={offer} now={now} act={act} busy={busy} off={off} />}
                <HandoverTime time={now.time} zone={zone} steps={time} busy={busy} off={off} said={inSheet ? said?.words ?? null : null} onOpen={() => setSaid(null)} />
                {partner ? <Link href={`/app/chat/conversation/${encodeURIComponent(partner)}`} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="handover.chat">{seller ? `Message ${other}` : 'Message the seller'}</Link> : null}
              </div>
            )}
    </PageFrame>
  );
}

/** The way to it: on the listing, on the buyer's own offer and on the seller's. */
export function HandoverCard({ listingId, offer, seller, marked = false, className = '' }: { /** With its badge, where nothing beside it says it. */ marked?: boolean; listingId: string; offer: dealItems.SeenOffer; seller: boolean; className?: string }) {
  const now = offer.reservation?.now;
  if (!now) return null;
  return (
    <div className={`space-y-2.5 ${className}`}>
      <InfoCard tone={toneFor(now.state, seller)} title={now.title} line={now.line} href={handoverPath(listingId, offer.id)} badge={marked ? offer.badge : null} testId="item.handover" />
      {/* "Not paid yet. Their card is held, … Don’t hand it over until this page says Paid." */}
      {seller && now.warning ? <InfoCard tone="warn" title={offer.reservation?.line ?? now.warning} testId="item.handover.warning" /> : null}
    </div>
  );
}
