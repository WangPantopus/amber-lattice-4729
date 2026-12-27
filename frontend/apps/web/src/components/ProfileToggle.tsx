'use client';

import { useEffect, useMemo, useState, useRef, type ComponentProps, type ComponentType } from 'react';
import { usePathname } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { myHomesQuery } from '@/lib/myHomes';
import { showsMyHomesCopy, useAfterRecheck } from '@/lib/householdCopy';
import { queryKeys } from '@/lib/query-keys';
import { IdentityIcons } from '@/lib/icons';
import { ChevronDown } from 'lucide-react';
import type { MySeat } from '@pantopus/types';
import { launchFeatures } from '@/lib/featureFlags';
import { afterInboxRows, useShellReadsReleased } from '@/lib/shellReads';
import { useMe } from '@/lib/me';
import { chosenUsername } from '@pantopus/utils';
import { BusinessStateLine } from './nav/BusinessState';
import ContextAvatar from './nav/ContextAvatar';

export type HomeOption = {
  id: string;
  label: string;
  city?: string;
  role?: string;
  /** Asked to join or claimed, and not in yet: what it waits for, in words. */
  waiting?: string;
};

export type BusinessOption = {
  id: string;
  label: string;
  type?: string;
  role?: string;
  logoUrl?: string | null;
  /** Seat-based: display name from BusinessSeat */
  seatDisplayName?: string;
  /** Seat-based: role from BusinessSeat */
  seatRole?: string;
};

export type ProfessionalOption = {
  isActive: boolean;
  isPublic: boolean;
  verificationTier?: number;
};

/** Fired after a Home's name is saved, so the switcher shows it without a reload. */
export const HOMES_CHANGED_EVENT = 'pantopus:homes-changed';

export function notifyHomesChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(HOMES_CHANGED_EVENT));
}

type MenuComponent = ComponentType<ComponentProps<typeof import('./ProfileMenu').default>>;

// The menu loads on its first open, and hovering or focusing the button fetches it
// ahead, so every page's first scripts leave it out. A failed load (offline, say)
// is tried again on the next open.
let menuModule: Promise<{ default: MenuComponent }> | null = null;
function loadMenu() {
  menuModule ??= import('./ProfileMenu').catch((error: unknown) => {
    menuModule = null;
    throw error;
  });
  return menuModule;
}

function toHomeOptions(list: Record<string, unknown>[]): HomeOption[] {
  // A home whose household said no isn't one of yours: My Homes has the answer and what you can do.
  return list.filter((h) => (h.request as { status?: string } | null | undefined)?.status !== 'rejected').map((h: Record<string, unknown>) => ({
    id: h.id as string,
    ...(h.access_kind === 'verification' ? { waiting: h.pending_claim_id || h.ownership_status === 'pending' ? 'Waiting for verification' : 'Waiting for an answer' } : {}),
    label: (h.name as string) || [h.address, h.address2].filter(Boolean).join(' ') || 'Home',
    city: [h.city, h.state].filter(Boolean).join(', '),
    role: (h.occupancy as Record<string, unknown>)?.role as string || 'member',
  }));
}

