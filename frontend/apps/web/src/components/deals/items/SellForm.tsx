'use client';

// "Sell with Pantopus" (04A, drawing 35; contract 07, sections 8 and 10): the least after fees, until when, who loads and what
// counts most; with "Negotiate for me" also what to come down to; and, where the server offers it, one automatic yes. The
// whole permission stands above the button. The least is the seller's own and is said to be private where it is typed.

import { useState } from 'react';
import type { dealItems } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { TAKEN_CARE_OF_PATH } from '@/lib/takenCareOf';
import { Caption, Choice, FIELD, FIELDS, FieldRow, InfoCard, Lines, Note, OneOf, Segments, SheetButtons, dollarsOf } from '../parts';
import Permission, { Levels } from '../Permission';
import { toField } from '../times';
import SuggestionCard from '../learn/SuggestionCard';
import UsedHere from '../learn/Uses';
import { useHeld } from '../useHeld';
import { NOT_LOADED, OFFLINE_NOT_SENT, PROMISE, codeOf, isRefusal, reasonOf } from '../words';
import { sellWrong, type SellDraft } from './sell';

const LOADS = [{ value: 'buyer', label: 'Buyer handles it' }, { value: 'seller', label: 'I help' }, { value: 'open', label: 'Leave open' }] as const;
const STRATEGIES = [{ value: 'fast', label: 'Sell fast' }, { value: 'balanced', label: 'Balanced' }, { value: 'top', label: 'Top price' }] as const;

function Dollars({ id, value, onChange, placeholder = 'None', testId }: { id: string; value: string; onChange: (value: string) => void; placeholder?: string; testId: string }) {
  return <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span><input id={id} inputMode="decimal" autoComplete="off" placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value.replace(/[^\d.]/g, '').slice(0, 8))} className={`w-24 text-right ${FIELD}`} data-testid={testId} /></span>;
}

