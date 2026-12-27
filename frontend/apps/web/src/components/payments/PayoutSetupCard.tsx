'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Landmark } from 'lucide-react';
import * as api from '@pantopus/api';

type Setup = api.payments.PayoutSetup;
const MAIN = 'inline-flex min-h-[44px] items-center rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-50';

/**
 * "Add your bank account": for somebody who was picked for a paid task, or whose money waits in the wallet. The sentences and
 * the button come from the server, the same for every app. The button leads straight to Stripe's page, and Stripe leads back here
 * (`?payout=back`, or `again` when its page had run out), where Stripe is asked how things stand now.
 */
export default function PayoutSetupCard({ setup, gigId, onReady, className = '' }: { setup?: Setup | null; gigId?: string; onReady?: () => void; className?: string }) {
  const [view, setView] = useState<Setup | null>(setup ?? null);
  const [returned, setReturned] = useState<'asking' | 'ready' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setView(setup ?? null); }, [setup]);

  const ask = useCallback(async () => {
    setReturned('asking');
    setError('');
    try {
      const now = await api.payments.readPayoutSetup(gigId);
      setView(now.payout_setup);
      setReturned(now.ready ? 'ready' : null);
      if (now.ready) onReady?.();
    } catch {
      setReturned(null);
      setError('We couldn’t check with Stripe right now. Reload the page in a moment.');
    }
    // Asked once for each way back: the page's own changes ask nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gigId]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('payout')) return;
    url.searchParams.delete('payout');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    void ask();
  }, [ask]);

  async function open() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      window.location.href = (await api.payments.openPayoutSetup(gigId)).url;
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : 'Stripe can’t be reached right now. Try again in a moment.');
      setBusy(false);
    }
  }
  // Back from Stripe with the browser's Back, the page may come out of its cache with the button still busy.
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => { if (event.persisted) { setBusy(false); void ask(); } };
    window.addEventListener('pageshow', shown);
    return () => window.removeEventListener('pageshow', shown);
  }, [ask]);

  if (returned === 'ready') {
    return (
      <p role="status" data-testid="payout-setup-ready" className={`rounded-xl border border-green-200 bg-green-50 p-4 text-sm font-medium text-green-900 ${className}`}>
        Your bank account is added. What you earn can be paid out to it.
      </p>
    );
  }
  if (!view) return error ? <p role="alert" className={`text-sm text-red-700 ${className}`}>{error}</p> : null;
  return (
    <section aria-label="Getting paid" data-testid="payout-setup" className={`rounded-xl border border-primary-200 bg-primary-50 p-5 ${className}`}>
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-100 text-primary-700" aria-hidden><Landmark className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1 space-y-2">
          <h3 className="font-semibold text-app-text">{returned === 'asking' ? 'Checking with Stripe…' : view.title}</h3>
          <p className="text-sm text-app-text">{view.line}</p>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {view.button && view.action === 'setup' && (
            <button type="button" onClick={() => void open()} disabled={busy || returned === 'asking'} className={MAIN} data-testid="payout-setup-open">{busy ? 'Opening Stripe…' : view.button}</button>
          )}
          {view.button && view.action === 'support' && <Link href="/contact" className={MAIN}>{view.button}</Link>}
        </div>
      </div>
    </section>
  );
}
