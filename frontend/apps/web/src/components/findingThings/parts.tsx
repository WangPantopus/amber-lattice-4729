'use client';

// What every screen that shows an idea is made of: its look, its buttons, "Looking nearby…", and the words for no answer.

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { BookOpen, CalendarDays, Loader2, MapPin, ShoppingBag, TreePine } from 'lucide-react';
import type { Idea, IdeaAction, IdeaAnswer } from '@pantopus/types';
import { ActionButton } from '@/components/decision/Decision';
import type { DecisionButton } from '@/components/decision/types';
import { SourceWords } from '@/components/dayHelp/FirstVisit';
import { LOOKS } from '@/components/dayHelp/looks';
import { IdeaPanel } from '@/components/dayHelp/RightNow';
import { FILLED_BUTTON, FOCUS, QUIET_BUTTON, SOFT_BUTTON, TEXT_BUTTON, type Look } from '@/components/takenCareOf/parts';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import { ASSISTANT_PATH, webPathForAppLink } from '@/lib/appLinks';
import { handToAsk, WORDS } from '@/lib/findingThings';
import type { MapsPlace } from '@/lib/mapsApps';
import { safeHttpUrl } from '@/lib/safeHttpUrl';
import type { Ideas, Trouble } from './useIdeas';

const LOOK_OF: Record<string, Look> = {
  food: LOOKS.food, shop: { ...LOOKS.food, icon: ShoppingBag }, coffee: LOOKS.coffee, park: { ...LOOKS.walk, icon: TreePine }, trail: LOOKS.walk, home: LOOKS.home, people: LOOKS.people,
  library: { ...LOOKS.people, icon: BookOpen }, event: { ...LOOKS.people, icon: CalendarDays },
};
export const ideaLook = (look: string): Look => LOOK_OF[look] ?? { ...LOOKS.people, icon: MapPin };

/** Directions to the place, and nothing about where the person is. */
function mapsPlace(action: IdeaAction): MapsPlace | null {
  if (action.address) return { words: [action.name, action.address].filter(Boolean).join(', ') };
  return action.latitude != null && action.longitude != null ? { latitude: action.latitude, longitude: action.longitude, name: action.name } : null;
}

