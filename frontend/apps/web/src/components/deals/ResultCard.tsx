'use client';

// The outcome in two seconds (drawing 80A; 17-founder-review.md, 2.2): the thing's photo, the final price, one difference that is on record, where it stands, one line of
// what matters, and one button. Everything else is one tap away, under "Why I chose this one".

import { useState, type ReactNode } from 'react';
import { Armchair, BedDouble, Bike, BookOpen, Car, Dumbbell, Flower2, Laptop, Lamp, Package, Refrigerator, Shirt, Sofa, Table2, Ticket, ToyBrick, Wrench, type LucideIcon } from 'lucide-react';
import type { deals } from '@pantopus/api';
import Link from '@/components/takenCareOf/OnlineLink';
import { FOCUS, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import Badge from './Badge';

/** "$230 delivered today" as the price and the rest: the server's words, only sized. */
export const priceOf = (title: string): [string, string] => { const found = title.match(/^(\$[\d.,]+|Free)\s*(.*)$/); return found ? [found[1], found[2]] : [title, '']; };

/** A thing without a picture: by its kind, else by its category. */
const DRAWINGS: Record<string, LucideIcon> = { sofa: Sofa, table: Table2, desk: Table2, chair: Armchair, bed: BedDouble, bike: Bike, fridge: Refrigerator, lamp: Lamp, furniture: Armchair, electronics: Laptop, clothing: Shirt, sports: Dumbbell, sports_outdoors: Dumbbell, tools: Wrench, garden: Flower2, home_garden: Flower2, books: BookOpen, books_media: BookOpen, toys: ToyBrick, kids_baby: ToyBrick, vehicles: Car, tickets: Ticket, appliances: Refrigerator };

/** The thing itself, or its kind as a drawing: never an empty box. */
export function Picture({ url, thing, large = false }: { url?: string | null; thing?: deals.ResultCard['thing']; large?: boolean }) {
  const Drawing = DRAWINGS[thing?.kind ?? ''] ?? DRAWINGS[thing?.category ?? ''] ?? Package;
  const shape = large ? 'aspect-[16/10] w-full rounded-xl' : 'h-16 w-16 shrink-0 rounded-lg';
  // eslint-disable-next-line @next/next/no-img-element -- a private one is signed for a few minutes, never kept
  return url ? <img src={url} alt="" className={`${shape} bg-app-surface-sunken object-cover`} /> : <span aria-hidden className={`${shape} flex items-center justify-center bg-app-surface-sunken text-app-text-muted dark:bg-app-surface-raised`}><Drawing className={large ? 'h-12 w-12' : 'h-7 w-7'} strokeWidth={1.5} /></span>;
}

/** "Why I chose this one ›": closed at first, and opens in place. */
export function WhyThisOne({ children, about, testId = 'why' }: { children: ReactNode; /** Where several stand on one page: which one, for a screen reader. */ about?: string; testId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={`-ml-2 ${TEXT_BUTTON}`} data-testid={testId}>Why I chose this one{about ? <span className="sr-only">: {about}</span> : null}<span aria-hidden className={`ml-1 inline-block ${open ? 'rotate-90' : ''}`}>›</span></button>
      {open ? <div className="space-y-2.5 text-[15px] leading-6 text-app-text" data-testid={`${testId}.said`}>{children}</div> : null}
    </div>
  );
}

export default function ResultCard({ card, name, href, title, badge, more, label, children, kind }: {
  card?: deals.ResultCard | null; name: string; href: string; /** "$230 delivered today", for a server without `card`. */ title: string; badge?: deals.Badge | null;
  /** Beside why: the rows of the price, and what the button does. */ more?: ReactNode; /** "Private match" */ label?: ReactNode; /** The one button. */ children: ReactNode; kind: string;
}) {
  const [price, rest] = card?.price ? [card.price, card.price_note ?? ''] : priceOf(title);
  const line = [card?.when, card?.complete_line];
  return (
    <section aria-labelledby="deal-proposal" className="space-y-3 rounded-2xl border-2 border-primary-600 bg-app-surface p-4" data-testid="deal.proposal" data-kind={kind}>
      {/* Its name right under it is the link that is read out. */}
      <Link href={href} tabIndex={-1} aria-hidden className="block rounded-xl"><Picture url={card?.photo_url} thing={card?.thing} large /></Link>
      <div>
        {label}
        <Link href={href} className={`break-words text-[16px] font-semibold leading-6 text-app-text hover:underline ${FOCUS}`}>{name}<span aria-hidden> ›</span></Link>
        <h3 id="deal-proposal" className="text-[34px] font-bold leading-10 tracking-tight text-app-text [overflow-wrap:anywhere]">{price}{rest ? <span className="text-[16px] font-semibold tracking-normal text-app-text-secondary"> {rest}</span> : null}</h3>
        {card?.difference ? <p className="text-[15px] font-semibold leading-6 text-app-success" data-testid="deal.proposal.difference">{card.difference}</p> : null}
        <Badge badge={badge} className="mt-1" />
      </div>
      {line.some(Boolean) ? <p className="break-words text-[15px] leading-6 text-app-text" data-testid="deal.proposal.line">{line.filter(Boolean).map((one) => <span key={one} className="block">{one}</span>)}</p> : null}
      <WhyThisOne testId="deal.proposal.why">{card?.why ? <p>{card.why}</p> : null}{more}</WhyThisOne>
      {children}
    </section>
  );
}
