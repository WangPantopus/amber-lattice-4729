"use client";

// D11 — My bookings (customer/booker-side). A signed-in user's outgoing
// bookings across every host (distinct from the host inbox + from my-packages).
// Segmented Upcoming/Past, grouped under relative overlines, each row tinted by
// the host's pillar. Design spec:
//   - Row avatar: 42px gradient-disc with white initials + 13px pillar dot (right:-1,bottom:-1).
//   - Primary line: a business's service name; the date for anyone else's (their rows carry no name).
//   - Past rows: Book again footer (rotate-ccw + 'Book again', info blue), linking the
//     booking page while it is live (`page_slug`).
//   - Bills to pay first, above the tabs; then Needs attention: waiting for a yes.
//   - Pending pill: INFO blue (handled by shared BookingStatusPill primitive).

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calendar, AlertCircle, RotateCcw } from "lucide-react";
import clsx from "clsx";
import type { Booking, BookingMoney } from "@pantopus/types";
import { scheduling } from "@pantopus/api";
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

type Tab = "upcoming" | "past";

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

/** `nothing`: what the hub shows in place of the plain line while nothing was ever booked. `first`: the booking whose new time was tapped. */
export default function MyBookingsList({ nothing, first = null }: { nothing?: ReactNode; first?: string | null } = {}) {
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
        {(["upcoming", "past"] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            aria-pressed={tab === t}
            className={clsx(
              "flex-1 rounded-lg px-3 py-2 text-sm font-semibold capitalize transition-colors",
              tab === t
                ? "bg-app-surface text-app-text shadow-sm"
                : "text-app-text-muted hover:text-app-text",
            )}
          >
            {t}
          </button>
        ))}
      </div>

      {error ? (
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

      {bookings !== null && !error && active.length > 0 && (
        <p className="mt-6 flex items-center justify-center gap-1.5 text-xs text-app-text-muted">
          <AlertCircle className="h-3 w-3" aria-hidden />
          Times shown in {tzAbbrev(tz)}.
        </p>
      )}
    </div>
  );
}
