'use client';

import { useState, type ReactNode } from 'react';
import { auth, type dealHolds } from '@pantopus/api';
import StepUpPasswordModal, { type StepUpRequest } from '@/components/settings/StepUpPasswordModal';
import { FILLED_BUTTON, QUIET_BUTTON } from '@/components/takenCareOf/parts';
import { InfoCard, Note } from '../parts';

/** The exact words, whole, before they prove who they are: what is kept is what they read. The same for a first yes and for other hours. */
export default function ExactWords({ read, heading = 'This is what you allow', title, confirm, saving, off, children, onProof, onBack }: {
  read: dealHolds.HoldWords; heading?: string; /** Of signing in again. */ title: string; confirm: string; saving: boolean; off: boolean; /** What went wrong. */ children?: ReactNode; onProof: (proof: string) => void; onBack: () => void;
}) {
  const [asks, setAsks] = useState<StepUpRequest | null>(null);
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const verify = () => {
    if (off) return;
    setAsks({ purpose: 'allow_item_hold', title, description: 'Sign in again, so that only you can allow this.', confirmLabel: confirm });
    auth.getAuthMethods().then((methods) => setHasPassword(methods.hasPassword), () => setHasPassword(null));
  };
  return (
    <div className="space-y-4" data-testid="hold.words">
      <h2 id="hold-title" tabIndex={-1} className="px-1 text-[22px] font-bold leading-8 text-app-text outline-none [overflow-wrap:anywhere]">{heading}</h2>
      <p className="whitespace-pre-line break-words rounded-xl border border-app-border bg-app-surface p-4 text-[16px] leading-7 text-app-text" data-testid="hold.text">{read.text}</p>
      <Note>These words are kept with it, exactly as they stand here.</Note>
      {[read.line, read.hours_line].map((line) => (line ? <InfoCard key={line} tone="warn" title={line} testId="hold.wordsLine" /> : null))}
      {children}
      <div className="space-y-2.5">
        <button type="button" onClick={verify} disabled={off} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="hold.verify">{saving ? 'Saving…' : read.button}</button>
        <button type="button" onClick={onBack} disabled={saving} className={`w-full ${QUIET_BUTTON}`} data-testid="hold.back">Change something</button>
      </div>
      <StepUpPasswordModal request={asks} hasPassword={hasPassword} onResolve={(proof) => { setAsks(null); if (proof) onProof(proof); }} />
    </div>
  );
}