export default function SellForm({ id, title, hidden = false, photos = null, draft, onChange, back, yes, no, start, working, failure, onYes, onNo }: {
  id: string; title: string; /** A private match: collected only. What isn't offered there isn't drawn. */ hidden?: boolean; /** "Good condition", when the form was filled from photos. */ photos?: string | null; draft: SellDraft; onChange: (part: Partial<SellDraft>) => void;
  /** The terms as the server reads them now. */
  back: { read: dealItems.SellerPreview | null; settled: boolean; error: unknown; again: () => void };
  yes: string; no: string; /** When it starts. */ start: string; working: boolean; failure: { words: string; paused?: boolean } | null; onYes: () => void; onNo: () => void;
}) {
  const offline = !useOnlineStatus().isOnline;
  const [tried, setTried] = useState(false);
  const held = useHeld(title);
  const { read } = back;
  const wrong = sellWrong(draft);
  const problems = read?.problems ?? [];
  /** What is missing is said once they tried to go on; what doesn't fit, at once. */
  const said = (field: string) => { const line = problems.find((problem) => problem.field === field)?.line; return line && (tried || field !== 'target_cents' || draft.aim.trim()) ? line : undefined; };
  const others = problems.filter((problem) => !['min_net_cents', 'by', 'until', 'target_cents', 'last_cents', 'auto'].includes(problem.field ?? ''));
  const negotiable = read?.levels.some((level) => level.id === 'negotiate' && level.offered) ?? false;
  const negotiating = draft.level === 'negotiate';
  const automatic = read?.automatic?.offered ? read.automatic : null;
  const strategy = read?.strategies.find((one) => one.id === draft.strategy)?.line;
  const zone = read?.terms.zone;
  const ready = !!read && back.settled && !problems.length && !Object.keys(wrong).length;
  const press = () => { setTried(true); if (ready) onYes(); else document.querySelector('[data-testid="sell"] [data-problem]')?.scrollIntoView({ block: 'center' }); };
  const hint = (text: string | undefined) => (text ? <span data-problem>{text}</span> : undefined);
  return (
    <div className="space-y-4" data-testid="sell">
      <div>
        <p className="pr-10 text-[14px] font-semibold text-app-text-secondary">Sell with Pantopus</p>
        <h2 id={id} tabIndex={-1} className="break-words text-[21px] font-bold leading-7 text-app-text outline-none">{title || 'Your item'}</h2>
      </div>
      {photos ? <InfoCard tone="plain" title="From your photos" line={`${photos}. Check the details before posting.`} testId="sell.photos" /> : null}
      {read ? <Lines rows={read.summary.filter((row) => ['Who can see it', 'Asking price'].includes(row.label))} testId="sell.public" /> : null}
      <div className={FIELDS}>
        <FieldRow label="Minimum after fees" note={`Your minimum stays private.${read?.gross_cents ? ` It means ${dollarsOf(read.gross_cents)} or more for the item, paid by card.` : ''}`} hint={hint(wrong.min ?? said('min_net_cents'))}>
          {(field) => <Dollars id={field} value={draft.min} onChange={(min) => onChange({ min })} testId="sell.min" />}
        </FieldRow>
        <FieldRow label="Collect by" note={draft.by ? undefined : 'Empty: no day in particular.'} hint={hint(said('by'))}>
          {(field) => <input id={field} type="datetime-local" value={draft.by} onChange={(event) => onChange({ by: event.target.value })} className={`max-w-full ${FIELD}`} data-testid="sell.by" />}
        </FieldRow>
        {hidden ? null : <OneOf label="Loading" options={[...LOADS]} value={draft.loading} onChange={(loading) => onChange({ loading, learned: draft.learned?.filter((one) => one.field !== 'loading') })} testId="sell.loading" />}
        {read?.uses?.some((one) => one.field === 'loading') ? <div className="px-3.5 py-2.5"><UsedHere uses={read.uses} field="loading" /></div> : null}
        {read?.suggestion ? <div className="p-3"><SuggestionCard key={read.suggestion.seen} suggestion={read.suggestion} onAnswered={(answer) => { const who = read.suggestion?.id.split(':').pop(); if (answer === 'once' && (who === 'buyer' || who === 'seller')) onChange({ loading: who }); else back.again(); }} /></div> : null}
        <FieldRow label="Compare until" hint={hint(said('until'))}>
          {(field) => <input id={field} type="datetime-local" value={draft.until || toField(read?.terms.until, zone)} onChange={(event) => onChange({ until: event.target.value })} className={`max-w-full ${FIELD}`} data-testid="sell.until" />}
        </FieldRow>
      </div>
      <Segments label="Selling strategy" options={[...STRATEGIES]} value={draft.strategy} onChange={(next) => onChange({ strategy: next })} testId="sell.strategy" />
      {strategy ? <Note testId="sell.strategyLine">{strategy}</Note> : null}
      {negotiable || negotiating ? <><Caption id={`${id}-level`}>What can I do for you?</Caption><Levels id={`${id}-level`} levels={read?.levels ?? []} value={draft.level} onChange={(level) => onChange({ level })} /></> : null}
      {negotiating ? (
        <div className={FIELDS}>
          <FieldRow label="Come down to first" note="My first offer to a buyer, for the item." hint={hint(wrong.aim ?? said('target_cents'))}>{(field) => <Dollars id={field} value={draft.aim} placeholder="" onChange={(aim) => onChange({ aim })} testId="sell.aim" />}</FieldRow>
          <FieldRow label="Last offer" note="My second and last one. It can stay empty." hint={hint(wrong.last ?? said('last_cents'))}>{(field) => <Dollars id={field} value={draft.last} onChange={(last) => onChange({ last })} testId="sell.last" />}</FieldRow>
        </div>
      ) : null}
      {automatic ? (
        <>
          <Choice on={draft.auto} title={automatic.title} line={automatic.line} onChange={(auto) => onChange({ auto })} testId="sell.auto" />
          {draft.auto ? <div className={FIELDS}><FieldRow label="For the item, at least" hint={hint((tried || draft.autoFrom.trim() ? wrong.autoFrom : undefined) ?? said('auto'))}>{(field) => <Dollars id={field} value={draft.autoFrom} placeholder="" onChange={(autoFrom) => onChange({ autoFrom })} testId="sell.autoFrom" />}</FieldRow></div> : null}
        </>
      ) : null}
      {read ? <div aria-busy={!back.settled} className={back.settled ? '' : 'opacity-60'}><Permission words={read} others="What buyers see" mark={(line) => !!read.terms.auto && /^Accept /.test(line)} /></div>
        : back.error ? <InfoCard tone="warn" title={isRefusal(back.error) ? reasonOf(back.error) : NOT_LOADED} status testId="sell.unread">{codeOf(back.error) === 'DEAL_LIMIT' ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : <button type="button" onClick={back.again} className={TEXT_BUTTON}>Try again</button>}</InfoCard>
          : <p role="status" className="px-1 text-[15px] text-app-text-secondary">{Object.keys(wrong).length ? 'Check the amounts above first.' : 'Reading them back…'}</p>}
      <InfoCard title={read?.terms.auto ? 'I accept only what you allowed.' : 'You accept.'} line={`${start}${read ? ` ${read.ends_line}` : ''}`} testId="sell.lastWord" />
      <Note>{PROMISE}</Note>
      {others.map((problem) => <InfoCard key={problem.line} tone="warn" title={problem.line} status />)}
      {/* The permission is read before it is given: its button comes after it. */}
      <SheetButtons after>
        {failure ? <InfoCard tone="warn" title={failure.words} status testId="sell.failure">{failure.paused ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : null}</InfoCard> : null}
        {tried && read && back.settled && problems.length ? <InfoCard tone="warn" title={problems[0].line} status testId="sell.problem" /> : null}
        {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
        <button type="button" onClick={press} disabled={working || offline || held || !read || !back.settled || !!wrong.min} className={`min-h-[52px] w-full text-[17px] ${FILLED_BUTTON}`} data-testid="sell.yes">{working ? 'Saving…' : yes}</button>
        <button type="button" onClick={onNo} disabled={working} className={`w-full justify-center ${TEXT_BUTTON}`} data-testid="sell.no">{no}</button>
      </SheetButtons>
    </div>
  );
}