/** A shop's page with the bag Pantopus suggested, as the server wrote it. Any other address is no button at all. */
const shopPath = (link: string | null | undefined): string | null => (link && /^\/b\/[A-Za-z0-9_.-]{1,60}\?[^#\s]*$/.test(link) && new URLSearchParams(link.split('?')[1]).get('source') === 'assistant' ? link : null);

export interface Handlers { onChange?: () => void; onAgain?: () => void; onLocate?: () => void; onType?: () => void; onAsk?: (text: string | null) => void;
  /** "Try again" is at it: it says so, and keeps the keyboard. */
  busy?: boolean }
export type IdeaButton = DecisionButton & { filled: boolean };

/** The server's buttons that this website knows and that lead somewhere. */
export function useIdeaButtons(handlers: Handlers): (actions: IdeaAction[] | undefined) => IdeaButton[] {
  const router = useRouter();
  const press = (onPress: (() => void) | undefined) => (onPress ? { onPress } : null);
  const does = (action: IdeaAction): Partial<DecisionButton> | null => {
    const page = (href: string | null, outside = false) => (href ? { href, outside } : null);
    switch (action.kind) {
      case 'directions': { const maps = mapsPlace(action); return maps && { maps }; }
      case 'checkout': case 'choose': case 'order_from': return page(shopPath(action.link));
      case 'open': return page(webPathForAppLink(action.link));
      case 'web': return page(safeHttpUrl(action.url), true);
      case 'start_plan': return page(webPathForAppLink('pantopus://plans/new'));
      case 'sign_in': return page(`/login?redirectTo=${encodeURIComponent('/app/today')}`);
      case 'ask': return { onPress: () => { if (handlers.onAsk) { handlers.onAsk(action.text ?? null); return; } handToAsk(action.text); router.push(ASSISTANT_PATH); } };
      case 'change': return press(handlers.onChange);
      case 'try_again': return handlers.onAgain ? { onPress: handlers.onAgain, working: handlers.busy ? action.label : undefined } : null;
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
export function useHasCome(at: number | undefined): boolean {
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
export function TroubleCard({ headingId, trouble, busy, slow, onAgain, onStop }: { headingId?: string; trouble: Trouble; busy: boolean; slow: boolean; onAgain: () => void; onStop: () => void }) {
  const ready = useHasCome(trouble.until);
  return (
    <MessageCard headingId={headingId} title={trouble.title} line={trouble.line} status={busy && slow ? <Looking className="mt-3" onStop={onStop} /> : null}
      buttons={[{ label: WORDS.tryAgain, filled: false, disabled: !ready, working: busy ? WORDS.tryAgain : undefined, onPress: onAgain }]} />
  );
}

/** Something other than an idea, in the server's words. `nearest`: the closest fit, with where it comes from. */
export function MessageCard({ headingId, title, line, note, nearest, buttons, status }: {
  headingId?: string; title: string; line: string | null; note?: string | null; nearest?: Idea | null; buttons: IdeaButton[]; status?: ReactNode;
}) {
  // Two short names stand side by side on a phone; with a long one, or a third, each has a line of its own.
  const long = buttons.length > 2 || buttons.some((button) => button.label.length > 14);
  return (
    <div className="rounded-2xl border border-app-border bg-app-surface p-5" data-testid="ideas.message">
      <div role="status">
        <h2 id={headingId} tabIndex={-1} className="break-words text-[18px] font-bold leading-6 text-app-text outline-none">{title}</h2>
        {line ? <p className="mt-1 break-words text-[15px] leading-6 text-app-text-secondary">{line}</p> : null}
      </div>
      {nearest?.source ? <SourceWords source={nearest.source} /> : null}
      {note ? <p className="mt-1.5 text-[14px] leading-5 text-app-text-secondary">{note}</p> : null}
      {status}
      {buttons.length ? <div className="mt-4 flex flex-wrap gap-2.5">{buttons.map((button) => <ActionButton key={button.label} button={button} look={button.filled ? FILLED_BUTTON : SOFT_BUTTON} className={`flex-1 basis-36 ${long ? 'max-sm:basis-full' : ''}`} />)}</div> : null}
    </div>
  );
}

/** "Near Camas, WA · Change": where the answer is for, and the way to another place. `fixed`: this answer isn't about a place. */
export function NearLine({ answer, onChange, fixed = false }: { answer: IdeaAnswer | null; onChange: () => void; fixed?: boolean }) {
  const { isOnline } = useOnlineStatus();
  if (!answer?.near) return null;
  return (
    <>
      {answer.near.label}
      {fixed ? null : <> · <button type="button" onClick={onChange} disabled={!isOnline} aria-label={`${WORDS.change} the place`} data-testid="ideas.changePlace" className={`-my-3 inline-flex min-h-[44px] items-center rounded-lg px-1 font-semibold text-primary-600 hover:underline disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`}>{WORDS.change}</button></>}
    </>
  );
}

/** "Another idea", as every screen has it: it shows at once that it is at it, and waits when the server asked for that. */
export function useAnother(ideas: Ideas): IdeaButton | null {
  const { isOnline } = useOnlineStatus();
  const ready = useHasCome(ideas.trouble?.until);
  return ideas.canAnother ? { label: WORDS.another, filled: false, disabled: !isOnline || !ready, working: ideas.busy ? WORDS.another : undefined, onPress: ideas.another } : null;
}

/**
 * The keyboard's place, kept: when the button it was on goes away or can't be used any more, it goes to the name of what
 * is there now, instead of the top of the page. `headingId` can also hold a sheet's whole question, which is drawn outside `box`.
 */
export function useKeyboardKept(box: RefObject<HTMLElement | null>, headingId: string): void {
  const inside = useRef(false);
  useEffect(() => {
    const note = (event: Event) => { inside.current = event.target instanceof Node && [box.current, document.getElementById(headingId)].some((part) => part?.contains(event.target as Node)); };
    document.addEventListener('focusin', note);
    document.addEventListener('pointerdown', note);
    return () => { document.removeEventListener('focusin', note); document.removeEventListener('pointerdown', note); };
  }, [box, headingId]);
  // After every change: a browser drops a disabled or removed button's focus only a moment later.
  useEffect(() => {
    if (!inside.current) return;
    const timer = setTimeout(() => { if (inside.current && document.activeElement === document.body) document.getElementById(headingId)?.focus({ preventScroll: true }); }, 50);
    return () => clearTimeout(timer);
  });
}

/** "Order something to pick up": one quiet line under "nothing", only when the server says a shop nearby could take an order now. */
export function OrderInstead({ answer, onOrder }: { answer: IdeaAnswer | null; onOrder: () => void }) {
  const { isOnline } = useOnlineStatus();
  const label = answer?.actions.find((action) => action.kind === 'order_instead')?.label;
  if (!label || answer?.idea) return null;
  return (
    <button type="button" onClick={onOrder} disabled={!isOnline} data-testid="ideas.orderInstead" className={`mt-3 gap-2 ${TEXT_BUTTON} text-[15px] max-sm:w-full max-sm:justify-center`}>
      <ShoppingBag aria-hidden className="h-[18px] w-[18px] shrink-0" />{label}
    </button>
  );
}

/** The nearest fit, whole: with nothing to order, the server's sentence doesn't name it. */
export function NearestPlace({ idea, buttons }: { idea: Idea; buttons: DecisionButton[] }) {
  return <IdeaPanel look={ideaLook(idea.look)} title={idea.title} lines={[idea.line]} facts={idea.facts} source={idea.source} href={webPathForAppLink(idea.link)} buttons={buttons} />;
}

/** The next idea came in place: if its name is above the window (large text), it is brought into sight. */
export function useNameInSight(headingId: string, idea: string | null): void {
  const last = useRef(idea);
  useEffect(() => {
    const before = last.current;
    last.current = idea;
    if (!before || !idea || before === idea) return;
    const name = document.getElementById(headingId);
    // Under the app's own bar at the top counts as out of sight.
    if (name && name.getBoundingClientRect().top < 64) name.scrollIntoView({ block: 'start', behavior: 'auto' });
  }, [headingId, idea]);
}
