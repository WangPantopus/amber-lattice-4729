'use client';

// A new time that both agree on (09-commitment-contract.md, section 11.1). Until the other one says yes, the old time stands: every sentence here says so. What can be
// chosen, and until when at the latest, is the server's.

import { useEffect, useState } from 'react';
import type { dealItems } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { FILLED_BUTTON, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import DecisionSheet from '@/components/decision/DecisionSheet';
import { Choice, FIELD, FIELDS, FieldRow, InfoCard, Note, SheetButtons, TONES } from '../parts';
import { endOf, fromField, toField, whenText } from '../times';
import { OFFLINE_NOT_SENT } from '../words';

export interface TimeSteps { suggest: (starts_at: string, ends_at: string) => Promise<boolean | null>; answer: (what: 'yes' | 'no' | 'take_back', id: string) => Promise<boolean | null> }
const OTHER = 'other';
/** The server takes no longer one. */
const MOST_MS = 12 * 60 * 60_000;

/** One of the seller's own hours, or another one that is over in time. */
function SuggestSheet({ suggest, zone, open, busy, said, onClose, onSend }: { suggest: NonNullable<dealItems.HandoverTime['suggest']>; zone: string | null; open: boolean; busy: boolean; /** Why it didn't go, in the server's words. */ said: string | null; onClose: () => void; onSend: (from: Date, to: Date) => void }) {
  const offline = !useOnlineStatus().isOnline;
  const [picked, setPicked] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  useEffect(() => { if (open) { setPicked(suggest.choices.length ? null : OTHER); setFrom(''); setTo(''); } // eslint-disable-next-line react-hooks/exhaustive-deps -- as it opens
  }, [open]);
  const [first, last] = [new Date(suggest.from), new Date(suggest.until)];
  const start = fromField(from, zone);
  const end = endOf(start, to, zone);
  const soon = !!start && start < first;
  const late = (!!start && start >= last) || (!!end && end > last);
  const long = !!start && !!end && end.getTime() - start.getTime() > MOST_MS;
  /** An end before the start is the next day's: said, so that nobody means another one. */
  const nextDay = !!start && !!end && toField(end, zone).slice(0, 10) !== toField(start, zone).slice(0, 10);
  const one = suggest.choices.find((choice) => choice.starts_at === picked) ?? null;
  const ready = picked === OTHER ? !!start && !!end && !soon && !late && !long : !!one;
  return (
    <DecisionSheet onClose={() => { if (!busy) onClose(); }} opened={!open ? null : {
      kind: 'other', name: 'handover-time', body: (id) => (
        <form className="space-y-3.5" data-testid="handover.timeSheet" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); if (!ready || busy || offline) return; if (one) onSend(new Date(one.starts_at), new Date(one.ends_at)); else if (start && end) onSend(start, end); }}>
          <h2 id={id} tabIndex={-1} className="pr-10 text-[21px] font-bold leading-7 text-app-text outline-none">{suggest.title}</h2>
          <p className="break-words px-1 text-[16px] leading-6 text-app-text" data-testid="handover.timeSheet.line">{suggest.line}</p>
          <div role="radiogroup" aria-labelledby={id} className="space-y-2">
            {suggest.choices.map((choice) => <Choice key={choice.starts_at} type="radio" name="handover-time" on={picked === choice.starts_at} title={choice.label} onChange={() => setPicked(choice.starts_at)} testId="handover.time.choice" />)}
            {suggest.choices.length ? <Choice type="radio" name="handover-time" on={picked === OTHER} title="Another time" onChange={() => setPicked(OTHER)} testId="handover.time.other" /> : null}
          </div>
          {picked === OTHER ? (
            <div className={FIELDS}>
              <FieldRow label="From" hint={soon ? 'That’s too soon. Choose a later one.' : undefined}>{(id_) => <input id={id_} type="datetime-local" min={toField(first, zone)} max={toField(last, zone)} value={from} onChange={(event) => setFrom(event.target.value)} className={`max-w-full ${FIELD}`} data-testid="handover.time.from" />}</FieldRow>
              <FieldRow label="Until" note={nextDay && !late && !long ? `That’s ${whenText(end, null, zone)}, the next day.` : undefined} hint={late ? `It has to be over by ${whenText(last, null, zone)}.` : long ? `That’s until ${whenText(end, null, zone)}. 12 hours at most.` : undefined}>{(id_) => <input id={id_} type="time" value={to} onChange={(event) => setTo(event.target.value)} className={FIELD} data-testid="handover.time.to" />}</FieldRow>
            </div>
          ) : null}
          <SheetButtons>
            {said ? <InfoCard tone="warn" title={said} status testId="handover.time.said" /> : null}
            {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
            <button type="submit" disabled={!ready || busy || offline} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="handover.time.send">{busy ? 'Sending…' : suggest.send}</button>
            <button type="button" onClick={onClose} disabled={busy} className={`w-full justify-center ${TEXT_BUTTON}`}>Not now</button>
          </SheetButtons>
        </form>
      ),
    }} />
  );
}

