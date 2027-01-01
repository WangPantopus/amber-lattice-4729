'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import * as api from '@pantopus/api';
import type { ResidencyReviewAction, ResidencyReviewRole } from '@pantopus/api';
import { ResidencyReviewController } from './ResidencyReviewController';
import { UUID, actionLabel, residencyRoles } from './residencyReviewModel';

const words = (value: string | null | undefined) => (value || 'Not given').replaceAll('_', ' ');
const claimStatus: Record<string, string> = { pending: 'Waiting for your decision', verified: 'Approved', rejected: 'Rejected' };
const verification: Record<string, string> = {
  verified: 'Verified', pending_approval: 'Waiting for approval', pending_postcard: 'Waiting for a postcard',
  provisional_bootstrap: 'Provisional', provisional: 'Provisional', moved_out: 'Left this Home', inactive: 'Removed',
  suspended_challenged: 'Suspended after a household no',
};
export function ResidencyReviewPanel({ homeId, claimId, initialAction, fromMembers = false }: {
  homeId: string; claimId: string | null; initialAction: ResidencyReviewAction; fromMembers?: boolean;
}) {
  const [controller, setController] = useState<ResidencyReviewController | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [reload, setReload] = useState(0);
  const [, repaint] = useState(0);
  const [action, setAction] = useState(initialAction);
  const [note, setNote] = useState('');
  const [role, setRole] = useState<ResidencyReviewRole>('member');
  const lifecycle = useRef<{ active: boolean; busy: boolean; client: ResidencyReviewController | null } | null>(null);
  const back = UUID.test(homeId) ? fromMembers ? `/app/homes/${homeId}/dashboard?tab=members`
    : `/app/homes/${homeId}/owners/review-claim?tab=residency` : '/app/homes';

  useEffect(() => {
    setController(null); setError(''); setLoading(true); setWorking(false);
    setNote(''); setRole('member'); setAction(initialAction);
    const ctx = { active: true, busy: false, opened: false, loading: true, client: null as ResidencyReviewController | null };
    lifecycle.current = ctx;
    const invalidate = () => {
      ctx.active = false; ctx.client?.retire(); setController(null); setLoading(false); setWorking(false);
      setNote('');
    };
    void (async () => {
      ctx.client = new ResidencyReviewController(homeId, claimId);
      const client = await ctx.client.open();
      if (!ctx.active) return;
      client.current(); setController(client); ctx.opened = true;
    })().catch(failure => {
      if (ctx.active) { setController(null); setError(failure instanceof Error ? failure.message : 'Couldn’t load this request. Reload to try again.'); }
    }).finally(() => { ctx.loading = false; if (ctx.active) setLoading(false); });
    // Coming back keeps the open review and anything typed into it; the decision itself is checked by the
    // server. Only a review that isn't open (it failed to load, or the account changed) loads again.
    const resume = () => {
      if (document.visibilityState === 'hidden' || ctx.loading) return;
      if (!ctx.active || !ctx.opened) setReload(n => n + 1);
    };
    const changed = () => { invalidate(); setError('Your account changed. Reload to continue.'); };
    const storage = (e: StorageEvent) => { if (e.key === null || e.key === api.AUTH_SESSION_CHANGE_KEY) changed(); };
    const unsubscribe = api.onTokenChange(changed);
    window.addEventListener('storage', storage); window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      ctx.active = false; ctx.client?.retire(); unsubscribe();
      if (lifecycle.current === ctx) lifecycle.current = null;
      window.removeEventListener('storage', storage); window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [homeId, claimId, initialAction, reload]);

  const run = async (task: () => Promise<void>, clear = false) => {
    const ctx = lifecycle.current;
    if (!controller || !ctx?.active || ctx.busy) return;
    ctx.busy = true; setWorking(true); setError('');
    try {
      controller.current(); await task();
      if (!ctx.active) return;
      controller.current();
      if (clear) setNote('');
    } catch (failure) {
      if (!ctx.active) return;
      const e = failure as { statusCode?: number; code?: string; data?: { code?: string }; message?: string };
      if ([401,404].includes(e.statusCode || 0) || (e.statusCode === 403 && !controller.canDiscard)
        || (e.data?.code || e.code) === 'SESSION_SCOPE_CHANGED') {
        controller.retire(); setController(null); setNote('');
      }
      setError(e.message || 'We couldn’t confirm your decision. Try again.');
    } finally {
      if (ctx.active) { ctx.busy = false; setWorking(false); repaint(n => n + 1); }
    }
  };
  const pending = controller?.pending;
  const claim = controller?.review?.claim;
  const occupancy = controller?.review?.occupancy;
  // Nobody answered their request in 7 days (home claims PR 4): a rejection also ends their membership.
  const onProbation = occupancy?.verification_source === 'probation' && occupancy.is_active
    && occupancy.verification_status === 'provisional';
  // They proved the address by mail and are waiting out the review window: a rejection sends that proof to Pantopus.
  const provedByMail = occupancy?.verification_source === 'address' && occupancy.is_active
    && occupancy.verification_status === 'provisional';
  const button = 'rounded-lg border border-app-border px-4 py-2 text-sm font-medium disabled:opacity-50';
  const who = controller?.claimant?.name?.trim().split(/\s+/)[0] || 'They';
  // A request that waits, or was turned down, keeps an active pending row: it opens nothing.
  const member = Boolean(occupancy?.is_active && occupancy.verification_status === 'verified');
  const access = member ? `${who} is already in this household, as ${(residencyRoles[(occupancy?.role_base || occupancy?.role) as ResidencyReviewRole] ?? words(occupancy?.role_base || occupancy?.role)).toLowerCase()}.`
    : onProbation ? `Nobody answered in 7 days, so ${who} is on probation: household records stay private until you decide.`
      : provedByMail ? `${who} proved this address by mail and is waiting for the review time to pass. Household records stay private until then.`
        : `${who} can’t see anything in this home yet.`;
  const dates = ([['Membership starts', occupancy?.start_at], ['Membership ends', occupancy?.end_at], ['Access starts', occupancy?.access_start_at],
    ['Access ends', occupancy?.access_end_at], ['Verification expires', occupancy?.verification_expires_at]] as const).filter(([, value]) => value);
  return <main aria-label="Request to join" className="mx-auto max-w-2xl space-y-5 px-4 py-8 text-app-text">
    <Link href={back} prefetch={false} className="text-sm underline">{fromMembers ? 'Back to members' : 'Back to requests'}</Link>
    <h1 className="break-words text-2xl font-semibold">{controller?.claimant && claim ? `${controller.claimant.name} ${claim.status === 'pending' ? 'asks' : 'asked'} to join your home` : 'Request to join'}</h1>
    {loading && <p role="status">Loading…</p>}
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {!loading && !controller && <button className={button} onClick={() => setReload(n => n + 1)}>Reload</button>}
    {controller && claim && <section aria-label="Request" className="space-y-2 rounded-xl border border-app-border p-4">
      {controller.claimant?.username && <p className="text-sm text-app-text-secondary">@{controller.claimant.username}</p>}
      <p>{claim.claimed_role === 'renter' || claim.claimed_role === 'tenant' ? 'Says they rent here' : claim.claimed_role ? 'Says they live here with you' : 'Didn’t say how they live here'}{claim.claimed_address ? `, at ${claim.claimed_address}` : ''}.</p>
      {claim.status !== 'pending' && <p className="text-sm">{claimStatus[claim.status] ?? words(claim.status)}</p>}
      {claim.review_note && <p className="whitespace-pre-wrap break-words text-sm">Note: {claim.review_note}</p>}
      <p className="text-sm font-medium" data-testid="their-access">{access}</p>
      {(dates.length > 0 || occupancy?.age_band) && <details className="text-sm"><summary className="cursor-pointer text-app-text-secondary">Details</summary>
        <dl className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
          <div><dt className="text-app-text-secondary">Verification</dt><dd>{verification[occupancy?.verification_status ?? ''] ?? words(occupancy?.verification_status)}</dd></div>
          {occupancy?.age_band && <div><dt className="text-app-text-secondary">Age group</dt><dd>{words(occupancy.age_band)}</dd></div>}
          {dates.map(([label, value]) => <div key={label}><dt className="text-app-text-secondary">{label}</dt><dd>{new Date(value as string).toLocaleString()}</dd></div>)}
        </dl></details>}
    </section>}
    {controller && pending ? <section aria-label="Your last decision" className="space-y-3 rounded-xl border border-app-border p-4">
      <h2 className="font-semibold">{pending.confirmed ? (pending.command.action === 'approve' ? `You let ${who} in` : `You said no to ${who}`) : 'Check your last decision'}</h2>
      {!pending.confirmed && <p>You chose: {actionLabel(pending.command.action)}</p>}
      {pending.command.role && <p className="text-sm">Role: {residencyRoles[pending.command.role]}</p>}
      {pending.command.reason && <p className="whitespace-pre-wrap break-words text-sm">Reason: {pending.command.reason}</p>}
      {pending.confirmed ? <p className="text-sm text-app-text-secondary">Saved {new Date(pending.confirmed.created_at).toLocaleString()}</p>
        : <p className="text-sm text-app-text-secondary">We couldn’t confirm your decision went through. Try again; it won’t be applied twice.</p>}
      {claimId && pending.claim_id !== claimId && <p className="text-sm">Finish this before reviewing another request.</p>}
      <div className="flex flex-wrap gap-3">
        {!pending.confirmed && <button className={button} disabled={working} onClick={() => void run(() => controller.retry())}>Try again</button>}
        {(pending.confirmed || controller.canDiscard) && <button className={button} disabled={working} onClick={() => void run(() => controller.acknowledge(), true)}>
          {pending.confirmed ? 'Done' : 'Start over'}</button>}
      </div>
    </section> : controller && claim && controller.canDecide ? <form aria-label="Your decision" className="space-y-4 rounded-xl border border-app-border p-4"
      onSubmit={e => { e.preventDefault(); void run(() => controller.submit(action, role, note)); }}>
      <fieldset disabled={working} className="space-y-4 disabled:opacity-60">
        {action === 'approve' ? <div><label htmlFor="residency-role" className="mb-1 block font-medium">Let {who === 'They' ? 'them' : who} in as</label>
          <select id="residency-role" value={role} onChange={e => setRole(e.target.value as ResidencyReviewRole)}
            className="w-full rounded-lg border border-app-border bg-app-surface px-3 py-2">
            {Object.entries(residencyRoles).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <p className="mt-2 text-sm text-app-text-secondary">It doesn’t make them an owner. You can change the role or remove them later.</p></div>
          : <div><label htmlFor="residency-reason" className="mb-1 block font-medium">Why not? (optional)</label>
          <textarea id="residency-reason" rows={3} maxLength={2000} value={note} onChange={e => setNote(e.target.value)}
            className="w-full rounded-lg border border-app-border bg-app-surface px-3 py-2" />
          <p className="mt-2 text-sm text-app-text-secondary">{onProbation
            ? 'Saying no also ends their probation, and they can’t ask again. If they prove the address by mail, Pantopus reviews it.'
            : provedByMail ? 'They proved this address by mail, so Pantopus then reviews their proof and decides. They have no access until then.'
              : member ? 'This declines the request. It doesn’t change the access they have now.' : `${who} still won’t see anything in this home.`}</p></div>}
        <div className="flex flex-wrap gap-3">
          <button className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-gray-900" type="submit" disabled={working}>
            {working ? 'Saving…' : action === 'approve' ? `Let ${who === 'They' ? 'them' : who} in` : 'Say no'}</button>
          <button type="button" className={button} disabled={working} onClick={() => setAction(action === 'approve' ? 'reject' : 'approve')}>
            {action === 'approve' ? 'Say no instead' : `Let ${who === 'They' ? 'them' : who} in instead`}</button>
        </div>
      </fieldset>
    </form> : controller && <div className="space-y-2 rounded-xl border border-app-border p-4">
      <p>{claim ? 'This request was already decided.' : 'Nothing to finish here. Choose a request to review.'}</p>
    </div>}
    <Link href={`/app/homes/${homeId}/owners/review-claim/history`} prefetch={false} className="inline-flex min-h-11 items-center text-sm underline">Your past decisions</Link>
  </main>;
}
