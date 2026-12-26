'use client';

// The outcome in two seconds (drawing 80A; 17-founder-review.md, 2.2): the thing's photo, the final price, one difference that is on record, where it stands, one line of
// what matters, and one button. Everything else is one tap away, under "Why I chose this one".

import { useState, type ReactNode } from 'react';
import { Package } from 'lucide-react';
import type { deals } from '@pantopus/api';
import Link from '@/components/takenCareOf/OnlineLink';
import { FOCUS, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import Badge from './Badge';

/** "$230 delivered today" as the price and the rest: the server's words, only sized. */
export const priceOf = (title: string): [string, string] => { const found = title.match(/^(\$[\d.,]+|Free)\s*(.*)$/); return found ? [found[1], found[2]] : [title, '']; };

/** The thing itself, or its kind as a drawing: never an empty box. */
export function Picture({ url, large = false }: { url?: string | null; large?: boolean }) {
  const shape = large ? 'aspect-[16/10] w-full rounded-xl' : 'h-16 w-16 shrink-0 rounded-lg';
  // eslint-disable-next-line @next/next/no-img-element -- a private one is signed for a few minutes, never kept
  return url ? <img src={url} alt="" className={`${shape} bg-app-surface-sunken object-cover`} /> : <span aria-hidden className={`${shape} flex items-center justify-center bg-app-surface-sunken text-app-text-muted dark:bg-app-surface-raised`}><Package className={large ? 'h-12 w-12' : 'h-7 w-7'} strokeWidth={1.5} /></span>;
}

/** "Why I chose this one ›": closed at first, and opens in place. */
export function WhyThisOne({ children, testId = 'why' }: { children: ReactNode; testId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={`-ml-2 ${TEXT_BUTTON}`} data-testid={testId}>Why I chose this one<span aria-hidden className={`ml-1 inline-block ${open ? 'rotate-90' : ''}`}>›</span></button>
      {open ? <div className="space-y-2.5 text-[15px] leading-6 text-app-text" data-testid={`${testId}.said`}>{children}</div> : null}
    </div>
  );
}

export default function ResultCard({ photo, name, href, title, badge, difference, line, why, label, children, kind }: {
  photo?: string | null; name: string; href: string; /** "$230 delivered today" */ title: string; badge?: deals.Badge | null; /** "$45 below asking" */ difference?: string | null; line?: string | null;
  /** Whole, under its row. */ why?: ReactNode; /** "Private match" */ label?: ReactNode; /** The one button. */ children: ReactNode; kind: string;
}) {
  const [price, rest] = priceOf(title);
  return (
    <section aria-labelledby="deal-proposal" className="space-y-3 rounded-2xl border-2 border-primary-600 bg-app-surface p-4" data-testid="deal.proposal" data-kind={kind}>
      {/* Its name right under it is the link that is read out. */}
      <Link href={href} tabIndex={-1} aria-hidden className="block rounded-xl"><Picture url={photo} large /></Link>
      <div>
        {label}
        <Link href={href} className={`break-words text-[16px] font-semibold leading-6 text-app-text hover:underline ${FOCUS}`}>{name}<span aria-hidden> ›</span></Link>
        <h3 id="deal-proposal" className="text-[34px] font-bold leading-10 tracking-tight text-app-text [overflow-wrap:anywhere]">{price}{rest ? <span className="text-[16px] font-semibold tracking-normal text-app-text-secondary"> {rest}</span> : null}</h3>
        {difference ? <p className="text-[15px] font-semibold leading-6 text-app-success" data-testid="deal.proposal.difference">{difference}</p> : null}
        <Badge badge={badge} className="mt-1" />
      </div>
      {line ? <p className="break-words text-[15px] leading-6 text-app-text" data-testid="deal.proposal.line">{line}</p> : null}
      {why ? <WhyThisOne testId="deal.proposal.why">{why}</WhyThisOne> : null}
      {children}
    </section>
  );
}
