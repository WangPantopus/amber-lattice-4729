'use client';

// ID check for someone who lives there (VERIFY2): Stripe photographs the ID and a selfie on its own page, then the
// server compares the name and address with the account and this home. Opened from "Use my ID"; Stripe comes back
// through My Homes (`?id_check=<homeId>`) to this page with `returned=1`. Behind `home_verify_v2`: without version 2
// in verify-options the page only says this way isn't available.

import { useEffect, useRef, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { ChevronLeft, Info, Lock } from 'lucide-react';
import { placeHomeQuery } from '@/components/archetypes/place';
import { shareFailure } from '@/components/home/share/shareFailure';
import { useVerifyOptions, invalidateVerifyOptions } from '@/components/place/fastVerify/useVerifyOptions';
import { identityPage, isVersion2 } from '@/components/place/fastVerify/version2';
import ConfirmWays from '@/components/place/fastVerify/ConfirmWays';
import NoMatch from '@/components/place/fastVerify/NoMatch';
import PrivateAddress from '@/components/place/fastVerify/PrivateAddress';
import { FAST_VERIFY_WORDS, ID_WORDS } from '@/components/place/fastVerify/fastVerifyWords';

const UNAVAILABLE = "This way to confirm isn't available right now. Choose another way.";
const REASON_WORDS: Record<string, string> = {
  ONE_HOME: 'A fast check covers one home. Choose another way to confirm this address.',
  LIMIT: 'Too many tries for now. Try again later, or choose another way.',
};
const EVERY_MS = 3000;
const ROUNDS = 10;

const primaryButton = 'w-full min-h-[52px] rounded-xl bg-primary-600 hover:bg-primary-700 text-white font-semibold text-base disabled:opacity-40 disabled:cursor-not-allowed transition-colors';
const quietButton = 'w-full min-h-[48px] rounded-xl text-primary-600 dark:text-primary-300 font-semibold hover:bg-app-hover';

type View = 'reading' | 'start' | 'checking' | 'slow' | 'try_again' | 'no_match';

export default function VerifyIdPage() {
  const { id: homeId } = useParams<{ id: string }>();
  const router = useRouter();
  const returned = useSearchParams().get('returned') === '1';
  const queryClient = useQueryClient();
  const verify = useVerifyOptions(homeId);
  const options = isVersion2(verify.data) ? verify.data : null;
  const on = !!options;
  const option = options?.options.find((o) => o.id === 'id') ?? null;

  const [view, setView] = useState<View>('reading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [isPrivate, setPrivate] = useState(false);
  const [round, setRound] = useState(0);
  // An answer counts once the person came back from Stripe, or while this page waited for it. Opened afresh, an old
  // answer doesn't stand in for the check they are about to make.
  const waitingFor = useRef(returned);
  const [waitingKey] = useState(() => `pantopus:id-check:${homeId}`);

  useEffect(() => {
    if (!on) return;
    // Left while Stripe was still checking: opening the page again shows how it ended.
    try { if (window.sessionStorage.getItem(waitingKey)) waitingFor.current = true; } catch { /* no storage: only this page remembers */ }
    const remember = (waiting: boolean) => {
      try { if (waiting) window.sessionStorage.setItem(waitingKey, '1'); else window.sessionStorage.removeItem(waitingKey); } catch { /* as above */ }
    };
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (n: number) => {
      const answer = await api.homeVerify.getIdCheck(homeId).catch(() => null);
      if (stopped) return;
      const state = answer?.state;
      if (state === 'processing' || (!answer && waitingFor.current)) {
        waitingFor.current = true;
        remember(true);
        setView(n + 1 < ROUNDS ? 'checking' : 'slow');
        if (n + 1 < ROUNDS) timer = setTimeout(() => { void read(n + 1); }, EVERY_MS);
        return;
      }
      if (answer) remember(false);
      if (state === 'verified' && waitingFor.current) {
        await Promise.all([
          invalidateVerifyOptions(queryClient, homeId),
          queryClient.invalidateQueries({ queryKey: ['place'] }),
          queryClient.invalidateQueries({ queryKey: ['hub'] }),
        ]);
        if (!stopped) router.replace(`/app/place?verified=1&home=${encodeURIComponent(homeId)}`);
        return;
      }
      if (state === 'no_match' && waitingFor.current) {
        void invalidateVerifyOptions(queryClient, homeId);
        setView('no_match');
        return;
      }
      setView(state === 'try_again' ? 'try_again' : 'start');
    };
    void read(0);
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [on, homeId, round, router, queryClient, waitingKey]);

  const place = `/app/place${placeHomeQuery(homeId)}`;
  const start = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const { verification_url: url } = await api.homeVerify.startIdCheck(homeId);
      const page = identityPage(url);
      if (page) { window.location.assign(page); return; }
      waitingFor.current = true;
      setView('checking');
      setRound((n) => n + 1);
    } catch (failure) {
      const { code, message, fromApi } = shareFailure(failure);
      if (code === 'ID_CHECK_PROCESSING') {
        waitingFor.current = true;
        setView('checking');
        setRound((n) => n + 1);
      } else setError(fromApi && message ? message : UNAVAILABLE);
    }
    setBusy(false);
  };
  // Back from Stripe with the browser's own Back button: the page comes back as it was left, button still "Opening…".
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => { if (event.persisted) { setBusy(false); setRound((n) => n + 1); } };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);

  const frame = (body: React.ReactNode) => (
    <main className="mx-auto max-w-xl px-4 py-6 space-y-5 text-app-text" data-testid="verify-id">
      <div className="grid grid-cols-[44px_1fr_44px] items-center">
        <button type="button" aria-label="Back" onClick={() => router.push(place)} className="w-11 h-11 -ml-2 flex items-center justify-center rounded-full text-app-text hover:bg-app-hover">
          <ChevronLeft size={22} strokeWidth={2.25} />
        </button>
        <p className="text-center text-[17px] font-semibold text-app-text">ID check</p>
        <span />
      </div>
      {body}
    </main>
  );
  const open = (href: string) => router.push(href);

  if (verify.loading || (on && view === 'reading')) return frame(<p role="status" className="text-app-text-secondary">Loading…</p>);
  if (isPrivate) return <main className="mx-auto max-w-xl px-4 py-6 text-app-text"><PrivateAddress homeId={homeId} onAdd={open} onBack={() => setPrivate(false)} /></main>;
  if (options && view === 'no_match') return frame(<NoMatch homeId={homeId} options={options} tried="id" onOpen={open} onLeave={() => router.push(place)} />);
  if (options && (view === 'checking' || view === 'slow')) {
    return frame(
      <>
        <div>
          <h1 className="text-[26px] font-bold -tracking-[0.02em] leading-[32px]">{ID_WORDS.title}</h1>
          <p role="status" className="mt-3 flex items-center gap-3 rounded-2xl border border-app-border bg-app-surface p-4 text-[15px]">
            {view === 'checking' ? <span aria-hidden className="h-5 w-5 shrink-0 rounded-full border-2 border-primary-600 border-t-transparent motion-safe:animate-spin" /> : null}
            {ID_WORDS.waiting}
          </p>
        </div>
        {view === 'slow' ? <button type="button" className={primaryButton} onClick={() => { setView('checking'); setRound((n) => n + 1); }}>Check again</button> : null}
        <button type="button" className={quietButton} onClick={() => router.push(place)}>Go to your Place</button>
      </>,
    );
  }

  // A try that Stripe couldn't read goes on with the same check, so only the way itself being closed stops it.
  const closed = !options || (option?.available !== true && view !== 'try_again');
  if (closed) {
    return frame(
      <>
        <p role="status" className="rounded-2xl border border-app-border bg-app-surface p-5 text-[15px]">
          {(option?.reason && REASON_WORDS[option.reason]) || UNAVAILABLE}
        </p>
        {options ? <ConfirmWays homeId={homeId} options={options} without="id" onOpen={open} onPrivate={() => setPrivate(true)} /> : null}
        <button type="button" className={quietButton} onClick={() => router.push(place)}>{FAST_VERIFY_WORDS.notNow}</button>
      </>,
    );
  }

  return frame(
    <>
      <div>
        <h1 className="text-[26px] font-bold -tracking-[0.02em] leading-[32px]">{ID_WORDS.title}</h1>
        <p className="mt-2 text-[15px] leading-[22px] text-app-text-secondary">{ID_WORDS.body}</p>
      </div>
      {view === 'try_again' ? (
        <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-900 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">{ID_WORDS.tryAgain}</p>
      ) : null}
      <p className="flex items-start gap-2 rounded-xl bg-primary-50 dark:bg-primary-950/30 px-3.5 py-3 text-[13.5px] text-primary-800 dark:text-primary-200">
        <Lock size={16} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />{ID_WORDS.kept}
      </p>
      <p className="flex items-start gap-2 text-[13px] text-app-text-secondary">
        <Info size={15} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />Your ID needs to show this address.
      </p>
      {error ? <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-900 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">{error}</p> : null}
      <button type="button" className={primaryButton} disabled={busy} onClick={() => void start()} data-testid="verify-id-start">{busy ? 'Opening…' : ID_WORDS.button}</button>
      <button type="button" className={quietButton} onClick={() => router.push(place)}>{FAST_VERIFY_WORDS.notNow}</button>
    </>,
  );
}
