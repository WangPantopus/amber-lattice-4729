'use client';

// What Needs you, Taken care of and What Pantopus remembers are made of: one page frame, one kind of list, one row.

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ChevronRight, CloudOff, type LucideIcon } from 'lucide-react';
import { getAuthToken } from '@pantopus/api';
import { useHydrated } from '@/hooks/useHydrated';
import { useTakenCareOf } from '@/lib/takenCareOf';
import Link from './OnlineLink';

export const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500';
/** A button that isn't the one "yes, do it". */
export const QUIET_BUTTON = `inline-flex min-h-[44px] items-center justify-center rounded-xl border border-app-border-strong bg-app-surface px-4 py-2 text-[15px] font-semibold text-app-text transition hover:bg-app-hover disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;
/** The plain choices on a card: a soft fill, as the drawings have them. */
export const SOFT_BUTTON = `inline-flex min-h-[44px] items-center justify-center rounded-xl bg-app-surface-sunken px-4 py-2 text-[15px] font-semibold text-app-text transition hover:bg-app-hover disabled:cursor-not-allowed disabled:opacity-60 dark:bg-app-surface-raised ${FOCUS}`;
export const FILLED_BUTTON = `inline-flex min-h-[44px] items-center justify-center rounded-xl bg-primary-600 px-4 py-2 text-[15px] font-semibold text-white transition hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;
/** A business's yes. */
export const BUSINESS_BUTTON = FILLED_BUTTON.replace('bg-primary-600', 'bg-violet-700').replace('hover:bg-primary-700', 'hover:bg-violet-800');
export const TEXT_BUTTON = `inline-flex min-h-[44px] items-center rounded-lg px-2 text-[14px] font-semibold text-primary-600 hover:underline disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;

/** A page only for a signed-in person whose switch is on: anyone else goes to `elsewhere`. True once it may draw. */
export function useSwitchedPage(path: string, elsewhere: string): boolean {
  const router = useRouter();
  const hydrated = useHydrated();
  const signedIn = hydrated && !!getAuthToken();
  const { on, known } = useTakenCareOf();
  useEffect(() => {
    if (!hydrated) return;
    if (!signedIn) router.replace(`/login?redirectTo=${encodeURIComponent(path)}`);
    else if (known && !on) router.replace(elsewhere);
  }, [hydrated, signedIn, known, on, router, path, elsewhere]);
  return signedIn && on;
}

/** The page: a way back, its name, an action beside it (under it when there is no room), then what it holds. */
export function PageFrame({ title, note, back, onBack, backClass = '', action, children, testId, width = 'max-w-2xl', titleId }: {
  title: string; note?: ReactNode; back: string; onBack?: () => void; backClass?: string; action?: ReactNode; children: ReactNode; testId: string;
  /** The page's own width, where it isn't a list. */
  width?: string;
  /** Its name can take the keyboard, when what had it goes away. */
  titleId?: string;
}) {
  const router = useRouter();
  // Opened in a tab of its own there is nothing behind it: up one page instead.
  const goBack = () => (window.history.length > 1 ? router.back() : router.push(back));
  return (
    <div className={`mx-auto ${width} px-4 py-6`} data-testid={testId}>
      <div className="mb-5 flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" aria-label="Back" onClick={onBack ?? goBack} className={`-ml-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition hover:bg-app-hover ${FOCUS} ${backClass}`}>
          <ArrowLeft aria-hidden className="h-5 w-5 text-app-text" />
        </button>
        <div className="min-w-0 flex-1 basis-32">
          <h1 id={titleId} tabIndex={titleId ? -1 : undefined} className="break-words text-xl font-bold leading-tight text-app-text outline-none">{title}</h1>
          {note ? <p className="mt-0.5 text-[14px] text-app-text-secondary">{note}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

export function Section({ title, action, children, testId }: { title: string; action?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="mb-6" aria-label={title} data-testid={testId}>
      <div className="mb-1 flex min-h-[44px] items-center justify-between gap-3 px-1">
        <h2 className="text-[17px] font-bold text-app-text">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export const DANGER_BUTTON = QUIET_BUTTON.replace('text-app-text ', 'text-red-600 ');

export function RowList({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-app-border-subtle overflow-hidden rounded-2xl border border-app-border bg-app-surface">{children}</ul>;
}

export interface Look { icon: LucideIcon; tile: string }

/** At the largest sizes (a phone at 200%) the icons give way to the words: `max-[260px]` here and below. */
export function Tile({ look, large = false }: { look: Look; large?: boolean }) {
  const Icon = look.icon;
  return (
    <span aria-hidden className={`flex shrink-0 items-center justify-center rounded-xl max-[260px]:hidden ${large ? 'h-12 w-12' : 'h-10 w-10'} ${look.tile}`}>
      <Icon size={large ? 22 : 19} strokeWidth={2} />
    </span>
  );
}

/** One row: what it is, then what happens next. It opens a page, does something, or (with neither) only says so. */
export function Row({ look, lead, title, line, href, onOpen, trailing, tag, current = false, under, testId }: {
  look?: Look;
  /** In place of the icon: a date, a face. */
  lead?: ReactNode; title: string; line?: ReactNode; href?: string | null; onOpen?: () => void; trailing?: ReactNode;
  /** A quiet word before the arrow ("Weekdays"). */
  tag?: ReactNode;
  /** The row whose page is open beside the list. */
  current?: boolean;
  /** Its own buttons, below the words. */
  under?: ReactNode; testId?: string;
}) {
  const hasButton = Array.isArray(trailing) ? trailing.length > 0 : !!trailing;
  const hasUnder = Array.isArray(under) ? under.length > 0 : !!under;
  const inside = (
    <>
      {lead ?? (look ? <Tile look={look} /> : null)}
      <span className="min-w-0 flex-1 max-[260px]:basis-full">
        <span className="block break-words text-[15px] font-semibold leading-5 text-app-text">{title}</span>
        {line ? <span className="mt-0.5 block break-words text-[14px] leading-5 text-app-text-secondary">{line}</span> : null}
      </span>
      {tag ? <span className="flex shrink-0 items-center gap-1.5 text-[13px] font-semibold text-app-text-secondary">{tag}</span> : null}
      {(href || onOpen) && !hasButton ? <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-app-text-muted max-[260px]:hidden" strokeWidth={2.25} /> : null}
    </>
  );
  const shape = 'flex max-[260px]:basis-full max-[260px]:flex-wrap min-h-[64px] min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left';
  const press = `${shape} transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500`;
  return (
    <li className={`flex flex-wrap items-center ${current ? 'bg-app-hover' : ''}`}>
      {href ? <Link href={href} aria-current={current ? 'page' : undefined} className={press} data-testid={testId}>{inside}</Link>
        : onOpen ? <button type="button" onClick={onOpen} className={press} data-testid={testId}>{inside}</button>
          : <div className={shape} data-testid={testId}>{inside}</div>}
      {hasButton ? <span className="pr-3">{trailing}</span> : null}
      {hasUnder ? <div className={`w-full pb-3 pr-4 ${look ? 'pl-[68px] max-[260px]:pl-4' : 'pl-4'}`}>{under}</div> : null}
    </li>
  );
}

/** The page's shape while its first answer is on the way. */
export function RowsWaiting({ rows = 3, label }: { rows?: number; label: string }) {
  return (
    <div role="status" aria-label={label} className="mb-6 animate-pulse divide-y divide-app-border-subtle rounded-2xl border border-app-border bg-app-surface motion-reduce:animate-none" data-testid="rows-waiting">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          <div className="h-10 w-10 rounded-xl bg-app-border" />
          <div className="flex-1 space-y-2">
            <div className="h-4 w-3/5 rounded bg-app-border" />
            <div className="h-3 w-2/5 rounded bg-app-border" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A page that couldn't be read: what that means, and the way to try again. */
export function CouldNotLoad({ title, body, trying, onRetry, testId }: { title: string; body: string; trying: boolean; onRetry: () => void; testId?: string }) {
  return (
    <div role="alert" className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid={testId ?? 'could-not-load'}>
      <CloudOff aria-hidden className="mb-3 h-6 w-6 text-app-text-muted" />
      <h2 className="text-[17px] font-bold text-app-text">{title}</h2>
      <p className="mt-1 text-[15px] leading-6 text-app-text-secondary">{body}</p>
      <button type="button" onClick={onRetry} disabled={trying} className={`mt-4 w-full sm:w-auto ${FILLED_BUTTON}`}>{trying ? 'Trying…' : 'Try again'}</button>
    </div>
  );
}
