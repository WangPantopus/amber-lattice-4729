'use client';

import { useEffect, useRef, useState } from 'react';
import { fetchAuthHeaders, getApiBaseUrl, mailCoupons } from '@pantopus/api';
import { apiError } from '@/components/money/money';

const TICK_MS = 250;
const DEVICE_ID_KEY = 'pantopus.offerReadDeviceId';

/** A stable, non-PII random identifier for this browser profile, used by server-side Earn read anti-fraud checks. */
function webReadDeviceId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const next = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(DEVICE_ID_KEY, next);
    return next;
  } catch {
    return null;
  }
}

export interface OfferReadState {
  /** The offer as the read's start answered it; null until then. */
  offer: mailCoupons.LocalOffer | null;
  /** 'gone': not this person's, taken back, or never there. 'expired': past its last day. */
  problem: 'gone' | 'expired' | 'failed' | null;
  problemText: string;
  loading: boolean;
  /** Foreground time so far, capped at the read's length; drives the Tier E3 ring only. */
  activeMs: number;
  verifiedAfterMs: number;
  /** True only where paid reads are open for this reader and this home has not had its read of this campaign. */
  earnEligible: boolean;
  earnRewardCents: number;
  /** The server's verdict, once the read closed. */
  result: mailCoupons.OfferReadClose | null;
}

const isForeground = () => typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus();

/**
 * One timed read of a Local Offer (Wave E): start when the offer opens, count only time the page is really in the
 * foreground (visible and focused), send the heartbeat the server asks for, and close once the read is long enough
 * (or when the person leaves). The server decides whether it counted; nothing here is shown to the reader unless
 * paid reads are open for them (`earnEligible`).
 */
export default function useOfferRead(deliveryId: string, onOffer?: (offer: mailCoupons.LocalOffer) => void): OfferReadState {
  const [state, setState] = useState<OfferReadState>({
    offer: null, problem: null, problemText: '', loading: true, activeMs: 0, verifiedAfterMs: 8000,
    earnEligible: false, earnRewardCents: 0, result: null,
  });
  const onOfferRef = useRef(onOffer);
  useEffect(() => { onOfferRef.current = onOffer; }, [onOffer]);

  useEffect(() => {
    let cancelled = false;
    let session: mailCoupons.OfferReadStart | null = null;
    let active = 0;
    let last = 0;
    let beats = 0;
    let nextBeatAt = 0;
    let beating = false;
    let closed = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    const close = (unloading = false) => {
      if (closed || !session) return;
      closed = true;
      if (timer) clearInterval(timer);
      const body = { session_id: session.session_id, session_nonce: session.session_nonce, active_time_ms: Math.round(active) };
      if (unloading && typeof fetch === 'function') {
        // Use keepalive: true on pagehide so closing the tab or navigating away does not abort the verified read close.
        const url = `${getApiBaseUrl()}/api/mailbox/v2/offers/${encodeURIComponent(deliveryId)}/read/close`;
        void fetch(url, {
          method: 'POST',
          keepalive: true,
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...fetchAuthHeaders('POST') },
          body: JSON.stringify(body),
        }).catch(() => { /* best effort on unload */ });
        return;
      }
      mailCoupons.closeOfferRead(deliveryId, body)
        .then((result) => { if (!cancelled) setState((s) => ({ ...s, result })); })
        .catch(() => { /* the read simply didn't count */ });
    };

    const beat = () => {
      if (!session || beating || closed) return;
      beating = true;
      mailCoupons.heartbeatOfferRead(deliveryId, { session_id: session.session_id, session_nonce: session.session_nonce })
        .then((answer) => {
          if (answer.counted) { beats += 1; nextBeatAt = active + 2500; }
          else nextBeatAt = active + Math.max(250, answer.retry_after_ms ?? 500);
        })
        .catch(() => { nextBeatAt = active + 1500; })
        .finally(() => { beating = false; });
    };

    const tick = () => {
      if (!session || closed) return;
      const now = performance.now();
      const gap = now - last;
      last = now;
      // Only time in the foreground counts, and a long gap (a sleeping tab) counts for nothing.
      if (isForeground() && gap < TICK_MS * 4) active += gap;
      if (active >= nextBeatAt && isForeground()) beat();
      const target = session.verified_after_ms;
      if (!cancelled) setState((s) => (s.activeMs >= target ? s : { ...s, activeMs: Math.min(active, target) }));
      // Long enough, with its heartbeat: close now, while the offer is still on screen. The margin covers the
      // server's own clock starting a moment after ours.
      if (active >= target + 400 && beats >= 1) close();
    };

    // Started a tick late so a development double-mount doesn't open two reads.
    const begin = setTimeout(() => {
      mailCoupons.startOfferRead(deliveryId, { platform: 'web', device_id: webReadDeviceId() })
        .then((start) => {
          if (cancelled) {
            // Left before it opened: close the read we just opened.
            session = start;
            close();
            return;
          }
          session = start;
          last = performance.now();
          nextBeatAt = start.heartbeat_after_ms + 150;
          onOfferRef.current?.(start.offer);
          setState((s) => ({
            ...s, offer: start.offer, loading: false, verifiedAfterMs: start.verified_after_ms,
            earnEligible: start.earn_eligible, earnRewardCents: start.earn_reward_cents,
          }));
          timer = setInterval(tick, TICK_MS);
        })
        .catch(async (error) => {
          if (cancelled) return;
          const problem = apiError(error);
          // An expired offer still opens (read-only); anything else we could not open.
          if (problem.code === 'OFFER_EXPIRED') {
            try {
              const { offer } = await mailCoupons.getOffer(deliveryId);
              if (!cancelled) { onOfferRef.current?.(offer); setState((s) => ({ ...s, offer, loading: false, problem: 'expired' })); }
              return;
            } catch { /* falls through */ }
          }
          const gone = problem.status === 404 || problem.code === 'OFFER_NOT_FOUND' || problem.code === 'OFFER_EXPIRED';
          setState((s) => ({ ...s, loading: false, problem: gone ? 'gone' : 'failed', problemText: problem.message }));
        });
    }, 0);

    const onHide = () => { if (document.visibilityState === 'hidden') last = performance.now(); };
    const onPageHide = () => close(true);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      cancelled = true;
      clearTimeout(begin);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      close(false);
      if (timer) clearInterval(timer);
    };
  }, [deliveryId]);

  return state;
}
