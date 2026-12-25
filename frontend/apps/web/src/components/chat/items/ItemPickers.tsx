'use client';

import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, Home, Search, X } from 'lucide-react';
import { chatItems } from '@pantopus/api';
import { useDialogFocusTrap } from '@/lib/useDialogFocusTrap';
import { ItemThumb, itemTime } from './ItemCard';

type Card = chatItems.ChatItemCard;

/** A dialog over the conversation: its title, a close button and whatever it holds. */
export function ChatDialog({ title, onClose, onBack, children }: { title: string; onClose: () => void; onBack?: () => void; children: ReactNode }) {
  const titleId = useId();
  const trap = useDialogFocusTrap<HTMLDivElement>(onClose);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div ref={trap} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-2xl bg-app-surface shadow-2xl focus:outline-none sm:max-w-lg sm:rounded-2xl">
        <div className={`flex items-center gap-1 border-b border-app-border py-3 pr-3 ${onBack ? 'pl-2.5' : 'pl-5'}`}>
          {onBack && <button type="button" onClick={onBack} aria-label="Back" className="flex h-9 w-9 items-center justify-center rounded-full text-app-text-secondary hover:bg-app-hover"><ArrowLeft className="h-5 w-5" aria-hidden /></button>}
          <h2 id={titleId} className="flex-1 text-base font-semibold text-app-text">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-full text-app-text-secondary hover:bg-app-hover"><X className="h-5 w-5" aria-hidden /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="px-5 py-10 text-center text-sm text-app-text-secondary">{children}</p>;

/** When it is, or what else tells it apart from the others under its heading. */
const listLine = (card: Card) => (card.starts_at ? itemTime(card.starts_at) : card.detail || card.note);

/** Search over the person's own things, and the ones a kind lets anyone find. One the other can't open says so. */
export function ItemSearch({ roomId, asBusinessUserId, kind, toInvite, otherName, placeholder, emptyText, header, pickLabel = 'Send', onPick }: {
  roomId?: string;
  asBusinessUserId?: string;
  /** Only this kind (or these, with commas). */
  kind?: string;
  /** To invite the other person to, so whether they can open it yet doesn't matter. */
  toInvite?: boolean;
  /** What each row's button does. */
  pickLabel?: string;
  otherName?: string;
  placeholder: string;
  emptyText: string;
  /** Above the list while nothing is typed. */
  header?: ReactNode;
  onPick: (card: Card) => void;
}) {
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const timer = setTimeout(() => setQ(typed.trim()), 250); return () => clearTimeout(timer); }, [typed]);
  const found = useQuery({
    queryKey: ['chat-items', 'mine', roomId ?? null, asBusinessUserId ?? null, kind ?? null, Boolean(toInvite), q],
    queryFn: () => chatItems.getMine({ roomId, kind, q: q || undefined, asBusinessUserId, toInvite }),
    staleTime: 15_000,
    placeholderData: (before) => before,
  });
  const cards = found.data?.cards ?? [];
  return (
    <>
      <div className="px-5 pb-2 pt-4">
        <label className="relative block">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-app-text-muted" aria-hidden />
          <input autoFocus autoCorrect="off" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={placeholder} aria-label={placeholder}
            className="w-full rounded-xl bg-app-surface-sunken py-2.5 pl-10 pr-4 text-base text-app-text focus:outline-none focus:ring-2 focus:ring-primary-500 sm:text-sm" />
        </label>
      </div>
      <div className="min-h-[12rem] flex-1 overflow-y-auto pb-3">
        {!typed.trim() && header}
        {found.isError ? (
          <Note>We couldn&rsquo;t load your things. <button type="button" className="font-semibold text-primary-700 underline" onClick={() => { void found.refetch(); }}>Try again</button></Note>
        ) : found.isPending ? (
          <div className="space-y-3 px-5 py-3" role="status" aria-label="Loading">{[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-app-surface-sunken" />)}</div>
        ) : cards.length === 0 ? <Note>{q ? `Nothing found for “${q}”.` : emptyText}</Note> : (
          <ul aria-busy={found.isFetching}>
            {cards.map((card, index) => {
              const shut = card.they_can_see === false;
              const heading = !kind && card.group !== cards[index - 1]?.group ? card.group : null;
              return (
                <li key={`${card.kind}:${card.id}`}>
                  {heading && <h3 className="px-5 pb-1 pt-3 text-xs font-semibold text-app-text-secondary">{heading}</h3>}
                  <div className="flex items-center gap-3 px-5 py-2">
                    <span className={shut ? 'opacity-50' : ''}><ItemThumb card={card} /></span>
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-sm font-medium ${shut ? 'text-app-text-secondary' : 'text-app-text'}`}>{card.title}</span>
                      <span className="block truncate text-xs text-app-text-secondary">{shut ? `${otherName || 'They'} can’t open this` : listLine(card)}</span>
                    </span>
                    <button type="button" disabled={shut} onClick={() => onPick(card)} data-testid={`chat-pick-${card.kind}`} aria-label={`${pickLabel} ${card.title}`}
                      className="min-h-11 shrink-0 rounded-full bg-primary-600 px-4 text-xs font-semibold text-white hover:bg-primary-700 disabled:bg-app-surface-sunken disabled:text-app-text-muted sm:min-h-9">{pickLabel}</button>
                  </div>
                </li>
              );
            })}
            {!q && !kind && <li className="px-5 pb-2 pt-3 text-xs text-app-text-secondary">These are your newest. Search to find more.</li>}
          </ul>
        )}
      </div>
    </>
  );
}

/** One of the person's own homes. */
export function HomeChoice({ chosen, onPick }: { /** The one picked, where a button under the list sends it. */ chosen?: string; onPick: (id: string) => void }) {
  const homes = useQuery({ queryKey: ['chat-items', 'homes'], queryFn: chatItems.getHomes, staleTime: 60_000 });
  if (homes.isPending) return <Note>Loading your homes…</Note>;
  if (homes.isError) return <Note>We couldn&rsquo;t load your homes. <button type="button" className="font-semibold text-primary-700 underline" onClick={() => { void homes.refetch(); }}>Try again</button></Note>;
  if (!homes.data.homes.length) return <Note>Add your home in Pantopus first.</Note>;
  return (
    <ul className="py-2">
      {homes.data.homes.map((home) => (
        <li key={home.id}>
          <button type="button" onClick={() => onPick(home.id)} aria-pressed={chosen === undefined ? undefined : chosen === home.id}
            className={`flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-app-hover ${chosen === home.id ? 'bg-primary-50' : ''}`}>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary-700"><Home className="h-5 w-5" aria-hidden /></span>
            <span className="min-w-0"><span className="block truncate text-sm font-medium text-app-text">{home.name}</span>
              {home.address !== home.name && <span className="block truncate text-xs text-app-text-secondary">{home.address}</span>}</span>
            {chosen === home.id && <Check className="ml-auto h-5 w-5 shrink-0 text-primary-700" aria-hidden />}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A `datetime-local` value, where the person is. */
const localValue = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function TimeField({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return (
    <label className="block text-sm font-medium text-app-text">{label}
      <input type="datetime-local" required value={value} min={localValue(new Date())} onChange={(e) => onChange(e.target.value)}
        className="mt-1.5 block w-full rounded-xl border border-app-border-strong bg-app-surface px-3 py-2.5 text-base text-app-text focus:outline-none focus:ring-2 focus:ring-primary-500 sm:text-sm" />
    </label>
  );
}

/** The next evening at six, a fair first guess for something between two people. */
export function firstTime(from?: string | null): string {
  if (from) return localValue(new Date(from));
  const next = new Date();
  next.setDate(next.getDate() + 1);
  next.setHours(18, 0, 0, 0);
  return localValue(next);
}

export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** One question and its button, for a time or a few words. */
export function SmallForm({ submitLabel, busy, ready = true, problem, onSubmit, children }: {
  submitLabel: string; busy: boolean; /** Whether everything it needs is filled in. */ ready?: boolean; problem?: string | null; onSubmit: () => void; children: ReactNode;
}) {
  const submit = (e: FormEvent) => { e.preventDefault(); if (!busy && ready) onSubmit(); };
  return (
    <form onSubmit={submit} className="space-y-4 px-5 py-4">
      {children}
      {problem && <p role="alert" className="text-sm text-red-600">{problem}</p>}
      <button type="submit" disabled={busy || !ready} className="min-h-11 w-full rounded-full bg-primary-600 py-2.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60">{busy ? 'Sending…' : submitLabel}</button>
    </form>
  );
}
