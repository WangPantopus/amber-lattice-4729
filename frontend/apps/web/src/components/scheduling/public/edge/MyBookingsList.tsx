"use client";

// D11 — My bookings (customer/booker-side). A signed-in user's outgoing
// bookings across every host (distinct from the host inbox + from my-packages).
// Segmented Upcoming/Waiting/Past, grouped under relative overlines, each row tinted by
// the host's pillar. Design spec:
//   - Row avatar: 42px gradient-disc with white initials + 13px pillar dot (right:-1,bottom:-1).
//   - Primary line: a business's service name; the date for anyone else's (their rows carry no name).
//   - Past rows: Book again footer (rotate-ccw + 'Book again', info blue), linking the
//     booking page while it is live (`page_slug`).
//   - Bills to pay first, above the tabs; then Needs attention: waiting for a yes.
//   - Pending pill: INFO blue (handled by shared BookingStatusPill primitive).

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calendar, AlertCircle, Bell, ChevronRight, RotateCcw } from "lucide-react";
import clsx from "clsx";
import type { Booking, BookingMoney } from "@pantopus/types";
import { authSessionMarker, hasActiveSession, onTokenChange, scheduling } from "@pantopus/api";
import BottomSheet from "@/components/ui/BottomSheet";
import { buildBookingManagePath, buildBookingPagePath } from "@pantopus/utils";
import { toast } from "@/components/ui/toast-store";
import {
  BookingStatusPill,
  decodeError,
  pillarTokens,
  pillarForOwner,
  useSchedulingOwner,
} from "@/components/scheduling";
import { confirmedPath } from "@/components/scheduling/public/confirm/bookingPayment";
import { safeHttpUrl } from "@/lib/safeHttpUrl";
import { useBookingNews } from "@/components/scheduling/useBookingNews";
import { useMe } from "@/lib/me";
import BookingAfterVisit from "@/components/scheduling/BookingAfterVisit";
import NewTime from "@/components/scheduling/NewTime";
import EmptyState from "@/components/ui/EmptyState";
import ErrorState from "@/components/ui/ErrorState";
import {
  formatDay,
  formatTime,
  tzAbbrev,
  timeGroup,
  isPastBooking,
  viewerTimezone,
  type BookingTimeGroup,
} from "./edgeUtils";

type Tab = "upcoming" | "waiting" | "past";

const UPCOMING_ORDER: BookingTimeGroup[] = [
  "Today",
  "This week",
  "Next week",
  "Later",
];
const PAST_ORDER: BookingTimeGroup[] = ["This month", "Earlier"];

// Pillar gradient map — matches design AV object (135° gradient).
const PILLAR_GRADIENT: Record<string, string> = {
  personal: "linear-gradient(135deg, #38bdf8, #0369a1)",
  home: "linear-gradient(135deg, #4ade80, #15803d)",
  business: "linear-gradient(135deg, #a78bfa, #6d28d9)",
};

/** Derive 2-char initials from a display name or owner label. */
function getInitials(name?: string | null): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

// ─── Avatar: 42px gradient disc + pillar dot ─────────────────────────────────

function HostAvatar({
  pillar,
  initials,
  dim,
}: {
  pillar: string;
  initials: string;
  dim?: boolean;
}) {
  const tk = pillarTokens(pillar as "personal" | "home" | "business");
  return (
    <div
      className="relative shrink-0"
      style={{ opacity: dim ? 0.7 : 1 }}
    >
      <div
        className="flex h-[42px] w-[42px] items-center justify-center rounded-full text-[13px] font-bold text-white"
        style={{ background: PILLAR_GRADIENT[pillar] ?? PILLAR_GRADIENT.personal }}
      >
        {initials}
      </div>
      {/* pillar identity dot: right:-1, bottom:-1, 13px, 2.5px white border */}
      <span
        className={clsx("absolute h-[13px] w-[13px] rounded-full border-2 border-app-surface", tk.bg)}
        style={{ right: -1, bottom: -1 }}
      />
    </div>
  );
}

// ─── Attention-group overline ─────────────────────────────────────────────────

