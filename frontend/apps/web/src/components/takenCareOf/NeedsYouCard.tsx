'use client';

// "Needs you" on the simpler Today: the one thing that matters most, with its buttons, and the rest behind one line.
// Which one it is, their order and every word come from the server (GET /api/ai/needs-you?view=today).

import { useEffect, useRef, type ReactNode } from 'react';
import { Check, ChevronRight, Sparkles } from 'lucide-react';
import Link from './OnlineLink';
import { BUSINESS_BUTTON, FILLED_BUTTON, FOCUS, Row, RowList, SOFT_BUTTON, TEXT_BUTTON, Tile, type Look } from './parts';

export interface NeedButton {
  key: string;
  label: string;
  /** "Yes, do it." */
  filled: boolean;
  busy: boolean;
  /** Another button is still working. */
  waits: boolean;
  /** It does something, rather than open a page. */
  moves: boolean;
  href?: string;
  onPress?: () => void;
}

/** One thing that needs the person, ready to draw. */
export interface Need {
  id: string;
  type: string;
  group: string;
  look: Look;
  title: string;
  subtitle: string | null;
  /** "By 7:40": when it has to be done, or what happens if they do nothing. */
  line: string | null;
  /** At most two. */
  buttons: NeedButton[];
  /** Where the thing itself is, for a row of the longer list. */
  href: string | null;
  onOpen?: () => void;
}

/** The heading the keyboard goes back to. */
export const NEEDS_YOU_TITLE = 'needs-you-title';
const CARD = 'rounded-2xl border border-app-border bg-app-surface';

/** Two short names stand side by side; a long one takes a line of its own. */
const LONG_NAME = 18;
const buttonLook = (filled: boolean, business: boolean, long: boolean) => `min-w-0 flex-1 ${long ? 'basis-full' : 'basis-32'} text-center ${filled ? (business ? BUSINESS_BUTTON : FILLED_BUTTON) : SOFT_BUTTON}`;

export function NeedButtons({ buttons, title, className = '', business = false }: { buttons: NeedButton[]; title: string; className?: string; business?: boolean }) {
  if (buttons.length === 0) return null;
  const long = buttons.some((button) => button.label.length > LONG_NAME);
  return (
    <div className={`flex flex-wrap gap-2.5 ${className}`}>
      {buttons.map((button) => (button.href
        ? <Link key={button.key} href={button.href} onClick={button.onPress} className={buttonLook(button.filled, business, long)} data-testid={`needsYou.action.${button.key}`}>{button.label}<span className="sr-only">: {title}</span></Link>
        : <button key={button.key} type="button" onClick={button.onPress} disabled={button.waits} className={buttonLook(button.filled, business, long)} data-testid={`needsYou.action.${button.key}`}>{button.busy ? 'Saving…' : button.label}<span className="sr-only">: {title}</span></button>))}
    </div>
  );
}

/** One quick button at the end of a row: the filled ones are for the thing that leads. */
export function RowButton({ button, title }: { button: NeedButton; title: string }) {
  return <button type="button" onClick={button.onPress} disabled={button.waits} className={SOFT_BUTTON} data-testid={`needsYou.action.${button.key}`}>{button.busy ? 'Saving…' : button.label}<span className="sr-only">: {title}</span></button>;
}

/** The task just marked done, while it can be undone. The keyboard moves here, because its own button has gone. */
export function UndoLine({ title, says = 'Done', onUndo }: { title: string; /** What happened ("Skipped. You weren’t charged."). */ says?: string; onUndo: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => { button.current?.focus({ preventScroll: true }); }, [title]);
  // Its time is up while the keyboard is on it: on to what needs them now, instead of the top of the page.
  useEffect(() => {
    const undo = button.current;
    return () => {
      if (document.activeElement !== undo && document.activeElement !== document.body) return;
      requestAnimationFrame(() => { if (document.activeElement === document.body) document.getElementById(NEEDS_YOU_TITLE)?.focus({ preventScroll: true }); });
    };
  }, []);
  return (
    <div role="status" className={`flex items-center justify-between gap-3 py-1.5 pl-4 pr-2 ${CARD}`} data-testid="needsYou.undo">
      <p className="flex min-w-0 items-center gap-2 text-[15px] text-app-text"><Check aria-hidden className="h-4 w-4 shrink-0 text-app-success" strokeWidth={2.5} /><span className="min-w-0 break-words">{says}<span className="sr-only">: {title}</span></span></p>
      <button ref={button} type="button" onClick={onUndo} data-testid="needsYou.undo.button" className={`min-h-[44px] shrink-0 rounded-lg px-3 text-[15px] font-semibold text-primary-600 hover:underline ${FOCUS}`}>Undo</button>
    </div>
  );
}

