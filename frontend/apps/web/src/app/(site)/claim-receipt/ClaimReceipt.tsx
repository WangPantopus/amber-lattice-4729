'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2 } from 'lucide-react';
import { getAuthToken, guestCheckout } from '@pantopus/api';
import { apiError } from '@/components/money/money';
import ReviewSheet from '@/components/reviews/ReviewSheet';
import StarPicker from '@/components/reviews/StarPicker';
import { renewSignIn } from '@/components/scheduling/public/confirm/renewSignIn';
import { activityHref } from '@/lib/activityHub';
import { authPageHref } from '@/lib/auth-utils';
import { CLAIM_RECEIPT_PATH, dropClaim, keepClaim, pendingClaim, takeClaimFromAddress } from '@/lib/claimReceipt';
import { useMe } from '@/lib/me';
import { Notice, PayShell } from '../pay/PayShell';

const PRIMARY = 'flex h-12 w-full items-center justify-center rounded-xl bg-emerald-600 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50';
const SECONDARY = 'flex h-12 w-full items-center justify-center rounded-xl border border-app-border font-semibold text-app-text hover:bg-app-hover';
// The token can't save anything any more: it isn't kept for another try.
const OVER = new Set(['CLAIM_INVALID', 'CLAIM_EXPIRED', 'ALREADY_CLAIMED', 'OWN_BUSINESS', 'ALREADY_IN_PLAN', 'PROVE_EMAIL']);

/**
 * Saves a guest's purchase to an account: what it was and from whom, then "Save to Pantopus". Signed out, it goes to
 * sign in or sign up and finishes by itself on the way back; signed in, it asks first, since the account this browser
 * is signed in to may be someone else's.
 */
