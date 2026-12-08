"use client";

import Link from "next/link";
import { Receipt } from "lucide-react";
import type { BookingMoney } from "@pantopus/types";

/** A booking's money in the server's one line, with Pay when the bill for what is left has been sent to this person. */
export default function BookingMoneyLine({ money, canPay = false }: { money: BookingMoney; canPay?: boolean }) {
  const pay = canPay && money.balance_state === "billed" && money.balance_invoice_id;
  return (
    <div className="rounded-xl border border-app-border bg-app-surface px-3.5 py-3" data-testid="booking-money">
      <div className="flex items-start gap-2">
        <Receipt className="mt-0.5 h-4 w-4 shrink-0 text-app-text-secondary" aria-hidden />
        <p className="min-w-0 flex-1 text-sm font-medium text-app-text">{money.text}</p>
      </div>
      {pay && (
        <Link href={`/app/invoice/${encodeURIComponent(money.balance_invoice_id!)}`} data-testid="booking-pay"
          className="mt-2.5 flex h-10 items-center justify-center rounded-lg bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700">
          Pay {money.balance_text}
        </Link>
      )}
    </div>
  );
}
