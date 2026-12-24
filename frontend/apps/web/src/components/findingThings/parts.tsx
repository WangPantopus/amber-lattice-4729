'use client';

// What every screen that shows an idea is made of: its look, its buttons, "Looking nearby…", and the words for no answer.

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { BookOpen, CalendarDays, Loader2, MapPin, TreePine } from 'lucide-react';
import type { Idea, IdeaAction } from '@pantopus/types';
import { ActionButton } from '@/components/decision/Decision';
import type { DecisionButton } from '@/components/decision/types';
import { SourceWords } from '@/components/dayHelp/FirstVisit';
import { LOOKS } from '@/components/dayHelp/looks';
import { FILLED_BUTTON, QUIET_BUTTON, SOFT_BUTTON, type Look } from '@/components/takenCareOf/parts';
import { ASSISTANT_PATH, webPathForAppLink } from '@/lib/appLinks';
import { handToAsk, WORDS } from '@/lib/findingThings';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import type { Ideas, Trouble } from './useIdeas';

const LOOK_OF: Record<string, Look> = {
  food: LOOKS.food, coffee: LOOKS.coffee, park: { ...LOOKS.walk, icon: TreePine }, trail: LOOKS.walk, home: LOOKS.home, people: LOOKS.people,
  library: { ...LOOKS.people, icon: BookOpen }, event: { ...LOOKS.people, icon: CalendarDays },
};
export const ideaLook = (look: string): Look => LOOK_OF[look] ?? { ...LOOKS.people, icon: MapPin };

/** Directions to the place, and nothing about where the person is. */
function mapsHref(action: IdeaAction): string | null {
  const point = action.latitude != null && action.longitude != null ? `${action.latitude},${action.longitude}` : null;
  const to = action.address ? [action.name, action.address].filter(Boolean).join(', ') : point;
  return to ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(to)}` : null;
}

export interface Handlers { onChange?: () => void; onAgain?: () => void; onLocate?: () => void; onType?: () => void; onAsk?: (text: string | null) => void }
export type IdeaButton = DecisionButton & { filled: boolean };

/** The server's buttons that this website knows and that lead somewhere. */
export function useIdeaButtons(handlers: Handlers): (actions: IdeaAction[] | undefined) => IdeaButton[] {
  const router = useRouter();
  const press = (onPress: (() => void) | undefined) => (onPress ? { onPress } : null);
  const does = (action: IdeaAction): Partial<DecisionButton> | null => {
    const page = (href: string | null, outside = false) => (href ? { href, outside } : null);
    switch (action.kind) {
      case 'directions': return page(mapsHref(action), true);
      case 'open': return page(webPathForAppLink(action.link));
      case 'web': return page(safeHttpUrl(action.url), true);
      case 'start_plan': return page(webPathForAppLink('pantopus://plans/new'));
      case 'sign_in': return page(`/login?redirectTo=${encodeURIComponent('/app/today')}`);
      case 'ask': return { onPress: () => { if (handlers.onAsk) { handlers.onAsk(action.text ?? null); return; } handToAsk(action.text); router.push(ASSISTANT_PATH); } };
      case 'change': return press(handlers.onChange);
      case 'try_again': return press(handlers.onAgain);
      case 'use_location': return press(handlers.onLocate);
      case 'type_place': return press(handlers.onType);
      default: return null;
    }
  };
  return (actions) => (actions ?? []).flatMap((action) => {
    const what = does(action);
    return what && action.label ? [{ label: action.label, filled: action.style === 'filled', ...what }] : [];
  });
}

/** "Looking nearby…", with the way to end it. */
export function Looking({ onStop, className = '' }: { onStop: () => void; className?: string }) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 ${className}`} data-testid="ideas.looking">
      <p role="status" className="flex items-center gap-2.5 text-[16px] text-app-text-secondary"><Loader2 aria-hidden className="h-5 w-5 animate-spin text-violet-700 motion-reduce:animate-none dark:text-violet-300" />{WORDS.looking}</p>
      <button type="button" onClick={onStop} className={QUIET_BUTTON} data-testid="ideas.stop">Stop</button>
    </div>
  );
}

/** Whether a time has come. Asking again before it would only be refused again. */
function useHasCome(at: number | undefined): boolean {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!at || at <= Date.now()) return;
    const timer = setTimeout(() => tick((n) => n + 1), Math.min(at - Date.now() + 50, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [at]);
  return !at || at <= Date.now();
}

/** The last try got no answer, said beside what is still on the screen. */
export function TroubleLine({ trouble }: { trouble: Trouble }) {
  return <p role="status" className="text-[15px] leading-5 text-app-text" data-testid="ideas.trouble">{[trouble.title, trouble.line].filter(Boolean).join('. ').replace(/([.?!])\. /, '$1 ')}</p>;
}

/** No answer at all: why, and the way to try again. */
export function TroubleCard({ trouble, busy, onAgain }: { trouble: Trouble; busy: boolean; onAgain: () => void }) {
  const ready = useHasCome(trouble.until);
  return <MessageCard title={trouble.title} line={trouble.line} buttons={[{ label: WORDS.tryAgain, filled: false, disabled: !ready, onPress: busy ? undefined : onAgain }]} />;
}

/** Something other than an idea, in the server's words. `nearest`: the closest fit, with where it comes from. */
export function MessageCard({ headingId, title, line, note, nearest, buttons, status }: {
  headingId?: string; title: string; line: string | null; note?: string | null; nearest?: Idea | null; buttons: IdeaButton[]; status?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid="ideas.message">
      <div role="status">
        <h2 id={headingId} tabIndex={-1} className="break-words text-[18px] font-bold leading-6 text-app-text outline-none">{title}</h2>
        {line ? <p className="mt-1 break-words text-[15px] leading-6 text-app-text-secondary">{line}</p> : null}
      </div>
      {nearest?.source ? <SourceWords source={nearest.source} /> : null}
      {note ? <p className="mt-1.5 text-[14px] leading-5 text-app-text-secondary">{note}</p> : null}
      {status}
      {buttons.length ? <div className="mt-4 flex flex-wrap gap-2.5">{buttons.map((button) => <ActionButton key={button.label} button={button} look={button.filled ? FILLED_BUTTON : SOFT_BUTTON} className="flex-1 basis-36" />)}</div> : null}
    </div>
  );
}

/** Stops the search; if that took the keyboard's place away, it goes to the answer's name. */
export function stopAndStay(ideas: Ideas, headingId: string): void {
  ideas.stop();
  requestAnimationFrame(() => { if (document.activeElement === document.body) document.getElementById(headingId)?.focus({ preventScroll: true }); });
}
