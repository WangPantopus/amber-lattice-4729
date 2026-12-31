'use client';

import { useState, type ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import { Busy, Card, Field, Problem, TextArea, TextInput, When, inputClass, primaryButton, quietButton, secondaryButton } from './parts';

type Ask = crewDays.CrewDayAsk;
type Wish = { date: string; part: 'morning' | 'afternoon' | 'any' };
/** What was picked and written, kept until it is sent: a stray tap beside the sheet loses nothing. */
export type AskTyped = { dates?: Wish[]; note?: string };

/** Up to three days that would suit a home that has reserved. Its visit stays until the crew agrees, and the card's sentence stands beside the tap. */
/** What stood beside the button may be another by now, and the visit couldn't be read: neither the old sentence nor its button, only a look at how it stands. */
export function ReadAgain({ busy, noTerms, onRead }: { busy: boolean; /** It was read, and the server offers no terms at this moment. */ noTerms: boolean; onRead: () => void }) {
  return (
    <div className="space-y-2.5">
      <p className="text-sm font-medium leading-5 text-app-text">{noTerms ? "Your visit stays as it is. This can't be agreed to just now. Check again in a moment." : "We couldn't read how your visit stands now. Nothing can be agreed to before that."}</p>
      <button type="button" className={secondaryButton} disabled={busy} onClick={onRead}><Busy on={busy}>Check again</Busy></button>
    </div>
  );
}

export function AskForAnotherDay({ can, cardText, readAgain, crewName, typed, busy, problem, onEdit, onAsk }: { can: crewDays.CrewDayCanAskDate; /** What a new day does to the card: exactly what goes out with the tap. */ cardText: string; /** Stands in the place of that sentence and the button until the visit was read. */ readAgain?: ReactNode; crewName: string; typed: AskTyped; busy: boolean; problem: string; /** Something was changed: what the server said about it before is over. */ onEdit: () => void; onAsk: (dates: Wish[], note: string) => void }) {
  const [dates, setAll] = useState<Wish[]>(typed.dates ?? [{ date: '', part: 'any' }]);
  const [note, setNote] = useState(typed.note ?? '');
  const [pressed, setPressed] = useState(false);
  const setDates = (next: Wish[]) => { typed.dates = next; setAll(next); setPressed(false); onEdit(); };
  const set = (i: number, change: Partial<Wish>) => { setDates(dates.map((d, j) => (j === i ? { ...d, ...change } : d))); };
  return (
    <form noValidate className="space-y-4 pb-4" onSubmit={(e) => { e.preventDefault(); if (readAgain) return; if (dates.some((d) => !d.date)) { setPressed(true); e.currentTarget.querySelector<HTMLInputElement>('input[type="date"]:not([data-set])')?.focus(); return; } onAsk(dates, note.trim()); }}>
      <p className="text-sm leading-5 text-app-text-strong">Your visit stays as it is until {crewName} agrees to a day you name here. No answer changes nothing. You can ask until {can.until_text}.{can.days_text && ` For now this crew comes ${can.days_text}${can.hours_text ? `, ${can.hours_text}` : ''}.`}</p>
      {dates.map((d, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2.5">
          <Field label={dates.length > 1 ? `Day ${i + 1}` : 'Day'} error={pressed && !d.date ? 'Pick a day.' : null}>{(p) => <TextInput {...p} type="date" data-set={d.date ? true : undefined} min={can.first_date} max={can.last_date} value={d.date} onChange={(e) => set(i, { date: e.target.value })} />}</Field>
          <Field label="Time of day">{(p) => <select {...p} className={inputClass} value={d.part} onChange={(e) => set(i, { part: e.target.value as Wish['part'] })}><option value="any">Any time</option><option value="morning">Morning</option><option value="afternoon">Afternoon</option></select>}</Field>
          {dates.length > 1 && <button type="button" aria-label={`Remove day ${i + 1}`} className="grid h-12 w-12 place-items-center rounded-xl border border-app-border-strong text-app-text-secondary hover:bg-app-hover" onClick={() => setDates(dates.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" aria-hidden /></button>}
        </div>
      ))}
      {dates.length < 3 && <button type="button" className={`${secondaryButton} !w-auto`} onClick={() => setDates([...dates, { date: '', part: 'any' }])}><Plus className="h-4 w-4" aria-hidden />Add another day</button>}
      <Field label="A short note (optional)" hint="The crew reads it.">{(p) => <TextArea {...p} rows={2} maxLength={300} value={note} onChange={(e) => { typed.note = e.target.value; setNote(e.target.value); }} />}</Field>
      <Problem>{problem}</Problem>
      {readAgain ?? <><p className="text-sm font-medium leading-5 text-app-text">{cardText}</p>
      <button type="submit" className={primaryButton} disabled={busy}><Busy on={busy}>{dates.length > 1 ? 'Ask for one of these days' : 'Ask for this day'}</Busy></button></>}
    </form>
  );
}

/** The days a home named, for both sides. */
export function NamedDays({ ask }: { ask: Ask }) {
  return <ul className="space-y-1">{(ask.dates ?? []).map((d) => <li key={d.date}><When>{d.date_text}, {d.part_text}</When></li>)}</ul>;
}

/** Another day on the household's own page: asked, or agreed to by the crew and waiting for one more yes, with the card's sentence beside it. */
export function AnotherDayAsked({ ask, cardText, waits, readAgain, busy, problem, onPress, onCard }: { ask: Ask; /** Beside a yes: what it does to the card, exactly what goes out with it. */ cardText: string | null; /** A tap on this visit isn't over. `yes`: what asks the card waits, a no doesn't. `all`: it was about this very date. */ waits: 'yes' | 'all' | null; /** Stands in the place of the sentence and the yes until the visit was read. */ readAgain?: ReactNode; busy: string; problem: string; onPress: (action: string) => void; /** Left out where no other card is offered. */ onCard?: () => void }) {
  return (
    <Card title={ask.title}><div className="space-y-3">
      {ask.crew_note && <p className="whitespace-pre-wrap break-words text-sm leading-5 text-app-text-strong">“{ask.crew_note}”</p>}
      {ask.state === 'open' && <NamedDays ask={ask} />}
      {/* Asked by a crew that runs late: the page's first card has said it already. */}
      {(ask.by !== 'crew' || ask.state === 'moving') && ask.text && <p className="text-sm leading-5 text-app-text-strong">{ask.text}</p>}
      {(ask.by !== 'crew' || ask.state === 'moving') && ask.ends_text && <p className="text-[0.8125rem] leading-5 text-app-text-secondary">{ask.ends_text}</p>}
      <Problem>{problem}</Problem>
      {!waits && (readAgain ?? (cardText && <p className="text-sm font-medium leading-5 text-app-text">{cardText}</p>))}
      {waits !== 'all' && <div className="space-y-2.5">
        {ask.actions.filter((action) => !((readAgain || waits) && action.key === 'yes')).map((action) => <button key={action.key} type="button" disabled={Boolean(busy)} onClick={() => onPress(action.key)} className={action.style === 'primary' ? primaryButton : action.style === 'secondary' ? secondaryButton : `${quietButton} -ml-3`}><Busy on={busy === `date_${action.key}`}>{action.label}</Busy></button>)}
        {ask.card && onCard && <button type="button" className={secondaryButton} disabled={Boolean(busy)} onClick={onCard}>Use another card</button>}
      </div>}
    </div></Card>
  );
}