/** Today's card. `rows`: up to this many others are listed here too, where a wide window has the room; more than that wait behind the server's line. */
export function NeedsYouCard({ lead, others, rows, moreHref, moreLine, incomplete, trying, onRetry, business = false }: {
  /** In a business's own Home, in violet. */
  business?: boolean;
  lead: Need; others: Need[]; rows: number; moreHref: string; moreLine: string | null;
  /** Something else may be waiting. */
  incomplete: boolean; trying: boolean; onRetry: () => void;
}) {
  const listed = others.length <= rows ? others : [];
  return (
    <section aria-labelledby={NEEDS_YOU_TITLE} data-testid="needsYou.card">
      <h2 id={NEEDS_YOU_TITLE} tabIndex={-1} className="outline-none mb-2 px-1 text-[17px] font-bold text-app-text">Needs you</h2>
      <div className={`overflow-hidden ${CARD}`}>
        <div className="p-4" data-testid={`needsYou.lead.${lead.type}`}>
          <div className="flex items-start gap-3.5">
            <Tile look={lead.look} large />
            <div className="min-w-0 flex-1">
              <h3 className="break-words text-[19px] font-bold leading-6 text-app-text">{lead.title}</h3>
              {lead.subtitle ? <p className="mt-0.5 break-words text-[15px] leading-5 text-app-text-secondary">{lead.subtitle}</p> : null}
              {lead.line ? <p className="mt-1 break-words text-[15px] font-semibold leading-5 text-app-warning">{lead.line}</p> : null}
            </div>
          </div>
          <NeedButtons buttons={lead.buttons} title={lead.title} className="mt-4" business={business} />
        </div>
        {listed.length ? <div className="border-t border-app-border-subtle [&>ul]:rounded-none [&>ul]:border-0"><RowList>{listed.map((need) => <Row key={need.id} look={need.look} title={need.title} line={need.subtitle && need.line ? <><span className="block">{need.subtitle}</span><span className="block">{need.line}</span></> : need.line ?? need.subtitle} href={need.href} onOpen={need.onOpen} testId={`needsYou.row.${need.type}`} />)}</RowList></div> : null}
        {moreLine && listed.length === 0 ? (
          <Link href={moreHref} data-testid="needsYou.more" className="flex min-h-[48px] items-center justify-between gap-3 border-t border-app-border-subtle px-4 py-3 text-[15px] font-semibold text-app-text transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500">
            <span className="min-w-0 break-words">{moreLine}</span>
            <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-app-text-muted" strokeWidth={2.25} />
          </Link>
        ) : null}
        {incomplete ? (
          <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-app-border-subtle py-1 pl-4 pr-2 text-[14px] text-app-text-secondary" role="status" data-testid="needsYou.incomplete">
            <span>We couldn’t check everything.</span>
            <button type="button" onClick={onRetry} disabled={trying} className={TEXT_BUTTON}>Try again</button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** Nothing needs them. Said only when every source has answered. */
export function AllSetCard({ title, body, look }: { title: string; body: string | null; /** In place of the check, where nothing was finished: a closed list, a pause. */ look?: Look }) {
  return (
    <section className={`flex items-center gap-3.5 p-4 ${CARD}`} data-testid="needsYou.quiet">
      {look ? <Tile look={look} large /> : <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-app-success-bg text-app-success"><Check className="h-6 w-6" strokeWidth={2.5} /></span>}
      <div className="min-w-0">
        <h2 id={NEEDS_YOU_TITLE} tabIndex={-1} className="text-[19px] font-bold leading-6 text-app-text outline-none">{title}</h2>
        {body ? <p className="mt-0.5 text-[15px] leading-5 text-app-text-secondary">{body}</p> : null}
      </div>
    </section>
  );
}

/** A source failed, or the whole read did: never "You're all set". */
export function CouldNotCheckCard({ title, body, trying, onRetry, heading = false }: { title: string; body: ReactNode; trying: boolean; onRetry: () => void; heading?: boolean }) {
  return (
    <section data-testid="needsYou.partial">
      {heading ? <h2 className="mb-2 px-1 text-[17px] font-bold text-app-text">Needs you</h2> : null}
      <div className={`flex flex-wrap items-center gap-x-4 gap-y-3 p-4 ${CARD}`}>
        <div className="min-w-0 flex-1 basis-52" role="status">
          <h3 className="text-[17px] font-bold leading-6 text-app-text">{title}</h3>
          <p className="mt-0.5 text-[15px] leading-5 text-app-text-secondary">{body}</p>
        </div>
        <button type="button" onClick={onRetry} disabled={trying} className={SOFT_BUTTON} data-testid="needsYou.retry">{trying ? 'Trying…' : 'Try again'}</button>
      </div>
    </section>
  );
}

/** The card's shape before the first answer. */
export function NeedsYouWaiting() {
  return (
    <div role="status" aria-label="Checking what needs you" className="animate-pulse motion-reduce:animate-none" data-testid="needsYou.waiting">
      <div className="mb-2 ml-1 h-5 w-24 rounded bg-app-border" />
      <div className={`p-4 ${CARD}`}>
        <div className="flex gap-3.5"><div className="h-12 w-12 rounded-xl bg-app-border" /><div className="flex-1 space-y-2 pt-1"><div className="h-5 w-3/5 rounded bg-app-border" /><div className="h-4 w-2/5 rounded bg-app-border" /></div></div>
        <div className="mt-4 flex gap-2.5"><div className="h-11 flex-1 rounded-xl bg-app-border" /><div className="h-11 flex-1 rounded-xl bg-app-border" /></div>
      </div>
    </div>
  );
}

/** "Pantopus is taking care of 4 things", under Needs you. */
export function TakingCareLine({ label, href }: { label: string; href: string }) {
  return (
    <Link href={href} data-testid="today.takingCare" className={`flex min-h-[44px] items-center gap-2.5 rounded-xl px-2 py-2 text-[15px] text-app-text-secondary transition hover:bg-app-hover hover:text-app-text ${FOCUS}`}>
      <Sparkles aria-hidden className="h-[18px] w-[18px] shrink-0 text-violet-700 dark:text-violet-300" />
      <span className="min-w-0 flex-1 break-words">{label}</span>
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-app-text-muted" strokeWidth={2.25} />
    </Link>
  );
}
