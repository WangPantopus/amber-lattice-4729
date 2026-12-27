'use client';

// The one sheet for every decision (docs/product/autopilot-v2/07-ui-design-spec.md, section 5): buying, telling people,
// booking, sending, asking, and what went wrong. The same parts in the same order, with different content.

import { useId, type ReactNode } from 'react';
import Link from '@/components/takenCareOf/OnlineLink';
import { Check, ChevronRight, Loader2, Sparkles, TriangleAlert } from 'lucide-react';
import { BUSINESS_BUTTON, FILLED_BUTTON, FOCUS, QUIET_BUTTON, Tile } from '@/components/takenCareOf/parts';
import MapsButton from '@/components/map/MapsMenu';
import type { DecisionButton, DecisionView, Fact, SentView } from './types';

const QUIETEST = `inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 py-2 text-[15px] font-semibold text-app-text-secondary transition hover:bg-app-hover hover:text-app-text disabled:opacity-60 ${FOCUS}`;

export function ActionButton({ button, look, className = '' }: { button: DecisionButton; look: string; className?: string }) {
  const inside = button.working ? <><Loader2 aria-hidden className="mr-2 h-5 w-5 shrink-0 animate-spin motion-reduce:animate-none" />{button.working}</> : button.label;
  // One that can't be used now is gray, whatever it was.
  const all = `${button.disabled ? `inline-flex cursor-not-allowed items-center justify-center rounded-xl bg-app-border px-4 py-2 font-semibold text-app-text-secondary` : look} ${className} text-center`;
  if (button.maps && !button.disabled && !button.working) return <MapsButton place={button.maps} onPress={button.onPress} className={all}>{inside}</MapsButton>;
  if (button.href && button.outside && !button.disabled && !button.working) return <a href={button.href} target="_blank" rel="noopener noreferrer" className={all}>{inside}<span className="sr-only"> (opens in a new tab)</span></a>;
  if (button.href && !button.disabled && !button.working) return <Link href={button.href} onClick={button.onPress} className={all}>{inside}</Link>;
  // While it works it keeps its color: it is doing what was asked, not refusing it.
  return <button type="button" onClick={button.working ? undefined : button.onPress} disabled={button.disabled} aria-busy={button.working ? true : undefined} aria-disabled={button.working ? true : undefined} className={all}>{inside}</button>;
}

