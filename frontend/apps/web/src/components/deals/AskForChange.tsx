'use client';

// "Ask for a change" (screen 14): a drafted counter the poster reads, changes and sends. The amount is there only when a
// labeled typical price gives one; never from the poster's limit. Nothing is sent until they press the button.

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { deals, gigs } from '@pantopus/api';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { COMPARE_KEY } from './keys';
import { Caption, Choice, FIELD, FIELDS, FieldRow, InfoCard, Lines, Note, SheetButtons, centsOf, dollarsOf } from './parts';
import { NOT_LOADED, OFFLINE_NOT_SENT, isRefusal, reasonOf } from './words';

export default function AskForChange({ gigId, bid, onClose }: { gigId: string; bid: deals.ComparedBid | null; onClose: () => void }) {
  const client = useQueryClient();
  const offline = !useOnlineStatus().isOnline;
  const [draft, setDraft] = useState<deals.ChangeDraft | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [round, setRound] = useState(0);
  const [left, setLeft] = useState<string[]>([]);
  const [amount, setAmount] = useState('');
  const [words, setWords] = useState('');
  /** They wrote something of their own: it isn't rewritten under them. */
  const [own, setOwn] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const bidId = bid?.id ?? null;
  useEffect(() => {
    if (!bidId) return undefined;
    let current = true;
    setDraft(null); setError(null); setFailure(null); setLeft([]); setOwn(false);
    deals.draftChange(gigId, bidId).then((next) => {
      if (!current) return;
      setDraft(next); setAmount(next.amount_cents ? String(next.amount_cents / 100) : ''); setWords(next.message ?? '');
    }, (failed) => { if (current) setError(failed); });
    return () => { current = false; };
  }, [gigId, bidId, round]);

  const cents = centsOf(amount);
  // The server's button names whom it goes to: "Send to Alex".
  const name = draft?.button.replace(/^Send to /, '') ?? '';
  const include = (draft?.include ?? []).filter((item) => !left.includes(item.key)).map((item) => item.key);
  // The words follow the ticks until the poster writes their own: a helper never reads a request that isn't one.
  const tick = (key: string, on: boolean) => {
    if (!draft) return;
    const next = on ? left.filter((one) => one !== key) : [...left, key];
    setLeft(next);
    if (own) return;
    const asked = draft.include.filter((item) => !next.includes(item.key)).map((item) => `${item.label.charAt(0).toLowerCase()}${item.label.slice(1)}`);
    setWords(!next.length ? draft.message ?? '' : asked.length ? `Could you also ${asked.length > 1 ? `${asked.slice(0, -1).join(', ')} and ` : ''}${asked[asked.length - 1]}?` : '');
  };
  const same = !include.length && cents === bid?.amount_cents;
  const readAgain = () => client.invalidateQueries({ queryKey: [...COMPARE_KEY, gigId] });
  const send = async () => {
    if (!bidId || !cents || sending) return;
    setSending(true); setFailure(null);
    try {
      await gigs.counterBid(gigId, bidId, { amount: cents / 100, message: words.trim() || undefined, include });
      toast.success(`Sent to ${name}.`);
      void readAgain();
      onClose();
    } catch (failed) {
      setFailure(reasonOf(failed));
      void readAgain();
    } finally {
      setSending(false);
    }
  };
  return (
    <DecisionSheet onClose={() => { if (!sending) onClose(); }} opened={!bid ? null : {
      kind: 'other', name: draft ? 'change' : 'loading', body: (id) => (
        <form className="space-y-3.5" data-testid="askForChange" onSubmit={(event) => { event.preventDefault(); void send(); }}>
          <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{draft?.title ?? 'Ask for a change'}</h2>
          {!draft ? (error
            ? <InfoCard tone="warn" title={isRefusal(error) ? reasonOf(error) : NOT_LOADED} status>{isRefusal(error) ? null : <button type="button" onClick={() => setRound((n) => n + 1)} className={TEXT_BUTTON}>Try again</button>}</InfoCard>
            : <p role="status" className="text-[15px] text-app-text-secondary">Loading…</p>) : (
            <>
              {draft.bid_line ? <Lines rows={[{ label: `${name}’s bid`, value: draft.bid_line }]} /> : null}
              {draft.include.length ? (
                <div role="group" aria-label={`Ask ${name} to add`} className="space-y-2.5">
                  <Caption>Ask {name} to add</Caption>
                  {draft.include.map((item) => <Choice key={item.key} on={!left.includes(item.key)} title={item.label} onChange={(on) => tick(item.key, on)} testId={`askForChange.${item.key}`} />)}
                </div>
              ) : null}
              <div className={FIELDS}>
                <FieldRow label={amount ? 'You’d pay in total' : 'What would you pay in total?'}>
                  {(field) => <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span><input id={field} inputMode="decimal" autoComplete="off" value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, '').slice(0, 9))} className={`w-28 text-right ${FIELD}`} data-testid="askForChange.amount" /></span>}
                </FieldRow>
              </div>
              {draft.amount_note || (cents && cents !== draft.amount_cents) ? <Note>{cents && cents !== draft.amount_cents ? 'You typed this. ' : ''}{draft.amount_note}</Note> : null}
              <label className="block"><span className="px-1 text-[13px] font-bold uppercase tracking-wide text-app-text-secondary">Message</span>
                <textarea rows={3} maxLength={500} value={words} onChange={(event) => { setOwn(true); setWords(event.target.value); }} className={`mt-2 w-full resize-y !font-normal ${FIELD}`} data-testid="askForChange.message" /></label>
              <Note>{draft.after}{draft.expires_line ? ` ${draft.expires_line}` : ''}</Note>
            </>
          )}
          {draft && same ? <Note testId="askForChange.same">Nothing is different yet. Change the total, or ask for something to add.</Note> : null}
          <SheetButtons>
            {failure ? <InfoCard tone="warn" title={failure} status testId="askForChange.failure" /> : null}
            {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
            {draft ? <button type="submit" disabled={!cents || same || sending || offline} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="askForChange.send">{sending ? 'Sending…' : cents ? `Send ${dollarsOf(cents)} to ${name}` : draft.button}</button> : null}
            <button type="button" onClick={onClose} disabled={sending} className={`w-full justify-center ${TEXT_BUTTON}`}>Not now</button>
          </SheetButtons>
        </form>
      ),
    }} />
  );
}