function AttentionOverline({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center gap-1.5 px-1 text-[10px] font-bold uppercase tracking-[0.08em] text-app-warning">
      <AlertCircle className="h-3 w-3" aria-hidden />
      {children}
    </div>
  );
}

// ─── Book-again footer (Past tab) ─────────────────────────────────────────────

type ProviderChoice = Awaited<ReturnType<typeof scheduling.sameProviderFor>>["option"];

function SameProvider({ booking }: { booking: Booking }) {
  const router = useRouter();
  const pending = useRef<symbol | null>(null);
  const [choice, setChoice] = useState<ProviderChoice>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const read = Symbol();
    pending.current = read;
    scheduling.sameProviderFor(booking.id).then(({ option }) => {
      if (read === pending.current) setChoice(option);
    }).catch(() => {}); // Book again stays available even when the shortcut can't be checked.
    return () => { pending.current = null; };
  }, [booking.id]);

  if (!choice?.host_id || !choice.host_name || !choice.service_slug || choice.page_slug !== booking.page_slug ||
      choice.booking_id !== booking.id || choice.updated_at !== booking.updated_at || choice.event_type_id !== booking.event_type_id) return null;

  const check = async () => {
    if (checking) return;
    const read = Symbol();
    pending.current = read;
    setChecking(true);
    try {
      const { option } = await scheduling.sameProviderFor(booking.id);
      if (read !== pending.current) return;
      if (!option || option.booking_id !== choice.booking_id || option.updated_at !== choice.updated_at ||
          option.page_slug !== choice.page_slug || option.service_slug !== choice.service_slug || option.event_type_id !== choice.event_type_id ||
          option.host_id !== choice.host_id || option.host_name !== choice.host_name) {
        setChoice(null);
        toast.error("That choice changed. Check My bookings again.");
        return;
      }
      const path = `${buildBookingPagePath(option.page_slug)}/${encodeURIComponent(option.service_slug)}`;
      router.push(`${path}?host=${encodeURIComponent(option.host_id)}`);
    } catch {
      if (read === pending.current) toast.error("We couldn’t check this service. Please try again.");
    } finally {
      if (read === pending.current) setChecking(false);
    }
  };

  return (
    <button type="button" className="text-[11.5px] font-bold text-app-info hover:underline disabled:opacity-60"
      disabled={checking} onClick={check}>
      {checking ? "Checking…" : `Check times with ${choice.host_name}`}
    </button>
  );
}

function BookAgainFooter({ slug, booking }: { slug: string; booking: Booking }) {
  const canCheck = booking.status === "cancelled" && booking.owner_type === "business" && booking.created_via === "public_link" &&
    booking.policy_snapshot?.selected_host_only === true && booking.policy_snapshot?.price_cents === 0 &&
    !booking.payment_id && !booking.package_credit_id;
  const account = useMe({ enabled: canCheck }).data?.id;
  return (
    <div className="flex flex-wrap justify-end gap-4 border-t border-app-border pt-2.5">
      {canCheck && account && account === booking.invitee_user_id && (
        <SameProvider key={`${account}:${booking.id}:${booking.updated_at}`} booking={booking} />
      )}
      <Link
        href={buildBookingPagePath(slug)}
        className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-app-info hover:underline"
      >
        <RotateCcw className="h-3 w-3" aria-hidden />
        Book again
      </Link>
    </div>
  );
}

// ─── Pay footer (balance-due attention rows) ───────────────────────────────────

// The bill for what is left was sent: Pay opens it. A bill sent as a payment link has no invoice to open: Pay opens the
// link's own page.
const billOf = (booking: Booking) =>
  booking.money?.balance_state === "billed" ? booking.money.balance_invoice_id || safeHttpUrl(booking.money.pay_url) : null;

const PAY = "inline-flex h-8 items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-700";

function PayFooter({ money }: { money: BookingMoney }) {
  const payUrl = money.balance_invoice_id ? null : safeHttpUrl(money.pay_url);
  return (
    <div className="flex items-center justify-end border-t border-app-border pt-2.5">
      {payUrl ? (
        <a href={payUrl} className={PAY}>
          Pay {money.balance_text}
        </a>
      ) : (
        <Link href={`/app/invoice/${encodeURIComponent(money.balance_invoice_id ?? "")}`} className={PAY}>
          Pay {money.balance_text}
        </Link>
      )}
    </div>
  );
}

