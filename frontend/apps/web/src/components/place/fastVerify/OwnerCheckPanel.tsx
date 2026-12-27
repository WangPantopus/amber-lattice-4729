'use client';

// Where an owner's ID and title check stands (VERIFY2): on the claim's page, in its card on My Homes and in the
// waiting room. It never says who the county's owner of record is, or who objected.

import { CheckCircle2, Clock, FileText, IdCard, Lock, Upload } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import type { OwnerCheck } from '@pantopus/api';
import { ownerStep, useOwnerCheckProgress } from './ownerCheck';
import { WayRow } from './ConfirmWays';
import { ID_WORDS, OWNER_WORDS, verifiedDay } from './fastVerifyWords';

const primary = 'w-full min-h-[48px] rounded-xl bg-primary-600 hover:bg-primary-700 text-white font-semibold text-[15px] disabled:opacity-40 disabled:cursor-not-allowed transition-colors';

function Check({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5 text-[15px] leading-[21px] text-app-text">
      {done
        ? <CheckCircle2 size={18} strokeWidth={2.25} aria-hidden className="mt-0.5 shrink-0 text-app-home" />
        : <Clock size={18} strokeWidth={2.25} aria-hidden className="mt-0.5 shrink-0 text-app-text-muted" />}
      <span>{children}{done ? <span className="sr-only"> (done)</span> : null}</span>
    </li>
  );
}

