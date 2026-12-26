'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Info, X } from 'lucide-react';
import { mailCoupons } from '@pantopus/api';
import SidePanel from '@/components/business/money/SidePanel';
import { apiError, formatCents, parseDollars } from '@/components/money/money';

/** What the cashier typed, as the server takes it: a pasted QR text or the typed code. */
function scanBody(entry: string, subtotalCents: number | null): mailCoupons.CouponScanBody {
  const text = entry.trim();
  const extra = subtotalCents != null ? { receipt_subtotal_cents: subtotalCents } : {};
  return text.toLowerCase().startsWith('ptp:cpn:') ? { qr_payload: text, ...extra } : { code: text, ...extra };
}

const wholeDollars = (cents: number) => formatCents(cents).replace(/\.00$/, '');
/** The days a coupon's times mean are the business's; the server sends the last moment of the last one. */
const lastDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

const quiet = 'inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-app-border-strong bg-app-surface px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';
const primary = 'inline-flex min-h-[48px] w-full items-center justify-center rounded-lg bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700 disabled:opacity-50';
const card = 'rounded-xl border border-app-border bg-app-surface p-4';

/**
 * The staff's "Scan coupon" on the web: the cashier types the code under the customer's QR, sees what the coupon is before
 * anything is used up, taps what was spent (or types it, or leaves it out), and uses it once. Why a coupon can't be used is
 * said in the server's words, the same on every app. A phone's camera scan is the apps'; here the code is typed.
 */