export default function ProfileToggle({
  activeHomeId,
  activeBusinessId,
  onSwitch,
  compact = false,
  low = false,
}: {
  activeHomeId?: string | null;
  activeBusinessId?: string | null;
  onSwitch?: (homeId: string | null) => void;
  compact?: boolean;
  /** The card on one line, as tall as the compact button: for the narrow sidebar while it is open under the pointer. */
  low?: boolean;
}) {
  const pathname = usePathname();
  // Your homes: the entry Place reads too (lib/myHomes.ts), so the switcher shows them at once and
  // follows changes (a rename, the `homes` signal) without its own reads. A cold Messages inbox
  // paints its rows first (lib/shellReads.ts).
  const queryClient = useQueryClient();
  const shellReadsReleased = useShellReadsReleased();
  const homesQuery = useQuery({ ...myHomesQuery(), enabled: shellReadsReleased });
  const [homeOpenedAt, setHomeOpenedAt] = useState(() => Date.now());
  const { data: checkedHomes } = useAfterRecheck(homesQuery, showsMyHomesCopy);
  const homesReply = checkedHomes && (showsMyHomesCopy(checkedHomes) || homesQuery.dataUpdatedAt >= homeOpenedAt)
    ? checkedHomes : undefined;
  const homes = useMemo(
    () => toHomeOptions(((homesReply as Record<string, unknown> | undefined)?.homes as Record<string, unknown>[] | undefined) ?? []),
    [homesReply],
  );
  const homesLoading = !homesReply && (homesQuery.isPending || homesQuery.isFetching);
  const [businesses, setBusinesses] = useState<BusinessOption[]>([]);
  const [professional, setProfessional] = useState<ProfessionalOption | null>(null);
  const [hasSeats, setHasSeats] = useState(false);
  const [open, setOpen] = useState(false);
  const [Menu, setMenu] = useState<MenuComponent | null>(null);
  const toggleOpen = () => {
    // Its first opening waits for the list's script, then opens by itself: a second press doesn't take that back.
    if (open && !Menu) return;
    if (!open) {
      setHomeOpenedAt(Date.now());
      if (!showsMyHomesCopy(homesQuery.data)) void homesQuery.refetch();
      if (!Menu) loadMenu().then((loaded) => setMenu(() => loaded.default), () => setOpen(false));
    }
    setOpen(!open);
  };
  const preloadMenu = () => { void loadMenu().catch(() => {}); };
  const [loading, setLoading] = useState(true);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // The name under "Personal" on the card and the photo beside it (navigation simplification, spec 2.2): the shared
  // profile entry, which the shell reads anyway.
  const { data: me } = useMe({ enabled: Boolean(api.getAuthToken()) });

  useEffect(() => afterInboxRows(() => {
    (async () => {
      try {
        const [bizRes, proRes, seatsRes] = await Promise.allSettled([
          // Through the shared entry, so the menu's business chip (components/nav/ownerBusinesses.ts) and this read are one.
          queryClient.fetchQuery({ queryKey: queryKeys.myBusinesses(), queryFn: () => api.businesses.getMyBusinesses(), staleTime: 30_000 }),
          // Professional mode is a launch cut (#2 + #4): no profile to read while it's off.
          launchFeatures.personas && launchFeatures.openGigs ? api.professional.getMyProfile() : Promise.resolve(null),
          api.businessSeats.getMySeats(),
        ]);

        // Load seats first to enrich business list
        let seatsByBusiness: Record<string, MySeat> = {};
        if (seatsRes.status === 'fulfilled') {
          const seatList: MySeat[] = (seatsRes.value as Record<string, unknown>)?.seats as MySeat[] ?? [];
          if (seatList.length > 0) {
            setHasSeats(true);
            seatsByBusiness = Object.fromEntries(
              seatList.map((s) => [s.business_user_id, s])
            );
          }
        }

        if (bizRes.status === 'fulfilled') {
          // The same read a post's reply box asks for (CommentThread): kept, so it isn't made twice.
          queryClient.setQueryData(queryKeys.myBusinesses(), bizRes.value);
          const list = (bizRes.value as Record<string, unknown>)?.businesses as Record<string, unknown>[] ?? [];
          setBusinesses(
            list.map((m: Record<string, unknown>) => {
              const seat = seatsByBusiness[m.business_user_id as string];
              return {
                id: m.business_user_id as string,
                label: (m.business as Record<string, unknown>)?.name as string || (m.business as Record<string, unknown>)?.username as string || 'Business',
                type: (m.profile as Record<string, unknown>)?.business_type as string || 'general',
                role: m.role_base as string || 'viewer',
                logoUrl: (m.business as Record<string, unknown>)?.profile_picture_url as string | null | undefined,
                seatDisplayName: seat?.display_name,
                seatRole: seat?.role_base,
              };
            })
          );
        }

        if (proRes.status === 'fulfilled') {
          const p = (proRes.value as Record<string, unknown>)?.profile as Record<string, unknown> | undefined;
          if (p?.is_active) {
            setProfessional({
              isActive: true,
              isPublic: Boolean(p?.is_public),
              verificationTier: typeof p?.verification_tier === 'number' ? p.verification_tier : 0,
            });
          } else {
            setProfessional(null);
          }
        } else {
          setProfessional(null);
        }
      } catch {
        // silently fail
      } finally {
        setLoading(false);
      }
    })();
  }), [queryClient]);

  // A rename saved elsewhere in the app reads the Homes again; a failed read keeps the last list.
  useEffect(() => {
    const reread = () => { void queryClient.invalidateQueries({ queryKey: queryKeys.placeMyHomes() }); };
    window.addEventListener(HOMES_CHANGED_EVENT, reread);
    return () => window.removeEventListener(HOMES_CHANGED_EVENT, reread);
  }, [queryClient]);

  const activeHome = homes.find((h) => h.id === activeHomeId);
  const activeBusiness = businesses.find((b) => b.id === activeBusinessId);
  const isHomeMode = !!activeHomeId && !!activeHome;
  const isBusinessMode = !!activeBusinessId && !!activeBusiness;
  const isProfessionalMode = pathname.startsWith('/app/professional');

  const CurrentIcon = isProfessionalMode ? IdentityIcons.professional : isBusinessMode ? IdentityIcons.business : isHomeMode ? IdentityIcons.home : IdentityIcons.personal;
  const currentLabel = isProfessionalMode
    ? 'Professional'
    : isBusinessMode
    ? activeBusiness.label
    : isHomeMode
    ? activeHome.label
    : 'Personal';
  const currentColor = isProfessionalMode
    ? 'bg-amber-50 dark:bg-amber-900/30 border-amber-200 dark:border-amber-700 hover:border-amber-300 dark:hover:border-amber-500'
    : isBusinessMode
    ? 'bg-violet-50 dark:bg-violet-900/30 border-violet-200 dark:border-violet-700 hover:border-violet-300 dark:hover:border-violet-500'
    : isHomeMode
    ? 'bg-emerald-50 dark:bg-emerald-900/30 border-emerald-200 dark:border-emerald-700 hover:border-emerald-300 dark:hover:border-emerald-500'
    : 'bg-surface-muted border-app hover-bg-app';

  // The card's second line: who you are acting as.
  const personName = me?.firstName && me?.lastName ? `${me.firstName} ${me.lastName}` : me?.name || me?.firstName || chosenUsername(me?.username) || '';
  const currentSub = isProfessionalMode
    ? 'Your pro profile'
    : isBusinessMode
    ? 'Business'
    : isHomeMode
    ? activeHome.city || 'Your home'
    : personName;
  const photo = me as { avatar_url?: string | null; profilePicture?: string | null; profile_picture_url?: string | null } | undefined;
  const personPhoto = photo?.avatar_url ?? photo?.profilePicture ?? photo?.profile_picture_url ?? null;
  // A photo or a logo for the person and a business, else the first letter; the drawn icon for a home (and Professional).
  const picture = (size: number) => (isBusinessMode
    ? <ContextAvatar kind="business" name={activeBusiness.label} url={activeBusiness.logoUrl} size={size} />
    : !isHomeMode && !isProfessionalMode
    ? <ContextAvatar kind="personal" name={personName} url={personPhoto} size={size} />
    : null);
  const subColor = isProfessionalMode
    ? 'text-amber-700 dark:text-amber-300'
    : isBusinessMode
    ? 'text-violet-700 dark:text-violet-300'
    : isHomeMode
    ? 'text-emerald-700 dark:text-emerald-300'
    : 'text-primary-700 dark:text-primary-300';

  // Compact icon-only button color
  const compactIconColor = isProfessionalMode
    ? 'text-amber-600'
    : isBusinessMode
    ? 'text-violet-600'
    : isHomeMode
    ? 'text-emerald-600'
    : 'text-primary-600';

  const compactBgColor = isProfessionalMode
    ? 'bg-amber-50 dark:bg-amber-900/30'
    : isBusinessMode
    ? 'bg-violet-50 dark:bg-violet-900/30'
    : isHomeMode
    ? 'bg-emerald-50 dark:bg-emerald-900/30'
    : 'bg-blue-50 dark:bg-primary-900/30';

  return (
    <>
    <div className="relative">
      {/* Toggle Button */}
      {compact ? (
        <button
          ref={buttonRef}
          onClick={toggleOpen}
          onPointerEnter={preloadMenu}
          onFocus={preloadMenu}
          aria-busy={open && !Menu}
          className={`aria-busy:animate-pulse mx-auto w-10 h-10 flex items-center justify-center rounded-lg transition hover-bg-app ${compactBgColor}`}
          title={currentLabel}
        >
          {/* The photo, or the icon in a <span>, as in the open button: a press opens the menu, and what it landed on must
              still be there at the release, or the browser sends no click. */}
          {picture(28) ?? <span className="flex items-center justify-center"><CurrentIcon className={`w-5 h-5 ${compactIconColor}`} /></span>}
        </button>
      ) : (
        // Who you are acting as, with an explicit "Switch ⌄" (navigation simplification, spec 2.2 / NAV-4).
        <button
          ref={buttonRef}
          onClick={toggleOpen}
          onPointerEnter={preloadMenu}
          onFocus={preloadMenu}
          aria-expanded={open}
          aria-busy={open && !Menu}
          aria-haspopup="menu"
          aria-label={`${currentLabel}${currentSub ? `, ${currentSub}` : ''}. Switch`}
          data-testid="context-switcher"
          className={`flex w-full items-center rounded-xl border text-left transition aria-busy:animate-pulse ${low ? 'h-10 gap-2 px-1.5' : 'gap-2.5 px-2.5 py-2'} ${currentColor}`}
        >
          {picture(low ? 28 : 32) ?? (
            <span className={`flex flex-shrink-0 items-center justify-center rounded-full ${low ? 'h-7 w-7' : 'h-8 w-8'} ${compactBgColor}`}>
              <CurrentIcon className={`h-4 w-4 ${compactIconColor}`} />
            </span>
          )}
          {/* The name gets the card's whole width (two lines at most); Switch sits on the line under it, so a long
              business name is not squeezed into one word a line beside it. On one line it is cut instead. */}
          <span className={`min-w-0 flex-1 ${low ? 'flex items-center gap-2' : ''}`}>
            <span className={`text-sm font-semibold leading-snug text-app ${low ? 'min-w-0 flex-1 truncate' : 'break-words line-clamp-2'}`}>{currentLabel}</span>
            <span className={low ? 'flex-shrink-0' : 'mt-0.5 flex items-center gap-2'}>
              {!low && <span className={`min-w-0 flex-1 truncate text-xs ${subColor}`}>{currentSub}</span>}
              <span className="inline-flex flex-shrink-0 items-center gap-0.5 rounded-full border border-app bg-surface px-2 py-0.5 text-xs font-semibold text-app-muted">
                Switch
                <ChevronDown className={`h-3.5 w-3.5 transition ${open ? 'rotate-180' : ''}`} aria-hidden />
              </span>
            </span>
          </span>
        </button>
      )}

      {open && Menu && (
        <Menu
          compact={compact}
          buttonRef={buttonRef}
          onClose={() => setOpen(false)}
          onSwitch={onSwitch}
          homes={homes}
          homesLoading={homesLoading}
          homesFailed={!homesReply && homesQuery.isError}
          onRetryHomes={() => void homesQuery.refetch()}
          businesses={businesses}
          loading={loading}
          hasSeats={hasSeats}
          professional={professional}
          activeHomeId={activeHomeId}
          activeBusinessId={activeBusinessId}
          person={{ name: personName, photoUrl: personPhoto }}
          isHomeMode={isHomeMode}
          isBusinessMode={isBusinessMode}
          isProfessionalMode={isProfessionalMode}
        />
      )}
    </div>
    {/* Not in the narrow sidebar, where every row keeps its place as it opens. */}
    {!compact && !low && isBusinessMode && <BusinessStateLine businessId={activeBusiness.id} />}
    </>
  );
}
