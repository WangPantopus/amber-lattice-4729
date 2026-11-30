'use client';

// The new Pulse's "+" asks first (the founder, 2026-11-29): a Moment, which disappears in 24 hours, or a Post, which
// stays until its author deletes it. Each choice says how long it lasts before anything opens. Moment opens the Studio
// and Post the Pulse composer, as the Studio's "Moment · 24h | Post · stays" switch does. The iPhone's + asks the same,
// in the same words (`ReinventedCreateChooser.swift`). A sheet from the bottom on a phone, a dialog in the middle from
// 640 px (BottomSheet).

import { ChevronRight, Hourglass, Pin, type LucideIcon } from 'lucide-react';
import BottomSheet from '@/components/ui/BottomSheet';

export type CreateKind = 'moment' | 'post';

const CHOICES: { kind: CreateKind; title: string; lasts: string; detail: string; Icon: LucideIcon; tone: string; tile: string }[] = [
  {
    kind: 'moment',
    title: 'Moment',
    lasts: 'Disappears in 24 hours',
    detail: 'A quick photo, video or note. You can make it 1, 6 or 48 hours instead. Afterwards it’s kept in My Atlas, just for you.',
    Icon: Hourglass,
    tone: 'text-app-warning',
    tile: 'bg-app-warning-bg',
  },
  {
    kind: 'post',
    title: 'Post',
    lasts: 'Stays until you delete it',
    detail: 'Up to 9 photos and videos, a title and room to write. An Ask, Heads Up, Event, Deal or Lost & Found closes once it’s done.',
    Icon: Pin,
    tone: 'text-app-info',
    tile: 'bg-app-info-bg',
  },
];

export default function CreateChooser({
  open,
  onClose,
  onChoose,
}: {
  open: boolean;
  onClose(): void;
  onChoose(kind: CreateKind): void;
}) {
  return (
    <BottomSheet open={open} onClose={onClose} title="What would you like to share?">
      <ul className="flex flex-col gap-3" data-testid="pulse-create-chooser">
        {CHOICES.map(({ kind, title, lasts, detail, Icon, tone, tile }) => (
          <li key={kind}>
            <button
              type="button"
              onClick={() => onChoose(kind)}
              aria-label={`${title}. ${lasts}.`}
              aria-describedby={`pulse-create-${kind}-detail`}
              data-testid={`pulse-create-${kind}`}
              className="flex min-h-[44px] w-full items-start gap-3 rounded-2xl border border-app-border bg-app-surface p-3 text-left transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500"
            >
              <span className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl ${tile}`} aria-hidden>
                <Icon size={22} className={tone} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-bold text-app-text">{title}</span>
                <span className={`mt-0.5 block text-sm font-semibold ${tone}`}>{lasts}</span>
                <span id={`pulse-create-${kind}-detail`} className="mt-1 block text-[13px] leading-snug text-app-text-secondary">
                  {detail}
                </span>
              </span>
              <ChevronRight size={18} className="mt-3 flex-shrink-0 text-app-text-muted" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </BottomSheet>
  );
}
