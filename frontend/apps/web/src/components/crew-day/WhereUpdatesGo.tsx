'use client';

import { useEffect, useRef, useState } from 'react';
import { crewDays } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { apiError } from '@/components/money/money';
import EmailCode from './EmailCode';
import { goneLink, type GoneLink } from './LinkAgain';
import { Busy, Card, Field, Problem, StateCard, TextInput, primaryButton, quietButton } from './parts';

type Visit = crewDays.CrewDayVisit;

/**
 * Another address for a guest's updates. The old one stays in use until a code from the new one is entered; from then on the
 * visit has a new private link (`onToken`), and the one this page was opened with is off.
 */
export default function WhereUpdatesGo({ visit, who, open, onClose, onVisit, onToken, onGone }: { visit: Visit; who: string; open: boolean; onClose: () => void; onVisit: (visit: Visit) => void; onToken: (token: string) => void; onGone: (gone: GoneLink) => void }) {
  const contact = visit.contact;
  const waiting = contact?.email_change ?? null;
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  const [againProblem, setAgainProblem] = useState('');
  const answer = useRef<HTMLDivElement>(null);
  const [done, setDone] = useState('');
  // Another address in place of the one a code went to.
  const [another, setAnother] = useState(false);
  useEffect(() => { if (done) answer.current?.focus(); }, [done]);
  const looksRight = /^\S+@\S+\.\S+$/.test(email.trim());
  const run = async (key: string, step: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setProblem('');
    setAgainProblem('');
    setNote('');
    try { await step(); } catch (error) {
      const gone = goneLink(error);
      if (gone && gone.why !== 'unknown') onGone(gone);
      else (key === 'again' ? setAgainProblem : setProblem)(apiError(error).message);
    }
    setBusy('');
  };
  const close = () => { setProblem(''); setAgainProblem(''); setNote(''); setDone(''); setAnother(false); setEmail(''); onClose(); };
  if (!contact) return null;
  return (
    <BottomSheet open={open} onClose={close} title="Where updates go" tall>
      <div className="space-y-4 pb-4">
        {done ? (
          <><div ref={answer} tabIndex={-1} role="status" className="outline-none"><StateCard tone="good" title={`Updates now go to ${done}`} body={`Your old email no longer gets them, and the old private link is off. This page has the new one; it is in the new email too.${visit.agreement ? ' A receipt for an earlier payment may still go to the old email. You find it on your visit as well.' : ''}`} /></div>
            <button type="button" className={primaryButton} onClick={close}>Back to my visit</button></>
        ) : waiting && !another ? (
          <EmailCode key={waiting.email_text} sent={{ booking_id: visit.id, email: waiting.email_text, resend_seconds: waiting.resend_seconds }} button="Save the new email" back="Use another address" onBack={() => setAnother(true)} onDone={() => {}}
            intro={<>We sent a six-digit code to <strong className="break-words text-app-text">{email.trim() || waiting.email_text}</strong>. The old email keeps working until you enter it.{waiting.expires_text ? ` The code works until ${waiting.expires_text}.` : ''}</>}
            check={async (code) => {
              try {
                const { booking, token } = await crewDays.changeEmailCode(visit.id, code, who);
                // First of all: the link this page has is off from now on.
                onToken(token);
                setDone(booking.contact?.email ?? (email.trim() || waiting.email_text));
                onVisit(booking);
              } catch (error) {
                const gone = goneLink(error);
                // An answer that got lost: the change may be done, and its new link is in the new mail.
                if (gone && gone.why !== 'unknown') { onGone(gone.why === 'off' ? { ...gone, text: `${gone.text} If you just changed your email, the new link is in the new one.` } : gone); return; }
                const { status, code: why } = apiError(error);
                if (!status) throw new Error("We didn't hear back. If the code was right, your new link is in the new email. Otherwise type the code again.");
                // Over, or tried too often: only a new code helps.
                if (why === 'CODE_EXPIRED' || why === 'CODE_LOCKED') { setProblem(apiError(error).message); setAnother(true); return; }
                throw error;
              }
            }}
            resend={email.trim() ? async () => { onVisit((await crewDays.changeEmail(visit.id, email.trim(), who)).booking); } : null} />
        ) : (
          <>
            <Card title="Now"><p className="break-words text-[0.9375rem] font-semibold leading-6 text-app-text">{contact.email_text ?? contact.email}</p>{contact.verified_text && <p className="text-sm leading-5 text-app-text-secondary">{contact.verified_text}</p>}
              <button type="button" className={`${quietButton} -ml-3 mt-1`} disabled={Boolean(busy)} onClick={() => void run('again', async () => { onVisit((await crewDays.visitLinkAgain(visit.id, who)).booking); setNote('Sent. It is a new link: once you open it, this page\'s link ends.'); })}><Busy on={busy === 'again'}>Send my private link again</Busy></button>
              <Problem>{againProblem}</Problem>
              {note && <p role="status" className="text-sm leading-5 text-app-text-strong">{note}</p>}</Card>
            <form noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!looksRight) { setProblem('Enter the whole new email address.'); return; } void run('change', async () => { onVisit((await crewDays.changeEmail(visit.id, email.trim(), who)).booking); setAnother(false); }); }}>
              <Field label="New email" hint="We send a code there first. The old one keeps working until you enter it.">{(p) => <TextInput {...p} autoFocus={another} type="email" autoComplete="email" inputMode="email" value={email} placeholder="you@example.com" onChange={(e) => { setProblem(''); setEmail(e.target.value); }} />}</Field>
              <Problem>{problem}</Problem>
              <button type="submit" className={primaryButton} disabled={Boolean(busy)}><Busy on={busy === 'change'}>Send a code</Busy></button>
            </form>
          </>
        )}
      </div>
    </BottomSheet>
  );
}
