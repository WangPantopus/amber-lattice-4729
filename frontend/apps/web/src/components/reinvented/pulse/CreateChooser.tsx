'use client';

// The new Pulse's "+" asks first (the founder, 2026-11-29): a Moment, which disappears in 24 hours, or a Post, which
// stays until its author deletes it. Each choice says how long it lasts before anything opens. Moment opens the Studio
// and Post the Pulse composer, as the Studio's "Moment · 24h | Post · stays" switch does. The iPhone's + asks the same,
// in the same words (`ReinventedCreateChooser.swift`). A sheet from the bottom on a phone, a dialog in the middle from
// 640 px (BottomSheet).

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Briefcase, CalendarPlus, ChevronRight, Hourglass, Mail, Pin, Sparkles, Store, type LucideIcon } from 'lucide-react';
import BottomSheet from '@/components/ui/BottomSheet';
import { useFeatureFlagState } from '@/hooks/useFeatureFlag';
import { useDispatchOn } from '@/lib/dispatch';
import { useCardSheet } from '@/components/mailbox/cards/cardDoors';
import { doorwayHref } from '@/lib/doorway';
import { launchFeatures } from '@/lib/featureFlags';
import { pickBusiness, useMyBusinessList } from '@/components/nav/ownerBusinesses';

const WhatDoYouNeed = dynamic(() => import('@/components/dispatch/WhatDoYouNeed'), { ssr: false });

// Below the two, in the same rows (navigation simplification, lead's ruling of 2026-12-20): "Start a Plan" while Plans is on,
// "Send a card" while there are any (founder, 2026-12-23), "Post a task" while `open_gigs` is on, "Find help or quotes" ("What do you need?" while dispatch is on for the person, else the business search), and for an
// owner or team member "Posting for <Business>? Switch to Business →". Moment and Post are untouched.
const ROW = 'flex min-h-[44px] w-full items-start gap-3 rounded-2xl border border-app-border bg-app-surface p-3 text-left transition hover:bg-app-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500';

function MoreRow({ title, line, Icon, tone, tile, onClick, testId }: { title: string; line: string; Icon: LucideIcon; tone: string; tile: string; onClick: () => void; testId: string }) {
  return (
    <li>
      <button type="button" onClick={onClick} data-testid={testId} className={ROW}>
        <span className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl ${tile}`} aria-hidden>
          <Icon size={22} className={tone} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-bold text-app-text">{title}</span>
          <span className={`mt-0.5 block text-sm font-semibold ${tone}`}>{line}</span>
        </span>
        <ChevronRight size={18} className="mt-3 flex-shrink-0 text-app-text-muted" aria-hidden />
      </button>
    </li>
  );
}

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
    detail: 'Up to 9 photos and videos, a title and room to write. A Question, Heads-up, Event, Deal or Lost and found closes once it’s done.',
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
  const router = useRouter();
  const plansOn = useFeatureFlagState('plans', { enabled: open }).enabled;
  const dispatchOn = useDispatchOn(open);
  const cards = useCardSheet({ enabled: open });
  const { list } = useMyBusinessList(open);
  const business = pickBusiness(list) ?? list[0] ?? null;
  const [asking, setAsking] = useState(false);
  const [askGone, setAskGone] = useState(false);
  const close = () => { setAsking(false); onClose(); };
  const go = (path: string) => { close(); router.push(path); };
  if (asking) {
    return (
      <BottomSheet open={open} onClose={close} title="Find help or quotes">
        <button type="button" onClick={() => setAsking(false)} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-app-text-secondary hover:text-app-text">
          <ArrowLeft size={16} aria-hidden /> Back
        </button>
        <div className="flex justify-center"><WhatDoYouNeed variant="assistant" onGone={() => { setAskGone(true); setAsking(false); }} /></div>
      </BottomSheet>
    );
  }
  return (
    <BottomSheet open={open} onClose={close} title="What would you like to share?">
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
        {plansOn && (
          <MoreRow title="Start a Plan" line="Invite people to a dinner, game, or event" Icon={CalendarPlus} tone="text-amber-700 dark:text-amber-300"
            tile="bg-amber-50 dark:bg-amber-900/30" onClick={() => go('/app/plans/new')} testId="pulse-create-plan" />
        )}
        {cards && (
          <MoreRow title="Send a card" line="A birthday, a thank-you, or your own words" Icon={Mail} tone="text-rose-700 dark:text-rose-300"
            tile="bg-rose-50 dark:bg-rose-900/30" onClick={() => go('/cards')} testId="pulse-create-card" />
        )}
        {launchFeatures.openGigs && (
          <MoreRow title="Post a task" line="Say what you need and get offers" Icon={Briefcase} tone="text-green-700 dark:text-green-300"
            tile="bg-green-50 dark:bg-green-900/30" onClick={() => go('/app/gigs-v2/new')} testId="pulse-create-task" />
        )}
        <MoreRow title="Find help or quotes" line={dispatchOn && !askGone ? 'Ask Pantopus to match local pros or helpers' : 'Search local pros and businesses'}
          Icon={Sparkles} tone="text-violet-700 dark:text-violet-300" tile="bg-violet-50 dark:bg-violet-900/30"
          onClick={() => (dispatchOn && !askGone ? setAsking(true) : go(doorwayHref()))} testId="pulse-create-find-help" />
      </ul>
      {business && (
        <button type="button" onClick={() => go(`/app/businesses/${business.id}/dashboard`)} data-testid="pulse-create-switch-business"
          className="mt-3 flex w-full items-center justify-between gap-3 rounded-2xl border border-violet-200 bg-violet-50 px-4 py-3 text-left text-sm font-semibold text-violet-800 transition hover:bg-violet-100 dark:border-violet-500/30 dark:bg-violet-900/30 dark:text-violet-200">
          <span className="flex min-w-0 items-center gap-2"><Store size={16} className="shrink-0" aria-hidden /><span className="truncate">Posting for {business.name}?</span></span>
          <span className="flex shrink-0 items-center gap-0.5">Switch to Business <ChevronRight size={16} aria-hidden /></span>
        </button>
      )}
    </BottomSheet>
  );
}