export default function ScanCouponPanel({ open, onClose, businessId, businessName }: {
  open: boolean; onClose: () => void; businessId: string; businessName: string;
}) {
  const [entry, setEntry] = useState('');
  const [coupon, setCoupon] = useState<mailCoupons.ScannedCoupon | null>(null);
  const [subtotal, setSubtotal] = useState('');
  const [busy, setBusy] = useState<'lookup' | 'redeem' | null>(null);
  const [message, setMessage] = useState('');
  const [refused, setRefused] = useState<mailCoupons.CounterRefusal | null>(null);
  const [done, setDone] = useState<{ headline: string; sub: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const amountInput = useRef<HTMLInputElement>(null);
  const redeeming = useRef(false);
  // Each new screen takes the keyboard to its first words, which a screen reader then says.
  const words = useRef<HTMLParagraphElement>(null);
  const screen = done ? 'done' : refused ? `refused:${refused.kind}` : coupon ? `coupon:${coupon.redemption_id}` : 'code';
  useEffect(() => { if (screen !== 'code') words.current?.focus(); }, [screen]);

  const reset = () => { redeeming.current = false; setEntry(''); setCoupon(null); setSubtotal(''); setMessage(''); setRefused(null); setDone(null); setBusy(null); };
  const again = () => { reset(); setTimeout(() => input.current?.focus(), 50); };
  useEffect(() => { if (open) { reset(); setTimeout(() => input.current?.focus(), 50); } }, [open]);

  const subtotalCents = subtotal.trim() ? parseDollars(subtotal) : null;
  const subtotalBad = Boolean(subtotal.trim()) && subtotalCents === null;

  /** A refusal goes on screen in the server's words; anything else (no connection, say) is a line under the button. */
  const failed = (error: unknown) => {
    redeeming.current = false;
    const refusal = (error as { data?: mailCoupons.CouponError })?.data?.refusal;
    if (refusal) setRefused(refusal);
    else setMessage(apiError(error).message);
  };

  const lookUp = async () => {
    if (!entry.trim() || busy) return;
    setBusy('lookup');
    setMessage('');
    try {
      const { coupon: found } = await mailCoupons.verifyCoupon(businessId, scanBody(entry, null));
      if (found.state === 'valid') { setCoupon(found); setRefused(null); }
      // An older server names no refusal: its own word for the state.
      else setRefused(found.refusal ?? { kind: found.state, title: found.state_text, body: "It can't be used here.", button: 'Scan another' });
    } catch (error) {
      failed(error);
    } finally {
      setBusy(null);
    }
  };

  // With an amount, ask the server what comes off, so the cashier sees it before using the coupon.
  useEffect(() => {
    if (!coupon) return;
    // No amount (cleared, or not one yet): what the last one worked out no longer applies.
    if (subtotalCents == null || subtotalCents <= 0) {
      setCoupon((was) => (was && was.discount ? { ...was, discount: null } : was));
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      mailCoupons.verifyCoupon(businessId, scanBody(entry, subtotalCents))
        // An answer that lands after "Use this coupon" was pressed says nothing new: that one's own answer stands.
        .then(({ coupon: fresh }) => {
          if (cancelled || redeeming.current) return;
          if (fresh.state === 'valid') setCoupon(fresh);
          else if (fresh.refusal) setRefused(fresh.refusal);
        })
        .catch(() => { /* "Use this coupon" says so */ });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtotalCents, coupon?.redemption_id]);

  const redeem = async () => {
    if (!coupon || busy || subtotalBad) return;
    setBusy('redeem');
    redeeming.current = true;
    setMessage('');
    try {
      const used = await mailCoupons.redeemCoupon(businessId, scanBody(entry, subtotalCents));
      setDone({ headline: used.headline, sub: `${used.offer.name} · single use, now used up.` });
    } catch (error) {
      failed(error);
    } finally {
      setBusy(null);
    }
  };

  /** Too small a purchase goes back to the amount, one in a checkout is looked up again, and the rest start over. */
  const goOn = () => {
    if (refused?.kind === 'min_purchase' && coupon) {
      setRefused(null); setSubtotal('');
      setTimeout(() => amountInput.current?.focus(), 50);
    } else if (refused?.kind === 'in_checkout') { setCoupon(null); setSubtotal(''); void lookUp(); } else again();
  };

  const worked = coupon?.discount && coupon.discount.ok ? coupon.discount : null;
  const blocked = coupon?.discount && !coupon.discount.ok ? coupon.discount : null;
  const amounts = coupon?.usual_amounts_cents ?? [];
  // A free item or a two-for-one names no price, so nothing is worked out from the amount: it only counts the sale.
  const priced = coupon?.offer.discount_type === 'percentage' || coupon?.offer.discount_type === 'fixed';

  return (
    <SidePanel open={open} title="Scan coupon" onClose={onClose}>
      <div className="space-y-3" data-testid="scan-coupon">
        {done ? (
          <div className="flex flex-col items-center rounded-2xl border border-app-success-light bg-app-success-bg px-5 py-10 text-center" data-testid="scan-result-redeemed">
            <CheckCircle2 className="h-14 w-14 text-app-success" aria-hidden="true" />
            <p ref={words} tabIndex={-1} className="mt-3 text-2xl font-extrabold outline-none tabular-nums text-app-success">{done.headline}</p>
            <p className="mt-1 text-sm text-app-text">{done.sub}</p>
            <button type="button" onClick={again} className={`${quiet} mt-6`}>Scan another</button>
          </div>
        ) : refused ? (
          <div className={`${card} space-y-2.5`} data-testid={`scan-refused-${refused.kind}`}>
            <p ref={words} tabIndex={-1} className="flex items-start gap-2.5 text-[17px] font-bold leading-snug text-app-error outline-none"><X className="mt-0.5 h-5 w-5 flex-shrink-0" aria-hidden="true" />{refused.title}</p>
            <p className="text-sm leading-6 text-app-text">{refused.body}</p>
            {message ? <p className="text-sm text-app-error">{message}</p> : null}
            <button type="button" onClick={goOn} disabled={busy !== null} className={quiet}>{busy === 'lookup' ? 'Looking it up…' : refused.button}</button>
          </div>
        ) : coupon ? (
          <div className="space-y-3" data-testid="scan-confirm">
            <div className={`${card} space-y-1.5`}>
              <p ref={words} tabIndex={-1} className="flex items-center gap-2.5 text-[17px] font-bold text-app-success outline-none"><Check className="h-5 w-5 flex-shrink-0" aria-hidden="true" />This coupon is good</p>
              <p className="text-lg font-bold leading-snug text-app-text">{coupon.offer.name}</p>
              <p className="text-[13px] text-app-text-secondary">
                {['One use', `through ${lastDay(coupon.offer.expires_at)}`, coupon.offer.min_purchase_text ? `${coupon.offer.min_purchase_text} minimum` : null, `for ${businessName}`].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div className={`${card} space-y-3`}>
              <p id="scan-spent" className="text-base font-bold leading-snug text-app-text">What did they spend, before the discount?</p>
              {amounts.length ? (
                <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${amounts.length}, minmax(0, 1fr))` }} role="group" aria-labelledby="scan-spent">
                  {amounts.map((cents) => {
                    const on = subtotalCents === cents;
                    return (
                      <button key={cents} type="button" aria-pressed={on} onClick={() => { setSubtotal(on ? '' : (cents / 100).toFixed(2)); setMessage(''); }}
                        className={`min-h-[48px] rounded-lg border text-base font-bold tabular-nums ${on ? 'border-primary-600 bg-primary-50 text-primary-700 dark:bg-primary-950/40' : 'border-app-border-strong bg-app-surface text-app-text hover:bg-app-hover'}`}>
                        {wholeDollars(cents)}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              <label className="block">
                <span className="mb-1 block text-[13px] font-semibold text-app-text">{amounts.length ? 'Exact amount' : 'The amount'}</span>
                <input ref={amountInput} inputMode="decimal" value={subtotal} onChange={(e) => { setSubtotal(e.target.value); setMessage(''); }} placeholder="$0.00"
                  className="h-12 w-full rounded-lg border border-app-border-strong bg-app-surface px-3 text-base tabular-nums text-app-text placeholder:text-app-text-muted" />
              </label>
              <p className="text-[13px] leading-5" aria-live="polite">
                {subtotalBad ? <span className="font-medium text-app-error">Enter an amount, like 24.50.</span>
                  : worked ? <span className="text-sm font-semibold tabular-nums text-app-success" data-testid="scan-discount">{worked.discount_text} off. They pay {worked.net_text}.</span>
                    : blocked ? <span className="font-medium text-app-warning">{blocked.refusal?.body ?? blocked.text}</span>
                      : <span className="text-app-text-secondary">{priced ? (amounts.length ? 'Pick one and the discount shows here.' : 'Type it and the discount shows here.') : 'It counts the sale in your results.'}</span>}
              </p>
            </div>
            {message ? <p role="alert" className="text-sm text-app-error">{message}</p> : null}
            <button type="button" onClick={() => void redeem()} disabled={busy !== null || subtotalBad} className={primary}>
              {busy === 'redeem' ? 'Using it…' : 'Use this coupon'}
            </button>
            <button type="button" onClick={again} disabled={busy !== null} className="min-h-[40px] w-full text-sm font-semibold text-app-text-secondary hover:text-app-text">Cancel, don&apos;t use it</button>
            <p className="flex items-start gap-2 text-[13px] leading-5 text-app-text-secondary">
              <Info className="mt-[3px] h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
              <span>It works without an amount too. With one, your results are closer to the truth.{amounts.length ? ` The ${amounts.length === 1 ? 'amount comes' : amounts.length === 2 ? 'two amounts come' : 'three amounts come'} from your usual sales.` : ''}</span>
            </p>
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
            {message ? <p role="alert" className="text-sm text-app-error">{message}</p> : null}
            <button type="submit" disabled={!entry.trim() || busy !== null} className={primary}>
              {busy === 'lookup' ? 'Looking it up…' : 'Look up coupon'}
            </button>
            <p className="text-xs text-app-text-secondary">On a phone, the Pantopus app scans the QR with its camera.</p>
          </form>
        )}
      </div>
    </SidePanel>
  );
}
