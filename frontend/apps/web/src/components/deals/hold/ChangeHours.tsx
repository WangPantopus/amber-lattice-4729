'use client';

// "Change hours": the hours of what they allowed, read, chosen, and allowed anew as the first time (20-hold-hours-contract.md, section 3). The server puts a
// new permission in the place of the old one; the card, the limits and the end stay as they were.

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { dealHolds } from '@pantopus/api';
import { useOnlineStatus } from '@/components/map/OfflineIndicator';
import Link from '@/components/takenCareOf/OnlineLink';
import { CouldNotLoad, PageFrame, RowsWaiting, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { toast } from '@/components/ui/toast-store';
import { useItemDeals } from '@/lib/takenCareOf';
import { useDealsChanged } from '../DealControls';
import { useDealPage } from '../guard';
import { DEAL_KEY } from '../keys';
import { InfoCard } from '../parts';
import { dealPath } from '../paths';
import { NOT_CONFIRMED, NOT_LOADED, OFFLINE_NOT_SENT, codeOf, isRefusal, reasonOf, statusOf } from '../words';
import ExactWords from './ExactWords';
import HoursFields, { bareHours, hoursText, sameHours } from './HoursFields';
import { hoursPath } from './paths';

function Hours({ dealId, now, notice, onNotice, onAgain, onLeave }: { dealId: string; now: dealHolds.HoldHoursNow; notice: string | null; onNotice: (words: string | null) => void; onAgain: () => Promise<dealHolds.HoldHoursNow | null>; onLeave: () => void }) {
  const client = useQueryClient();
  const changed = useDealsChanged();
  const offline = !useOnlineStatus().isOnline;
  const [hours, setHours] = useState(() => bareHours(now.hours));
  const [words, setWords] = useState<{ choice: dealHolds.HoursChoice; read: dealHolds.HoldWords } | null>(null);
  const [refused, setRefused] = useState<{ day: string; line: string } | null>(null);
  const [busy, setBusy] = useState<'words' | 'change' | null>(null);
  const moved = useRef(false);
  // The next sheet begins at its title, with the keyboard too.
  const step = words ? 'words' : 'hours';
  useEffect(() => { if (!moved.current) return; window.scrollTo({ top: 0 }); document.getElementById(step === 'hours' ? 'hold-hours' : 'hold-title')?.focus({ preventScroll: true }); }, [step]);

  /** A clear no: said, and what stands now is read again, except where only their choice was wrong. */
  const no = async (error: unknown) => {
    const day = (error as { data?: { day?: string } } | null)?.data?.day;
    if (codeOf(error) === 'HOURS_INVALID' && day) { setRefused({ day, line: reasonOf(error) }); setWords(null); return; }
    onNotice(reasonOf(error));
    if (![404, 409].includes(statusOf(error) ?? 0)) return;
    await onAgain(); setWords(null);
  };
  const readWords = async (chosen: dealHolds.HoldHours) => {
    if (busy || offline) return;
    const choice = { revision: now.revision, text_version: now.text_version, hours: chosen };
    moved.current = true; setHours(chosen); setBusy('words'); setRefused(null); onNotice(null);
    try { setWords({ choice, read: await dealHolds.readHoursWords(dealId, choice) }); } catch (error) { if (isRefusal(error)) await no(error); else onNotice(NOT_LOADED); } finally { setBusy(null); }
  };
  const change = async (proof: string) => {
    if (!words) return;
    setBusy('change'); onNotice(null);
    const done = () => {
      // The search's page shows the new ones at once, and is read again there.
      client.setQueriesData<{ permission?: dealHolds.HoldPermission | null }>({ queryKey: [...DEAL_KEY, dealId] }, (kept) => (kept?.permission?.hours ? { ...kept, permission: { ...kept.permission, hours: { ...kept.permission.hours, text: hoursText(words.choice.hours) } } } : kept));
      changed(); toast.success('Your hours are changed.'); onLeave();
    };
    try { await dealHolds.changeHoldHours(dealId, words.choice, words.read.text_key, proof); done(); } catch (error) {
      if (isRefusal(error)) await no(error);
      else {
        // Only the answer may have got lost: the hours that stand now say so. A new try takes a new proof.
        onNotice(NOT_CONFIRMED);
        const stands = await onAgain();
        if (stands && sameHours(stands.hours, words.choice.hours)) { onNotice(null); done(); }
      }
    } finally { setBusy(null); }
  };

  const said = (
    <>
      {notice ? <InfoCard tone="warn" title={notice} status testId="hold.problem" /> : null}
      {offline ? <InfoCard tone="warn" title={OFFLINE_NOT_SENT} status /> : null}
    </>
  );
  if (words) return <ExactWords read={words.read} title="Change your hours" confirm="Change hours" saving={busy === 'change'} off={busy !== null || offline} onProof={(proof) => { void change(proof); }} onBack={() => { onNotice(null); setWords(null); }}>{said}</ExactWords>;
  return (
    <HoursFields words={now.hours} value={hours} refused={refused} blocked={!!now.blocked} save={now.save} busy={busy === 'words'} off={offline} onChange={() => { setRefused(null); onNotice(null); }} onSave={(chosen) => { void readWords(chosen); }} onBack={onLeave}>
      {now.blocked ? <InfoCard tone="warn" title={now.blocked.line} status testId="hold.hours.blocked" /> : said}
    </HoursFields>
  );
}

export default function ChangeHours({ dealId }: { dealId: string }) {
  const router = useRouter();
  const [notice, setNotice] = useState<string | null>(null);
  const allowed = useDealPage(useItemDeals(), hoursPath(dealId), dealPath(dealId));
  const read = useQuery({ queryKey: [...DEAL_KEY, dealId, 'hold-hours'], queryFn: () => dealHolds.getHoldHours(dealId), enabled: allowed, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, retry: (count, error) => count < 1 && (statusOf(error) ?? 500) >= 500 });
  // Back to where they came from: the search, or the offer that waits.
  const [left, setLeft] = useState(false);
  const leave = () => { setLeft(true); if (window.history.length > 1) router.back(); else router.replace(dealPath(dealId)); };
  // On the way out nothing is said any more: with new hours the card may be held already, and that permission is used.
  const missing = !left && read.isError && statusOf(read.error) === 404;
  // Nothing stands any more: said, with the way to the search. Without the switch there is nothing here at all.
  const over = missing && codeOf(read.error) === 'PERMISSION_NOT_FOUND';
  const none = missing && !over;
  useEffect(() => { if (none) router.replace(dealPath(dealId)); }, [none, router, dealId]);
  return (
    <PageFrame title="Change hours" back={dealPath(dealId)} testId="hold.screen">
      {over ? <InfoCard tone="warn" title={notice ?? reasonOf(read.error)} status testId="hold.hours.over"><Link href={dealPath(dealId)} className={TEXT_BUTTON}>Your search</Link></InfoCard>
        : read.data ? <Hours dealId={dealId} now={read.data} notice={notice} onNotice={setNotice} onAgain={async () => (await read.refetch()).data ?? null} onLeave={leave} />
          : read.isError && !none && !left ? <CouldNotLoad title={NOT_LOADED} body="It may be your connection, or it may be us. Your hours are as they were." trying={read.isFetching} onRetry={() => { void read.refetch(); }} testId="hold.error" /> : <RowsWaiting rows={4} label="Loading" />}
    </PageFrame>
  );
}
