'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import { mailCoupons } from '@pantopus/api';
import SidePanel from '@/components/business/money/SidePanel';
import { apiError, parseDollars } from '@/components/money/money';

type Result =
  | { kind: 'redeemed'; headline: string; sub: string }
  | { kind: 'already'; headline: string; sub: string }
  | { kind: 'expired'; headline: string; sub: string }
  | { kind: 'refused'; headline: string; sub: string };

/** "12 min ago", "3 h ago", or the day. */
function ago(iso: string | null | undefined): string {
  if (!iso) return '';
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`;
  return `on ${new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

/** What the cashier typed, as the server takes it: a pasted QR text or the typed code. */
function scanBody(entry: string, subtotalCents: number | null): mailCoupons.CouponScanBody {
  const text = entry.trim();
  const extra = subtotalCents != null ? { receipt_subtotal_cents: subtotalCents } : {};
  return text.toLowerCase().startsWith('ptp:cpn:') ? { qr_payload: text, ...extra } : { code: text, ...extra };
}

/**
 * The staff's "Scan coupon" (Wave E, surface 3) on the web: the cashier types the code under the customer's QR, sees
 * what the coupon is before anything is used up, may enter the receipt subtotal, and redeems it once. A phone's
 * camera scan is the apps'; here the code is typed.
 */
export default function ScanCouponPanel({ open, onClose, businessId, businessName }: {
  open: boolean; onClose: () => void; businessId: string; businessName: string;
}) {
  const [entry, setEntry] = useState('');
  const [coupon, setCoupon] = useState<mailCoupons.ScannedCoupon | null>(null);
  const [subtotal, setSubtotal] = useState('');
  const [busy, setBusy] = useState<'lookup' | 'redeem' | null>(null);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const reset = () => { redeeming.current = false; setEntry(''); setCoupon(null); setSubtotal(''); setMessage(''); setResult(null); setBusy(null); };
  useEffect(() => { if (open) { reset(); setTimeout(() => input.current?.focus(), 50); } }, [open]);

  const subtotalCents = subtotal.trim() ? parseDollars(subtotal) : null;
  const subtotalBad = Boolean(subtotal.trim()) && subtotalCents === null;

  const refusal = (error: unknown): boolean => {
    const problem = apiError(error);
    const body = (error as { data?: mailCoupons.CouponError })?.data;
    if (problem.code === 'ALREADY_REDEEMED') {
      setResult({ kind: 'already', headline: `Already redeemed ${ago(body?.redeemed_at)}`.trim(), sub: 'This coupon was used once and cannot be used again.' });
      return true;
    }
    if (problem.code === 'COUPON_EXPIRED' || problem.code === 'OFFER_EXPIRED') {
      setResult({ kind: 'expired', headline: 'Expired', sub: 'This coupon is past its last day.' });
      return true;
    }
    if (problem.code === 'QR_EXPIRED') {
      setMessage('That code is a few minutes old. Ask the customer to show their coupon again, then type the new code.');
      return true;
    }
    return false;
  };

  const showState = (found: mailCoupons.ScannedCoupon): boolean => {
    if (found.state === 'redeemed') {
      setResult({ kind: 'already', headline: `Already redeemed ${ago(found.redeemed_at)}`.trim(), sub: 'This coupon was used once and cannot be used again.' });
      return true;
    }
    if (found.state === 'expired') { setResult({ kind: 'expired', headline: 'Expired', sub: 'This coupon is past its last day.' }); return true; }
    if (found.state !== 'valid') { setResult({ kind: 'refused', headline: found.state_text, sub: found.state === 'in_checkout' ? 'The customer is paying with it on Pantopus right now.' : found.state === 'online_only' ? 'This coupon is for orders on Pantopus only.' : "It can't be used here." }); return true; }
    return false;
  };

  const lookUp = async () => {
    if (!entry.trim() || busy) return;
    setBusy('lookup');
    setMessage('');
    try {
      const { coupon: found } = await mailCoupons.verifyCoupon(businessId, scanBody(entry, null));
      if (!showState(found)) setCoupon(found);
    } catch (error) {
      if (!refusal(error)) setMessage(apiError(error).message);
    } finally {
      setBusy(null);
    }
  };

  // With a subtotal typed, ask the server what comes off, so the cashier sees it before redeeming.
  const redeeming = useRef(false);
  useEffect(() => {
    if (!coupon) return;
    // No subtotal (cleared, or not an amount): what the last one worked out no longer applies.
    if (subtotalCents == null || subtotalCents <= 0) {
      setCoupon((was) => (was && was.discount ? { ...was, discount: null } : was));
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      mailCoupons.verifyCoupon(businessId, scanBody(entry, subtotalCents))
        // A lookup that lands after Redeem was pressed says nothing new: the redeem's own answer stands.
        .then(({ coupon: fresh }) => { if (!cancelled && !redeeming.current && !showState(fresh)) setCoupon(fresh); })
        .catch(() => { /* the redeem says so */ });
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtotalCents, coupon?.redemption_id]);

  const redeem = async () => {
    if (!coupon || busy || subtotalBad) return;
    setBusy('redeem');
    redeeming.current = true;
    setMessage('');
    try {
      const done = await mailCoupons.redeemCoupon(businessId, scanBody(entry, subtotalCents));
      setResult({ kind: 'redeemed', headline: done.headline, sub: `${done.offer.name} · single use, now used up.` });
    } catch (error) {
      if (!refusal(error)) { redeeming.current = false; setMessage(apiError(error).message); }
    } finally {
      setBusy(null);
    }
  };

  const tone = result?.kind === 'redeemed' ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100'
    : result?.kind === 'already' ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100'
      : 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100';
  const Icon = result?.kind === 'redeemed' ? CheckCircle2 : result?.kind === 'already' ? AlertTriangle : XCircle;
  const worked = coupon?.discount && coupon.discount.ok ? coupon.discount : null;
  const blocked = coupon?.discount && !coupon.discount.ok ? coupon.discount : null;

  return (
    <SidePanel open={open} title="Scan coupon" onClose={onClose}>
      <div className="space-y-4" data-testid="scan-coupon">
        {result ? (
          <div className={`flex flex-col items-center rounded-2xl border px-5 py-10 text-center ${tone}`} role="status" data-testid={`scan-result-${result.kind}`}>
            <Icon className="h-14 w-14" aria-hidden="true" />
            <p className="mt-3 text-2xl font-extrabold tabular-nums">{result.headline}</p>
            <p className="mt-1 text-sm">{result.sub}</p>
            <button type="button" onClick={() => { reset(); setTimeout(() => input.current?.focus(), 50); }}
              className="mt-6 min-h-[44px] rounded-xl border border-current px-4 text-sm font-semibold">
              Scan another
            </button>
          </div>
        ) : coupon ? (
          <div className="space-y-4 rounded-2xl border border-emerald-300 bg-app-surface p-4 dark:border-emerald-800" data-testid="scan-confirm">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"><ShieldCheck className="h-5 w-5" aria-hidden="true" /></span>
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">{coupon.state_text}</p>
                <p className="text-lg font-bold leading-snug text-app-text">{coupon.offer.name}</p>
                <p className="text-sm text-app-text-secondary">
                  {coupon.offer.min_purchase_text ? `Minimum purchase ${coupon.offer.min_purchase_text.replace(/ minimum$/i, '')}` : 'No minimum purchase'} · for {businessName}
                </p>
              </div>
            </div>
            <label className="block border-t border-app-border pt-3">
              <span className="mb-1 block text-xs font-medium text-app-text-secondary">Receipt subtotal <span className="font-normal">(optional; shows what comes off and counts the sale)</span></span>
              <div className="flex items-center gap-2">
                <input inputMode="decimal" value={subtotal} onChange={(e) => { setSubtotal(e.target.value); setMessage(''); }} placeholder="$24.50" aria-label="Receipt subtotal"
                  className="h-12 w-36 rounded-xl border border-app-border bg-app px-3 text-lg font-bold tabular-nums text-app-text" />
                {worked ? <span className="text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-300" data-testid="scan-discount">→ {worked.discount_text} off · they pay {worked.net_text}</span> : null}
              </div>
              {subtotalBad ? <span className="mt-1 block text-xs text-red-600">Enter an amount, like 24.50.</span> : null}
              {blocked ? <span className="mt-1 block text-xs font-medium text-amber-800 dark:text-amber-200">{blocked.text}</span> : null}
            </label>
            {message ? <p role="alert" className="text-sm text-red-600">{message}</p> : null}
            <button type="button" onClick={() => void redeem()} disabled={busy !== null || subtotalBad || Boolean(blocked)}
              className="min-h-[52px] w-full rounded-xl bg-emerald-600 text-base font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
              {busy === 'redeem' ? 'Redeeming…' : 'Redeem coupon'}
            </button>
            <button type="button" onClick={reset} disabled={busy !== null} className="w-full text-sm font-semibold text-app-text-secondary hover:text-app-text">Cancel, don&apos;t use it</button>
          </div>
        ) : (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void lookUp(); }}>
            <p className="text-sm text-app-text-secondary">
              Ask the customer to open their coupon and tap <strong className="text-app-text">Show QR</strong>. Type the code under it. Nothing is used up until you confirm.
            </p>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-app-text-secondary">Coupon code</span>
              <input ref={input} value={entry} onChange={(e) => { setEntry(e.target.value); setMessage(''); }} placeholder="BO-7K9M-2P4X" autoCapitalize="characters" autoComplete="off" spellCheck={false}
                className="h-14 w-full rounded-xl border border-app-border bg-app px-4 font-mono text-xl font-bold uppercase tracking-widest text-app-text placeholder:font-normal placeholder:tracking-normal" />
            </label>
            {message ? <p role="alert" className="text-sm text-red-600">{message}</p> : null}
            <button type="submit" disabled={!entry.trim() || busy !== null} className="min-h-[48px] w-full rounded-xl bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
              {busy === 'lookup' ? 'Looking it up…' : 'Look up coupon'}
            </button>
            <p className="text-xs text-app-text-secondary">On a phone, the Pantopus app scans the QR with its camera.</p>
          </form>
        )}
      </div>
    </SidePanel>
  );
}
