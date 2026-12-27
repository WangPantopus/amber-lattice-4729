'use client';

// ============================================================
// Search takes people to Pantopus's own screens: "my receipts", "when is garbage day?", "invite my wife". The server reads
// the words and answers only with what this person may open (backend/services/goTo). Over whatever else the words find;
// when they ask for no screen, the search across everything ends with asking Pantopus AI.
// ============================================================

import type { MouseEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  Activity, BarChart3, Bell, Bookmark, CalendarDays, Camera, ChevronRight, CloudSun, CreditCard, FileText, Gift, HandCoins, Hammer, HeartHandshake,
  HelpCircle, House, KeyRound, Landmark, ListChecks, Lock, Mail, MapPin, MessageCircle, PartyPopper, PawPrint, PenLine, QrCode, ReceiptText, Scale,
  Settings, ShieldCheck, ShoppingBag, Siren, Sparkles, Star, Store, Tag, Trash2, UserRound, Users, Wallet, type LucideIcon,
} from 'lucide-react';
import * as api from '@pantopus/api';
import type { GoToPlace } from '@pantopus/api';
import { useMomentsAccess } from '@/components/moments/useMomentsAccess';
import { useReinventedOn } from '@/components/reinvented/pulse/useReinventedOn';
import { isLaunchCutPath } from '@/lib/featureFlags';
import { openFeedComposer } from '@/lib/feedComposerEvents';
import { chatFromHere } from '@/lib/chatReturn';
import { handToAsk } from '@/lib/findingThings';
import { useTakenCareOf } from '@/lib/takenCareOf';

const ICONS: Record<string, LucideIcon> = {
  alert: Siren, bag: ShoppingBag, bell: Bell, bookmark: Bookmark, calendar: CalendarDays, camera: Camera, card: CreditCard, chart: BarChart3,
  chat: MessageCircle, check: ListChecks, civic: Landmark, file: FileText, gear: Settings, gift: Gift, hammer: Hammer, heart: HeartHandshake,
  help: HelpCircle, home: House, key: KeyRound, lock: Lock, mail: Mail, pay: HandCoins, pen: PenLine, people: Users, person: UserRound, pet: PawPrint,
  pin: MapPin, plans: PartyPopper, pulse: Activity, qr: QrCode, receipt: ReceiptText, shield: ShieldCheck, sparkles: Sparkles, star: Star,
  store: Store, tag: Tag, tax: Scale, today: CloudSun, trash: Trash2, wallet: Wallet,
};

const NONE: GoToPlace[] = [];
const FEWEST = 2;
const ASK_PATH = '/app/chat/ai-assistant';
// Screens only the phones have: Face ID, and the page that sells stamps (here they are bought while a card is sent).
const PHONES_ONLY = new Set(['app_lock', 'stamp_book']);

/** The screens these words ask for. `asked` once they are known: until then nothing says that there are none. */
export function useGoTo(words: string): { places: GoToPlace[]; asked: boolean } {
  const typed = words.trim();
  const enabled = typed.length >= FEWEST;
  const query = useQuery({
    queryKey: ['go-to', typed.toLowerCase()],
    queryFn: () => api.goTo.find(typed),
    enabled,
    staleTime: 60_000,
    // An older server has none, and the search is whole without them.
    retry: false,
    // The last answer stays while the next letter's is on its way.
    placeholderData: (shown) => (enabled ? shown : undefined),
  });
  // "What Pantopus remembers" is a page of its own here only while Taken care of is on.
  const { on: remembers } = useTakenCareOf(enabled);
  const opens = ({ key, path }: GoToPlace) => !PHONES_ONLY.has(key) && !(key === 'memory' && !remembers) && !isLaunchCutPath(path);
  const places = enabled ? (query.data?.go_to ?? NONE).filter(opens) : NONE;
  return { places, asked: enabled && query.isFetched && !query.isPlaceholderData };
}

const ROW = 'flex min-h-[56px] items-center gap-3 px-3.5 py-2.5 transition hover:bg-surface-raised focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500';

function RowWords({ title, detail }: { title: string; detail: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-semibold text-app">{title}</span>
      {detail && <span className="block truncate text-xs text-app-secondary">{detail}</span>}
    </span>
  );
}

export function GoToRows({ places, className = '' }: { places: GoToPlace[]; className?: string }) {
  const studio = useReinventedOn(useMomentsAccess().data?.enabled === true);
  if (places.length === 0) return null;
  // Both open as + opens them (components/nav/CreateSheet.tsx): a post in its window over this page, a Moment in the new
  // Pulse's Studio.
  const hrefOf = ({ key, path }: GoToPlace) => (key === 'new_moment' && studio ? '/app/feed?studio=1' : path);
  const post = (event: MouseEvent) => { event.preventDefault(); openFeedComposer(); };
  return (
    <section className={className} aria-labelledby="go-to-title" data-testid="goTo">
      <h2 id="go-to-title" className="mb-2 text-sm font-semibold text-app-strong">Go to</h2>
      <ul className="divide-y divide-app overflow-hidden rounded-lg border border-app bg-surface">
        {places.map((place) => {
          const Icon = ICONS[place.icon] ?? ChevronRight;
          return (
            <li key={place.path}>
              <Link href={hrefOf(place)} prefetch={false} onClick={place.key === 'new_post' ? post : undefined} className={ROW} data-testid={`goTo.${place.key}`}>
                <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-primary-50 text-primary-600" aria-hidden><Icon className="h-[18px] w-[18px]" /></span>
                <RowWords title={place.title} detail={place.detail} />
                <ChevronRight className="h-4 w-4 flex-shrink-0 text-app-muted" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The last row of a search that asked for none of our screens: Pantopus AI, with the same words in its box. */
export function AskPantopusRow({ words, className = '' }: { words: string; className?: string }) {
  const typed = words.trim();
  const router = useRouter();
  return (
    <Link href={ASK_PATH} prefetch={false} onClick={(event) => { event.preventDefault(); handToAsk(typed); router.push(chatFromHere(ASK_PATH)); }} data-testid="goTo.ask" className={`${ROW} rounded-lg border border-app bg-surface ${className}`}>
      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300" aria-hidden><Sparkles className="h-[18px] w-[18px]" /></span>
      <RowWords title="Ask Pantopus AI" detail={`“${typed}”`} />
      <ChevronRight className="h-4 w-4 flex-shrink-0 text-app-muted" aria-hidden />
    </Link>
  );
}
