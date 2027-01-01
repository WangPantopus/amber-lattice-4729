'use client';

// "Someone confirmed they own your home" (VERIFY2): what the people at a home see when an owner's 7 days start, and
// where they can say it isn't right. The server answers 404 to anyone else, so nobody learns of a claim here. It
// never names the person, and never says who objected.

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { OwnerObjectionReason } from '@pantopus/api';
import { ChevronLeft, CheckCircle2, Home } from 'lucide-react';
import ErrorState from '@/components/ui/ErrorState';
import { IconTile, placeHomeQuery } from '@/components/archetypes/place';
import { failureMessage } from '@/components/home/share/shareFailure';
import { myHomesQuery } from '@/lib/myHomes';
import { NOTICE_WORDS, homeLine, verifiedDay } from '@/components/place/fastVerify/fastVerifyWords';

const NOTE_MAX = 500;
const primaryButton = 'w-full min-h-[52px] rounded-xl bg-primary-600 hover:bg-primary-700 text-white font-semibold text-base disabled:opacity-40 disabled:cursor-not-allowed transition-colors';
const outlineButton = 'w-full min-h-[52px] rounded-xl border border-app-border bg-app-surface text-app-text font-semibold text-base hover:bg-app-hover transition-colors';

export default function OwnerNoticePage() {
  const { id: homeId } = useParams<{ id: string }>();
  const claimId = useSearchParams().get('claim') ?? '';
  const router = useRouter();
  const queryClient = useQueryClient();
  const noticeKey = ['homeVerify', 'ownerNotice', homeId, claimId];
  const notice = useQuery({
    queryKey: noticeKey,
    queryFn: () => api.homeVerify.getOwnerNotice(homeId, claimId),
    enabled: !!claimId,
    retry: false,
  });
  const homes = useQuery(myHomesQuery());
  const address = homeLine(homes.data?.homes.find((home) => home.id === homeId)) || 'your home';

  const [objecting, setObjecting] = useState(false);
  const [reason, setReason] = useState<OwnerObjectionReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const place = `/app/place${placeHomeQuery(homeId)}`;
  const send = async () => {
    if (busy || !reason) return;
    setBusy(true); setError('');
    try {
      await api.homeVerify.objectToOwner(homeId, claimId, { reason, ...(note.trim() ? { note: note.trim() } : {}) });
      setSent(true);
      void queryClient.invalidateQueries({ queryKey: noticeKey });
    } catch (failure) {
      setError(failureMessage(failure, 'This couldn’t be sent. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const frame = (body: React.ReactNode) => (
    <main className="mx-auto max-w-xl px-4 py-6 space-y-5 text-app-text" data-testid="owner-notice">
      <button
        type="button"
        aria-label="Back"
        onClick={() => { if (objecting && !sent) { setObjecting(false); setError(''); } else router.push(place); }}
        className="w-11 h-11 -ml-2 flex items-center justify-center rounded-full text-app-text hover:bg-app-hover"
      >
        <ChevronLeft size={22} strokeWidth={2.25} />
      </button>
      {body}
    </main>
  );

  if (claimId && notice.isPending) return frame(<p role="status" className="text-app-text-secondary">Loading…</p>);
  if (sent || notice.data?.state === 'objected') {
    return frame(
      <>
        <div role="status" className="flex items-start gap-3 rounded-2xl border border-app-border bg-app-surface p-5">
          <CheckCircle2 size={22} strokeWidth={2.25} aria-hidden className="mt-0.5 shrink-0 text-app-home" />
          <p className="text-[16px] leading-[23px]">{sent ? NOTICE_WORDS.after : NOTICE_WORDS.withPerson}</p>
        </div>
        <Link href={place} className={`${primaryButton} flex items-center justify-center`}>Go to your Place</Link>
      </>,
    );
  }
  const status = (notice.error as { statusCode?: number } | null)?.statusCode;
  if (notice.isError && status !== 404) {
    return frame(<ErrorState message="We couldn't load this notice. Check your connection and try again." onRetry={() => void notice.refetch()} />);
  }
  if (!notice.data || notice.data.state !== 'waiting') {
    return frame(
      <>
        <p role="status" className="rounded-2xl border border-app-border bg-app-surface p-5 text-[15px]">
          {notice.data ? "This is settled. There's nothing for you to do." : "This notice isn't available any more."}
        </p>
        <Link href={place} className={`${primaryButton} flex items-center justify-center`}>Go to your Place</Link>
      </>,
    );
  }

  const day = verifiedDay(notice.data.opens_at);
  if (objecting) {
    return frame(
      <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="space-y-5">
        <h1 className="text-[24px] font-bold -tracking-[0.02em] leading-[30px]">{NOTICE_WORDS.notRight}</h1>
        <fieldset className="overflow-hidden rounded-2xl border border-app-border bg-app-surface">
          <legend className="sr-only">What isn&apos;t right</legend>
          {NOTICE_WORDS.reasons.map((row, i) => (
            <label key={row.id} className={`flex min-h-[52px] cursor-pointer items-center gap-3 px-4 py-3 text-[15px] hover:bg-app-hover ${i > 0 ? 'border-t border-app-border-subtle' : ''}`}>
              <input type="radio" name="reason" value={row.id} checked={reason === row.id} onChange={() => { setReason(row.id); setError(''); }} className="h-5 w-5 shrink-0 accent-primary-600" />
              {row.label}
            </label>
          ))}
        </fieldset>
        <label className="block text-sm font-medium text-app-text-strong">
          Anything we should know? (optional)
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={NOTE_MAX}
            rows={3}
            className="mt-1.5 w-full rounded-xl border border-app-border bg-app-surface px-4 py-3 text-[16px] text-app-text focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </label>
        {error ? <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-900 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">{error}</p> : null}
        <button type="submit" disabled={!reason || busy} className={primaryButton}>{busy ? 'Sending…' : 'Send'}</button>
      </form>,
    );
  }
  return frame(
    <>
      <div>
        <IconTile icon={Home} tone="home" size={44} />
        <h1 className="mt-4 text-[26px] font-bold -tracking-[0.02em] leading-[32px]">{NOTICE_WORDS.title}</h1>
        <p className="mt-2 text-[15px] leading-[22px] text-app-text-secondary">
          Their ID matches the county&apos;s owner of record for <strong className="font-semibold text-app-text">{address}</strong>.
          {day ? <> Their owner tools open on <strong className="font-semibold text-app-text">{day}</strong>.</> : null} Tell us if that isn&apos;t right.
        </p>
      </div>
      <button type="button" className={primaryButton} onClick={() => router.push(place)}>{NOTICE_WORDS.fine}</button>
      <button type="button" className={outlineButton} onClick={() => setObjecting(true)}>{NOTICE_WORDS.notRight}</button>
    </>,
  );
}
