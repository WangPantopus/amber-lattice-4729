'use client';

import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Ticket } from 'lucide-react';
import { type businessMoney, getAuthToken, mailCoupons } from '@pantopus/api';
import { apiError } from './money';

/** A coupon taken to a checkout: its id, and the offer it is from (which lets it go when the payer backs out). */
export interface TakenCoupon {
  redemptionId: string;
  deliveryId: string;
  label: string;
}

export type CouponSheet = businessMoney.PaymentSheet & { releaseCoupon?: () => void };

/** Keep cancellation tied to the checkout that created the hold, even if the user changes offers later. */
export function bindCoupon(sheet: businessMoney.PaymentSheet, redemptionId?: string | null, deliveryId?: string | null): CouponSheet {
  const version = sheet.coupon_reservation_version;
  if (!version || !deliveryId || !redemptionId || sheet.quote.coupon?.redemption_id !== redemptionId) return sheet;

  return {
    ...sheet,
    releaseCoupon: () => {
      // A replaced hold belongs to another checkout. Never retry with a newer version.
      void mailCoupons.releaseOffer(deliveryId, version).catch(() => {});
    },
  };
}

/** A code as it is compared: case, spaces, dashes and the business's letters in front don't matter. */
const codeBody = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-8);

/**
 * "Use a coupon" at a checkout: the ones this person or their household saved for this business, and a field for a
 * coupon's code. A code belongs to a saved coupon (there are no other promo codes), so there is nothing to show someone
 * who saved none here. Works with the Mail tab on or off. Every checkout still asks the server what it takes off.
 */
export default function CouponField({ businessId, username, fits, onUse, disabled }: {
  /** Which business: its id, or its username where the page has no id. */
  businessId?: string;
  username?: string | null;
  /** Where the page knows neither: what is being paid for, and whether a coupon can be used on it, asked of the server. */
  fits?: { what: string; check: (coupon: mailCoupons.SavedCoupon) => Promise<boolean> };
  /** Takes it to the checkout. A rejection's words are shown and nothing is taken. */
  onUse: (coupon: TakenCoupon) => Promise<void> | void;
  disabled?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  // Some of them couldn't be asked about.
  const [missed, setMissed] = useState(false);
  const saved = useQuery({
    queryKey: ['coupons', 'saved', businessId ?? username ?? fits?.what ?? ''],
    queryFn: async () => {
      const { coupons } = await mailCoupons.listSaved({ ...(businessId ? { business_id: businessId } : {}), usable: 1 });
      const here = businessId ? coupons : username ? coupons.filter((c) => c.business.username?.toLowerCase() === username.toLowerCase()) : coupons;
      if (!fits) return here;
      // Every saved one is asked about, a dozen at a time.
      const fitting: mailCoupons.SavedCoupon[] = [];
      let failed = false;
      const fitsHere = (coupon: mailCoupons.SavedCoupon) => fits.check(coupon).catch((error) => {
        // Only an answer says that it doesn't fit: a check that failed is told, and can be made again.
        const { status } = apiError(error);
        if (!status || status === 408 || status === 429 || status >= 500) failed = true;
        return false;
      });
      for (let from = 0; from < here.length; from += 12) {
        const some = here.slice(from, from + 12);
        const answers = await Promise.all(some.map(fitsHere));
        fitting.push(...some.filter((_, i) => answers[i]));
      }
      setMissed(failed);
      return fitting;
    },
    enabled: getAuthToken() !== null,
    retry: false,
    // One just used, or let go, is read again each time a checkout opens.
    staleTime: 0,
  });
  const coupons = saved.data ?? [];
  const unread = missed || (fits && saved.isError) ? (
    <p role="status" className="text-xs text-app-text-secondary" data-testid="coupons-unread">
      We couldn’t check your coupons.{' '}
      <button type="button" disabled={disabled || saved.isFetching} onClick={() => void saved.refetch()} className="font-semibold underline disabled:opacity-50">
        {saved.isFetching ? 'Checking…' : 'Try again'}
      </button>
    </p>
  ) : null;
  if (coupons.length === 0) return unread;

  const take = async (coupon: mailCoupons.SavedCoupon) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      await onUse({ redemptionId: coupon.offer_redemption_id, deliveryId: coupon.delivery_id, label: coupon.label });
      setOpen(false);
      setCode('');
    } catch (error) {
      setProblem(apiError(error).message);
    } finally {
      setBusy(false);
    }
  };
  const typed = () => {
    const found = coupons.find((coupon) => coupon.code && codeBody(coupon.code) === codeBody(code));
    if (!found) setProblem(`That isn't the code of a coupon you saved for ${coupons[0].business.name}. Check it and try again.`);
    else if (found.where === 'in_store') setProblem('This coupon is for use in store: show it to the staff.');
    else void take(found);
  };

  if (!open) {
    return (
      <div className="space-y-2">
        <button type="button" disabled={disabled} onClick={() => setOpen(true)} data-testid="use-a-coupon"
          className="flex items-center gap-2 text-sm font-semibold text-app-text underline disabled:opacity-50">
          <Ticket className="h-4 w-4 text-amber-600" aria-hidden />
          {coupons.length === 1 ? `Use your coupon: ${coupons[0].label}` : `Use a coupon (you saved ${coupons.length})`}
        </button>
        {unread}
      </div>
    );
  }
  return (
    <div className="space-y-3 rounded-xl border border-app-border p-3" data-testid="coupon-field">
      <ul className="space-y-2">
        {coupons.map((coupon) => {
          const inStore = coupon.where === 'in_store';
          return (
            <li key={coupon.offer_redemption_id} className="flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-app-text">{coupon.label}</span>
                <span className="block text-xs text-app-text-secondary">{[coupon.min_purchase_text, coupon.status_text, inStore ? coupon.where_text : null].filter(Boolean).join(' · ')}</span>
              </span>
              <button type="button" disabled={disabled || busy || inStore} onClick={() => void take(coupon)} aria-label={`Use ${coupon.label}`}
                className="flex-shrink-0 rounded-lg border border-app-border px-3 py-1.5 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">
                {busy ? 'Checking…' : 'Use'}
              </button>
            </li>
          );
        })}
      </ul>
      {unread}
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); typed(); }}>
        <div className="min-w-0 flex-1">
          <label htmlFor={id} className="mb-1 block text-xs font-medium text-app-text-secondary">Or type its code</label>
          <input id={id} value={code} onChange={(e) => { setCode(e.target.value); setProblem(''); }} autoCapitalize="characters" autoComplete="off" spellCheck={false}
            maxLength={40} placeholder="BO-7K9M-2P4X" className="h-10 w-full rounded-lg border border-app-border bg-app px-3 text-base uppercase text-app-text placeholder:normal-case sm:text-sm" />
        </div>
        <button type="submit" disabled={disabled || busy || codeBody(code).length < 8}
          className="h-10 rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">Apply</button>
      </form>
      {problem && <p role="alert" className="text-sm text-red-600">{problem}</p>}
      <button type="button" onClick={() => { setOpen(false); setProblem(''); }} className="text-xs font-semibold text-app-text-secondary underline">Not now</button>
    </div>
  );
}
