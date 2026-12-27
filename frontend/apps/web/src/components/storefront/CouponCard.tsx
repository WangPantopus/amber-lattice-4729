'use client';

import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Ticket } from 'lucide-react';
import { getAuthToken, mailCoupons } from '@pantopus/api';
import type { OrderPreview } from '@pantopus/api/endpoints/storefrontOrders';

export interface BagCoupon { deliveryId?: string; code?: string }

/**
 * A mail coupon in the bag: the one this person's household saved for this business is offered, another can be picked or
 * its code typed. The server says what it takes off, or why it can't be used.
 */
export default function CouponCard({ businessId, coupon, answer, checking, onChange }: {
  businessId: string;
  coupon: BagCoupon | null;
  /** The server's word on `coupon`, from the bag's preview. */
  answer: OrderPreview['coupon'] | undefined;
  checking: boolean;
  onChange: (coupon: BagCoupon | null) => void;
}) {
  const id = useId();
  const [typing, setTyping] = useState(false);
  const [code, setCode] = useState('');
  const signedIn = getAuthToken() !== null;
  const saved = useQuery({
    queryKey: ['coupons', 'saved', businessId],
    queryFn: async () => (await mailCoupons.listSaved({ business_id: businessId, usable: 1 })).coupons,
    enabled: signedIn,
    retry: false,
    staleTime: 0,
  });
  const usable = (saved.data ?? []).filter((row) => row.where !== 'in_store');
  const mine = coupon?.deliveryId ? usable.find((row) => row.delivery_id === coupon.deliveryId) : null;

  if (coupon) {
    const applied = answer?.applied === true;
    return (
      <div className={`rounded-xl border p-3 text-sm ${applied || checking ? 'border-violet-200 bg-violet-50' : 'border-amber-200 bg-amber-50'}`} data-testid="bag-coupon">
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2">
            <Ticket className={`h-4 w-4 shrink-0 ${applied || checking ? 'text-violet-700' : 'text-amber-700'}`} aria-hidden />
            <span className="min-w-0 break-words font-semibold text-app-text">
              {applied ? `${answer?.label || mine?.label || 'Coupon'} applied` : checking ? 'Checking your coupon…' : mine?.label || 'Your coupon'}
            </span>
          </span>
          <button type="button" onClick={() => onChange(null)} className="shrink-0 text-xs font-semibold text-app-text underline">Remove</button>
        </div>
        {!applied && !checking && answer?.error && <p role="status" className="mt-1 text-xs text-app-text">{answer.error}</p>}
      </div>
    );
  }
  if (!signedIn) return null;

  return (
    <div className="space-y-2">
      {usable.map((row) => (
        <div key={row.offer_redemption_id} className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-violet-300 bg-violet-50 p-3" data-testid="bag-coupon-offer">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-violet-700"><Ticket className="h-3.5 w-3.5" aria-hidden /> Your mail coupon</p>
            <p className="mt-0.5 break-words text-sm font-semibold text-app-text">{row.label}</p>
            {row.min_purchase_text && <p className="text-xs text-app-text-secondary">{row.min_purchase_text}</p>}
          </div>
          <button type="button" onClick={() => onChange({ deliveryId: row.delivery_id })} aria-label={`Apply ${row.label}`}
            className="h-9 shrink-0 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700">Apply</button>
        </div>
      ))}
      {typing ? (
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) { onChange({ code: code.trim() }); setTyping(false); setCode(''); } }}>
          <div className="min-w-0 flex-1">
            <label htmlFor={id} className="mb-1 block text-xs font-medium text-app-text-secondary">Coupon code</label>
            <input id={id} value={code} autoFocus onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={40} placeholder="BO-7K9M-2P4X"
              className="h-10 w-full rounded-lg border border-app-border bg-app-surface px-3 text-base uppercase text-app-text placeholder:normal-case sm:text-sm" />
          </div>
          <button type="submit" disabled={!code.trim()} className="h-10 rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">Apply</button>
        </form>
      ) : (
        <button type="button" onClick={() => setTyping(true)} className="text-sm font-semibold text-violet-700 hover:underline">Have a coupon code?</button>
      )}
    </div>
  );
}
