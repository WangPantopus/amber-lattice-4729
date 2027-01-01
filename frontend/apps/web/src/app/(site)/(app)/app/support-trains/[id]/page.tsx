'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { buildSupportTrainShareUrl, chosenUsername } from '@pantopus/utils';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { formatSlotWindow } from '@/components/support-trains/scheduleUtils';
import { contributionSummary, trainStatusLabel } from '@/components/support-trains/contributionLabels';
import { refreshSupportTrains, supportTrainQuery } from '@/components/support-trains/supportTrainQueries';
import { shareStore } from '@/components/chat/send/share-store';
import ReportModal from '@/components/ui/ReportModal';
import {
  formatTrainTime,
  isSlotPast,
  slotContributionKeys,
  trainLocalTimeToIso,
  trainTimeInputValue,
  trainTodayKey,
} from '@/components/support-trains/trainTime';
import {
  Calendar,
  Clock,
  Heart,
  MapPin,
  Share2,
  Settings,
  Users,
  ChefHat,
  ShoppingCart,
  Truck,
  AlertTriangle,
  Flag,
  MessageSquare,
} from 'lucide-react';

// ============================================================
// SUPPORT TRAIN CAMPAIGN PAGE (Web)
// Three-column layout: Left info | Center tabs | Right admin
// ============================================================

type TabKey = 'needs' | 'details' | 'updates';

// The tab each train was left on, so coming back opens it again (memory only).
const rememberedTabs = new Map<string, TabKey>();

type OrganizerUser = {
  id?: string | null;
  username?: string | null;
  name?: string | null;
  profile_picture_url?: string | null;
};

type SupportTrainWithOrganizers = {
  organizers?: Array<{
    id?: string | null;
    role?: string | null;
    user?: OrganizerUser | null;
  }> | null;
};

type OwnerSignupRow = {
  key: string;
  slotDate: string;
  entries: Array<{
    reservation: any;
    slot: any;
  }>;
};

const ACTIVE_RESERVATION_STATUSES = new Set(['reserved', 'delivered', 'confirmed']);
const MODE_OPTIONS = [
  { key: 'cook', label: 'Home-cooked meal', flag: 'home_cooked_meals' },
  { key: 'takeout', label: 'Takeout / delivery', flag: 'takeout' },
  { key: 'groceries', label: 'Groceries', flag: 'groceries' },
];

function getOrganizerUser(
  train: SupportTrainWithOrganizers | null | undefined
): OrganizerUser | null {
  const organizers = Array.isArray(train?.organizers) ? train.organizers : [];
  const primary = organizers.find((organizer) => organizer?.role === 'primary');
  return primary?.user || organizers[0]?.user || null;
}

function displayOrganizerName(user: OrganizerUser | null | undefined): string {
  return user?.name || chosenUsername(user?.username) || 'Organizer';
}

// The organizer who posted an update: the train sends only its author_user_id.
function updateAuthorName(train: SupportTrainWithOrganizers | null | undefined, authorUserId: unknown): string {
  const organizers = Array.isArray(train?.organizers) ? train.organizers : [];
  return displayOrganizerName(organizers.find((organizer) => organizer?.user?.id === authorUserId)?.user);
}

function getProfileHref(user: OrganizerUser | null | undefined): string | null {
  const handle = typeof user?.username === 'string' ? user.username.trim() : '';
  if (handle) return `/${encodeURIComponent(handle)}`;
  // The server leaves out a made-up username; the profile page also opens by id.
  return user?.id ? `/${encodeURIComponent(user.id)}` : null;
}

function initialsForName(value: string): string {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}

function OrganizerAvatar({ user, name }: { user: OrganizerUser | null | undefined; name: string }) {
  if (user?.profile_picture_url) {
    return (
      // Native img keeps avatars working when storage hosts are not in Next image remotePatterns.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={user.profile_picture_url}
        alt=""
        className="w-9 h-9 rounded-full object-cover flex-shrink-0"
      />
    );
  }

  return (
    <span className="w-9 h-9 rounded-full bg-primary-100 dark:bg-primary-900/30 text-primary-700 dark:text-primary-200 text-sm font-semibold flex items-center justify-center flex-shrink-0">
      {initialsForName(name)}
    </span>
  );
}

function OrganizerProfileChip({ user }: { user: OrganizerUser }) {
  const name = displayOrganizerName(user);
  const href = getProfileHref(user);
  const content = (
    <>
      <OrganizerAvatar user={user} name={name} />
      <span className="min-w-0">
        <span className="block text-[11px] font-semibold uppercase tracking-wider text-app-text-muted">
          Organized by
        </span>
        <span className="block text-sm font-semibold text-app-text truncate">{name}</span>
      </span>
    </>
  );

  if (!href) {
    return (
      <div className="mt-3 inline-flex max-w-full items-center gap-3 rounded-full bg-app-surface-sunken px-3 py-2">
        {content}
      </div>
    );
  }

  return (
    <Link
      href={href}
      className="mt-3 inline-flex max-w-full items-center gap-3 rounded-full bg-app-surface-sunken px-3 py-2 text-left transition hover:bg-app-surface"
      aria-label={`View ${name}'s public profile`}
    >
      {content}
    </Link>
  );
}

function formatOrganizerRole(role: string | null | undefined): string {
  if (role === 'primary') return 'Primary';
  if (role === 'co_organizer') return 'Co-organizer';
  if (role === 'recipient_delegate') return 'Helps organize';
  return role ? role.replace(/_/g, ' ') : 'Organizer';
}

function OrganizerListItem({
  organizer,
}: {
  organizer: NonNullable<SupportTrainWithOrganizers['organizers']>[number];
}) {
  const user = organizer?.user || null;
  const name = displayOrganizerName(user);
  const href = getProfileHref(user);
  const roleLabel = formatOrganizerRole(organizer?.role);
  const content = (
    <>
      <OrganizerAvatar user={user} name={name} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-app-text">{name}</span>
      </span>
      <span className="text-xs text-app-text-muted capitalize">{roleLabel}</span>
    </>
  );

  const className =
    'flex w-full items-center gap-3 rounded-lg px-1.5 py-2 text-left transition hover:bg-app-surface-sunken';

  if (!href) {
    return <div className={className}>{content}</div>;
  }

  return (
    <Link href={href} className={className} aria-label={`View ${name}'s public profile`}>
      {content}
    </Link>
  );
}

