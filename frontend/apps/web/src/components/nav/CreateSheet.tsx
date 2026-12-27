'use client';

import { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft, Briefcase, CalendarPlus, Camera, ChevronRight, Mail, Megaphone, Sparkles, Store, X, type LucideIcon } from 'lucide-react';
import BottomSheet from '@/components/ui/BottomSheet';
import { openFeedComposer, openPulseStudio } from '@/lib/feedComposerEvents';
import { useMomentsAccess } from '@/components/moments/useMomentsAccess';
import { useReinventedOn } from '@/components/reinvented/pulse/useReinventedOn';
import { useFeatureFlagState } from '@/hooks/useFeatureFlag';
import { useDispatchOn } from '@/lib/dispatch';
import { useCardSheet } from '@/components/mailbox/cards/cardDoors';
import { doorwayHref } from '@/lib/doorway';
import { launchFeatures } from '@/lib/featureFlags';
import { pickBusiness, useMyBusinessList } from './ownerBusinesses';

const WhatDoYouNeed = dynamic(() => import('@/components/dispatch/WhatDoYouNeed'), { ssr: false });

// "Create or ask" (navigation simplification, spec 2.1): one sheet with the things a person can start, each only
// while its feature is on for them, opened by `+` on Today and Pulse, Today's "Post" pill and the menu's "Post or ask".
// Every tile opens a flow that already exists: the Pulse composer, the Moment composer (the new Pulse's Studio while
// "Pulse, reinvented" is on), a new Plan, a card for any occasion (founder, 2026-12-23: the sheet, /cards), a task
// for people nearby to bid on (while `open_gigs` is on), and "What do you
// need?" (the business search while dispatch is off).

export const CREATE_SHEET_OPEN_EVENT = 'pantopus:create-sheet-open';

/** Opens the sheet wherever it is mounted (AppShell). */
export function openCreateSheet(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(CREATE_SHEET_OPEN_EVENT));
}

function Tile({ icon: Icon, label, sub, tone, onClick, testId }: { icon: LucideIcon; label: string; sub: string; tone: string; onClick: () => void; testId: string }) {
  return (
    // The last one of an odd number takes the whole row.
    <button type="button" onClick={onClick} data-testid={testId}
      className="flex min-h-[7.5rem] last:odd:col-span-2 last:odd:min-h-0 flex-col items-start gap-1.5 rounded-2xl border border-app-border bg-app-surface p-4 text-left transition hover:border-primary-300 hover:bg-app-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
      <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${tone}`} aria-hidden><Icon className="h-5 w-5" /></span>
      <span className="text-sm font-semibold text-app-text">{label}</span>
      <span className="text-xs leading-snug text-app-text-secondary">{sub}</span>
    </button>
  );
}

function Sheet({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const momentsOn = useMomentsAccess().data?.enabled === true;
  const reinventedOn = useReinventedOn(momentsOn);
  const plansOn = useFeatureFlagState('plans').enabled;
  const dispatchOn = useDispatchOn();
  const cards = useCardSheet();
  const { list } = useMyBusinessList();
  const business = pickBusiness(list) ?? list[0] ?? null;
  const [asking, setAsking] = useState(false);
  const [askGone, setAskGone] = useState(false);

  const go = (path: string) => { onClose(); router.push(path); };
  const postToPulse = () => { onClose(); openFeedComposer(); };
  const postMoment = () => {
    onClose();
    // The new Pulse makes Moments in its Studio (open on /app/feed); today's Moments has its own composer.
    if (reinventedOn) {
      if (pathname === '/app/feed') openPulseStudio();
      else router.push('/app/feed?studio=1');
    } else router.push('/app/moments?create=1');
  };
  const findHelp = () => {
    if (dispatchOn && !askGone) setAsking(true);
    else go(doorwayHref());
  };

  return (
    // Above the tablet's side menu too, open (z 60) when its "Post or ask" was tapped.
    <BottomSheet open overTable onClose={onClose} labelledBy="create-sheet-title">
      <div className="pb-[env(safe-area-inset-bottom)]" data-testid="create-sheet">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {asking && (
              <button type="button" onClick={() => setAsking(false)} aria-label="Back" className="rounded-lg p-1 text-app-text-muted hover:bg-app-hover hover:text-app-text"><ArrowLeft className="h-5 w-5" /></button>
            )}
            <h2 id="create-sheet-title" className="text-base font-bold text-app-text">{asking ? 'Find help or quotes' : 'Create or ask'}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-app-text-muted hover:bg-app-hover hover:text-app-text"><X className="h-5 w-5" /></button>
        </div>
        {asking ? (
          <div className="flex justify-center">
            <WhatDoYouNeed variant="assistant" onGone={() => { setAskGone(true); setAsking(false); }} />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Tile icon={Megaphone} label="Post to Pulse" sub="Share a local update, alert, or question" tone="bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300" onClick={postToPulse} testId="create-post" />
              {momentsOn && <Tile icon={Camera} label="Post a Moment" sub="Share a live photo or short clip" tone="bg-teal-50 text-teal-700 dark:bg-teal-900/30 dark:text-teal-300" onClick={postMoment} testId="create-moment" />}
              {plansOn && <Tile icon={CalendarPlus} label="Start a Plan" sub="Invite people to a dinner, game, or event" tone="bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300" onClick={() => go('/app/plans/new')} testId="create-plan" />}
              {cards && <Tile icon={Mail} label="Send a card" sub="A birthday, a thank-you, or your own words" tone="bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300" onClick={() => go('/cards')} testId="create-card" />}
              {launchFeatures.openGigs && <Tile icon={Briefcase} label="Post a task" sub="Say what you need and get offers" tone="bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300" onClick={() => go('/app/gigs-v2/new')} testId="create-task" />}
              <Tile icon={Sparkles} label="Find help or quotes" sub={dispatchOn && !askGone ? 'Ask Pantopus to match local pros or helpers' : 'Search local pros and businesses'} tone="bg-violet-50 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300" onClick={findHelp} testId="create-find-help" />
            </div>
            {business && (
              <button type="button" onClick={() => go(`/app/businesses/${business.id}/dashboard`)} data-testid="create-switch-business"
                className="mt-4 flex w-full items-center justify-between gap-3 rounded-2xl border border-violet-200 bg-violet-50 px-4 py-3 text-left text-sm font-semibold text-violet-800 transition hover:bg-violet-100 dark:border-violet-500/30 dark:bg-violet-900/30 dark:text-violet-200">
                <span className="flex min-w-0 items-center gap-2"><Store className="h-4 w-4 shrink-0" aria-hidden /><span className="truncate">Posting for {business.name}?</span></span>
                <span className="flex shrink-0 items-center gap-0.5">Switch to Business <ChevronRight className="h-4 w-4" aria-hidden /></span>
              </button>
            )}
          </>
        )}
      </div>
    </BottomSheet>
  );
}

/** Mounted once in the app shell: draws the sheet whenever something asks for it. */
export default function CreateSheetHost() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(CREATE_SHEET_OPEN_EVENT, show);
    return () => window.removeEventListener(CREATE_SHEET_OPEN_EVENT, show);
  }, []);
  // A tile that leaves the page closes it; so does any navigation.
  useEffect(() => { setOpen(false); }, [pathname]);
  return open ? <Sheet onClose={close} /> : null;
}