// One of their own that isn't paid for yet, and still can be.
const payNowOf = (booking: Booking) => booking.money?.pay_now_text || null;

// ─── Row ─────────────────────────────────────────────────────────────────────

function Row({ booking, tz }: { booking: Booking; tz: string }) {
  const pillar = pillarForOwner(booking.owner_type);
  const past = isPastBooking(booking);
  const initials = getInitials(
    booking.with_name ?? (booking as { invitee_name?: string }).invitee_name ?? null,
  );
  const bill = billOf(booking);
  const payNow = payNowOf(booking);
  const hasBalance = Boolean(bill || payNow);
  const bookAgainSlug = past && !hasBalance ? booking.page_slug : null;

  const hasFooter = Boolean(bookAgainSlug) || hasBalance;

  // The list carries no link to a booking's page: the server gives it to the person who booked when they open one.
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const open = async (path = buildBookingManagePath) => {
    if (opening) return;
    setOpening(true);
    try {
      const { manageToken } = await scheduling.openMyBooking(booking.id);
      router.push(path(manageToken));
    } catch (err) {
      toast.error(decodeError(err).message);
      setOpening(false);
    }
  };

  return (
    <div
      className={clsx(
        "flex flex-col rounded-2xl border border-app-border bg-app-surface p-3 shadow-sm",
        "gap-2.5",
      )}
    >
      <div
        role="button"
        tabIndex={0}
        aria-busy={opening}
        onClick={() => void open()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            void open();
          }
        }}
        className={clsx("flex cursor-pointer flex-wrap items-center gap-3", opening ? "opacity-60" : past && !hasBalance && "opacity-[0.66]")}
      >
        <HostAvatar pillar={pillar} initials={initials} dim={past && !hasBalance} />
        <div className="min-w-[min(9rem,100%)] flex-1">
          {/* A business's says what and with whom; the others' rows don't carry that, so they start with the day. */}
          <p className="truncate text-[13.5px] font-bold text-app-text">
            {booking.service_name || formatDay(booking.start_at, tz)}
          </p>
          {booking.with_name && (
            <p className="mt-0.5 truncate text-xs text-app-text-secondary">with {booking.with_name}</p>
          )}
          <p className="mt-0.5 text-[11px] text-app-text-muted tabular-nums">
            {booking.service_name ? `${formatDay(booking.start_at, tz)} · ` : ""}
            {formatTime(booking.start_at, tz)}
            {booking.end_at ? ` – ${formatTime(booking.end_at, tz)}` : ""} ·{" "}
            {tzAbbrev(tz)}
          </p>
          {booking.where_text && (
            <p className="mt-0.5 break-words text-xs text-app-text-secondary">{booking.where_text}</p>
          )}
          {booking.money && (
            <p className="mt-0.5 text-xs text-app-text-secondary">{booking.money.text}</p>
          )}
        </div>
        <div className="ml-auto flex shrink-0 flex-col items-end gap-1.5">
          <BookingStatusPill status={booking.status} />
          {!hasFooter && (
            <span className="text-app-text-muted" aria-hidden>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path d="M6 12l4-4-4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </span>
          )}
        </div>
      </div>

      {/* Pay footer for balance-due bookings (Needs attention group) */}
      {bill && booking.money && (
        <PayFooter money={booking.money} />
      )}
      {payNow && (
        <div className="flex items-center justify-end border-t border-app-border pt-2.5">
          <button type="button" onClick={() => void open(confirmedPath)} disabled={opening} data-testid="finish-paying"
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60">
            Pay {payNow}
          </button>
        </div>
      )}

      {/* A business's: its receipts, and "How was it?" after the visit */}
      {booking.owner_type === "business" && (
        <BookingAfterVisit bookingId={booking.id} businessId={booking.owner_id} businessName={booking.with_name} money={booking.money}
          paidToBook={Boolean(booking.payment_id)} past={past} className="border-t border-app-border pt-2.5" />
      )}

      {/* Book again for past rows whose booking page is live */}
      {bookAgainSlug && (
        <BookAgainFooter slug={bookAgainSlug} booking={booking} />
      )}
    </div>
  );
}

