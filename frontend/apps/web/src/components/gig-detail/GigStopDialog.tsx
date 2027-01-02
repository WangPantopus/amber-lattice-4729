'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { GigStopReason } from '@pantopus/api';
import { RefreshCw, Hand, DollarSign, Siren, Calendar, XCircle, AlertTriangle, MessageCircle } from 'lucide-react';
import { stopActionLabel, stopProgressMessage } from './gigStopRecovery';
import { useGigStopRequest, type GigStopOptions } from './useGigStopRequest';
import SafetyWays from '@/components/deals/SafetyWays';
import { toast } from '@/components/ui/toast-store';

interface Props extends GigStopOptions { isOwner: boolean; onClose: () => void; /** Two people agreed on it in private: it is over when one of them goes, and never opens for offers. */ privateVisit?: boolean; /** What the button that led here is called, where that isn't what the step is called: "Cancel this booking". */ label?: string }
const ownerReasons: [GigStopReason, string][] = [['changed_plans', 'Changed my plans'],
  ['found_someone_else', 'Found someone else'], ['too_expensive', 'Bids too expensive'],
  ['emergency', 'Emergency'], ['other', 'Other']];
const workerReasons: [GigStopReason, string][] = [['schedule_conflict', 'Schedule conflict'],
  ['unable_to_complete', 'Unable to complete'], ['emergency', 'Emergency'],
  ['safety_concern', 'Safety concern'], ['other', 'Other']];
const reasonIcons = { changed_plans: RefreshCw, found_someone_else: Hand, too_expensive: DollarSign,
  emergency: Siren, schedule_conflict: Calendar, unable_to_complete: XCircle, safety_concern: AlertTriangle, bigger_than_described: AlertTriangle, other: MessageCircle };

/** "I’d rather not say": no reason is sent. */
const NOT_SAID = 'not_said';