/** The one suggestion that waits: over everything else for whoever has to answer it. */
export function OpenTime({ time, steps, busy, off }: { time: dealItems.HandoverTime | null | undefined; steps: TimeSteps; busy: string | null; off: boolean }) {
  const one = time?.open;
  if (!one) return null;
  return (
    <section aria-label={one.title} role="status" className={`space-y-3 rounded-2xl border px-4 py-3.5 ${TONES[one.mine ? 'plain' : 'warn'].box}`} data-testid="handover.openTime" data-mine={one.mine}>
      <div>
        <p className={`text-[15px] font-bold leading-5 ${one.mine ? 'text-app-text' : 'text-app-warning'}`}>{one.title}</p>
        <p className="mt-0.5 break-words text-[21px] font-bold leading-7 text-app-text" data-testid="handover.openTime.when">{one.when}</p>
        <p className="mt-0.5 break-words text-[15px] leading-6 text-app-text">{one.line}</p>
      </div>
      {one.mine ? (one.take_back ? <button type="button" onClick={() => { void steps.answer('take_back', one.id); }} disabled={off} className={`-ml-2 ${TEXT_BUTTON}`} data-testid="handover.time.takeBack">{busy === 'time_take_back' ? 'Saving…' : one.take_back}</button> : null) : (
        <div className="flex flex-wrap gap-2.5">
          <button type="button" onClick={() => { void steps.answer('yes', one.id); }} disabled={off} className={`flex-1 basis-40 ${FILLED_BUTTON}`} data-testid="handover.time.yes">{busy === 'time_yes' ? 'Saving…' : one.yes}</button>
          <button type="button" onClick={() => { void steps.answer('no', one.id); }} disabled={off} className={`flex-1 basis-40 ${QUIET_BUTTON}`} data-testid="handover.time.no">{busy === 'time_no' ? 'Saving…' : one.no}</button>
        </div>
      )}
    </section>
  );
}

/** The quiet way to another time, or why there is none any more. */
export default function HandoverTime({ time, zone, steps, busy, off, said, onOpen }: { time: dealItems.HandoverTime | null | undefined; zone: string | null; steps: TimeSteps; busy: string | null; off: boolean; said: string | null; /** What was said about an earlier try goes. */ onOpen: () => void }) {
  const [open, setOpen] = useState(false);
  const suggest = time?.suggest ?? null;
  // It can't be suggested any more while the sheet is open: somebody was first, and the page says what.
  useEffect(() => { if (!suggest) setOpen(false); }, [suggest]);
  return (
    <>
      {suggest ? <button type="button" onClick={() => { onOpen(); setOpen(true); }} disabled={off} className={`w-full ${QUIET_BUTTON}`} data-testid="handover.time.suggest">{suggest.label}</button> : null}
      {time?.note ? <Note testId="handover.time.note">{time.note}</Note> : null}
      {suggest ? <SuggestSheet suggest={suggest} zone={zone} open={open} busy={busy === 'time_suggest'} said={said} onClose={() => setOpen(false)} onSend={(from, to) => { void steps.suggest(from.toISOString(), to.toISOString()).then((went) => { if (went) setOpen(false); }); }} /> : null}
    </>
  );
}