function GroupedRows({
  bookings,
  order,
  past,
  tz,
}: {
  bookings: Booking[];
  order: BookingTimeGroup[];
  past: boolean;
  tz: string;
}) {
  // Those waiting for a yes come first (bills are above the list).
  const attentionBookings = past ? [] : bookings.filter((b) => b.status === "pending");
  const grouped = useMemo(() => {
    const map = new Map<BookingTimeGroup, Booking[]>();
    for (const b of bookings) {
      if (!past && b.status === "pending") continue;
      const g = timeGroup(b.start_at, past);
      const arr = map.get(g) ?? [];
      arr.push(b);
      map.set(g, arr);
    }
    return map;
  }, [bookings, past]);


  return (
    <div className="space-y-5">
      {/* Needs attention group */}
      {attentionBookings.length > 0 && (
        <div>
          <AttentionOverline>Needs attention</AttentionOverline>
          <div className="space-y-2.5">
            {attentionBookings.map((b) => (
              <Row key={b.id} booking={b} tz={tz} />
            ))}
          </div>
        </div>
      )}

      {/* Time-grouped rows */}
      {order
        .filter((g) => grouped.has(g))
        .map((g) => (
          <div key={g}>
            <p className="mb-2 px-1 text-[11px] font-bold uppercase tracking-wider text-app-text-muted">
              {g}
            </p>
            <div className="space-y-2.5">
              {(grouped.get(g) ?? []).map((b) => (
                  <Row key={b.id} booking={b} tz={tz} />
                ))}
            </div>
          </div>
        ))}
    </div>
  );
}

function SkeletonRow() {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-3 shadow-sm">
      <div className="h-[42px] w-[42px] shrink-0 animate-pulse rounded-full bg-app-surface-muted" />
      <div className="flex-1 space-y-2">
        <div className="h-3 w-1/2 animate-pulse rounded bg-app-surface-muted" />
        <div className="h-2.5 w-2/3 animate-pulse rounded bg-app-surface-muted" />
      </div>
      <div className="h-5 w-16 animate-pulse rounded-full bg-app-surface-muted" />
    </div>
  );
}

function watchSession(changed: () => void) {
  const stop = onTokenChange(changed);
  window.addEventListener("storage", changed);
  window.addEventListener("focus", changed);
  window.addEventListener("pageshow", changed);
  return () => {
    stop();
    window.removeEventListener("storage", changed);
    window.removeEventListener("focus", changed);
    window.removeEventListener("pageshow", changed);
  };
}

function signedInSession() {
  return hasActiveSession() ? authSessionMarker() : null;
}

// Show the zone at each boundary. A window can cross midnight or a clock change in the viewer’s zone.
function localTime(iso: string, tz: string) {
  if (!Number.isFinite(Date.parse(iso))) return "Time unavailable";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz, weekday: "short", month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(new Date(iso));
}

function waitlistTime(entry: scheduling.MyWaitlistEntry, tz: string) {
  const { desired_from: from, desired_to: by, provider_request: provider } = entry;
  return [
    provider && (provider.name ? `Only ${provider.name}` : "Only the person you chose"),
    provider && `${provider.duration_min} min`,
    !from && !by && "Any date and time",
    from && `From ${localTime(from, tz)}`,
    by && `Done by ${localTime(by, tz)}`,
  ].filter(Boolean).join(" · ");
}

