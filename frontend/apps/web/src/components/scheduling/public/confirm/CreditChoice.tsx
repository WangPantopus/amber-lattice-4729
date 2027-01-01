"use client";

// Paying for a booking with a session of a package the customer already bought, or by card as usual.

import clsx from "clsx";
import { Ticket } from "lucide-react";
import type { MyPackageCredit } from "@pantopus/types";
import { pillarTokens, type Pillar } from "@/components/scheduling";
import { creditName, creditProgress } from "@/components/scheduling/packages/credits";

export default function CreditChoice({
  credits,
  value,
  onChange,
  otherText,
  pillar,
  disabled,
}: {
  credits: MyPackageCredit[];
  /** The credit used, or null to pay the usual way. */
  value: string | null;
  onChange: (id: string | null) => void;
  /** The usual way, in words ("Pay $60.00 now"). */
  otherText: string;
  pillar: Pillar;
  disabled?: boolean;
}) {
  if (credits.length === 0) return null;
  const tk = pillarTokens(pillar);
  const choices = [
    ...credits.map((credit) => {
      const { left, total } = creditProgress(credit);
      return { id: credit.id as string | null, title: "Use 1 session", detail: `${creditName(credit)} · ${left} of ${total} left` };
    }),
    { id: null, title: otherText, detail: null },
  ];
  return (
    <fieldset disabled={disabled} data-testid="credit-choice">
      <legend className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-app-text-secondary">How to pay</legend>
      <div className="overflow-hidden rounded-xl border border-app-border bg-app-surface">
        {choices.map((choice) => (
          <label key={choice.id ?? "pay"} className="flex cursor-pointer items-center gap-3 border-b border-app-border-subtle px-3.5 py-3 last:border-b-0 hover:bg-app-hover">
            <input type="radio" name="booking-credit" checked={value === choice.id} onChange={() => onChange(choice.id)} className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold text-app-text">{choice.title}</span>
              {choice.detail && <span className="block break-words text-[11.5px] text-app-text-secondary">{choice.detail}</span>}
            </span>
            {choice.id && <Ticket className={clsx("h-4 w-4 shrink-0", tk.text)} aria-hidden />}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
