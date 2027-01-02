"use client";

// What a customer can add to a business's service when they book it, and what a price with add-ons is made of. Every sum
// is the server's.

import clsx from "clsx";
import type { BookingPriceLine, ServiceAddOn } from "@pantopus/types";

/** The ids in a page's address (`add_ons=a,b`). */
export const addOnsIn = (value: string | null | undefined): string[] => [...new Set((value ?? "").split(",").filter(Boolean))];

/** How much longer a visit is with these. */
export const addedMinutes = (offered: ServiceAddOn[], ids: string[]) =>
  offered.reduce((sum, one) => sum + (ids.includes(one.id) ? one.minutes : 0), 0);

export function AddOnChoice({ offered, value, onChange, disabled = false }: {
  offered: ServiceAddOn[];
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  if (!offered.length) return null;
  return (
    <fieldset disabled={disabled} className="min-w-0" data-testid="add-on-choice">
      <legend className="mb-2 px-0.5 text-xs font-semibold text-app-text-secondary">Add to it, if you like</legend>
      <div className="divide-y divide-app-border overflow-hidden rounded-2xl border border-app-border bg-app-surface">
        {offered.map((one) => (
          <label key={one.id} className={clsx("flex min-h-11 items-center gap-3 px-3.5 py-2.5 text-sm text-app-text", disabled ? "opacity-60" : "cursor-pointer hover:bg-app-hover")}>
            <input
              type="checkbox"
              checked={value.includes(one.id)}
              onChange={(e) => onChange(e.target.checked ? [...value, one.id] : value.filter((id) => id !== one.id))}
              className="h-4 w-4 shrink-0 accent-violet-600"
            />
            <span className="min-w-0 flex-1 break-words">
              {one.name}
              {one.minutes_text && <span className="block text-xs text-app-text-secondary">{one.minutes_text}</span>}
            </span>
            <span className="shrink-0 tabular-nums">{one.price_cents ? `+${one.price_text}` : one.price_text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The service, each add-on and a coupon, one under the other. */
export function PriceLines({ lines, className }: { lines: BookingPriceLine[]; className?: string }) {
  return (
    <ul className={clsx("space-y-1", className)} data-testid="price-lines">
      {lines.map((line, i) => (
        <li key={`${line.key}-${i}`} className={clsx("flex justify-between gap-3", line.key === "coupon" && "text-app-success")}>
          <span className="min-w-0 break-words">{line.label}</span>
          <span className="shrink-0 tabular-nums">{line.text}</span>
        </li>
      ))}
    </ul>
  );
}