function MyWaitlist({ session, tz }: { session: string; tz: string }) {
  const [rows, setRows] = useState<scheduling.MyWaitlistEntry[] | null>(null);
  const [selected, setSelected] = useState<scheduling.MyWaitlistEntry | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [notice, setNotice] = useState("");
  const inFlight = useRef(false);
  const panel = useRef<HTMLDivElement>(null);

  // Another tab can change this list even while a leave request is still in flight.
  const refreshAfterLeave = useRef(false);
  const refresh = useCallback(() => {
    if (signedInSession() !== session) return;
    if (inFlight.current) {
      refreshAfterLeave.current = true;
      return;
    }
    setSelected(null);
    setNotice("");
    setError("");
    setRows(null);
    setRetry((n) => n + 1);
  }, [session]);

  useEffect(() => {
    let away = document.hidden;
    const markAway = () => { away = true; };
    const onReturn = () => {
      if (document.hidden) markAway();
      else if (away) {
        away = false;
        refresh();
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) refresh();
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("blur", markAway);
    window.addEventListener("focus", onReturn);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("online", refresh);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("blur", markAway);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("online", refresh);
    };
  }, [refresh]);

  useEffect(() => {
    if (signedInSession() !== session) return;
    let current = true;
    scheduling.getMyWaitlist().then(({ waitlist }) => {
      if (!current || signedInSession() !== session) return;
      if (!Array.isArray(waitlist) || waitlist.some((row) => !row?.id)) throw new Error();
      setRows(waitlist);
    }).catch(() => {
      if (current && signedInSession() === session) setError("We couldn’t load your waitlist requests.");
    });
    return () => { current = false; };
  }, [session, retry]);

  const leave = async () => {
    if (inFlight.current || !selected || !rows?.includes(selected) || signedInSession() !== session) return;
    if (selected.desired_to != null && !(Date.parse(selected.desired_to) > Date.now())) {
      setSelected(null);
      setRows(null);
      setError("This time window may have ended. Check again.");
      return;
    }
    inFlight.current = true;
    setLeaving(true);
    const current = () => panel.current && signedInSession() === session;
    try {
      const { waitlist } = await scheduling.leaveMyWaitlist(selected.id);
      if (!current() || refreshAfterLeave.current) return;
      if (waitlist?.id !== selected.id || waitlist.status !== "cancelled") throw new Error();
      setRows(rows.filter((row) => row.id !== selected.id));
      setNotice("You left the waitlist. Your bookings haven’t changed.");
    } catch (err) {
      if (!current() || refreshAfterLeave.current) return;
      // A notice may have gone out, or the response may have been lost. Read again before offering another action.
      const issue = decodeError(err);
      setRows(null);
      setError((err as { statusCode?: number } | null)?.statusCode === 409
        && issue.kind === "error" && issue.code === "WAITLIST_CHANGED"
        ? issue.message : "We couldn’t confirm whether you left. Check your waitlist again.");
    } finally {
      inFlight.current = false;
      if (current()) {
        setLeaving(false);
        setSelected(null);
        if (refreshAfterLeave.current) {
          refreshAfterLeave.current = false;
          refresh();
        }
        panel.current?.focus({ preventScroll: true });
      }
    }
  };

  return (
    <div ref={panel} tabIndex={-1} className="outline-none">
      <p role="status" className="mb-3 text-sm text-app-text-secondary">
        {notice || (rows?.length ? "Waitlist requests aren’t bookings." : "")}
      </p>
      {error ? (
        <div role="alert">
          <ErrorState title="Check your waitlist" message={error} onRetry={refresh} />
        </div>
      ) : rows === null ? (
        <div role="status"><span className="sr-only">Loading waitlist</span><SkeletonRow /></div>
      ) : !rows.length ? (
        <EmptyState icon={Bell} title="No active waitlist requests"
          description="Waitlists you join with this account appear here." />
      ) : (
        <ul className="divide-y divide-app-border rounded-2xl border border-app-border bg-app-surface shadow-sm">
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" aria-haspopup="dialog" className="flex min-h-11 w-full items-center gap-3 rounded-xl p-3 text-left hover:bg-app-hover"
                onClick={() => { setNotice(""); setSelected(row); }}>
                <span className="rounded-xl bg-app-surface-sunken p-2 text-app-text-muted"><Bell className="h-5 w-5" aria-hidden /></span>
                <span className="min-w-0 flex-1 break-words text-sm text-app-text-secondary">
                  <span className="block font-semibold text-app-text">{row.service_name || "Service waitlist"}</span>
                  {row.business_name && <span className="block">{row.business_name}</span>}
                  <span className="block">{waitlistTime(row, tz)}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-app-text-muted" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <BottomSheet open title="Leave this waitlist?" onClose={() => { if (!inFlight.current) setSelected(null); }}
          footer={
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" disabled={leaving} onClick={() => setSelected(null)}
                className="min-h-11 rounded-lg bg-primary-600 px-3 text-sm font-semibold text-white disabled:opacity-60">
                Stay on the list
              </button>
              <button type="button" disabled={leaving} onClick={(e) => { if (e.detail < 2) void leave(); }}
                className="min-h-11 rounded-lg border border-app-border px-3 text-sm font-semibold text-app-text disabled:opacity-60">
                {leaving ? "Leaving…" : "Leave the list"}
              </button>
            </div>
          }>
          <div className="break-words rounded-xl border border-app-border bg-app-success-bg p-3 text-sm text-app-text">
            <p className="font-semibold">{selected.service_name || "Service waitlist"}</p>
            {selected.business_name && <p>{selected.business_name}</p>}
            <p>{waitlistTime(selected, tz)}</p>
            <p className="mt-1 text-xs text-app-text-secondary">Joined {localTime(selected.created_at, tz)}</p>
          </div>
          <p className="mt-3 text-sm text-app-text-secondary">
            You asked to hear about openings. If you leave, you’ll give up this request. Your bookings won’t change.
          </p>
        </BottomSheet>
      )}
    </div>
  );
}

