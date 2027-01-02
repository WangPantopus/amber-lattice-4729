// W6 · D2 — the money block on the review/checkout step. Mirrors the A09.4
// Invoice totals: a line-item row, a hero total in the host pillar accent, and
// (for deposits) a "Due now / After your visit" split. The public payload
// only exposes price_cents + deposit_cents, so we render those honestly — no
// fabricated service-fee / tax rows. One paid for after the visit shows its
// price and that; one that costs nothing has no money block.

"use client";

import clsx from "clsx";
import type { BookingPriceLine, PublicEventType } from "@pantopus/types";
import { pillarTokens, type Pillar } from "@/components/scheduling";
import { PriceLines } from "@/components/scheduling/AddOns";
import { balanceText, formatCents, payNowText, priceMode } from "./confirmUtils";

function Overline({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-app-text-secondary">
      {children}
    </p>
  );
}

export default function ReviewSummary({
  eventType,
  lineLabel,
  pillar,
  coupon,
  creditName = null,
  lines,
}: {
  /** With add-ons: the service and each of them, before a coupon. */
  lines?: BookingPriceLine[];
  /** The package a session of which pays for it: nothing is paid. */
  creditName?: string | null;
  /** A mail coupon taken off the service (Wave E): `eventType` is already priced less it. */
  coupon?: { label: string; discountCents: number; listCents: number } | null;
  eventType: PublicEventType;
  /** e.g. "Intro call · 30 min". */
  lineLabel: string;
  pillar: Pillar;
}) {
  const mode = priceMode(eventType);
  // The first is the service itself, said with its length.
  const parts = lines?.map((line, i) => (i ? line : { ...line, label: lineLabel }));
  if (creditName) {
    return (
      <section data-testid="price-credit">
        <Overline>Price</Overline>
        <div className="rounded-xl border border-app-border bg-app-surface-muted px-3.5 py-3">
          <div className="flex justify-between gap-3 text-[12.5px] font-semibold text-app-text">
            <span className="min-w-0 break-words">{lineLabel}</span>
            <span className="shrink-0">1 session</span>
          </div>
          <p className="mt-1 text-xs text-app-text-secondary">From your {creditName}. Nothing to pay.</p>
        </div>
      </section>
    );
  }
  if (mode === "free") {
    if (!eventType.price_text && !eventType.pay_text) return null;
    return (
      <section data-testid="price-later">
        <Overline>Price</Overline>
        <div className="rounded-xl border border-app-border bg-app-surface-muted px-3.5 py-3">
          {parts && <PriceLines lines={parts} className="mb-2 border-b border-app-border pb-2 text-[12.5px] text-app-text" />}
          {eventType.price_text && (
            <div className="flex justify-between gap-3 text-[12.5px] font-semibold text-app-text">
              <span className="min-w-0 break-words">{parts ? "Total" : lineLabel}</span>
              <span className="shrink-0 tabular-nums">{eventType.price_text}</span>
            </div>
          )}
          {eventType.pay_text && <p className={clsx("text-xs text-app-text-secondary", eventType.price_text && "mt-1")}>{eventType.pay_text}</p>}
        </div>
      </section>
    );
  }

  const tk = pillarTokens(pillar);

  return (
    <section>
      <Overline>Price</Overline>
      <div className="overflow-hidden rounded-xl border border-app-border bg-app-surface">
        <div className="bg-app-surface-muted px-3.5 py-2.5">
          {parts ? <PriceLines lines={parts} className="py-1 text-[12.5px] font-semibold text-app-text" /> : (
            <div className="flex justify-between py-1 text-[12.5px] font-semibold text-app-text">
              <span>{lineLabel}</span>
              <span className="tabular-nums">{formatCents(coupon ? coupon.listCents : eventType.price_cents, eventType.currency)}</span>
            </div>
          )}
          {coupon ? (
            <div className="flex justify-between gap-3 py-1 text-[12.5px] font-semibold text-app-success" data-testid="booking-coupon-line">
              <span className="min-w-0 break-words">Coupon · {coupon.label}</span>
              <span className="shrink-0 tabular-nums">−{formatCents(coupon.discountCents, eventType.currency)}</span>
            </div>
          ) : null}

          <div className="my-2 h-px bg-app-border" />

          {mode === "full" ? (
            <div className="flex items-baseline justify-between py-0.5">
              <span className="text-[13px] font-bold text-app-text">Total</span>
              <span
                className={clsx(
                  "text-[22px] font-extrabold tabular-nums tracking-tight",
                  tk.text,
                )}
              >
                {payNowText(eventType)}
              </span>
            </div>
          ) : (
            <div className="space-y-1.5 py-0.5">
              <div className="flex items-baseline justify-between">
                <span className="text-[13px] font-bold text-app-text">
                  Due now
                </span>
                <span
                  className={clsx(
                    "text-[22px] font-extrabold tabular-nums tracking-tight",
                    tk.text,
                  )}
                >
                  {payNowText(eventType)}
                </span>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-[11.5px] font-medium text-app-text-secondary">
                  After your visit
                </span>
                <span className="text-[13px] font-semibold tabular-nums text-app-text-strong">
                  {balanceText(eventType)}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* A card that is only held until the business says yes has its own line below. */}
      {mode === "deposit" && !eventType.requires_approval && (
        <p className="mt-2 text-[11px] leading-4 text-app-text-secondary">
          You pay a{" "}
          <b className="font-bold text-app-text-strong">
            {payNowText(eventType)} deposit
          </b>{" "}
          now. The rest is after your visit.
        </p>
      )}
    </section>
  );
}
