"use client";

// W8 · E2 — Booking Detail. The authoritative screen one booking lives on.
// Header + identity strip, status-aware read cards (BookingDetailView), and a
// sticky action dock whose buttons change by lifecycle: pending → Approve /
// Decline; confirmed → Reschedule / Message (Cancel, Reassign, Nudge in the
// overflow). E3/E4/E5 are LOCAL sheets opened from here. Optimistic status
// then refetch; PAST_DEADLINE / ALREADY_* / INVALID_HOST guards live in the
// sheets/handlers.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  CalendarClock,
  Check,
  ChevronLeft,
  Link2,
  MessageCircle,
  MoreVertical,
  Receipt,
  RotateCcw,
  Send,
  UserCheck,
  UserX,
  Users,
  X,
  XCircle,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import clsx from "clsx";
import * as api from "@pantopus/api";
import type { BookingActions, BookingDetail, BookingMoney } from "@pantopus/types";
import { ShimmerBlock } from "@/components/ui/Shimmer";
import ErrorState from "@/components/ui/ErrorState";
import { toast } from "@/components/ui/toast-store";
import { confirmStore } from "@/components/ui/confirm-store";
import { webFeatureFlags } from "@/lib/featureFlags";
import { decodeError } from "@/components/scheduling/decodeError";
import { PRIMARY_BLUE_CLS } from "@/components/scheduling/pillarTokens";
import BookingStatusPill from "@/components/scheduling/BookingStatusPill";
import BookingDetailView from "@/components/scheduling/bookings/BookingDetailView";
import ApproveDeclineSheet from "@/components/scheduling/bookings/ApproveDeclineSheet";
import RescheduleReassignSheet from "@/components/scheduling/bookings/RescheduleReassignSheet";
import CancelRefundSheet from "@/components/scheduling/bookings/CancelRefundSheet";
import FollowUpSheet from "@/components/scheduling/bookings-extras/FollowUpSheet";
import {
  canReassign,
  ownerFromQuery,
  ownerQueryString,
  ownerToQuery,
  PILLAR_LABEL,
  pillarOfOwner,
} from "@/components/scheduling/bookings/owners";
import { schedulingHref } from "@/components/scheduling/schedulingOwner";
import { isPast } from "@/components/scheduling/bookings/bookingActions";
import { viewerTz } from "@/components/scheduling/bookings/format";
import { useBookingNews } from "@/components/scheduling/useBookingNews";
import { fetchMe } from "@/lib/me";
import { apiError, requestId } from "@/components/money/money";
import { payLinkForBookingHref } from "@/components/business/money/payLinkForBooking";
import { businessAccessQuery } from "@/components/business/useBusinessData";
import { BOOKING_REQUESTS_KEY } from "@/components/business/home/useBusinessWaiting";

type Sheet = null | "approve" | "reschedule" | "cancel" | "followUp";