type BookingsProps = { nothing?: ReactNode; first?: string | null };

/** `nothing`: what the hub shows in place of the plain line while nothing was ever booked. `first`: the booking whose new time was tapped. */
export default function MyBookingsList(props: BookingsProps = {}) {
  const owner = useSchedulingOwner();
  const session = useSyncExternalStore(watchSession, signedInSession, () => undefined);
  if (session === undefined) return <SkeletonRow />;
  if (!session) return <p className="text-sm text-app-text-secondary">Sign in to see your bookings.</p>;
  // A previous account’s rows and open confirmation must be discarded together.
  const key = JSON.stringify([session, owner.ownerType, owner.ownerId, owner.homeId]);
  return <CustomerBookings key={key} {...props} session={session} />;
}

function CustomerBookings({ nothing, first = null, session }: BookingsProps & { session: string }) {
  const owner = useSchedulingOwner();
  const tz = useMemo(() => viewerTimezone(), []);
  const [tab, setTab] = useState<Tab>("upcoming");
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // The business changed one: the list stays while it is read again. With no list on screen it loads as usual.
  const quietly = useRef(false);
  // Whose list was last read: a quiet read is only ever of the same one.
  const lastRead = useRef("");
  // Who waits for the next read: an answered new time stays locked until the list says how it stands.
  const waiting = useRef<(() => void)[]>([]);
  useBookingNews(() => {
    quietly.current = bookings !== null;
    setReloadKey((k) => k + 1);
  });

  useEffect(() => {
    let cancelled = false;
    const list = `${owner.ownerType}:${owner.ownerId ?? ""}:${owner.homeId ?? ""}`;
    const quiet = quietly.current && lastRead.current === list;
    quietly.current = false;
    lastRead.current = list;
    if (!quiet) {
      setBookings(null);
      setError(null);
    }
    scheduling
      .getMyBookings(owner)
      .then((res) => {
        if (cancelled) return;
        setBookings(res.bookings ?? []);
        setError(null);
      })
      .catch((err) => {
        if (cancelled || quiet) return;
        setError(decodeError(err).message);
      })
      .finally(() => {
        if (!cancelled) waiting.current.splice(0).forEach((go) => go());
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner.ownerType, owner.ownerId, owner.homeId, reloadKey]);

  // A bill to pay is what someone comes here for: first, whether its visit is to come or long over.
  const { bills, upcoming, past } = useMemo(() => {
    const due = (b: Booking) => Boolean(billOf(b) || payNowOf(b));
    const toPay = (bookings ?? []).filter(due);
    const list = (bookings ?? []).filter((b) => !due(b));
    const up = list
      .filter((b) => !isPastBooking(b))
      .sort((a, b) => a.start_at.localeCompare(b.start_at));
    const pa = list
      .filter((b) => isPastBooking(b))
      .sort((a, b) => b.start_at.localeCompare(a.start_at));
    return { bills: toPay, upcoming: up, past: pa };
  }, [bookings]);

  const active = tab === "upcoming" ? upcoming : past;
  const segments: Tab[] = owner.ownerType === "user" ? ["upcoming", "waiting", "past"] : ["upcoming", "past"];
  const newTimes = (bookings ?? []).filter((b) => b.new_time)
    .sort((a, b) => Number(b.id === first) - Number(a.id === first) || a.start_at.localeCompare(b.start_at));
  const tabs = useRef<HTMLDivElement>(null);
  const afterAnswer = async () => {
    await new Promise<void>((resolve) => {
      waiting.current.push(resolve);
      quietly.current = true;
      setReloadKey((k) => k + 1);
    });
    // The card goes with its answer: the keyboard goes on at the next one, or at the list.
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      (document.querySelector<HTMLElement>('[data-testid="booking.newTime"]') ?? tabs.current?.querySelector<HTMLElement>('[aria-pressed="true"]'))?.focus({ preventScroll: true });
    }, 60);
  };

  return (
    <div>
      {bills.length > 0 && !error && (
        <div className="mb-5">
          <AttentionOverline>To pay</AttentionOverline>
          <div className="space-y-2.5">
            {bills.map((b) => (
              <Row key={b.id} booking={b} tz={tz} />
            ))}
          </div>
        </div>
      )}

      {/* A business suggested another time: answered here, before anything else is looked at. */}
      {!error && newTimes.length > 0 && (
        <div className="mb-5">
          <AttentionOverline>New time</AttentionOverline>
          <div className="space-y-2.5">
            {newTimes.map((b) => (
              <NewTime
                key={b.id}
                booking={b}
                onAnswered={afterAnswer}
              />
            ))}
          </div>
        </div>
      )}

      {/* Segmented control */}
      <div ref={tabs} className="mb-5 flex gap-1 rounded-xl bg-app-surface-sunken p-1">
        {segments.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            aria-pressed={tab === t}
            className={clsx(
              "min-h-11 min-w-0 flex-1 break-words rounded-lg px-1 py-2 text-sm font-semibold capitalize transition-colors sm:px-3",
              tab === t
                ? "bg-app-surface text-app-text shadow-sm"
                : "text-app-text-muted hover:text-app-text",
            )}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "waiting" && owner.ownerType === "user" ? (
        <MyWaitlist session={session} tz={tz} />
      ) : error ? (
        <ErrorState
          message={error}
          onRetry={() => setReloadKey((k) => k + 1)}
        />
      ) : bookings === null ? (
        <div className="space-y-2.5">
          <div className="mb-2 h-2.5 w-20 animate-pulse rounded bg-app-surface-muted" />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      ) : nothing && bookings.length === 0 ? (
        nothing
      ) : active.length === 0 ? (
        tab === "upcoming" ? (
          <EmptyState
            icon={Calendar}
            title={bookings.length === 0 ? "You haven't booked anything yet" : "Nothing coming up"}
            description={bookings.length === 0 ? "Bookings you make show up here — everything in one place." : "Earlier bookings are under Past."}
          />
        ) : (
          <EmptyState
            icon={Calendar}
            title="No past bookings"
            description="Bookings you've completed or that have passed will show up here."
          />
        )
      ) : (
        <GroupedRows
          bookings={active}
          order={tab === "upcoming" ? UPCOMING_ORDER : PAST_ORDER}
          past={tab === "past"}
          tz={tz}
        />
      )}

      {tab !== "waiting" && bookings !== null && !error && active.length > 0 && (
        <p className="mt-6 flex items-center justify-center gap-1.5 text-xs text-app-text-muted">
          <AlertCircle className="h-3 w-3" aria-hidden />
          Times shown in {tzAbbrev(tz)}.
        </p>
      )}
    </div>
  );
}
