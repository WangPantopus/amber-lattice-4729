'use client';

// A paid membership that we couldn't end at Stripe, so that somebody's account can't be deleted. The staff notice opens it here.
// Staff end it at Stripe and say so; the person then hears that they can delete their account. `creator=1`: it is the creator who
// leaves, and the member also gets the days they don't use back.
// Opened without one, it finds any paid membership by a number of Stripe's, and staff can end it by hand (EndByHand).

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { formatCents } from '@/components/money/money';
import EndByHand from './EndByHand';

const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;

export default function AdminMembershipPage() {
  const router = useRouter();
  const params = useSearchParams();
  const id = params.get('membership');
  const subscription = params.get('subscription');
  const number = params.get('number') || '';
  const creator = params.get('creator') === '1';
  const noteId = useId();
  const [denied, setDenied] = useState(false);
  const [membership, setMembership] = useState<api.admin.UnendedMembership | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const status = useRef<HTMLParagraphElement>(null);

  const load = useCallback(async () => {
    if (!id || !subscription) return;
    setProblem('');
    try {
      setMembership((await api.admin.getUnendedMembership(id, subscription, creator)).membership);
    } catch (err) {
      if (statusOf(err) === 403) setDenied(true); else setProblem(errorText(err, 'We couldn’t read this membership. Please try again.'));
    }
  }, [id, subscription, creator]);
  useEffect(() => {
    if (!getAuthToken()) { router.push(`/login?redirectTo=${encodeURIComponent(`/app/admin/memberships${id && subscription ? `?membership=${id}&subscription=${subscription}${creator ? '&creator=1' : ''}` : number ? `?number=${number}` : ''}`)}`); return; }
    void load();
  }, [router, load, id, subscription, creator, number]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !id || !subscription) return;
    setBusy(true);
    setProblem('');
    try {
      setMembership((await api.admin.membershipEnded(id, subscription, note.trim(), creator)).membership);
      setTimeout(() => status.current?.focus(), 60);
    } catch (err) {
      setProblem(errorText(err, 'That wasn’t saved. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const owed = membership?.refund_cents ?? null;
  const closed = 'We have no access to the creator’s account at Stripe any more, so it can neither be ended nor paid back through Pantopus. Only Stripe’s support can.';
  let words = `${membership?.stays ? 'Somebody left this membership earlier.' : 'Somebody can’t delete their account until this has ended.'}${membership?.paid ? '' : ' Here it is over, but it may still run at Stripe.'} ${membership?.no_access ? `${closed} Press the button once it has ended, and say below how you know.` : 'End the subscription at Stripe first, then press the button. If Stripe doesn’t let you, say below how you know that nobody is charged for it any more.'}`;
  if (creator) words = `A creator can’t delete their account until this has ended. The member gets the days they don’t use back. ${membership?.no_access ? `${closed} Press the button once both are done, and say below how you know.` : 'Press the button, and we try both again. If Stripe refuses, do it there and say below how you know.'}`;
  if (owed !== null) words = `A creator can’t delete their account until this is settled. The membership has ended, but the member didn’t get ${formatCents(owed)} back for the days they don’t use. ${membership?.no_access ? 'We have no access to the creator’s account at Stripe any more. Only Stripe’s support can give it back. Press the button once they have, and say below how you know.' : 'Press the button, and we try again. If Stripe refuses, give it back there and say below how the member got it.'}`;

  return (
    <div className="min-h-screen bg-app-surface">
      <div className="flex items-center gap-3 border-b border-app-border bg-app-surface px-4 py-3">
        <button type="button" onClick={() => router.back()} className="rounded-lg p-1.5 transition hover:bg-app-hover" aria-label="Back"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
        <h1 className="flex-1 text-xl font-bold text-app-text">{owed === null ? 'A membership to end' : 'Days to give back'}</h1>
      </div>
      <div className="mx-auto max-w-3xl space-y-4 p-4 pb-40">
        {denied ? (
          <div className="flex flex-col items-center justify-center py-24 text-center">
            <ShieldAlert className="mb-4 h-14 w-14 text-app-text-muted" />
            <p className="text-lg font-semibold text-app-text">Admins only</p>
            <p className="mt-1 text-sm text-app-text-secondary">You do not have admin access.</p>
            <Link href="/app" className="mt-4 rounded-lg border border-app-border px-4 py-2 text-sm font-medium text-app-text transition hover:bg-app-hover">Back to Pantopus</Link>
          </div>
        ) : !id || !subscription ? (
          <EndByHand key={number} number={number} onDenied={() => setDenied(true)} />
        ) : !membership ? (
          problem ? (
            <div role="alert" className="rounded-xl border border-app-border p-4 text-sm text-app-text">
              {problem} <button type="button" onClick={() => void load()} className="font-semibold text-violet-700 hover:underline">Try again</button>
            </div>
          ) : <div role="status" aria-label="Loading the membership" className="h-40 animate-pulse rounded-xl bg-app-surface-sunken motion-reduce:animate-none" />
        ) : (
          <section className="rounded-xl border border-app-border p-4">
            <h2 className="text-base font-semibold text-app-text">{membership.name}</h2>
            {membership.paid && membership.price_cents != null && <p className="mt-1 text-sm text-app-text">{formatCents(membership.price_cents)} a {membership.interval || 'month'}</p>}
            <p className="mt-2 break-all text-xs text-app-text-secondary">Subscription {membership.subscription_id} · {membership.account_id ? `Account ${membership.account_id}` : 'The creator’s Stripe account isn’t known here'}</p>
            {membership.over && membership.told ? (
              <p ref={status} tabIndex={-1} role="status" className="mt-4 text-sm font-semibold text-app-text outline-none">{creator ? 'This one is finished. The creator hears when all of theirs are.' : 'It has ended, and the member was told.'}</p>
            ) : membership.over ? (
              <form className="mt-4" onSubmit={(event) => { void save(event); }}>
                <p className="text-sm text-app-text">{creator ? 'This one is finished. The creator hasn’t heard yet.' : 'It has ended. The member hasn’t heard yet that it’s over.'}</p>
                {problem && <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
                <button type="submit" disabled={busy} className="mt-3 min-h-[44px] rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-50">{busy ? 'Sending…' : 'Tell them'}</button>
              </form>
            ) : (
              <form className="mt-4" onSubmit={(event) => { void save(event); }}>
                <p className="text-sm text-app-text">{words}</p>
                <label htmlFor={noteId} className="mt-3 block text-sm font-semibold text-app-text">How do you know?{membership.no_access ? '' : ' (only if Stripe refuses)'}</label>
                <textarea id={noteId} rows={2} maxLength={500} value={note} onChange={(event) => { setNote(event.target.value); setProblem(''); }} placeholder="Stripe’s support wrote that it is canceled" className="mt-1.5 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text" />
                <p className="mt-1 text-xs text-app-text-secondary">Kept after their account is gone, so don’t name the member. They don’t see it.</p>
                {problem && <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
                <button type="submit" disabled={busy} className="mt-3 min-h-[44px] rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-50">{busy ? 'Saving…' : owed === null ? 'It has ended' : 'It was given back'}</button>
              </form>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
