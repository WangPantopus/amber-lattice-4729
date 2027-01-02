'use client';

import Link from 'next/link';
import {
  Briefcase, CalendarDays, Check, ChevronRight, Clock, HandHelping, Heart, Home, MapPin, MessageCircle, Newspaper, Radio, Receipt,
  ShoppingBag, Sparkles, Store, Tag, User, Users, type LucideIcon,
} from 'lucide-react';
import type { chatItems } from '@pantopus/api';

type Card = chatItems.ChatItemCard;

const ICONS: Record<string, LucideIcon> = {
  calendar: CalendarDays, clock: Clock, message: MessageCircle, moment: Sparkles, store: Store, tag: Tag, heart: Heart,
  briefcase: Briefcase, bag: ShoppingBag, user: User, broadcast: Radio, newspaper: Newspaper, receipt: Receipt, home: Home,
  hand: HandHelping, pin: MapPin, users: Users,
};
export const itemIcon = (name: string): LucideIcon => ICONS[name] ?? Sparkles;

/** A face or a logo sits beside the name; any other picture runs across the card. */
const SMALL_PICTURE = new Set(['person', 'beacon', 'business', 'booking_page']);
const ROUND_PICTURE = new Set(['person', 'beacon']);

const TONES: Record<Card['tone'], string> = {
  neutral: 'bg-app-surface-sunken text-app-text-secondary',
  good: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
  warn: 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
};

/** "Sat, Dec 26, 6:00 PM", where the reader is. */
export function itemTime(iso: string): string {
  const at = new Date(iso);
  const sameYear = at.getFullYear() === new Date().getFullYear();
  return at.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), hour: 'numeric', minute: '2-digit' });
}

/** A square for a list or beside a name: the picture, or the kind's icon. */
export function ItemThumb({ card, className = 'h-11 w-11' }: { card: Pick<Card, 'kind' | 'icon' | 'image_url'>; className?: string }) {
  const Icon = itemIcon(card.icon);
  const shape = ROUND_PICTURE.has(card.kind) ? 'rounded-full' : 'rounded-lg';
  if (card.image_url) {
    // eslint-disable-next-line @next/next/no-img-element -- pictures come from several stores next/image isn't set up for
    return <img src={card.image_url} alt="" loading="lazy" className={`${className} ${shape} shrink-0 bg-app-surface-sunken object-cover`} />;
  }
  return <span className={`${className} ${shape} flex shrink-0 items-center justify-center bg-primary-50 text-primary-700`}><Icon className="h-5 w-5" aria-hidden /></span>;
}

/**
 * The card of anything in Pantopus, as the server worked it out for this reader. One card draws every kind; what differs
 * (words, picture, buttons) is in the card itself. `onAction` answers a request from the card.
 */
export default function ItemCard({ card, isMine, busy = null, problem = null, onAction }: {
  card: Card;
  isMine: boolean;
  /** The button that is being answered. */
  busy?: string | null;
  problem?: string | null;
  onAction?: (action: chatItems.ChatItemAction) => void;
}) {
  const Icon = itemIcon(card.icon);
  const corner = isMine ? 'rounded-br-md' : 'rounded-bl-md';
  if (!card.available) {
    return (
      <div data-testid="chat-item-card" data-kind={card.kind} data-available="false"
        className={`flex w-72 max-w-full items-center gap-2.5 rounded-2xl border border-app-border bg-app-surface px-4 py-3 text-sm text-app-text-secondary ${corner}`}>
        <Icon className="h-4 w-4 shrink-0" aria-hidden /> {card.title}
      </div>
    );
  }
  const small = SMALL_PICTURE.has(card.kind);
  const whole = card.kind === 'ask' ? 'block' : 'line-clamp-2';
  const body = (
    <>
      {card.image_url && !small && (
        // eslint-disable-next-line @next/next/no-img-element -- as ItemThumb
        <img src={card.image_url} alt="" loading="lazy" className="h-36 w-full bg-app-surface-sunken object-cover" />
      )}
      <div className="px-4 pb-3 pt-3">
        <span className="flex items-center gap-1.5 text-xs font-medium text-app-text-secondary">
          <Icon className="h-3.5 w-3.5 shrink-0 text-primary-600" aria-hidden /> <span className="truncate">{card.label}</span>
        </span>
        <div className="mt-1.5 flex items-start gap-3">
          {small && card.image_url && <ItemThumb card={card} />}
          <div className="min-w-0 flex-1">
            {/* A request is read whole: its time, and what happens without an answer, are at its end. */}
            <span className={`${whole} text-sm font-semibold text-app-text [overflow-wrap:anywhere]`}>{card.title}</span>
            {card.detail && <span className={`mt-0.5 ${whole} text-xs text-app-text-secondary [overflow-wrap:anywhere]`}>{card.detail}</span>}
          </div>
        </div>
        {card.words && <span className="mt-2.5 block whitespace-pre-line text-sm text-app-text [overflow-wrap:anywhere]">&ldquo;{card.words}&rdquo;</span>}
        {card.job_line && (
          <span className="mt-2 flex items-start gap-1.5 text-xs font-medium text-app-text-secondary">
            <Check className="mt-px h-3.5 w-3.5 shrink-0 text-primary-600" aria-hidden /> <span className="[overflow-wrap:anywhere]">{card.job_line}</span>
          </span>
        )}
        {card.starts_at && (
          <span className="mt-2 flex items-center gap-1.5 text-xs font-medium text-app-text">
            <CalendarDays className="h-3.5 w-3.5 shrink-0 text-app-text-secondary" aria-hidden /> {itemTime(card.starts_at)}
          </span>
        )}
        {(card.note || card.action_label) && (
          <span className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            {card.note ? <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONES[card.tone]}`}>{card.note}</span> : <span />}
            {card.action_label && card.href && (
              <span className="flex items-center text-xs font-semibold text-primary-700">{card.action_label}<ChevronRight className="h-3.5 w-3.5" aria-hidden /></span>
            )}
          </span>
        )}
      </div>
    </>
  );
  return (
    <div data-testid="chat-item-card" data-kind={card.kind} data-available="true"
      className={`w-72 max-w-full overflow-hidden rounded-2xl border border-app-border bg-app-surface text-left shadow-sm ${corner}`}>
      {card.href
        ? <Link href={card.href} prefetch={false} className="block hover:bg-app-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500">{body}</Link>
        : body}
      {card.actions.length > 0 && onAction && (
        <div className="border-t border-app-border px-3 py-2.5">
          {/* The answer they most likely want across the card, the others side by side under it. */}
          <div className={`grid gap-2 ${card.actions.length > 1 ? 'grid-cols-2' : ''}`}>
            {card.actions.map((action) => (
              <button key={action.id} type="button" disabled={busy !== null} onClick={() => onAction(action)} data-testid={`chat-item-${action.id}`}
                className={`min-h-11 whitespace-nowrap rounded-full px-3 text-xs font-semibold disabled:opacity-60 sm:min-h-9 ${action.style === 'primary' && card.actions.length > 2 ? 'col-span-2' : ''} ${action.style === 'primary'
                  ? 'bg-primary-600 text-white hover:bg-primary-700' : 'border border-app-border-strong text-app-text-strong hover:bg-app-hover'}`}>
                {busy === action.id ? 'One moment…' : action.label}
              </button>
            ))}
          </div>
          {problem && <p role="alert" className="mt-2 text-xs text-red-600">{problem}</p>}
        </div>
      )}
    </div>
  );
}