export default function SupportTrainDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();

  // The session cookie is readable only in the browser: until mount, the page
  // renders what the cache already has (nothing on a fresh load), like the server.
  const [reporting, setReporting] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const signedIn = mounted && !!getAuthToken();
  useEffect(() => {
    if (mounted && !getAuthToken()) router.push('/login');
  }, [mounted, router]);

  // The train (and, for organizers, its signups) is one cached entry, so coming
  // back shows it at once and refreshes it quietly; a change to it asks again.
  const queryClient = useQueryClient();
  const trainQuery = useQuery({ ...supportTrainQuery(id), enabled: signedIn });
  const data = trainQuery.data?.train ?? null;
  const reservations = trainQuery.data?.reservations ?? [];
  const reservationError = trainQuery.data?.reservationError ?? null;
  const error = !data && trainQuery.isError
    ? ((trainQuery.error as { message?: string } | null)?.message || 'Failed to load')
    : null;
  const loading = !data && (!error || trainQuery.isFetching);
  const fetchData = () => refreshSupportTrains(queryClient);

  const [activeTab, setActiveTabState] = useState<TabKey>(() => rememberedTabs.get(id) ?? 'needs');
  const setActiveTab = (tab: TabKey) => { rememberedTabs.set(id, tab); setActiveTabState(tab); };
  // An update notification links here with ?tab=updates, so the update is what opens.
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    if (tab === 'updates' || tab === 'details') { rememberedTabs.set(id, tab); setActiveTabState(tab); }
  }, [id]);
  // Reservation id of the helper action in flight (Mark delivered / Leave slot).
  const [helperAction, setHelperAction] = useState<string | null>(null);
  const [reserveSlot, setReserveSlot] = useState<any>(null);
  // The helper's own signup being changed (B1); null when signing up.
  const [editingReservation, setEditingReservation] = useState<any>(null);
  const [reserveMode, setReserveMode] = useState('');
  const [dishTitle, setDishTitle] = useState('');
  const [restaurantName, setRestaurantName] = useState('');
  const [estimatedArrivalTime, setEstimatedArrivalTime] = useState('');
  const [noteToRecipient, setNoteToRecipient] = useState('');
  const [reserving, setReserving] = useState(false);
  const [reserveError, setReserveError] = useState<string | null>(null);
  const needsSectionRef = useRef<HTMLDivElement | null>(null);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-16 flex justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-primary-600" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-16 text-center">
        <AlertTriangle className="w-12 h-12 text-app-text-muted mx-auto mb-4" />
        <p className="text-app-text-secondary mb-4">{error || 'Not found'}</p>
        <button
          onClick={fetchData}
          className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 transition"
        >
          Retry
        </button>
      </div>
    );
  }

  const slots = data.slots || [];
  const myReservationSlotIds = new Set(
    ((data.my_reservations || []) as any[])
      .map((reservation) => reservation?.slot_id || reservation?.slot?.id)
      .filter(Boolean)
  );
  const myReservations = ((data.my_reservations || []) as any[]).filter((r) => r?.id && r?.slot_id);
  const slotsById = new Map(slots.map((s: any) => [s.id, s]));
  // A slot that nobody took stays 'open' after its day; it can't take a signup any more. The day is the train's.
  const todayKey = trainTodayKey(data);
  const trainZone: string | null = data.timezone || null;
  const openSlots = slots.filter(
    (s: any) =>
      s.status === 'open' &&
      (s.filled_count ?? 0) < (s.capacity ?? 1) &&
      !myReservationSlotIds.has(s.id) &&
      !isSlotPast(s, todayKey)
  );
  const updates = data.updates || [];
  const viewerLevel = data.viewer_level;
  const isOrganizer = viewerLevel === 'organizer';
  // The person the train is for sees who is coming and confirms deliveries; they don't sign up (B2).
  const isRecipient = viewerLevel === 'recipient';
  const seesSignups = isOrganizer || isRecipient;
  const closedReason = signupsClosedReason(data.status);
  const ownerSignupRows = buildOwnerSignupRows(slots, reservations);
  const visibleSignupEntries = ownerSignupRows.flatMap((row) => row.entries);
  const signedDateKeys = new Set(ownerSignupRows.map((row) => row.slotDate));
  const openUnsignedSlots = openSlots.filter((slot: any) => !signedDateKeys.has(slotDateKey(slot)));
  const uniqueHelperCount = new Set(
    visibleSignupEntries.map(({ reservation }) => helperIdentity(reservation))
  ).size;
  const scheduledSlots = slots.filter((slot: any) => slot.status !== 'canceled');
  const totalDateCount = countUniqueSlotDates(scheduledSlots);
  const openDateCount = countUniqueSlotDates(openUnsignedSlots);
  const signedDateCount = ownerSignupRows.length;
  const needsCount = seesSignups ? ownerSignupRows.length : openSlots.length;
  const organizerUser = getOrganizerUser(data);
  const scrollToNeeds = () => {
    window.setTimeout(() => {
      needsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);
  };

  const resetReserveForm = () => {
    setReserveSlot(null);
    setEditingReservation(null);
    setReserveMode('');
    setDishTitle('');
    setRestaurantName('');
    setEstimatedArrivalTime('');
    setNoteToRecipient('');
    setReserveError(null);
  };

  const openReserveFlowForSlot = (slot: any) => {
    if (seesSignups) {
      setActiveTab('needs');
      scrollToNeeds();
      return;
    }
    const slotModes = getSlotContributionModes(data.support_modes, slot);
    if (slotModes.length === 0) {
      setActiveTab('needs');
      scrollToNeeds();
      toast.error('This slot does not have an available signup type.');
      return;
    }
    setReserveSlot(slot);
    setReserveMode(slotModes[0].key);
    setDishTitle('');
    setRestaurantName('');
    setEstimatedArrivalTime(String(slot.start_time || '').slice(0, 5));
    setNoteToRecipient('');
    setReserveError(null);
  };

  // A helper changes their own signup: what they bring, when they arrive, their notes.
  const openEditSignup = (reservation: any) => {
    const slot = slotsById.get(reservation.slot_id);
    if (!slot) return;
    setEditingReservation(reservation);
    setReserveSlot(slot);
    setReserveMode(reservation.contribution_mode || '');
    setDishTitle(reservation.dish_title || '');
    setRestaurantName(reservation.restaurant_name || '');
    setEstimatedArrivalTime(trainTimeInputValue(reservation.estimated_arrival_at, trainZone));
    setNoteToRecipient(reservation.note_to_recipient || '');
    setReserveError(null);
  };

  const handleTakeSlot = () => {
    if (!seesSignups && closedReason) return;
    if (seesSignups) {
      setActiveTab('needs');
      scrollToNeeds();
      return;
    }

    if (openSlots.length === 0) {
      setActiveTab('needs');
      scrollToNeeds();
      toast.info('No open slots right now.');
      return;
    }

    if (openSlots.length === 1) {
      openReserveFlowForSlot(openSlots[0]);
      return;
    }

    setActiveTab('needs');
    scrollToNeeds();
    toast.info('Choose an open slot to sign up.');
  };

  const handleShare = () => shareStore.open({ kind: 'support_train', id, title: 'Support Train', url: buildSupportTrainShareUrl(id) });

  const handleReserve = async () => {
    if (!reserveSlot || !reserveMode) return;

    setReserving(true);
    setReserveError(null);
    // The arrival is the train's local time on that date, wherever this browser is (B4).
    const estimatedArrivalAt = trainLocalTimeToIso(reserveSlot.slot_date, estimatedArrivalTime, trainZone);
    try {
      if (editingReservation) {
        await api.supportTrains.updateReservation(id, editingReservation.id, {
          dish_title: dishTitle.trim() || null,
          restaurant_name: restaurantName.trim() || null,
          estimated_arrival_at: estimatedArrivalAt,
          private_note_to_organizer: editingReservation.private_note_to_organizer ?? null,
          note_to_recipient: noteToRecipient.trim() || null,
          expected_updated_at: editingReservation.updated_at,
        });
        resetReserveForm();
        await fetchData();
        toast.success('Signup saved');
        return;
      }
      await api.supportTrains.reserveSlot(id, reserveSlot.id, {
        contribution_mode: reserveMode as any,
        dish_title: dishTitle.trim() || null,
        restaurant_name: restaurantName.trim() || null,
        estimated_arrival_at: estimatedArrivalAt,
        note_to_recipient: noteToRecipient.trim() || null,
      });
      resetReserveForm();
      setActiveTab('needs');
      await fetchData();
      toast.success("You're signed up");
    } catch (err: any) {
      const message = getReservationErrorMessage(err);
      setReserveError(message);
      toast.error(message);
      // The date was just taken, has passed, or the train stopped taking signups: show it as it is now (B6).
      if (/SLOT_FULL|SLOT_NOT_OPEN|SLOT_PASSED|INVALID_STATE|CONFLICT/.test(String(err?.code || err?.data?.error || ''))) {
        if (!editingReservation) resetReserveForm();
        void fetchData();
      }
    } finally {
      setReserving(false);
    }
  };

  // The helper's own commitment, as on iOS and Android: mark it delivered, or
  // leave the slot so it opens for someone else. Before the slot's day, marking it delivered
  // asks first: the organizer is told at once that it arrived.
  const handleMarkDelivered = async (reservationId: string, slotDate?: string | null) => {
    if (helperAction) return;
    if (slotDate && String(slotDate) > todayKey) {
      const confirmed = await confirmStore.open({
        title: 'Mark delivered early?',
        description: `This slot is for ${formatSlotDay(String(slotDate))}. The organizer will be told it was delivered.`,
        confirmLabel: 'Mark delivered',
      });
      if (!confirmed) return;
    }
    setHelperAction(reservationId);
    try {
      await api.supportTrains.markDelivered(id, reservationId);
      await fetchData();
      toast.success('Marked delivered');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to mark this as delivered.');
    } finally {
      setHelperAction(null);
    }
  };

  // The person the train is for confirms that help arrived.
  const handleConfirmDelivery = async (reservationId: string) => {
    if (helperAction) return;
    setHelperAction(reservationId);
    try {
      await api.supportTrains.confirmDelivered(id, reservationId);
      await fetchData();
      toast.success('Thank you sent');
    } catch (err: any) {
      toast.error(err?.message || 'Couldn’t confirm this delivery.');
    } finally {
      setHelperAction(null);
    }
  };

  const handleLeaveSlot = async (reservationId: string) => {
    if (helperAction) return;
    const confirmed = await confirmStore.open({
      title: 'Leave this slot?',
      description: 'It opens up again for other helpers, and the organizer is told.',
      confirmLabel: 'Leave slot',
      variant: 'destructive',
    });
    if (!confirmed) return;
    setHelperAction(reservationId);
    try {
      await api.supportTrains.cancelReservation(id, reservationId, {});
      await fetchData();
      toast.success('Slot reopened');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to leave this slot.');
    } finally {
      setHelperAction(null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* ── Left Column: Campaign Info ── */}
        <div className="lg:col-span-3 space-y-6">
          {/* Back */}
          <button
            onClick={() => router.push('/app/support-trains')}
            className="text-sm text-app-text-secondary hover:text-app-text transition flex items-center gap-1"
          >
            &larr; All Trains
          </button>

          {data.taken_down && (
            <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/50 dark:bg-amber-950/30">
              <p className="text-sm font-semibold text-app-text">Pantopus took this down</p>
              <p className="mt-1 text-sm text-app-text-secondary">
                {isOrganizer ? 'It was reported, and a moderator took it down. Others can’t open it any more, and it can’t be changed. If you think that’s a mistake, contact support.'
                  : 'It has ended, and nothing more is needed from you.'}
              </p>
            </div>
          )}

          {/* Title + Story */}
          <div>
            <h1 className="text-2xl font-bold text-app-text">{data.title}</h1>
            {organizerUser ? <OrganizerProfileChip user={organizerUser} /> : null}
            {data.recipient_summary && (
              <p className="text-sm text-app-text-secondary mt-1 italic">
                {data.recipient_summary}
              </p>
            )}
            {data.story && (
              <p className="text-sm text-app-text-secondary mt-3 leading-relaxed">{data.story}</p>
            )}
          </div>

          {/* Restriction chips */}
          <div className="flex flex-wrap gap-2">
            {(data.dietary_restrictions || []).map((r: string, i: number) => (
              <span
                key={i}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300"
              >
                <AlertTriangle className="w-3 h-3" />
                {r.replace(/_/g, ' ')}
              </span>
            ))}
            {(data.dietary_preferences || []).map((p: string, i: number) => (
              <span
                key={`p-${i}`}
                className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
              >
                {p.replace(/_/g, ' ')}
              </span>
            ))}
            {data.household_size && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-200">
                <Users className="w-3 h-3" />
                Family of {data.household_size}
              </span>
            )}
            {data.contactless_preferred && (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-200">
                Contactless
              </span>
            )}
            {data.preferred_dropoff_window?.start_time && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-200">
                <Clock className="w-3 h-3" />
                {formatSlotWindow(data.preferred_dropoff_window.start_time, data.preferred_dropoff_window.end_time)}
              </span>
            )}
          </div>

          {/* Support modes */}
          <div className="space-y-1">
            <p className="text-xs font-semibold text-app-text-muted uppercase tracking-wider">
              Support types
            </p>
            <div className="flex flex-wrap gap-2">
              {data.support_modes?.home_cooked_meals && <ModeBadge icon={ChefHat} label="Meals" />}
              {data.support_modes?.takeout && <ModeBadge icon={Truck} label="Takeout" />}
              {data.support_modes?.groceries && <ModeBadge icon={ShoppingCart} label="Groceries" />}
              {data.support_modes?.gift_funds && <ModeBadge icon={Heart} label="Gift Funds" />}
            </div>
          </div>

          {/* CTA buttons */}
          <div className="space-y-2">
            <button
              onClick={handleTakeSlot}
              disabled={!seesSignups && Boolean(closedReason)}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 transition disabled:cursor-not-allowed disabled:bg-app-border-strong disabled:text-app-text-secondary disabled:hover:bg-app-border-strong"
            >
              {isOrganizer ? 'View signups' : isRecipient ? 'See who’s coming' : closedReason ?? 'Sign up for a slot'}
            </button>
            {!data.taken_down && (
              <button
                onClick={handleShare}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 border border-app-border rounded-lg text-sm text-app-text-secondary hover:bg-app-surface-sunken transition"
              >
                <Share2 className="w-4 h-4" />
                Share
              </button>
            )}
            {/* The train's chat, for the people in it (organizers, the recipient, helpers with a signup). */}
            {data.chat_thread_id && (
              <button
                onClick={() => router.push(`/app/chat/${data.chat_thread_id}?returnTo=${encodeURIComponent(`/app/support-trains/${id}`)}`)}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 border border-app-border rounded-lg text-sm text-app-text-secondary hover:bg-app-surface-sunken transition"
              >
                <MessageSquare className="w-4 h-4" />
                Group chat
              </button>
            )}
            {!isOrganizer && !data.taken_down && (
              <button
                onClick={() => setReporting(true)}
                className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm text-app-text-secondary hover:bg-app-hover transition"
              >
                <Flag className="w-4 h-4" />
                Report
              </button>
            )}
          </div>
          <ReportModal open={reporting} onClose={() => setReporting(false)} entityType="train" onSubmit={async (reason, details) => {
            try {
              const { already_reported: already, message } = await api.supportTrains.reportTrain(id, { reason, ...(details ? { details } : {}) });
              toast.success(already ? message : 'Report submitted. Thank you.');
            } catch (err: any) {
              toast.error(err?.message || 'Failed to submit report.');
              throw err;
            }
          }} />
        </div>

        {/* ── Center Column: Tabs ── */}
        <div ref={needsSectionRef} className="lg:col-span-6 scroll-mt-6">
          {/* The viewer's own signups */}
          {!seesSignups && myReservations.length > 0 && (
            <section
              aria-labelledby="my-signups-title"
              className="mb-6 rounded-xl border border-primary-200 dark:border-primary-800/50 bg-primary-50/60 dark:bg-primary-900/20 p-4 space-y-3"
            >
              <h2 id="my-signups-title" className="text-sm font-semibold text-app-text">
                {myReservations.length > 1 ? 'Your signups' : 'Your signup'}
              </h2>
              {myReservations.map((reservation) => (
                <MySignupRow
                  key={reservation.id}
                  reservation={reservation}
                  slot={slotsById.get(reservation.slot_id)}
                  busy={helperAction !== null}
                  timezone={trainZone}
                  canEdit={signupChangeable(data.status, slotsById.get(reservation.slot_id), todayKey)}
                  onDelivered={(slotDate) => handleMarkDelivered(reservation.id, slotDate)}
                  onEdit={() => openEditSignup(reservation)}
                  onLeave={() => handleLeaveSlot(reservation.id)}
                />
              ))}
            </section>
          )}

          {/* Tab bar */}
          <div className="flex border-b border-app-border mb-6">
            {(['needs', 'details', 'updates'] as TabKey[]).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`px-5 py-3 text-sm font-medium border-b-2 -mb-px transition ${
                  activeTab === tab
                    ? 'border-primary-600 text-primary-600'
                    : 'border-transparent text-app-text-secondary hover:text-app-text'
                }`}
              >
                {tab === 'needs'
                  ? `${isOrganizer ? 'Signups' : isRecipient ? 'Who’s coming' : 'Needs'} (${needsCount})`
                  : tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>

          {/* Needs tab */}
          {activeTab === 'needs' && (
            <div className="space-y-3">
              {seesSignups && reservationError ? (
                <div className="text-center py-16">
                  <AlertTriangle className="w-10 h-10 text-app-text-muted mx-auto mb-3" />
                  <p className="text-app-text-secondary">{reservationError}</p>
                  <button
                    onClick={fetchData}
                    className="mt-4 px-4 py-2 bg-primary-600 text-white rounded-lg text-sm hover:bg-primary-700 transition"
                  >
                    Retry
                  </button>
                </div>
              ) : seesSignups ? (
                ownerSignupRows.length === 0 ? (
                  <div className="text-center py-16">
                    <Users className="w-10 h-10 text-app-text-muted mx-auto mb-3" />
                    <p className="text-app-text-secondary">No one has signed up yet</p>
                  </div>
                ) : (
                  ownerSignupRows.map((row) => (
                    <OwnerSignupCard
                      key={row.key}
                      row={row}
                      timezone={trainZone}
                      busy={helperAction !== null}
                      onConfirm={handleConfirmDelivery}
                    />
                  ))
                )
              ) : openSlots.length === 0 ? (
                <div className="text-center py-16">
                  <Calendar className="w-10 h-10 text-app-text-muted mx-auto mb-3" />
                  <p className="text-app-text-secondary">No open slots right now</p>
                </div>
              ) : (
                openSlots.map((slot: any) => (
                  <SlotCard
                    key={slot.id}
                    slot={slot}
                    disabled={Boolean(closedReason)}
                    onSelect={() => openReserveFlowForSlot(slot)}
                  />
                ))
              )}
            </div>
          )}

          {/* Details tab */}
          {activeTab === 'details' && (
            <div className="space-y-6">
              <DetailSection label="Dietary restrictions">
                {(data.dietary_restrictions || []).length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {data.dietary_restrictions.map((r: string, i: number) => (
                      <span
                        key={i}
                        className="px-2.5 py-1 rounded-full text-xs font-medium bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 capitalize"
                      >
                        {r.replace(/_/g, ' ')}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-app-text-muted">None specified</p>
                )}
              </DetailSection>

              <DetailSection label="Household size">
                <p className="text-sm text-app-text">{data.household_size || 'Not specified'}</p>
              </DetailSection>

              <DetailSection label="Drop-off window">
                <p className="text-sm text-app-text">
                  {data.preferred_dropoff_window?.start_time
                    ? formatSlotWindow(data.preferred_dropoff_window.start_time, data.preferred_dropoff_window.end_time)
                    : 'Not specified'}
                </p>
              </DetailSection>

              <DetailSection label="Contactless">
                <p className="text-sm text-app-text">{data.contactless_preferred ? 'Yes' : 'No'}</p>
              </DetailSection>

              {/* Address (privacy-gated) */}
              {viewerLevel !== 'viewer' && data.address && (
                <DetailSection label="Address">
                  <p className="text-sm text-app-text flex items-center gap-1">
                    <MapPin className="w-4 h-4 text-app-text-muted" />
                    {data.address.address}
                    {data.address.unit_number ? ` ${data.address.unit_number}` : ''},{' '}
                    {data.address.city}, {data.address.state} {data.address.zip_code}
                  </p>
                </DetailSection>
              )}
              {viewerLevel === 'viewer' && data.coarse_location && (
                <DetailSection label="Location">
                  <p className="text-sm text-app-text">
                    {data.coarse_location.city}, {data.coarse_location.state}{' '}
                    {data.coarse_location.zip_code}
                  </p>
                  <p className="text-xs text-app-text-muted italic mt-1">
                    Exact address appears after the organizer shares it with you.
                  </p>
                </DetailSection>
              )}

              {viewerLevel === 'signed_up_helper' && !data.address && (
                <DetailSection label="Address">
                  <p className="text-sm text-app-text-secondary">
                    {data.coarse_location?.city ? `${data.coarse_location.city}. ` : ''}The organizer shares the exact address with you before your date.
                  </p>
                </DetailSection>
              )}

              {viewerLevel !== 'viewer' && data.delivery_instructions && (
                <DetailSection label="Delivery instructions">
                  <p className="text-sm text-app-text">{data.delivery_instructions}</p>
                </DetailSection>
              )}

              {viewerLevel !== 'viewer' && data.special_instructions && (
                <DetailSection label="Other instructions">
                  <p className="text-sm text-app-text whitespace-pre-line">{data.special_instructions}</p>
                </DetailSection>
              )}

              {(data.dietary_preferences || []).length > 0 && (
                <DetailSection label="Diet">
                  <p className="text-sm text-app-text capitalize">
                    {data.dietary_preferences.map((p: string) => p.replace(/_/g, ' ')).join(', ')}
                  </p>
                </DetailSection>
              )}
            </div>
          )}

          {/* Updates tab */}
          {activeTab === 'updates' && (
            <div className="space-y-4">
              {updates.length === 0 ? (
                <div className="text-center py-16">
                  <MessageSquare className="w-10 h-10 text-app-text-muted mx-auto mb-3" />
                  <p className="text-app-text-secondary">No updates yet</p>
                </div>
              ) : (
                updates.map((u: any) => (
                  <div
                    key={u.id}
                    className="bg-app-surface border border-app-border rounded-xl p-4"
                  >
                    <div className="flex justify-between items-center mb-2">
                      <span className="text-sm font-semibold text-app-text">
                        {u.author?.name || updateAuthorName(data, u.author_user_id)}
                      </span>
                      <span className="text-xs text-app-text-muted">
                        {formatTimeAgo(u.created_at)}
                      </span>
                    </div>
                    <p className="text-sm text-app-text leading-relaxed">{u.body}</p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* ── Right Column: Organizer Panel ── */}
        {isOrganizer && (
          <div className="lg:col-span-3 space-y-4">
            <div className="bg-app-surface border border-app-border rounded-xl p-5">
              <h2 className="text-sm font-semibold text-app-text mb-4">Quick Stats</h2>
              <div className="grid grid-cols-2 gap-3">
                <StatBox label="Dates" value={totalDateCount} />
                <StatBox label="Open" value={openDateCount} />
                <StatBox label="Signed" value={signedDateCount} />
                <StatBox
                  label="Helpers"
                  value={uniqueHelperCount}
                />
              </div>
              <div className="mt-3">
                <span
                  className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium ${statusBadgeClasses(data.status)}`}
                >
                  {trainStatusLabel(data.status)}
                </span>
              </div>
            </div>

            <button
              onClick={() => router.push(`/app/support-trains/${id}/manage`)}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-app-surface border border-app-border rounded-xl text-sm font-medium text-app-text hover:bg-app-surface-sunken transition"
            >
              <Settings className="w-4 h-4" />
              Manage Train
            </button>

            <button
              onClick={() => router.push(`/app/support-trains/${id}/calendar`)}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-app-surface border border-app-border rounded-xl text-sm font-medium text-app-text hover:bg-app-surface-sunken transition"
            >
              <Calendar className="w-4 h-4" />
              Calendar View
            </button>

            {/* Organizers */}
            <div className="bg-app-surface border border-app-border rounded-xl p-5">
              <h2 className="text-sm font-semibold text-app-text mb-3">Organizers</h2>
              {(data.organizers || []).map((o: any) => (
                <OrganizerListItem
                  key={o.id || o.user?.id || o.user?.username || o.role}
                  organizer={o}
                />
              ))}
            </div>
          </div>
        )}
      </div>
      {reserveSlot ? (
        <ReserveSlotModal
          slot={reserveSlot}
          modes={getSlotContributionModes(data.support_modes, reserveSlot)}
          editing={Boolean(editingReservation)}
          selectedMode={reserveMode}
          onSelectMode={setReserveMode}
          dishTitle={dishTitle}
          onDishTitleChange={setDishTitle}
          restaurantName={restaurantName}
          onRestaurantNameChange={setRestaurantName}
          estimatedArrivalTime={estimatedArrivalTime}
          onEstimatedArrivalTimeChange={setEstimatedArrivalTime}
          noteToRecipient={noteToRecipient}
          onNoteToRecipientChange={setNoteToRecipient}
          error={reserveError}
          submitting={reserving}
          onClose={resetReserveForm}
          onSubmit={handleReserve}
        />
      ) : null}
    </div>
  );
}

// ─── Sub-components ─────────────────────────────────────────────────────

const MY_SIGNUP_STATUS: Record<string, string> = {
  reserved: "You're signed up",
  delivered: 'Marked delivered',
  confirmed: 'Delivery confirmed',
};

function MySignupRow({ reservation, slot, busy, timezone, canEdit, onDelivered, onEdit, onLeave }: {
  reservation: any;
  slot: any;
  busy: boolean;
  timezone: string | null;
  canEdit: boolean;
  onDelivered: (slotDate?: string | null) => void;
  onEdit: () => void;
  onLeave: () => void;
}) {
  const dateStr = slot?.slot_date
    ? new Date(slot.slot_date + 'T00:00:00Z').toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      })
    : '';
  const contribution = contributionSummary(reservation);
  // The helper's estimated arrival in the train's time zone, as the organizer's table shows it.
  const arrival = formatTrainTime(reservation.estimated_arrival_at, timezone);
  const isReserved = reservation.status === 'reserved';

  return (
    <div className="rounded-lg border border-app-border bg-app-surface p-3">
      <p className="text-sm font-semibold text-app-text">
        {slot?.slot_label || 'Your slot'}{dateStr ? ` — ${dateStr}` : ''}
      </p>
      {slot?.start_time && (
        <p className="text-xs text-app-text-secondary mt-0.5">{formatSlotWindow(slot.start_time, slot.end_time)}</p>
      )}
      {(contribution || arrival) && (
        <p className="text-xs text-app-text-secondary mt-0.5">
          {[contribution, arrival && `arrives ${arrival}`].filter(Boolean).join(' · ')}
        </p>
      )}
      <p className="text-xs font-medium text-primary-700 dark:text-primary-300 mt-1">
        {MY_SIGNUP_STATUS[reservation.status] || "You're signed up"}
      </p>
      {isReserved && (
        <div className="flex flex-wrap gap-2 mt-3">
          <button
            type="button"
            onClick={() => onDelivered(slot?.slot_date)}
            disabled={busy}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-app-border bg-app-surface text-app-text hover:bg-app-surface-sunken disabled:opacity-50 transition"
          >
            Mark delivered
          </button>
          {canEdit && reservation.updated_at && (
            <button
              type="button"
              onClick={onEdit}
              disabled={busy}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-app-border bg-app-surface text-app-text hover:bg-app-surface-sunken disabled:opacity-50 transition"
            >
              Edit
            </button>
          )}
          <button
            type="button"
            onClick={onLeave}
            disabled={busy}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-200 dark:border-red-800/50 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/30 disabled:opacity-50 transition"
          >
            Leave slot
          </button>
        </div>
      )}
    </div>
  );
}

function SlotCard({ slot, onSelect, disabled = false }: { slot: any; onSelect: () => void; disabled?: boolean }) {
  const date = new Date(slot.slot_date + 'T00:00:00Z');
  const dateStr = date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const ModeIcon =
    slot.support_mode === 'meal'
      ? ChefHat
      : slot.support_mode === 'groceries'
        ? ShoppingCart
        : Truck;

  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      className="w-full flex items-center gap-4 p-4 rounded-xl border border-app-border bg-app-surface text-left hover:border-primary-300 dark:hover:border-primary-700 transition disabled:cursor-not-allowed disabled:hover:border-app-border"
    >
      <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-primary-50 dark:bg-primary-900/30">
        <ModeIcon className="w-5 h-5 text-primary-600" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-app-text">
          {slot.slot_label} — {dateStr}
        </p>
        {slot.start_time && (
          <p className="text-xs text-app-text-secondary mt-0.5">
            {formatSlotWindow(slot.start_time, slot.end_time)}
          </p>
        )}
      </div>
      <span
        className={`px-3 py-1.5 text-xs font-medium rounded-lg ${
          disabled ? 'bg-app-border-strong text-app-text-secondary' : 'bg-primary-600 text-white'
        }`}
      >
        Sign up
      </span>
    </button>
  );
}

function ReserveSlotModal({
  slot,
  editing = false,
  modes,
  selectedMode,
  onSelectMode,
  dishTitle,
  onDishTitleChange,
  restaurantName,
  onRestaurantNameChange,
  estimatedArrivalTime,
  onEstimatedArrivalTimeChange,
  noteToRecipient,
  onNoteToRecipientChange,
  error,
  submitting,
  onClose,
  onSubmit,
}: {
  slot: any;
  editing?: boolean;
  modes: typeof MODE_OPTIONS;
  selectedMode: string;
  onSelectMode: (mode: string) => void;
  dishTitle: string;
  onDishTitleChange: (value: string) => void;
  restaurantName: string;
  onRestaurantNameChange: (value: string) => void;
  estimatedArrivalTime: string;
  onEstimatedArrivalTimeChange: (value: string) => void;
  noteToRecipient: string;
  onNoteToRecipientChange: (value: string) => void;
  error: string | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: () => void;
}) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const date = new Date(slot.slot_date + 'T00:00:00Z');
  const dateStr = date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const canSubmit = !!selectedMode && !submitting;

  // On document.body, above the header and sidebar (as SlidePanel and the shared dialogs do): AppShell's <main>
  // is its own stacking context (relative z-0), so from inside it this backdrop left them uncovered and clickable.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reserve-slot-title"
    >
      <div className="max-h-[calc(100vh-1rem)] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-app-border bg-app-surface p-5 shadow-xl sm:max-h-[calc(100vh-2rem)] sm:rounded-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="reserve-slot-title" className="text-lg font-semibold text-app-text">
              {editing ? 'Change your signup' : 'Sign up for this slot'}
            </h2>
            <p className="mt-1 text-sm text-app-text-secondary">
              {slot.slot_label} on {dateStr}
              {slot.start_time ? `, ${formatSlotWindow(slot.start_time, slot.end_time)}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-sm text-app-text-muted hover:bg-app-surface-sunken"
          >
            Close
          </button>
        </div>

        <div className="mt-5 space-y-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-app-text-muted">
              How will you help?
            </p>
            <div className="mt-2 grid gap-2">
              {modes.length > 0 ? (
                modes.map((mode) => (
                  <button
                    key={mode.key}
                    type="button"
                    onClick={() => !editing && onSelectMode(mode.key)}
                    disabled={editing && selectedMode !== mode.key}
                    className={`rounded-xl border px-3 py-3 text-left text-sm transition ${
                      selectedMode === mode.key
                        ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-200'
                        : 'border-app-border text-app-text hover:bg-app-surface-sunken'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))
              ) : (
                <p className="rounded-xl border border-app-border bg-app-surface-sunken px-3 py-3 text-sm text-app-text-secondary">
                  No signup type is available for this slot.
                </p>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium text-app-text">
              Dish
              <input
                value={dishTitle}
                onChange={(event) => onDishTitleChange(event.target.value)}
                placeholder="Chicken soup"
                className="mt-1 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm outline-none focus:border-primary-500"
              />
            </label>
            <label className="text-sm font-medium text-app-text">
              Restaurant
              <input
                value={restaurantName}
                onChange={(event) => onRestaurantNameChange(event.target.value)}
                placeholder="Optional"
                className="mt-1 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm outline-none focus:border-primary-500"
              />
            </label>
          </div>

          <label className="block text-sm font-medium text-app-text">
            Estimated arrival (the train&apos;s local time)
            <input
              type="time"
              value={estimatedArrivalTime}
              onChange={(event) => onEstimatedArrivalTimeChange(event.target.value)}
              className="mt-1 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm outline-none focus:border-primary-500"
            />
          </label>

          <label className="block text-sm font-medium text-app-text">
            Note to recipient
            <textarea
              value={noteToRecipient}
              onChange={(event) => onNoteToRecipientChange(event.target.value)}
              rows={3}
              placeholder="Anything they should know?"
              className="mt-1 w-full resize-none rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm outline-none focus:border-primary-500"
            />
          </label>

          {error ? <p className="text-sm text-red-600 dark:text-red-300">{error}</p> : null}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-app-border px-4 py-2 text-sm font-medium text-app-text-secondary hover:bg-app-surface-sunken"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onSubmit}
              disabled={!canSubmit}
              className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (editing ? 'Saving…' : 'Signing up...') : editing ? 'Save' : 'Confirm signup'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function OwnerSignupCard({ row, timezone, busy, onConfirm }: {
  row: OwnerSignupRow;
  timezone: string | null;
  busy: boolean;
  onConfirm: (reservationId: string) => void;
}) {
  const date = new Date(row.slotDate + 'T00:00:00Z');
  const dateStr = date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const slotSummaries = uniqueSlotSummaries(row.entries.map((entry) => entry.slot));

  return (
    <div className="flex items-start gap-4 p-4 rounded-xl border border-app-border bg-app-surface">
      <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-emerald-50 dark:bg-emerald-950/30 flex-shrink-0">
        <Calendar className="w-5 h-5 text-emerald-600 dark:text-emerald-300" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-sm font-semibold text-app-text">{dateStr}</p>
            {slotSummaries.length > 0 && (
              <p className="text-xs text-app-text-secondary mt-0.5">
                {slotSummaries.join(', ')}
              </p>
            )}
          </div>
          <span className="w-fit rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200">
            {formatSignupCount(row.entries.length)}
          </span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {row.entries.map(({ reservation, slot }) => (
            <span
              key={reservation.id}
              className="rounded-full bg-app-surface-sunken px-3 py-1.5 text-xs font-medium text-app-text"
            >
              {helperDisplayName(reservation)}
              <span className="font-normal text-app-text-muted">
                {' '}
                · {formatSlotSummary(slot)}
                {contributionSummary(reservation) ? ` · ${contributionSummary(reservation)}` : ''}
                {formatTrainTime(reservation.estimated_arrival_at, timezone) ? ` · arrives ${formatTrainTime(reservation.estimated_arrival_at, timezone)}` : ''}
              </span>
              {reservation.status === 'delivered' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onConfirm(reservation.id)}
                  className="ml-2 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  It arrived
                </button>
              )}
              {reservation.status === 'confirmed' && (
                <span className="ml-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">Received</span>
              )}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function DetailSection({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs font-semibold text-app-text-muted uppercase tracking-wider mb-2">
        {label}
      </p>
      {children}
    </div>
  );
}

function ModeBadge({ icon: Icon, label }: { icon: any; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-app-surface-sunken text-app-text-secondary">
      <Icon className="w-3.5 h-3.5" />
      {label}
    </span>
  );
}

function buildOwnerSignupRows(slots: any[], reservations: any[]): OwnerSignupRow[] {
  const slotById = new Map<string, any>();
  for (const slot of slots || []) {
    if (slot?.id) slotById.set(slot.id, slot);
  }

  const groups = new Map<string, OwnerSignupRow>();

  for (const reservation of reservations || []) {
    if (!isActiveReservation(reservation)) continue;
    const slot = slotById.get(reservation?.slot_id);
    if (!slot) continue;

    const key = slotDateKey(slot);
    if (!key) continue;

    const existing = groups.get(key);
    if (existing) {
      existing.entries.push({ reservation, slot });
    } else {
      groups.set(key, { key, slotDate: key, entries: [{ reservation, slot }] });
    }
  }

  const rows = Array.from(groups.values()).sort((a, b) => a.slotDate.localeCompare(b.slotDate));
  for (const row of rows) {
    row.entries.sort((left, right) => compareSlots(left.slot, right.slot));
  }
  return rows;
}

function isActiveReservation(reservation: any): boolean {
  return ACTIVE_RESERVATION_STATUSES.has(String(reservation?.status || ''));
}

function slotDateKey(slot: any): string {
  return String(slot?.slot_date || '');
}

function countUniqueSlotDates(slots: any[]): number {
  return new Set((slots || []).map(slotDateKey).filter(Boolean)).size;
}

function compareSlots(left: any, right: any): number {
  const dateCompare = String(left?.slot_date || '').localeCompare(String(right?.slot_date || ''));
  if (dateCompare !== 0) return dateCompare;
  const timeCompare = String(left?.start_time || '').localeCompare(String(right?.start_time || ''));
  if (timeCompare !== 0) return timeCompare;
  return String(left?.slot_label || '').localeCompare(String(right?.slot_label || ''));
}

function uniqueSlotSummaries(slots: any[]): string[] {
  return Array.from(new Set((slots || []).map(formatSlotSummary).filter(Boolean)));
}

function formatSlotSummary(slot: any): string {
  const label = slot?.slot_label || formatContributionMode(slot?.support_mode || 'Support');
  if (!slot?.start_time) return label;
  return `${label} ${formatSlotWindow(slot.start_time, slot.end_time)}`;
}

function formatSignupCount(count: number): string {
  return `${count} ${count === 1 ? 'signup' : 'signups'}`;
}

// The ways of helping this date takes, as the server checks them (what the train asks for, fitting the date's kind).
function getSlotContributionModes(supportModes: any, slot: any): typeof MODE_OPTIONS {
  const keys = slotContributionKeys(supportModes, slot?.support_mode);
  return MODE_OPTIONS.filter((mode) => keys.includes(mode.key as any));
}

function getReservationErrorMessage(err: any): string {
  const code = String(err?.data?.error || err?.message || '');
  if (code.includes('SLOT_FULL') || code.includes('SLOT_NOT_OPEN')) {
    return 'This slot was just filled. Please choose another open slot.';
  }
  if (code.includes('ALREADY_RESERVED')) {
    return 'You already have a reservation on this slot.';
  }
  if (code.includes('MODE_NOT_ENABLED') || code.includes('SLOT_PASSED') || code.includes('INVALID_STATE')) {
    return err?.data?.message || err?.message || 'That way of helping isn’t available for this date.';
  }
  return err?.message || 'Failed to reserve this slot. Please try again.';
}

function helperDisplayName(reservation: any): string {
  return (
    reservation?.user?.name ||
    reservation?.user?.username ||
    reservation?.guest_name ||
    reservation?.guest_email ||
    'Helper'
  );
}

function helperIdentity(reservation: any): string {
  return (
    reservation?.user?.id ||
    reservation?.user_id ||
    reservation?.guest_email ||
    reservation?.guest_name ||
    reservation?.id ||
    'helper'
  );
}

// "Fri, Oct 9" for a slot_date (a calendar day, so read in UTC).
function formatSlotDay(slotDate: string): string {
  return new Date(`${slotDate}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function formatContributionMode(mode: string): string {
  return mode.replace(/_/g, ' ');
}

function StatBox({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="bg-app-surface-sunken rounded-lg p-3 text-center">
      <p className="text-xl font-bold text-app-text">{value}</p>
      <p className="text-xs text-app-text-muted mt-0.5">{label}</p>
    </div>
  );
}

/** The server refuses a helper's change once the train has ended or the date is behind the train's today. */
function signupChangeable(status: string | null | undefined, slot: unknown, todayKey: string): boolean {
  if (status === 'completed' || status === 'archived') return false;
  const date = (slot as { slot_date?: string | null } | undefined)?.slot_date;
  return !(date && String(date) < todayKey);
}

/** Reservations only open on a published or active train; the server refuses the rest. */
function signupsClosedReason(status?: string | null): string | null {
  switch (status) {
    case 'paused':
      return 'Signups paused';
    case 'completed':
    case 'archived':
      return 'This train has ended';
    case 'draft':
      return 'Not published yet';
    default:
      return null;
  }
}

function statusBadgeClasses(status: string): string {
  switch (status) {
    case 'draft':
      return 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
    case 'published':
      return 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-200';
    case 'active':
      return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200';
    case 'paused':
      return 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-200';
    case 'completed':
      return 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400';
    default:
      return 'bg-slate-100 text-slate-600';
  }
}

function formatTimeAgo(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  if (diffMs < 60000) return 'just now';
  if (diffMs < 3600000) return `${Math.floor(diffMs / 60000)}m ago`;
  if (diffMs < 86400000) return `${Math.floor(diffMs / 3600000)}h ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
