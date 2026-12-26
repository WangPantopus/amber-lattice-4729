'use client';

// "Tax appeal" (founder, December 26, 2026): whether the county values a home too high, and what its owner can do about it. Every
// word, and which cards there are, comes from the server (backend/services/taxAppeal.js), so the web and the apps say the same.
//
// Buying the packet is Stripe's own page. It sends the buyer back here with `packet_session`, which the server checks with Stripe
// before the download opens; `packet_cancelled` means they left without paying.

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { taxAppeal } from '@pantopus/api';
import type { TaxAppealAction } from '@pantopus/api/endpoints/taxAppeal';
import PlaceShell from '@/components/place/PlaceShell';
import { DetailHeader, InfoNote, PlaceHomeContext, placeHomeParam } from '@/components/archetypes/place';
import { ShimmerBlock } from '@/components/ui/Shimmer';
import { downloadIcs } from '@/components/hub/around-you/calendar';
import TaxAppealCard, { keyOf } from './TaxAppealCard';
import { TAX_APPEAL_TITLE } from './words';

type Notice = { tone: 'good' | 'plain' | 'bad'; text: string } | null;
const NOTICE_TONES = {
  good: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200',
  plain: 'border-app-border bg-app-surface-muted text-app-text-strong',
  bad: 'border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200',
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const codeOf = (error: unknown) => (error as { code?: string } | null)?.code;
const statusOf = (error: unknown) => (error as { statusCode?: number } | null)?.statusCode;

function Skeleton() {
  return (
    <div role="status" className="space-y-3">
      <span className="sr-only">Loading Tax appeal…</span>
      {[0, 1, 2].map((n) => (
        <div key={n} aria-hidden className="rounded-2xl border border-app-border bg-app-surface p-[18px] shadow-sm">
          <ShimmerBlock className="h-5 w-2/3" /><ShimmerBlock className="mt-3 h-3.5 w-full" /><ShimmerBlock className="mt-2 h-3.5 w-4/5" />
        </div>
      ))}
    </div>
  );
}

export default function TaxAppealPage() {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const homeId = placeHomeParam(params?.get('home'));
  const askedDate = params?.get('notice') ?? '';
  const noticeDate = DATE.test(askedDate) ? askedDate : null;
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const requestId = useRef('');
  const returned = useRef(false);
  const page = useQuery({
    queryKey: ['tax-appeal', homeId, noticeDate],
    queryFn: () => taxAppeal.getTaxAppeal({ homeId, noticeDate }),
    staleTime: 0,
    placeholderData: keepPreviousData,
    retry: (count, error) => ![400, 403, 404].includes(statusOf(error) ?? 0) && count < 2,
  });
  const data = page.data;

  /** This page at another home, or with the date on the person's own notice. */
  const goTo = (home: string | null, date: string | null) => {
    const next = new URLSearchParams({ ...(home ? { home } : {}), ...(date ? { notice: date } : {}) });
    router.replace(`${pathname}${next.size ? `?${next}` : ''}`, { scroll: false });
  };

  // Back from Stripe: take its marks off the address, then have the server check the payment.
  useEffect(() => {
    if (returned.current) return;
    returned.current = true;
    const url = new URL(window.location.href);
    const session = url.searchParams.get('packet_session');
    const cancelled = url.searchParams.get('packet_cancelled');
    if (!session && !cancelled) return;
    url.searchParams.delete('packet_session');
    url.searchParams.delete('packet_cancelled');
    window.history.replaceState(null, '', `${url.pathname}${url.search}`);
    if (!session || !homeId) { setNotice({ tone: 'plain', text: 'You left the payment page. Nothing was charged.' }); return; }
    setBusy('confirm');
    taxAppeal.confirmPacketPurchase(homeId, session)
      .then(({ duplicate }) => setNotice(duplicate
        ? { tone: 'plain', text: 'You already had this packet, so this second payment is on its way back to your card. Your packet is below.' }
        : { tone: 'good', text: 'Payment received. Your packet is ready to download.' }))
      .catch(() => setNotice({ tone: 'bad', text: 'We couldn’t confirm the payment yet. Reload this page in a minute: if it was paid, your packet is here then. You won’t need to pay again.' }))
      .finally(() => { void queryClient.invalidateQueries({ queryKey: ['tax-appeal'] }).finally(() => setBusy(null)); });
    // Runs once, for the address the page was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const buy = async (action: TaxAppealAction) => {
    if (!action.home_id) return;
    setBusy(keyOf(action));
    setNotice(null);
    // One payment page per press, however often the button is clicked while it opens.
    requestId.current = requestId.current || crypto.randomUUID();
    try {
      const { url } = await taxAppeal.startPacketCheckout(action.home_id, requestId.current, noticeDate);
      window.location.assign(url);
    } catch (error) {
      const known = ['APPEAL_PACKET_OWNED', 'APPEAL_PACKET_DATE_PASSED', 'APPEAL_PACKET_NONE'].includes(codeOf(error) ?? '');
      setNotice({ tone: 'bad', text: codeOf(error) === 'APPEAL_PACKET_OWNED' ? 'You already have this packet. It’s below.' : 'The payment page couldn’t be opened. Nothing was charged. Try again.' });
      if (known) void queryClient.invalidateQueries({ queryKey: ['tax-appeal'] });
      requestId.current = '';
      setBusy(null);
    }
  };

  // Back with the browser's own button: the page may come as it was left, with "Opening the payment page…" on it.
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => { if (event.persisted) { requestId.current = ''; setBusy(null); void queryClient.invalidateQueries({ queryKey: ['tax-appeal'] }); } };
    window.addEventListener('pageshow', shown);
    return () => window.removeEventListener('pageshow', shown);
  }, [queryClient]);

  const download = async (action: TaxAppealAction) => {
    if (!action.home_id) return;
    setBusy(keyOf(action));
    setNotice(null);
    try {
      const url = URL.createObjectURL(await taxAppeal.downloadPacket(action.home_id, action.value_year));
      const link = document.createElement('a');
      link.href = url;
      link.download = action.file_name ?? 'property-value-review-packet.pdf';
      link.click();
      // Safari reads the file after the click returns.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setNotice({ tone: 'bad', text: 'The packet couldn’t be downloaded. Try again.' });
    } finally {
      setBusy(null);
    }
  };

  const remind = (action: TaxAppealAction) => {
    if (!action.date) return;
    downloadIcs({
      title: action.title ?? TAX_APPEAL_TITLE, detail: action.detail, url: `${window.location.origin}${pathname}`,
      local: `${action.date}T09:00`, remind: true, starts_at: `${action.date}T09:00:00Z`, ends_at: null, all_day: false, timezone: 'UTC',
    }, `property-tax-${action.date}`);
    setNotice({ tone: 'plain', text: 'Open the file to add the reminder to your calendar.' });
  };

  const problem = page.isError && !data;
  return (
    <PlaceHomeContext.Provider value={homeId}>
      <PlaceShell active="tax-appeal">
        <div data-testid="tax-appeal-page">
          <DetailHeader title={data?.title ?? TAX_APPEAL_TITLE} address={data?.home?.address} addressPending={page.isLoading} />
          <div className="px-4 pb-16 pt-4 sm:px-5">
            {data?.tagline ? <p className="px-1 text-[17px] font-semibold leading-[23px] -tracking-[0.01em] text-app-text">{data.tagline}</p> : null}
            {data && data.homes.length > 1 ? (
              <label className="mt-3 flex flex-wrap items-center gap-2 px-1 text-[13.5px] font-semibold text-app-text-secondary">
                Home
                <select
                  value={data.home?.id ?? ''} onChange={(event) => { setNotice(null); goTo(event.target.value, null); }} data-testid="tax-appeal-home"
                  className="min-h-[44px] max-w-full rounded-xl border border-app-border bg-app-surface px-3 text-[15px] font-medium text-app-text"
                >
                  {data.homes.map((home) => <option key={home.id} value={home.id}>{home.name}</option>)}
                </select>
              </label>
            ) : null}
            {notice ? <div role={notice.tone === 'bad' ? 'alert' : 'status'} className={`mt-4 rounded-2xl border px-4 py-3 text-[14px] leading-[20px] ${NOTICE_TONES[notice.tone]}`} data-testid="tax-appeal-notice">{notice.text}</div> : null}
            {busy === 'confirm' ? <div role="status" className="mt-4 rounded-2xl border border-app-border bg-app-surface-muted px-4 py-3 text-[14px] text-app-text-strong">Checking the payment…</div> : null}
            <div className={data?.tagline || notice || busy === 'confirm' || (data && data.homes.length > 1) ? 'mt-4' : ''}>
              {page.isLoading ? <Skeleton /> : null}
              {problem ? (
                <div role="alert" className="rounded-2xl border border-app-border bg-app-surface p-[18px] shadow-sm">
                  <p className="text-[15px] font-semibold text-app-text">{statusOf(page.error) === 403 ? 'This home isn’t yours to open' : 'Tax appeal couldn’t be loaded'}</p>
                  <p className="mt-1 text-[14px] text-app-text-secondary">{statusOf(page.error) === 403 ? 'Open it for one of your own homes.' : 'Try again in a moment.'}</p>
                  <button type="button" onClick={() => (statusOf(page.error) === 403 ? goTo(null, null) : void page.refetch())} className="mt-3 min-h-[44px] rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700">
                    {statusOf(page.error) === 403 ? 'Open my home' : 'Try again'}
                  </button>
                </div>
              ) : null}
              {data ? (
                <div className={`space-y-3 transition-opacity ${page.isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={page.isPlaceholderData}>
                  {data.cards.map((card) => (
                    <TaxAppealCard key={card.id} card={card} busy={busy} onRemind={remind} onBuy={(action) => void buy(action)} onDownload={(action) => void download(action)} onOwnDate={(date) => goTo(data.home?.id ?? null, date)} />
                  ))}
                  <InfoNote>{data.note}</InfoNote>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </PlaceShell>
    </PlaceHomeContext.Provider>
  );
}