export default function ClaimReceipt() {
  const token = useRef<string | null>(null);
  const [preview, setPreview] = useState<guestCheckout.ClaimPreview | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState<guestCheckout.ClaimResult | null>(null);
  const [problem, setProblem] = useState<{ message: string; over: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [stars, setStars] = useState(0);
  const [reviewed, setReviewed] = useState(false);
  const me = useMe({ enabled: signedIn }).data;

  const fail = useCallback((error: unknown) => {
    const { message, code } = apiError(error);
    const over = Boolean(code && OVER.has(code));
    if (over) dropClaim();
    setProblem({ message, over });
  }, []);

  const save = useCallback(async () => {
    if (!token.current) return;
    setBusy(true);
    setProblem(null);
    // Kept while it is asked for: a sign-in that turns out to have ended comes back here and finishes it.
    keepClaim(token.current, true);
    try {
      setSaved(await guestCheckout.claim(token.current));
      dropClaim();
    } catch (error) {
      // Still here and not off to sign in: it goes back to waiting in this tab alone.
      if ((error as { statusCode?: number } | null)?.statusCode !== 401) keepClaim(token.current, false);
      fail(error);
    } finally {
      setBusy(false);
    }
  }, [fail]);

  const open = useCallback(async () => {
    setLoading(true);
    setProblem(null);
    const fromLink = takeClaimFromAddress();
    if (fromLink) {
      // The same link opened again (a refresh on the way back from sign-in) still finishes by itself.
      const kept = pendingClaim();
      keepClaim(fromLink, kept?.token === fromLink && kept.wanted);
    }
    const pending = pendingClaim();
    token.current = fromLink ?? token.current ?? pending?.token ?? null;
    if (!token.current) { setLoading(false); return; }
    try {
      await renewSignIn().catch(() => false);
      const here = getAuthToken() !== null;
      setSignedIn(here);
      const view = await guestCheckout.previewClaim(token.current);
      setPreview(view);
      // Already saved: for the person who saved it this answers the same, and shows it to them.
      if (here && (pending?.wanted || view.status === 'claimed')) await save();
    } catch (error) {
      fail(error);
    } finally {
      setLoading(false);
    }
  }, [fail, save]);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void open();
  }, [open]);

  const business = saved?.business ?? preview?.business;
  const shell = business ? {
    name: business.name, logo_url: preview?.business?.logo_url ?? null, verified: false, place: null,
  } : null;
  const account = [me?.firstName, me?.lastName].filter(Boolean).join(' ') || me?.email;

  let body;
  if (loading || (busy && !saved && !preview)) {
    body = <p className="text-sm text-app-text-secondary" role="status">Opening your receipt…</p>;
  } else if (saved) {
    body = (
      <section className="space-y-5 rounded-2xl border border-app-border bg-app-surface p-5" data-testid="claim-saved">
        <div className="flex flex-col items-center text-center">
          <CheckCircle2 className="h-12 w-12 text-emerald-600" aria-hidden />
          <h2 className="mt-2 text-lg font-semibold text-app-text" role="status">{saved.text}</h2>
          {preview?.amount_text && <p className="text-sm text-app-text-secondary">{[preview.title, preview.amount_text].filter(Boolean).join(' · ')}</p>}
        </div>
        <Link href={saved.link} className={PRIMARY}>{saved.kind === 'booking' ? 'See your booking' : saved.kind === 'order' ? 'See your order' : 'See your receipt'}</Link>
        <Link href={activityHref('receipts')} className={SECONDARY}>All your receipts</Link>
        {saved.business && saved.review?.eligible && !reviewed && (
          <div className="flex flex-col items-center border-t border-app-border pt-4">
            <p className="text-sm font-semibold text-app-text">{saved.review.prompt || `How was ${saved.business?.name ?? 'it'}?`}</p>
            <StarPicker value={stars} size={30} label={saved.review.prompt || 'How was it?'} onChange={setStars} />
          </div>
        )}
        {stars > 0 && saved.business && saved.review?.eligible && !reviewed && (
          <ReviewSheet businessId={saved.business.id} stars={stars} onClose={() => setStars(0)} onPosted={() => setReviewed(true)}
            opening={{ source: saved.kind, post: saved.review.post, prompt: saved.review.prompt || `How was ${saved.business.name}?`,
              detail_text: preview?.paid_text ?? null, happened_at: '', closes_at: '', paid_customer: true }} />
        )}
      </section>
    );
  } else if (problem) {
    body = (
      <div className="space-y-3">
        <Notice tone={problem.over ? 'warn' : 'error'}>{problem.message}</Notice>
        {problem.over
          ? <Link href={signedIn ? activityHref('receipts') : '/'} className={SECONDARY}>{signedIn ? 'Your receipts' : 'Go to Pantopus'}</Link>
          : <button type="button" disabled={busy} onClick={() => void (preview && signedIn ? save() : open())} className={SECONDARY}>Try again</button>}
      </div>
    );
  } else if (!preview) {
    body = <Notice>Open the “Save to Pantopus” link in your receipt email to save it to your account.</Notice>;
  } else {
    const claimed = preview.status === 'claimed';
    body = (
      <section className="space-y-5 rounded-2xl border border-app-border bg-app-surface p-5">
        <div>
          <h2 className="text-base font-semibold text-app-text">{claimed ? 'This receipt is already saved' : 'Save your receipt to Pantopus'}</h2>
          {preview.title && <p className="mt-1 text-sm text-app-text">{preview.title}</p>}
          {preview.amount_text && <p className="text-2xl font-bold tabular-nums text-app-text">{preview.amount_text}</p>}
          {preview.paid_text && <p className="text-sm text-app-text-secondary">{preview.paid_text}</p>}
        </div>
        {claimed ? <p className="text-sm text-app-text-secondary">Sign in to the account it is saved to, and it is there.</p>
          : <p className="text-sm text-app-text-secondary">Keep it with your other receipts, find the business again, and review it as a paying customer.</p>}
        {signedIn ? (
          <div className="space-y-2">
            <button type="button" disabled={busy} onClick={() => void save()} className={PRIMARY}>{busy ? 'Saving…' : 'Save to Pantopus'}</button>
            {account && <p className="text-center text-xs text-app-text-secondary">It goes to {account}’s account.</p>}
          </div>
        ) : (
          <div className="space-y-3">
            <Link href={authPageHref('/login', CLAIM_RECEIPT_PATH)} onClick={() => token.current && keepClaim(token.current, true)} className={PRIMARY}>
              {claimed ? 'Sign in' : 'Sign in to save it'}
            </Link>
            {!claimed && (
              <Link href={authPageHref('/register', CLAIM_RECEIPT_PATH)} onClick={() => token.current && keepClaim(token.current, true)} className={SECONDARY}>Create an account</Link>
            )}
          </div>
        )}
      </section>
    );
  }
  return <PayShell business={shell}>{body}</PayShell>;
}
