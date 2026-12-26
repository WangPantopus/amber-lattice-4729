'use client';

// "Sell with Pantopus" (drawing 78B; 17-founder-review.md, 1.3, 1.5 and 2.1): one level out of three, the least after fees, until when and what counts
// most, the rest in one closed row, and the whole permission above the button. Whatever is typed before fees shows what is left after
// them, in the server's own numbers. The least is the seller's own and is said to be private where it is typed.

import { useState } from 'react';
import type { dealItems } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import Link from '@/components/takenCareOf/OnlineLink';
import { FILLED_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { TAKEN_CARE_OF_PATH } from '@/lib/takenCareOf';
import { Caption, FIELD, FIELDS, FieldRow, InfoCard, OneOf, SheetButtons, centsOf, dollarsOf, toProblem } from '../parts';
import Permission, { Levels } from '../Permission';
import { Adjust, Goal, WhatYouGet, useFirstOffer } from '../sheet';
import { toField } from '../times';
import SuggestionCard from '../learn/SuggestionCard';
import UsedHere from '../learn/Uses';
import { useHeld } from '../useHeld';
import { NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf } from '../words';
import { sellWrong, type SellDraft } from './sell';

const LOADS = [{ value: 'buyer', label: 'Buyer handles it' }, { value: 'seller', label: 'I help' }, { value: 'open', label: 'Leave open' }] as const;
const STRATEGIES = [{ value: 'fast', label: 'Sell fast' }, { value: 'balanced', label: 'Balanced' }, { value: 'top', label: 'Top price' }] as const;

function Dollars({ id, value, onChange, off = false, placeholder = 'None', testId }: { off?: boolean; id: string; value: string; onChange: (value: string) => void; placeholder?: string; testId: string }) {
  return <span className="flex items-center gap-1.5"><span aria-hidden className="text-[16px] font-semibold text-app-text-secondary">$</span><input id={id} inputMode="decimal" autoComplete="off" disabled={off} placeholder={placeholder} value={off ? '' : value} onChange={(event) => onChange(event.target.value.replace(/[^\d.]/g, '').slice(0, 8))} className={`w-24 text-right ${FIELD}`} data-testid={testId} /></span>;
}

export default function SellForm({ id, title, hidden = false, photos = null, draft, onChange, back, yes, no, start, working, failure, onReload, onYes, onNo }: {
  id: string; title: string; /** A private match: collected only. What isn't offered there isn't drawn. */ hidden?: boolean; /** "Good condition", when the form was filled from photos. */ photos?: string | null; draft: SellDraft; onChange: (part: Partial<SellDraft>) => void;
  /** The terms as the server reads them now. */
  back: { read: dealItems.SellerPreview | null; settled: boolean; error: unknown; again: () => void };
  yes: string; no: string; /** When it starts. */ start: string; working: boolean; failure: { words: string; paused?: boolean } | null; /** What is saved now, after it changed elsewhere. */ onReload?: () => void; onYes: () => void; onNo: () => void;
}) {
  const offline = !useOnlineStatus().isOnline;
  const [tried, setTried] = useState(false);
  const held = useHeld(title);
  const { read } = back;
  const wrong = sellWrong(draft);
  const problems = read?.problems ?? [];
  /** What is missing is said once they tried to go on; what doesn't fit, at once. */
  const typed: Record<string, string> = { target_cents: draft.aim, auto: draft.autoFrom };
  const said = (field: string) => { const line = problems.find((problem) => problem.field === field)?.line; return line && (tried || !(field in typed) || typed[field].trim()) ? line : undefined; };
  const others = problems.filter((problem) => !['min_net_cents', 'by', 'until', 'target_cents', 'last_cents', 'auto'].includes(problem.field ?? ''));
  const negotiating = draft.level !== 'assist';
  const handling = draft.level === 'handle';
  /** With "Handle everything" a last offer counts only after a first one of their own. */
  const noFirst = handling && !draft.aim.trim();
  const zone = read?.terms.zone;
  // The first offer comes from what such things were sold for, or they say it: then it stands among the rules.
  const first = useFirstOffer(draft.aim, draft.level === 'negotiate' && read && back.settled ? read.suggested?.target_cents ?? null : undefined, draft.level === 'handle', (aim) => onChange({ aim }));
  const asking = draft.level === 'negotiate' && first.asked;
  /** "You receive $344.25 after the card fee": the server's own words, and only for the price that stands there. */
  const leaves = (field: 'from' | 'target' | 'last', price: string, words: string) => {
    const sum = read?.sums?.[field];
    return sum && back.settled && sum.amount_cents === centsOf(price) ? <span className="block font-semibold text-app-text" data-testid={`sell.receive.${field}`}>{words} {dollarsOf(sum.amount_cents)} → {sum.line}</span> : null;
  };
  const ready = !!read && back.settled && !problems.length && !Object.keys(wrong).length;
  const press = () => { setTried(true); if (ready) onYes(); else toProblem('sell'); };
  const hint = (text: string | undefined) => (text ? <span data-problem>{text}</span> : undefined);
  const firstOffer = (
    <FieldRow label="First offer" tag={first.from?.label} note={<>{first.from?.line ?? (handling ? 'It can stay empty: then I don’t negotiate.' : 'What I’d come down to first, for the item.')}{leaves('target', draft.aim, 'Buyer pays')}</>} hint={hint(wrong.aim ?? said('target_cents'))}>{(field) => <Dollars id={field} value={draft.aim} placeholder={handling ? 'None' : ''} onChange={(aim) => onChange({ aim })} testId="sell.aim" />}</FieldRow>
  );
  const insideWrong = !!(wrong.last ?? said('last_cents') ?? said('until')) || (!asking && !!(wrong.aim ?? said('target_cents')));
  const asks = read?.summary.find((row) => row.label === 'Asking price')?.value;
  return (
    <div className="space-y-4" data-testid="sell">
      <Goal id={id} over="Sell with Pantopus" title={title || 'Your item'} line={asks && asks !== 'Not said' ? `You ask ${asks}${read?.sums?.ask ? ` · ${read.sums.ask.line}` : ''}` : null} testId="sell.goal" />
      {photos ? <InfoCard tone="plain" title="From your photos" line={`${photos}. Check the details before posting.`} testId="sell.photos" /> : null}
      {(read?.levels.length ?? 0) > 1 ? <><h3 id={`${id}-level`} className="sr-only">What can I do for you?</h3><Levels id={`${id}-level`} levels={read?.levels ?? []} value={draft.level} onChange={(level) => onChange({ level })} /></> : null}
      <Caption>Your rules</Caption>
      <div className={FIELDS}>
        <FieldRow label="Minimum after fees" note={<>Only you see it.{read?.sums?.least && back.settled && centsOf(draft.min) === read.terms.min_net_cents ? <span className="block font-semibold text-app-text" data-testid="sell.gross">{read.sums.least.line}</span> : null}</>} hint={hint(wrong.min ?? said('min_net_cents'))}>
          {(field) => <Dollars id={field} value={draft.min} onChange={(min) => onChange({ min })} testId="sell.min" />}
        </FieldRow>
        {handling ? (
          <FieldRow label="Accept from" note={leaves('from', draft.autoFrom, 'Buyer offers at least') ?? 'For the item. Delivery isn’t in it.'} hint={hint(wrong.autoFrom ?? said('auto'))}>
            {(field) => <Dollars id={field} value={draft.autoFrom} placeholder="" onChange={(autoFrom) => onChange({ autoFrom })} testId="sell.autoFrom" />}
          </FieldRow>
        ) : null}
        <FieldRow label="Collect by" note={draft.by ? undefined : 'Empty: no day in particular.'} hint={hint(said('by'))}>
          {(field) => <input id={field} type="datetime-local" value={draft.by} onChange={(event) => onChange({ by: event.target.value })} className={`max-w-full ${FIELD}`} data-testid="sell.by" />}
        </FieldRow>
        <FieldRow label="What matters most" note={read?.strategies.find((one) => one.id === draft.strategy)?.line}>
          {(field) => <select id={field} value={draft.strategy} onChange={(event) => onChange({ strategy: event.target.value as SellDraft['strategy'] })} className={`max-w-full ${FIELD}`} data-testid="sell.strategy">{STRATEGIES.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}</select>}
        </FieldRow>
        {asking ? firstOffer : null}
      </div>
      <Adjust title={negotiating ? undefined : 'Adjust preferences'} line={read?.adjust_line ?? (hidden ? 'Until when' : 'Loading and until when')} wrong={(back.settled || Object.keys(wrong).length > 0) && insideWrong}>
        {hidden ? null : <OneOf label="Loading" options={[...LOADS]} value={draft.loading === 'open' && !draft.loadingSaid ? read?.terms.loading ?? 'open' : draft.loading} onChange={(loading) => onChange({ loading, loadingSaid: true, learned: draft.learned?.filter((one) => one.field !== 'loading') })} testId="sell.loading" />}
        {read?.uses?.some((one) => one.field === 'loading') ? <div className="px-3.5 py-2.5"><UsedHere uses={read.uses} field="loading" /></div> : null}
        {negotiating ? (
          <>
            {asking ? null : firstOffer}
            <FieldRow label="Last offer" note={noFirst ? 'Only with a first offer: then I negotiate too.' : <>My second and last one. It can stay empty.{leaves('last', draft.last, 'Buyer pays')}</>} hint={noFirst ? undefined : hint(wrong.last ?? said('last_cents'))}>{(field) => <Dollars id={field} value={draft.last} off={noFirst} onChange={(last) => onChange({ last })} testId="sell.last" />}</FieldRow>
          </>
        ) : null}
        <FieldRow label="Compare until" hint={hint(said('until'))}>
          {(field) => <input id={field} type="datetime-local" value={draft.until || toField(read?.terms.until, zone)} onChange={(event) => onChange({ until: event.target.value })} className={`max-w-full ${FIELD}`} data-testid="sell.until" />}
        </FieldRow>
      </Adjust>
      {read?.suggestion ? <SuggestionCard key={read.suggestion.seen} suggestion={read.suggestion} onStale={back.again} onAnswered={(answer) => { const who = read.suggestion?.id.split(':').pop(); if (answer === 'once' && (who === 'buyer' || who === 'seller')) onChange({ loading: who, loadingSaid: true }); else back.again(); }} /> : null}
      {read ? (
        <div aria-busy={!back.settled} className={`space-y-4 ${back.settled ? '' : 'opacity-60'}`}>
          <WhatYouGet lines={read.get} />
          <Permission words={read} ends={`${start} ${read.ends_line}`} mark={(line) => !!read.terms.auto && /^Accept /.test(line)} />
        </div>
      ) : back.error ? <InfoCard tone="warn" title={isRefusal(back.error) ? reasonOf(back.error) : NOT_LOADED} status testId="sell.unread">{codeOf(back.error) === 'DEAL_LIMIT' ? <Link href={TAKEN_CARE_OF_PATH} className={TEXT_BUTTON}>Open Taken care of</Link> : codeOf(back.error) === 'DEAL_CHANGED' && onReload ? <button type="button" onClick={onReload} className={TEXT_BUTTON} data-testid="sell.reload">Show what’s saved</button> : <button type="button" onClick={back.again} className={TEXT_BUTTON}>Try again</button>}</InfoCard>
        : <p role="status" className="px-1 text-[15px] text-app-text-secondary">{Object.keys(wrong).length ? 'Check the amounts above first.' : 'Reading them back…'}</p>}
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