export default function GigStopDialog(props: Props) {
  const state = useGigStopRequest(props);
  const [reason, setReason] = useState<GigStopReason | '' | typeof NOT_SAID>(props.initialReason ?? '');
  const [customReason, setCustomReason] = useState('');
  const action = state.attempt?.action ?? props.action;
  const title = action === props.action && props.label ? props.label : stopActionLabel(action);
  const requiresReason = state.preview?.reason_needed ?? action === 'cancel';
  /** Not needed, and still worth saying: an emergency isn't a late cancellation. */
  const mayGiveReason = state.preview?.reason_needed === false && !!(state.preview.reasons?.length || state.preview.private_reasons);
  const late = !state.attempt ? (state.chosen ?? state.preview)?.late_line ?? null : null;
  /** The terms for the chosen reason: a private one can waive the late fee. */
  const chosen = state.chosen;
  const terms = state.attempt?.terms ?? (chosen ?? state.preview)?.terms;
  const hidden = state.preview?.private_reasons;
  // In the words of the reading that would be sent: a waiver can be used up since the first one.
  const mine = (chosen ?? state.preview)?.private_reasons?.choices.find((one) => one.key === reason);
  const safety = mine?.safety ?? null;
  const fee = mine?.fee ?? null;
  /** Only its fee stands in the way of canceling, and a private reason waives that. */
  const onlyWaived = state.preview?.eligible === false && state.preview.unavailableReason === 'FEE_POLICY_REVIEW' && !!hidden?.choices.some((one) => one.fee?.waived);
  const choose = (value: GigStopReason | typeof NOT_SAID) => { setReason(value); void state.chooseReason(value === NOT_SAID ? null : value); };
  const otherId = props.isOwner ? terms?.workerId : terms?.ownerId;
  const completed = state.progress?.status === 'completed';
  const financial = state.attempt?.financialAction ?? (chosen ?? state.preview)?.financialAction;
  const eligible = (chosen ?? state.preview)?.eligible;
  // The stop rules send every started task to review. On a $0 task there is no fee to
  // review, so say what the person can do instead of talking about charges.
  const startedFree = !state.attempt && state.preview?.eligible === false
    && state.preview.unavailableReason === 'STARTED_POLICY_REVIEW' && terms?.amountCents === 0;
  // The page closes this dialog once the task is canceled: by when there is an answer about the fee has to outlive it.
  const looking = completed && state.progress?.feeReview?.state === 'open' ? state.progress.feeReview.line : null;
  useEffect(() => { if (looking) toast.info(looking); }, [looking]);
  const dialog = useRef<HTMLElement>(null);
  // What the reason means for the fee stands under it, and is brought into view.
  const feeBox = useRef<HTMLDivElement>(null);
  const feeLine = fee?.line ?? null;
  useEffect(() => { if (feeLine) feeBox.current?.scrollIntoView({ block: 'nearest' }); }, [feeLine]);
  const close = useRef(props.onClose); close.current = props.onClose;

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.focus();
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close.current(); return; }
      if (event.key !== 'Tab' || !dialog.current) return;
      const controls = Array.from(dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), textarea:not([disabled])'));
      const first = controls[0]; const last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) {
        event.preventDefault(); first?.focus();
      }
    };
    document.addEventListener('keydown', keyboard);
    return () => {
      document.removeEventListener('keydown', keyboard);
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  // Rendered into document.body: inside the app's <main> (its own stacking context) the header, the phone tab bar
  // and the floating chat and + buttons stayed on top of the dialog and covered its buttons.
  if (typeof document === 'undefined') return null;
  return createPortal(<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4">
    <section ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
      className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-app-surface shadow-2xl">
      <div className="px-6 py-5 border-b border-app-border-subtle">
        <h2 className="text-lg font-semibold text-app-text">{title}</h2>
        <p className="text-sm text-app-text-secondary mt-1">Please review what happens when you {requiresReason ? 'cancel' : 'continue'}.</p>
      </div>
      <div className="px-6 py-4 space-y-3">
      {state.retired ? <p role="alert">Your session or task changed. Close and reopen task actions to continue.</p> : <>
        {terms && <>
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-app-text-secondary uppercase">Policy:</span>
            <span className="px-2 py-0.5 text-xs font-semibold rounded-full bg-app-surface-sunken text-app-text-strong">
              {terms.policy.charAt(0).toUpperCase() + terms.policy.slice(1)}
            </span>
          </div>
          {startedFree ? <div className="rounded-lg p-4 bg-app-surface-sunken border border-app-border">
            <p className="text-sm font-medium text-app-text">
              {props.isOwner ? 'This task has already started' : "You've already started this task"}
            </p>
            <p className="text-xs mt-1 text-app-text-secondary">
              {props.isOwner
                ? "A started task can't be cancelled here. Message your helper to sort it out; when they mark it delivered, you can confirm it."
                : "A started task can't be cancelled here. Message the poster to sort it out, and mark it delivered when you're done."}
            </p>
          </div> : <div className={`rounded-lg p-4 ${terms.policyFeeCents > 0 || eligible === false ? 'bg-red-50 border border-red-200' : 'bg-green-50 border border-green-200'}`}>
            <p className={`text-sm font-medium ${terms.policyFeeCents > 0 || eligible === false ? 'text-red-900' : 'text-green-900'}`}>
              {terms.policyFeeCents > 0 ? `Current policy fee: $${(terms.policyFeeCents / 100).toFixed(2)} USD`
                : eligible === false ? 'Cancellation details need review' : 'No cancellation fee'}
            </p>
            <p className={`text-xs mt-1 ${terms.policyFeeCents > 0 || eligible === false ? 'text-red-700' : 'text-green-700'}`}>
              {state.attempt?.askAboutFee ? 'Nothing is charged before somebody has looked at it.'
                : financial === 'fee' && eligible !== false
                ? 'This fee is charged from the payment hold. The rest of the hold is released.'
                : terms.policyFeeCents > 0 || eligible === false
                  ? 'This action requires review. No fee has been confirmed as charged.'
                  : fee?.waived ? 'It is waived for this reason.' : 'This policy does not charge a fee at this stage.'}
            </p>
          </div>}
          <p className="text-sm text-app-text-secondary">Task amount: ${(terms.amountCents / 100).toFixed(2)} USD.</p>
        </>}
        {state.progress ? <p role="status">{stopProgressMessage(state.progress)}</p>
          : state.attempt ? <p role="status">This request is not confirmed yet. Check its status before starting another action.</p>
          : state.preview ? <>
            {!eligible ? !startedFree && (!onlyWaived || (!!chosen && chosen !== state.preview)) && <p role="status">This action needs review before it can continue. No completed cancellation or fee charge has been confirmed.</p>
              : <p>{props.privateVisit ? 'This visit will be cancelled once any payment operation is confirmed. Nobody else is asked.'
                : action === 'reopen_bidding' || action === 'worker_release'
                ? 'This will remove the current assignment and reopen the task for offers once any payment operation is confirmed.'
                : 'The task will be cancelled once any payment operation is confirmed.'}</p>}
            {state.preview.eligible && reason === 'bigger_than_described' && <p className="text-sm">They’ll be told it was bigger than described. This leaves no mark against you.</p>}
            {financial === 'release' && <p className="text-sm">The payment authorization hold must be released before this action completes.</p>}
            {financial === 'refund' && <p className="text-sm">A refund of the remaining captured payment must be confirmed before this action completes.</p>}
          </> : !state.error && <p role="status">Loading current task action details…</p>}
        {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
        {late && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm font-semibold text-app-warning" data-testid="stop.late">{late}</p>}
        {!state.attempt && (state.preview?.eligible || onlyWaived) && (requiresReason || mayGiveReason) && <div>
          <p className="text-sm font-medium text-app-text-strong mb-2">{requiresReason ? 'What happened?' : 'What happened? You don’t have to say.'}</p>
          {/* What the other person reads, and what only Pantopus does, as the server lists them; an older server has one list. */}
          {[{ title: hidden ? `The ${props.isOwner ? 'helper' : 'poster'} reads this` : null, list: onlyWaived ? [] : hidden && state.preview?.reasons ? state.preview.reasons.map((one): [GigStopReason, string] => [one.key, one.label]) : props.isOwner ? ownerReasons : workerReasons },
            { title: hidden?.line ?? null, list: hidden?.choices.map((one): [GigStopReason | typeof NOT_SAID, string] => [one.key ?? NOT_SAID, one.label]) ?? [] }].map((group, at) => group.list.length > 0 && <div key={at} className="space-y-1.5 mb-3">
            {group.title && <p className="text-sm text-app-text-secondary">{group.title}</p>}
            {group.list.map(([value, label]) => {
              const Icon = value === NOT_SAID ? MessageCircle : reasonIcons[value] ?? MessageCircle;
              return <div key={value}><button type="button" disabled={state.busy} aria-pressed={reason === value}
                onClick={() => choose(value)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg border-2 text-left transition text-sm disabled:opacity-50 ${
                  reason === value ? 'border-red-400 bg-red-50' : 'border-app-border hover:border-app-border'}`}>
                <span><Icon className="w-4 h-4" /></span>
                <span className="font-medium text-app-text">{label}</span>
              </button>
              {reason === value && fee && <div ref={feeBox} role="status" className={`mt-1.5 rounded-lg border px-3 py-2.5 text-sm ${fee.waived ? 'border-green-200 bg-green-50 text-green-900' : 'border-amber-300 bg-amber-50 text-app-warning'}`} data-testid="stop.fee"><p className="font-semibold">{fee.line}</p>
            {fee.ask && <div className="mt-2.5 space-y-2"><p className="text-app-text" data-testid="stop.askLine">{fee.ask.line}</p>
              <button type="button" disabled={state.busy || !chosen?.eligible || financial !== 'fee'} onClick={() => void state.submit(reason === NOT_SAID ? null : reason || null, undefined, true)}
                className="min-h-[44px] w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 font-semibold text-app-text transition hover:bg-app-hover disabled:opacity-50" data-testid="stop.askAboutFee">{fee.ask.label}</button></div>}</div>}
              </div>;
            })}
          </div>)}
          {safety && <div role="status" className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm font-semibold text-app-warning">{safety.line}<SafetyWays safety={safety} personId={otherId ?? null} task /></div>}
          {reason === 'other' && <div className="mt-3">
            <label htmlFor="gig-stop-explanation" className="block text-sm font-medium text-app-text-strong mb-1.5">Please describe</label>
            <textarea id="gig-stop-explanation" value={customReason} onChange={event => setCustomReason(event.target.value)}
              placeholder="Why are you cancelling?" maxLength={1000} disabled={state.busy} rows={3}
              className="w-full px-3 py-2 border border-app-border rounded-lg text-sm text-app-text placeholder:text-app-text-muted focus:outline-none focus:ring-2 focus:ring-red-400 focus:border-red-400 disabled:opacity-50 resize-none" />
            <p className="text-xs text-app-text-muted mt-1 text-right">{customReason.length}/1000</p>
          </div>}
        </div>}
        {!completed && !state.over && <button type="button" disabled={state.busy} onClick={() => void state.check()}
          className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50">{state.busy ? 'Checking…' : 'Check status'}</button>}
        {state.attempt && state.canRetry && <button type="button" disabled={state.busy} onClick={() => void state.submit()}
          className="ml-2 rounded-lg bg-primary-600 hover:bg-primary-700 px-3 py-2 text-sm text-white disabled:opacity-50">Retry this request</button>}
      </>}
      </div>
      <div className="px-6 py-4 border-t border-app-border-subtle">
        <div className="flex gap-3 justify-end">
          <button type="button" onClick={props.onClose}
            className="px-4 py-2 text-app-text-strong hover:bg-app-hover rounded-lg font-medium text-sm">{requiresReason && !state.attempt && !state.retired && !state.over ? 'Keep Gig' : 'Close'}</button>
          {!state.retired && !state.attempt && (state.preview?.eligible || onlyWaived) && !state.preview?.activeRequestId && <button type="button"
            disabled={state.busy || !chosen?.eligible || (requiresReason && (!reason || (reason === 'other' && !customReason.trim())))}
            onClick={() => void state.submit(reason === NOT_SAID ? null : reason || null, reason === 'other' ? customReason : undefined)}
            className="px-5 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 font-medium text-sm disabled:opacity-50 disabled:cursor-not-allowed">{title}</button>}
        </div>
        {state.attempt && !completed && !state.retired && <p className="mt-2 text-xs text-app-text-secondary">
          Closing this screen keeps the request. Reopen task actions to check its status.
        </p>}
      </div>
    </section>
  </div>, document.body);
}