export default function OwnerCheckPanel({ homeId, owner, identity, returned = false, compact = false, busy = false, onStart, onUpload, onOwner }: {
  homeId: string;
  owner: OwnerCheck;
  /** The claim's own word on the ID check, for "Stripe couldn't read that" after a reload. */
  identity?: string | null;
  /** The person just came back from Stripe's page. */
  returned?: boolean;
  /** In a claim's card: no page heading, and starting happens on the claim's page. */
  compact?: boolean;
  busy?: boolean;
  /** Opens Stripe (the claim's page), or the claim's page (a card). */
  onStart: () => void;
  onUpload: () => void;
  /** A newer answer, read while the check was on its way. */
  onOwner?: (owner: OwnerCheck) => void;
}) {
  const step = ownerStep(owner);
  const progress = useOwnerCheckProgress({ homeId, claimId: owner.claim_id, active: step === 'checking', returned, onOwner });
  const Heading = compact ? 'p' : 'h1';
  const heading = compact ? 'text-[15px] font-semibold text-app-text' : 'text-2xl font-bold text-app-text';
  const text = compact ? 'mt-1 text-sm text-app-text-secondary' : 'mt-2 text-[15px] leading-[22px] text-app-text-secondary';

  // The answer after a check replaces "Checking your ID": its heading takes the focus, so it is read out.
  const checking = step !== 'confirmed' && (step === 'checking' || progress.catchingUp);
  const result = useRef<HTMLDivElement>(null);
  const wasChecking = useRef(checking);
  useEffect(() => {
    if (wasChecking.current && !checking && !compact) result.current?.focus();
    wasChecking.current = checking;
  }, [checking, compact]);

  if (checking) {
    return (
      <div data-testid="owner-check-checking" role="status">
        <Heading className={heading}>{OWNER_WORDS.idLabel}</Heading>
        <ul className="mt-3 space-y-2">
          {owner.state === 'checking_title' && !progress.catchingUp ? (
            <><Check done>{OWNER_WORDS.idDone}</Check><Check done={false}>Checking the county record</Check></>
          ) : <Check done={false}>{ID_WORDS.waiting}</Check>}
        </ul>
        {progress.slow ? (
          <button type="button" onClick={(e) => { e.stopPropagation(); progress.again(); }} className="mt-3 min-h-11 text-sm font-semibold text-primary-600 underline-offset-2 hover:underline dark:text-primary-300">
            Check again
          </button>
        ) : null}
      </div>
    );
  }

  if (step === 'waiting') {
    const day = verifiedDay(owner.opens_at);
    return (
      <div ref={result} tabIndex={-1} className="outline-none" data-testid="owner-check-waiting">
        <Heading className={heading}>{OWNER_WORDS.waitingTitle}</Heading>
        <p className={text}>
          {day ? <>Your owner tools open on <strong className="font-semibold text-app-text">{day}</strong>. </> : null}
          {OWNER_WORDS.waitingRest}
        </p>
        <ul className={compact ? 'mt-3 space-y-2' : 'mt-5 space-y-3 rounded-2xl border border-app-border bg-app-surface p-4'}>
          <Check done>{OWNER_WORDS.idDone}</Check>
          <Check done>{OWNER_WORDS.titleDone}</Check>
          {day ? <Check done={false}>Opens {day}</Check> : null}
        </ul>
      </div>
    );
  }

  if (step === 'needs_document') {
    return (
      <div ref={result} tabIndex={-1} className="outline-none" data-testid="owner-check-no-match">
        {compact ? null : <h1 className={heading}>{OWNER_WORDS.addDocument}</h1>}
        <p className={compact ? 'text-sm text-app-text-secondary' : text}>{OWNER_WORDS.noMatch}</p>
        <button type="button" onClick={(e) => { e.stopPropagation(); onUpload(); }} className={`${primary} mt-4 ${compact ? 'sm:w-auto sm:px-5' : ''}`}>
          {OWNER_WORDS.addDocument}
        </button>
      </div>
    );
  }

  if (step === 'person') {
    return (
      <div ref={result} tabIndex={-1} className="outline-none" data-testid="owner-check-person">
        {compact ? null : <h1 className={heading}>Your ownership claim</h1>}
        <p className={compact ? 'text-sm text-app-text' : text}>{OWNER_WORDS.withPerson}</p>
        {compact ? null : (
          <button type="button" onClick={onUpload} className="mt-3 min-h-11 text-sm font-semibold text-primary-600 underline-offset-2 hover:underline dark:text-primary-300">Add another document</button>
        )}
      </div>
    );
  }

  if (step === 'confirmed') {
    return (
      <div ref={result} tabIndex={-1} className="outline-none" data-testid="owner-check-confirmed">
        <Heading className={heading}>{OWNER_WORDS.waitingTitle}</Heading>
        <p className={text}>Your owner tools are open.</p>
      </div>
    );
  }

  const unreadable = progress.unreadable || identity === 'requires_input';
  const again = unreadable ? (
    <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">{ID_WORDS.tryAgain}</p>
  ) : null;

  if (compact) {
    return (
      <div className="space-y-3" data-testid="owner-check-start">
        {again}
        <div className="overflow-hidden rounded-xl border border-app-border bg-app-surface">
          <WayRow icon={IdCard} label={OWNER_WORDS.idLabel} sub={OWNER_WORDS.idSub} divided={false} onClick={onStart} testId="owner-start-id" />
          <WayRow icon={Upload} label={OWNER_WORDS.uploadLabel} sub={OWNER_WORDS.uploadSub} muted divided onClick={onUpload} testId="owner-start-upload" />
        </div>
      </div>
    );
  }

  return (
    <div ref={result} tabIndex={-1} className="space-y-4 outline-none" data-testid="owner-check-start">
      <h1 className={heading}>Confirm you own this home</h1>
      {again}
      <section className="rounded-2xl border border-app-border bg-app-surface p-4 shadow-sm">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-100 text-primary-600 dark:bg-primary-900/50 dark:text-primary-300"><IdCard size={20} aria-hidden /></span>
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold text-app-text">{OWNER_WORDS.idLabel}</h2>
            <p className="mt-0.5 text-sm text-app-text-secondary">{OWNER_WORDS.idSub}</p>
          </div>
        </div>
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-primary-50 px-3.5 py-3 text-[13.5px] text-primary-800 dark:bg-primary-950/30 dark:text-primary-200">
          <Lock size={16} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />{OWNER_WORDS.consent}
        </p>
        <button type="button" disabled={busy} onClick={onStart} className={`${primary} mt-4`} data-testid="owner-start-id">{busy ? 'Opening…' : ID_WORDS.button}</button>
      </section>
      <div className="overflow-hidden rounded-2xl border border-app-border bg-app-surface shadow-sm">
        <WayRow icon={FileText} label={OWNER_WORDS.uploadLabel} sub={OWNER_WORDS.uploadSub} muted divided={false} onClick={onUpload} testId="owner-start-upload" />
      </div>
    </div>
  );
}