export function Facts({ facts }: { facts: Fact[] }) {
  return (
    <ul className="space-y-3.5">
      {facts.map(({ icon: Icon, title, line, quiet = false }) => (
        <li key={title} className="flex items-start gap-3">
          <Icon aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-app-text-secondary max-[260px]:hidden" />
          <span className="min-w-0">
            <span className={`block break-words text-app-text ${quiet ? 'text-[15px] leading-6' : 'text-[16px] font-semibold leading-6'}`}>{title}</span>
            {line ? <span className="block break-words text-[14px] leading-5 text-app-text-secondary">{line}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The words that go out, as they go out. */
function Words({ children }: { children: ReactNode }) {
  return <blockquote className="whitespace-pre-line break-words rounded-2xl bg-app-surface-sunken p-4 text-[16px] leading-7 text-app-text dark:bg-app-surface-raised">{children}</blockquote>;
}

/**
 * What a decision says. `headingId` names it for its dialog. `nothingFirst`: on a full page (large text, a very short
 * window) what happens if they do nothing comes before the buttons, so nobody reaches them without passing it.
 */
export function Decision({ view, headingId, nothingFirst = false }: { view: DecisionView; headingId?: string; nothingFirst?: boolean }) {
  const ownId = useId();
  const id = headingId ?? ownId;
  const { yes, options } = view;
  const nothing = view.nothing ? <p className={`px-2 text-[14px] leading-5 text-app-text-secondary ${nothingFirst ? '' : 'text-center'}`}>{view.nothing}</p> : null;
  const yesLook = yes?.plain ? QUIET_BUTTON : view.business ? BUSINESS_BUTTON : FILLED_BUTTON;
  return (
    <div className="space-y-5" data-testid="decision">
      {view.before ? <p className="mr-10 flex items-start gap-2.5 text-[16px] font-semibold leading-6 text-app-text" data-testid="decision.before"><Check aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-app-success" />{view.before}</p> : null}
      <div className="flex items-start gap-4">
        {view.look ? <Tile look={view.look} large /> : null}
        <div className="min-w-0 flex-1">
          <h2 id={id} tabIndex={-1} className="break-words pr-10 text-[21px] font-bold leading-7 text-app-text outline-none max-[260px]:pr-0">{view.title}</h2>
          {view.line ? <p className="mt-0.5 break-words text-[15px] leading-6 text-app-text-secondary">{view.line}</p> : null}
        </div>
      </div>
      {view.onWords ? (
        <label className="block"><span className={view.wordsLabel ? 'mb-1.5 block text-[16px] font-semibold text-app-text' : 'sr-only'}>{view.wordsLabel ?? 'The message'}</span>
          {/* It opens because the person asked to change it. */}
          <textarea autoFocus rows={4} maxLength={view.wordsMax} value={view.words ?? ''} onChange={(event) => view.onWords?.(event.target.value)} className={`w-full resize-y rounded-2xl border border-app-border-strong bg-app-surface p-4 text-[16px] leading-7 text-app-text ${FOCUS}`} /></label>
      ) : view.words ? <div>{view.wordsLabel ? <p className="mb-1.5 text-[16px] font-semibold text-app-text">{view.wordsLabel}</p> : null}<Words>{view.words}</Words></div> : null}
      {view.card ? (
        <div className="flex items-start gap-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <div aria-hidden className="w-20 shrink-0 overflow-hidden rounded-lg shadow">{view.card.picture}</div>
          <p className="min-w-0 whitespace-pre-line break-words text-[16px] leading-7 text-app-text">{view.card.words}</p>
        </div>
      ) : null}
      {view.facts?.length ? <Facts facts={view.facts} /> : null}
      {view.extra}
      {options ? (
        <fieldset className="min-w-0 space-y-2.5">
          <legend className="sr-only">{view.title}</legend>
          {options.list.map((option) => {
            const on = option.id === options.picked;
            return (
              <label key={option.id} className={`flex min-h-[52px] cursor-pointer items-center gap-3 max-[260px]:flex-wrap rounded-xl border px-4 py-2.5 text-[16px] font-semibold text-app-text has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary-500 ${on ? 'border-primary-600 bg-primary-50' : 'border-app-border-strong bg-app-surface hover:bg-app-hover'}`}>
                <input type="radio" name={`${id}-options`} value={option.id} checked={on} onChange={() => options.onPick(option.id)} className="h-5 w-5 shrink-0 accent-sky-700 dark:accent-sky-400" />
                <span className="min-w-0 flex-1 break-words max-[260px]:basis-24">{option.label}</span>
                {option.price ? <span className="shrink-0 tabular-nums text-app-text-secondary">{option.price}</span> : null}
              </label>
            );
          })}
        </fieldset>
      ) : null}
      {view.steps ? (
        <div>
          <h3 className="mb-2 text-[16px] font-bold text-app-text">{view.steps.title}</h3>
          <ul className="divide-y divide-app-border-subtle overflow-hidden rounded-2xl border border-app-border">
            {view.steps.list.map((step) => (
              <li key={step.label}>
                <button type="button" onClick={step.onPress} className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left text-[16px] font-semibold text-app-text hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500">
                  <span className="min-w-0 flex-1 break-words">{step.label}</span><ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-app-text-muted" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.warning ? (
        <p role="status" className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-[15px] font-semibold leading-6 text-app-warning"><TriangleAlert aria-hidden className="mt-0.5 h-5 w-5 shrink-0" />{view.warning}</p>
      ) : null}
      {view.good ? <p className="rounded-xl border border-green-200 bg-app-success-bg p-4 text-[16px] font-semibold text-app-text">{view.good}</p> : null}
      {view.status}
      {nothingFirst ? nothing : null}
      <p role="status" className="sr-only">{yes?.working ?? ''}</p>
      {yes || view.others?.length || nothing ? (
        <div className="space-y-2">
          {yes ? (
            <div className="flex flex-wrap gap-2.5">
              <ActionButton button={yes} look={yesLook} className="min-h-[52px] flex-1 basis-40 text-[17px]" />
              {view.sideBySide ? <ActionButton button={view.sideBySide} look={QUIET_BUTTON} className="min-h-[52px] flex-1 basis-40 text-[17px]" /> : null}
            </div>
          ) : null}
          {yes?.note ? <p className="pb-1 text-center text-[14px] leading-5 text-app-text-secondary">{yes.note}</p> : null}
          {view.others?.length ? (
            <div className="flex flex-wrap justify-center gap-x-2">
              {view.others.map((button) => <ActionButton key={button.label} button={button} look={QUIETEST} className="flex-1 basis-40" />)}
            </div>
          ) : null}
          {nothingFirst ? null : nothing}
        </div>
      ) : null}
    </div>
  );
}

/** It went, and the one thing worth asking right after a yes. */
export function Sent({ view, headingId }: { view: SentView; headingId?: string }) {
  return (
    <div className="space-y-5 text-center" data-testid="decision.sent">
      <span aria-hidden className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-700 text-white"><Check className="h-7 w-7" strokeWidth={2.75} /></span>
      <div role="status">
        <h2 id={headingId} tabIndex={-1} className="px-8 outline-none text-[21px] font-bold leading-7 text-app-text">{view.title}</h2>
        <p className="mt-1 break-words text-[15px] leading-6 text-app-text-secondary">{view.line}</p>
      </div>
      {view.offer ? (
        <div className="rounded-2xl border border-violet-200 bg-violet-50/60 p-4 text-left dark:border-violet-500/30">
          <div className="flex items-start gap-3">
            <Sparkles aria-hidden className="mt-1 h-5 w-5 shrink-0 text-violet-700 dark:text-violet-300" />
            <div className="min-w-0">
              <h3 className="text-[18px] font-bold leading-6 text-app-text">{view.offer.title}</h3>
              <p className="mt-1 text-[15px] leading-6 text-app-text-secondary">{view.offer.line}</p>
            </div>
          </div>
          <div className="mt-4 space-y-1">
            <ActionButton button={view.offer.yes} look={FILLED_BUTTON} className="min-h-[52px] w-full text-[17px]" />
            <ActionButton button={view.offer.no} look={QUIETEST} className="w-full" />
          </div>
        </div>
      ) : null}
      {view.close ? <ActionButton button={view.close} look={QUIET_BUTTON} className="min-h-[52px] w-full text-[17px]" /> : null}
    </div>
  );
}