export default function BookingDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const id = String(params?.id ?? "");
  const sp = useSearchParams();
  const addressOwner = useMemo(() => ownerFromQuery((k) => sp?.get(k) ?? null), [sp]);
  const tz = useMemo(() => viewerTz(), []);
  const paid = webFeatureFlags.schedulingPaid;

  const [phase, setPhase] = useState<"loading" | "error" | "ready">("loading");
  const [detail, setDetail] = useState<BookingDetail | null>(null);
  // Whose booking it is, as the server says: a link without its owner (a notification's) is still the business's.
  const owner = useMemo(
    () => detail && !detail.participant
      ? ownerFromQuery((k) => (k === "ot" ? detail.booking.owner_type : detail.booking.owner_id))
      : addressOwner,
    [detail, addressOwner],
  );
  const pillar = pillarOfOwner(owner);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [approveMode, setApproveMode] = useState<"review" | "decline">(
    "review",
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [responseError, setResponseError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("We couldn't load this booking.");
  const generation = useRef(0);
  const actorId = useRef<string | null>(null);
  // The quiet re-reads, counted: one that answers after a later one has been shown is not shown over it.
  const rereads = useRef({ asked: 0, shown: 0 });
  const cancelReads = useCallback(() => {
    ++generation.current;
    actorId.current = null;
  }, []);

  const load = useCallback(() => {
    const requestGeneration = ++generation.current;
    actorId.current = null;
    setPhase("loading");
    setDetail(null);
    setSheet(null);
    setMenuOpen(false);
    setBusy(false);
    setResponseError(null);
    void (async () => {
      try {
        const actor = await fetchMe();
        if (generation.current !== requestGeneration) return;
        actorId.current = actor.id;
        const d = await api.scheduling.getBooking(id, addressOwner);
        if (generation.current !== requestGeneration || actorId.current !== actor.id) return;
        setDetail(d);
        setPhase("ready");
      } catch (error) {
        if (generation.current !== requestGeneration) return;
        setLoadError((error as { statusCode?: number })?.statusCode === 403
          ? "You don't have access to this booking."
          : "We couldn't load this booking. Check your connection and try again.");
        setPhase("error");
      }
    })();
    return () => {
      if (generation.current === requestGeneration) ++generation.current;
    };
  }, [id, addressOwner]);

  useEffect(() => {
    const stop = load();
    const unsubscribe = api.onTokenChange(() => load());
    const onStorage = (event: StorageEvent) => {
      if (event.key === api.AUTH_SESSION_CHANGE_KEY) load();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      stop();
      cancelReads();
      unsubscribe();
      window.removeEventListener("storage", onStorage);
    };
  }, [load, cancelReads]);

  // After every answer given here. The business's count of requests waiting is read again too, wherever it shows next.
  const queryClient = useQueryClient();
  const refetch = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: BOOKING_REQUESTS_KEY });
    load();
  }, [load, queryClient]);

  // The other side changed it: the same page with what's new. Never under an open sheet, which would start over.
  const occupied = sheet !== null || busy;
  const occupiedNow = useRef(occupied);
  useEffect(() => {
    occupiedNow.current = occupied;
  });
  const missed = useRef(false);
  const refresh = useCallback(() => {
    const requestGeneration = generation.current;
    const actor = actorId.current;
    if (!actor) return;
    const turn = ++rereads.current.asked;
    api.scheduling.getBooking(id, addressOwner).then((d) => {
      if (turn < rereads.current.shown) return;
      rereads.current.shown = turn;
      if (generation.current !== requestGeneration || actorId.current !== actor) return;
      // A sheet opened while this was read: it is read again once the sheet closes.
      if (occupiedNow.current) {
        missed.current = true;
        return;
      }
      setDetail(d);
      setPhase("ready");
    }).catch(() => {});
  }, [id, addressOwner]);
  useBookingNews(() => {
    if (occupied) missed.current = true;
    else refresh();
  }, id);
  useEffect(() => {
    if (occupied || !missed.current) return;
    missed.current = false;
    refresh();
  }, [occupied, refresh]);

  const booking = detail && !detail.participant ? detail.booking : null;
  const eventName = detail?.eventType?.name || booking?.service_name?.trim() || "Booking";
  const elapsed = booking ? isPast(booking) : false;

  const respond = async (status: "going" | "maybe" | "declined") => {
    if (!detail?.participant || detail.participant.is_required === null || busy || !actorId.current) return;
    const requestGeneration = generation.current;
    const actor = actorId.current;
    setBusy(true);
    setResponseError(null);
    try {
      await api.scheduling.rsvpBooking(id, status);
      if (generation.current !== requestGeneration || actorId.current !== actor) return;
      refetch();
    } catch (error) {
      if (generation.current !== requestGeneration || actorId.current !== actor) return;
      if ((error as { statusCode?: number })?.statusCode === 403) {
        refetch();
        return;
      }
      setBusy(false);
      setResponseError("Couldn't save your response. Try again.");
    }
  };

  const openApprove = (mode: "review" | "decline") => {
    setApproveMode(mode);
    setSheet("approve");
    setMenuOpen(false);
  };
  const openSheet = (s: Sheet) => {
    setSheet(s);
    setMenuOpen(false);
  };

  const markNoShow = async () => {
    setMenuOpen(false);
    const ok = await confirmStore.open({
      title: "Mark as no-show?",
      description: paid
        ? "Records that the invitee didn't attend and may apply a no-show fee."
        : "Records that the invitee didn't attend.",
      confirmLabel: "Mark no-show",
      cancelLabel: "Cancel",
      variant: "destructive",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.scheduling.noShowBooking(id, owner);
      toast.success("Marked as no-show.");
      refetch();
    } catch (err) {
      toast.error(decodeError(err).message);
    } finally {
      setBusy(false);
    }
  };

  // "Collect $160.00": an ordinary invoice for what's left. One id until it is sent, so a retry is the same bill; a sent
  // bill ends it, and the next one gets its own.
  const collectId = useRef<string | null>(null);
  const collect = async () => {
    if (!detail || detail.participant || !detail.money) return;
    setMenuOpen(false);
    let money = detail.money;
    let changed = false;
    // Only the sum they said yes to is billed: when it changed meanwhile, they are asked again with the new one.
    for (;;) {
      const bill = `${detail.booking.invitee_name || "The customer"} gets a bill to pay by card.`;
      const ok = await confirmStore.open({
        title: `Collect ${money.balance_text}?`,
        description: changed ? `What’s left to pay just changed. Nothing was sent yet. ${bill}` : bill,
        confirmLabel: "Send the bill",
        cancelLabel: "Not yet",
      });
      if (!ok) {
        if (changed) refetch();
        return;
      }
      setBusy(true);
      try {
        await api.scheduling.collectBookingBalance(id, (collectId.current ??= requestId()), owner, money.balance_cents);
        collectId.current = null;
        toast.success("Bill sent.");
        refetch();
        return;
      } catch (err) {
        const now = (err as { data?: { error?: string; money?: BookingMoney } } | null)?.data;
        setBusy(false);
        if (now?.error !== "BALANCE_CHANGED" || !now.money) {
          toast.error(decodeError(err).message);
          return;
        }
        money = now.money;
        changed = true;
      }
    }
  };

  const complete = async () => {
    setMenuOpen(false);
    setBusy(true);
    try {
      await api.scheduling.completeBooking(id, owner);
      toast.success("Marked as done.");
      refetch();
    } catch (err) {
      toast.error(decodeError(err).message);
      setBusy(false);
    }
  };

  // Try again on a cancelled booking whose refund hasn't gone through: the cancel once more, which never cancels or
  // refunds twice; the page then reads where the refund is now.
  const retryRefund = async () => {
    setBusy(true);
    try {
      await api.scheduling.cancelBooking(id, undefined, owner);
    } catch (err) {
      toast.error(decodeError(err).message);
    } finally {
      setBusy(false);
      refetch();
    }
  };

  const nudge = async () => {
    setMenuOpen(false);
    setBusy(true);
    try {
      await api.scheduling.nudgeBooking(id, undefined, owner);
      toast.success("Reminder sent.");
    } catch (err) {
      toast.error(decodeError(err).message);
    } finally {
      setBusy(false);
    }
  };

  // ── Dock + overflow definition by status ──────────────────────
  // A business writes to its customer in the chat they share; a guest with no account has none, so there is no Message.
  // A person's or a home's guest is written to by email.
  const businessId = owner.ownerType === "business" ? owner.ownerId ?? null : null;
  const accessRead = useQuery({ ...businessAccessQuery(businessId ?? ""), enabled: businessId !== null && phase === "ready" });
  const access = accessRead.data;
  // Message and Rebook wait on what this person may do for the business. When that couldn't be read, the page says so
  // instead of leaving them out; a refusal is an answer, and asking again wouldn't change it.
  const accessUnread = businessId !== null && access === undefined && accessRead.isError
    && (accessRead.error as { statusCode?: number } | null)?.statusCode !== 403;
  const role =(permission: string) => Boolean(access?.hasAccess && (access.isOwner || access.permissions?.includes(permission)));
  const customerId = booking?.invitee_user_id ?? null;
  const message = async () => {
    if (!businessId || !customerId || busy) return;
    setBusy(true);
    try {
      const { roomId } = await api.chat.createDirectChat(customerId, { asBusinessUserId: businessId });
      router.push(`/app/businesses/${businessId}/chat/${roomId}`);
    } catch (err) {
      toast.error(apiError(err).message);
      setBusy(false);
    }
  };
  const onMessage = businessId && customerId && role("inbox.reply") ? () => void message() : null;
  const messageHref = !businessId && booking?.invitee_email ? `mailto:${booking.invitee_email}` : null;
  // Book the same person in again: the form, filled in from this booking.
  const canRebook = !businessId || role("bookings.manage");
  const rebook = () =>
    router.push(`/app/scheduling/bookings/manual?${new URLSearchParams({ ...ownerToQuery(owner), from: id })}`);

  // What this person may do now: the server's answer, or the status alone from a server that doesn't say.
  const serverActions = detail && !detail.participant ? detail.actions : undefined;
  const may = (action: keyof BookingActions, otherwise: boolean) =>
    serverActions ? Boolean(serverActions[action]) : otherwise;
  const balance = detail && !detail.participant ? detail.money : null;
  // What is left to pay: billed to the customer's account, or asked for with a payment link when they have none.
  const askForMoney = may("collect_balance", false) && balance
    ? { label: `Collect ${balance.balance_text}`, icon: Receipt, onClick: () => void collect() }
    : booking && detail && !detail.participant && detail.pay_link && may("pay_link", false)
      ? { label: detail.pay_link.at_shop ? "Show a payment code" : "Send a payment link", icon: Link2, onClick: () => router.push(payLinkForBookingHref(booking.owner_id, id)) }
      : null;
  const canComplete = may("complete", false);

  const menuItems: Array<{
    label: string;
    icon: LucideIcon;
    onClick: () => void;
    danger?: boolean;
  }> = [];
  if (booking) {
    const s = booking.status;
    if (askForMoney) menuItems.push(askForMoney);
    if (canComplete) {
      menuItems.push({ label: "Mark as done", icon: Check, onClick: () => void complete() });
    }
    // Several seats: who has one, how many are left, and who waits.
    if (detail && !detail.participant && (detail.eventType?.seat_cap ?? 1) > 1) {
      menuItems.push({
        label: "Seats and waitlist",
        icon: Users,
        onClick: () => router.push(`/app/scheduling/bookings/${id}/roster${ownerQueryString(owner)}`),
      });
    }
    if (s === "pending" && may("approve", true)) {
      menuItems.push({
        label: "Approve",
        icon: Check,
        onClick: () => openApprove("review"),
      });
      menuItems.push({
        label: "Decline",
        icon: X,
        danger: true,
        onClick: () => openApprove("decline"),
      });
    } else if (s === "pending" && may("cancel", false)) {
      // Waiting to be paid for: there's nothing to say yes to.
      menuItems.push({ label: "Cancel booking", icon: XCircle, danger: true, onClick: () => openSheet("cancel") });
    } else if (s === "confirmed" && !elapsed) {
      if (may("reschedule", true)) {
        menuItems.push({
          label: "Reschedule",
          icon: CalendarClock,
          onClick: () => openSheet("reschedule"),
        });
      }
      if (canReassign(owner) && may("reassign", true)) {
        menuItems.push({
          label: "Reassign",
          icon: UserCheck,
          onClick: () => openSheet("reschedule"),
        });
      }
      if (may("cancel", true)) {
        menuItems.push({ label: "Send a reminder", icon: Bell, onClick: nudge });
        menuItems.push({
          label: "Cancel booking",
          icon: XCircle,
          danger: true,
          onClick: () => openSheet("cancel"),
        });
      }
    }
    // A visit that has ended is marked done by itself soon after, and can still turn out to be a no-show.
    if (may("no_show", (s === "confirmed" && elapsed) || s === "completed")) {
      menuItems.push({
        label: "Mark no-show",
        icon: UserX,
        danger: true,
        onClick: markNoShow,
      });
    }
  }

  // The bar at the bottom: one or two buttons for where the booking is now, each with something behind it.
  const dock: React.ReactNode[] = [];
  if (booking) {
    const s = booking.status;
    const say = (tone: DockTone) => onMessage ? (
      <DockButton key="message" tone={tone} pillar={pillar} onClick={onMessage}>
        <MessageCircle className="h-4 w-4" aria-hidden />
        Message
      </DockButton>
    ) : messageHref ? (
      <DockLink key="message" tone={tone} pillar={pillar} href={messageHref}>
        <MessageCircle className="h-4 w-4" aria-hidden />
        Message
      </DockLink>
    ) : null;
    const again = (tone: DockTone) => canRebook && (
      <DockButton key="rebook" tone={tone} pillar={pillar} onClick={rebook}>
        <RotateCcw className="h-4 w-4" aria-hidden />
        Rebook
      </DockButton>
    );
    const ask = askForMoney && (
      <DockButton key="ask" tone="primary" pillar={pillar} wide onClick={askForMoney.onClick}>
        <askForMoney.icon className="h-4 w-4 shrink-0" aria-hidden />
        {askForMoney.label}
      </DockButton>
    );
    if (s === "pending" && may("approve", true)) {
      dock.push(
        <DockButton key="decline" tone="ghost-danger" onClick={() => openApprove("decline")}>
          <X className="h-4 w-4" aria-hidden />
          Decline
        </DockButton>,
        <DockButton key="approve" tone="primary" pillar={pillar} onClick={() => openApprove("review")}>
          <Check className="h-4 w-4" aria-hidden />
          Approve
        </DockButton>,
      );
    } else if (s === "pending") {
      dock.push(say("primary"));
    } else if (s === "confirmed" && !elapsed) {
      const talk = say("primary");
      dock.push(
        may("reschedule", true) && (
          <DockButton key="reschedule" tone={talk ? "ghost" : "primary"} pillar={pillar} onClick={() => openSheet("reschedule")}>
            <CalendarClock className="h-4 w-4" aria-hidden />
            Reschedule
          </DockButton>
        ),
        talk,
      );
    } else if (s === "confirmed") {
      dock.push(
        say("ghost"),
        ask || (canComplete ? (
          <DockButton key="done" tone="primary" pillar={pillar} onClick={() => void complete()}>
            <Check className="h-4 w-4" aria-hidden />
            Mark as done
          </DockButton>
        ) : may("no_show", true) && (
          <DockButton key="no-show" tone="primary" pillar={pillar} onClick={markNoShow}>
            <UserX className="h-4 w-4" aria-hidden />
            Mark no-show
          </DockButton>
        )),
      );
    } else if (s === "completed") {
      dock.push(
        again("ghost"),
        ask || (businessId ? say("primary") : (
          <DockButton key="follow-up" tone="primary" pillar={pillar} onClick={() => setSheet("followUp")}>
            <Send className="h-4 w-4" aria-hidden />
            Follow up
          </DockButton>
        )),
      );
    } else if (s === "no_show") {
      dock.push(
        say("ghost") ?? (!businessId && (
          <DockButton key="follow-up" tone="ghost" onClick={() => setSheet("followUp")}>
            <MessageCircle className="h-4 w-4" aria-hidden />
            Message
          </DockButton>
        )),
        businessId ? again("primary") : (
          <DockButton key="rebook-link" tone="primary" pillar={pillar} onClick={() => setSheet("followUp")}>
            <Link2 className="h-4 w-4" aria-hidden />
            Send rebook link
          </DockButton>
        ),
      );
    } else if (s === "cancelled") {
      dock.push(again("primary"));
    }
  }

  return (
    <div className="pb-28">
      {/* Top bar */}
      <div className="mb-4 flex items-center gap-2">
        <Link
          href={detail?.participant ? "/app/notifications" : schedulingHref("/app/scheduling/bookings", owner.ownerType === "business" && sp?.get("list") !== "all" ? owner : null)}
          aria-label={detail?.participant ? "Back to notifications" : "Back to bookings"}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-app-text-secondary transition hover:bg-app-hover"
        >
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </Link>
        <div className="flex-1" />
        {detail && <BookingStatusPill status={detail.booking.status} />}
        {menuItems.length > 0 && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="More actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              disabled={busy}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-app-text-secondary transition hover:bg-app-hover disabled:opacity-50"
            >
              <MoreVertical className="h-5 w-5" aria-hidden />
            </button>
            {menuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setMenuOpen(false)}
                  aria-hidden
                />
                <div
                  role="menu"
                  className="absolute right-0 top-10 z-40 w-52 overflow-hidden rounded-xl border border-app-border bg-app-surface py-1 shadow-lg"
                >
                  {menuItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.label}
                        type="button"
                        role="menuitem"
                        onClick={item.onClick}
                        className={clsx(
                          "flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium transition hover:bg-app-hover",
                          item.danger ? "text-app-error" : "text-app-text",
                        )}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden />
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {phase === "loading" && <DetailSkeleton />}

      {phase === "error" && (
        <ErrorState message={loadError} onRetry={load} />
      )}

      {phase === "ready" && detail?.participant && (
        <BookingDetailView detail={detail} pillar={pillar} tz={tz} ownerLabel={PILLAR_LABEL[pillar]}
          onRespond={respond} savingResponse={busy} responseError={responseError} />
      )}

      {phase === "ready" && detail && !detail.participant && booking && (
        <>
          <BookingDetailView
            detail={detail}
            pillar={pillar}
            tz={tz}
            ownerLabel={PILLAR_LABEL[pillar]}
            onMessage={onMessage}
            onRetryRefund={() => void retryRefund()}
            retryingRefund={busy}
          />

          {accessUnread && (
            <p role="alert" className="mt-6 text-center text-sm text-app-text-secondary" data-testid="booking-access-unread">
              We couldn&rsquo;t load everything you can do here.{" "}
              <button type="button" onClick={() => void accessRead.refetch()} disabled={accessRead.isFetching}
                className="font-semibold text-app-text underline disabled:opacity-60">
                Try again
              </button>
            </p>
          )}

          {dock.some(Boolean) && <Dock>{dock}</Dock>}

          <FollowUpSheet
            open={sheet === "followUp"}
            onClose={() => setSheet(null)}
            booking={{
              id: booking.id,
              eventTypeId: booking.event_type_id,
              title: eventName,
              subtitle: booking.invitee_name ?? "Invitee",
              inviteeName: booking.invitee_name,
            }}
            owner={owner}
            pillar={pillar}
          />

          {/* Local sheets (E3 / E4 / E5) */}
          <ApproveDeclineSheet
            open={sheet === "approve"}
            onClose={() => setSheet(null)}
            booking={booking}
            eventName={eventName}
            owner={owner}
            pillar={pillar}
            initialMode={approveMode}
            onDone={refetch}
          />
          <RescheduleReassignSheet
            open={sheet === "reschedule"}
            onClose={() => setSheet(null)}
            booking={booking}
            owner={owner}
            pillar={pillar}
            onDone={refetch}
            assigned={detail.assigned_member}
            candidates={detail.reassign_candidates}
          />
          <CancelRefundSheet
            open={sheet === "cancel"}
            onClose={() => setSheet(null)}
            booking={booking}
            eventName={eventName}
            owner={owner}
            pillar={pillar}
            paid={paid}
            cancelText={detail.cancel_text}
            quoteChoices={detail.quote_visit?.cancel_choices}
            onDone={refetch}
          />
        </>
      )}
    </div>
  );
}

// ── Dock primitives ─────────────────────────────────────────

function Dock({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky bottom-[var(--fab-lift,0px)] z-20 mt-6 flex flex-wrap gap-2.5 border-t border-app-border bg-app-surface/95 py-3 backdrop-blur-md">
      {children}
    </div>
  );
}

type DockTone = "primary" | "ghost" | "ghost-danger";

// Design spec: BtnPrimary always uses PRIMARY = E.blue600 (#0284c7),
// never the owner-pillar accent. pillar param is accepted but not used
// for the primary tone — kept for call-site compatibility.
function dockClass(tone: DockTone, _pillar?: "personal" | "home" | "business") {
  if (tone === "primary") {
    return clsx(PRIMARY_BLUE_CLS.bg, PRIMARY_BLUE_CLS.textOn);
  }
  if (tone === "ghost-danger") {
    return "border border-app-error-light bg-app-surface text-app-error hover:bg-app-error-bg";
  }
  return "border border-app-border bg-app-surface text-app-text-secondary hover:bg-app-hover";
}

function DockButton({
  tone,
  pillar,
  onClick,
  wide,
  children,
}: {
  tone: DockTone;
  pillar?: "personal" | "home" | "business";
  onClick: () => void;
  /** Longer words: more of the row. */
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        wide ? "flex-[1.6]" : "flex-1",
        "inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-bold transition",
        dockClass(tone, pillar),
      )}
    >
      {children}
    </button>
  );
}

function DockLink({
  tone,
  pillar,
  href,
  children,
}: {
  tone: DockTone;
  pillar?: "personal" | "home" | "business";
  href: string;
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      className={clsx(
        "inline-flex h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-bold transition",
        dockClass(tone, pillar),
      )}
    >
      {children}
    </a>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <ShimmerBlock className="h-6 w-2/3 rounded" />
        <ShimmerBlock className="h-4 w-1/2 rounded" />
        <ShimmerBlock className="h-6 w-24 rounded-full" />
      </div>
      {[0, 1, 2].map((i) => (
        <ShimmerBlock key={i} className="h-20 rounded-2xl" />
      ))}
    </div>
  );
}
