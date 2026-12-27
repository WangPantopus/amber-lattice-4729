'use client';

import { useState, type ComponentProps } from 'react';
import dynamic from 'next/dynamic';
import type { MomentChatDraft } from '@pantopus/types';
import type { FeedComposerDraft } from '@/lib/feedComposerEvents';
import type { Making } from '@/lib/pulseCounts';
import type { StudioPosted } from './studio/Studio';
import MomentComposer from '@/components/moments/MomentComposer';
import { usePulseReinvented } from './usePulseReinvented';
import { useRereadSwitch } from './switchOff';
import { useServerBehind } from './serverBehind';

const Studio = dynamic(() => import('./studio/Studio'), { ssr: false });

/**
 * Where Moments' + opens: today's composer, unchanged, or the Studio while `pulse_reinvented` is on for this person.
 * The answer is taken once, as the composer opens, so a switch flipped meanwhile never swaps screens under someone
 * who is writing. Nothing waits for it: the Moments page reads the switch as it opens, and an answer not in yet (a slow
 * network), an error or no answer opens today's composer at once (lead, 2026-11-27: nothing on today's screens may get
 * slower). When the server says the switch went off while the Studio was open, the switch is read again and today's
 * composer takes over with the person's words (CONTRACT §1).
 */
export default function MomentComposerEntry({
  onHandBack,
  onPost,
  startWith,
  making,
  ...props
}: Omit<ComponentProps<typeof MomentComposer>, 'onDone'> & {
  onDone(msg: string, posted?: StudioPosted | null): void;
  /** The new Pulse's "+" (Moment | Post): the Studio shows the way to a Post that stays, and hands it what it holds. */
  onPost?(draft: FeedComposerDraft, several?: boolean): void;
  /** Begun from the new Pulse's "+": the Studio counts what becomes of it (lib/pulseCounts.ts). */
  making?: Making | null;
  /** Came from the Pulse composer ("Moment · 24h"): the pictures and words it held, for the Studio. */
  startWith?: FeedComposerDraft | null;
  /**
   * The new Pulse's "+" (handBack.ts): where the words go when the switch is found off, since today's composer can't
   * open inside the new Pulse as it gives way. True when they were taken; otherwise today's composer opens here.
   */
  onHandBack?(words: MomentChatDraft): Promise<boolean>;
}) {
  const flag = usePulseReinvented();
  // A server older than this website: today's composer, as when the switch is off.
  const behind = useServerBehind();
  const [studio, setStudio] = useState(() => flag.data?.enabled === true && !behind);
  const [kept, setKept] = useState<MomentChatDraft | null>(null);
  // "As <business>" in the Studio: the composer that makes a Business Moment, with what the Studio held.
  const [asBusiness, setAsBusiness] = useState<{ id: string; files: File[] } | null>(null);
  const reread = useRereadSwitch();
  return studio ? (
    <Studio
      {...props}
      onPost={onPost}
      startWith={startWith}
      making={making}
      onAsBusiness={(id, words, files) => {
        setKept(words);
        setAsBusiness({ id, files });
        setStudio(false);
      }}
      onSwitchedOff={(words) => {
        void (async () => {
          if (onHandBack && (await onHandBack(words))) return;
          void reread();
          setKept(words);
          setStudio(false);
        })();
      }}
    />
  ) : (
    <MomentComposer
      {...props}
      draft={kept ?? props.draft}
      {...(asBusiness ? { initialBusinessId: asBusiness.id, initialFiles: asBusiness.files } : {})}
    />
  );
}
