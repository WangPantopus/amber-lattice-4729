'use client';

// Staff end somebody's paid membership by hand. They find it by a number from Stripe: the creator's account, the customer or the subscription.
// A case about a Stripe account that is closed to us links here with its number.

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { formatCents } from '@/components/money/money';

type Membership = api.admin.StaffMembership;

const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
const BUTTON = 'min-h-[44px] rounded-lg px-4 text-sm font-semibold text-white transition disabled:opacity-50';
const FIELD = 'mt-1.5 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text';

/** Why Stripe may still charge, and what staff can do about it. */
function MayStillCharge({ row }: { row: Membership }) {
  const why = {
    not_there: 'Stripe doesn’t find this subscription on any account of the creator’s that we know. It may still run on another one they had before.',
    no_account: 'The creator’s Stripe account isn’t known here.',
  }[row.ended?.why ?? (row.account_id ? '' : 'no_account')] ?? 'Stripe doesn’t let us into the creator’s account any more.';
  return (
    <div className="mt-3 rounded-lg bg-app-surface-sunken p-3 text-sm text-app-text">
      <p><strong>Stripe may still charge the member.</strong> {why} {row.ended ? 'Only the membership on Pantopus has ended.' : 'Only the membership on Pantopus ends.'}</p>
      <p className="mt-2 break-words">Ask the creator to cancel {row.subscription_id} in their own Stripe account. If they don’t, the member can ask their bank to stop the payments. Stripe’s support can help, too.</p>
    </div>
  );
}

/** One more press for one that stopped half way. The server knows where it goes on. */
function GoOn({ row, reason, text, button, onChange }: { row: Membership; reason: string; text: string; button: string; onChange: (row: Membership) => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const go = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem('');
    try {
      onChange((await api.admin.endMembership(row.id, row.subscription_id, reason)).membership);
    } catch (err) {
      setProblem(errorText(err, 'That didn’t work. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="mt-3" onSubmit={(event) => { void go(event); }}>
      <p className="text-sm text-app-text">{text}</p>
      {problem && <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
      <button type="submit" disabled={busy} className={`mt-3 bg-violet-600 hover:bg-violet-700 ${BUTTON}`}>{busy ? 'Working…' : button}</button>
    </form>
  );
}

function OneMembership({ row, onChange }: { row: Membership; onChange: (row: Membership) => void }) {
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const status = useRef<HTMLParagraphElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const end = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (reason.trim().length < 5) { setProblem('Say why it ends, in 5 to 500 characters.'); field.current?.focus(); return; }
    setBusy(true);
    setProblem('');
    try {
      onChange((await api.admin.endMembership(row.id, row.subscription_id, reason.trim())).membership);
      setTimeout(() => status.current?.focus(), 60);
    } catch (err) {
      setProblem(errorText(err, 'We got no answer. Look this up again before you press once more.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="rounded-xl border border-app-border p-4">
      <h2 className="break-words text-base font-semibold text-app-text">@{row.member}</h2>
      <p className="mt-1 break-words text-sm text-app-text">
        Member of {row.name} since {day(row.since)}{row.price_cents != null && (row.runs || row.ended) ? `, ${formatCents(row.price_cents)} a ${row.interval || 'month'}` : ''}
      </p>
      <p className="mt-2 break-all text-xs text-app-text-secondary">Subscription {row.subscription_id}{row.customer_id ? ` · Customer ${row.customer_id}` : ''}{row.account_id ? ` · Account ${row.account_id}` : ''}</p>
      {row.ended ? (
        <>
          <p ref={status} tabIndex={-1} role="status" className="mt-3 text-sm font-semibold text-app-text outline-none">
            Ended by staff on {day(row.ended.at)}.{row.ended.told === 'both' ? ' The member and the creator were told.' : row.ended.told ? ' The member was told.' : ''}
          </p>
          <p className="mt-1 break-words text-sm text-app-text-secondary">Reason: {row.ended.reason}</p>
          {!row.ended.at_stripe && <MayStillCharge row={row} />}
          {(!row.ended.finished || row.runs) && (
            <GoOn row={row} reason={row.ended.reason} onChange={onChange} button="Finish"
              text={row.runs ? 'A late message from Stripe made it look paid here again. Finish closes it once more.' : 'Not everything is done yet. The member or the creator may not have heard.'} />
          )}
        </>
      ) : row.unfinished ? (
        <GoOn row={row} reason="Finished after a stop" onChange={onChange} button="Finish"
          text="Somebody on staff began to end this, and it has ended since. Finish writes that down and tells the member and the creator." />
      ) : !row.runs ? (
        <p className="mt-3 text-sm text-app-text">This membership is over already.</p>
      ) : !open ? (
        <button type="button" onClick={() => { setOpen(true); setTimeout(() => field.current?.focus(), 60); }} className="mt-3 min-h-[44px] rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text transition hover:bg-app-hover">End it…</button>
      ) : (
        <form className="mt-3" onSubmit={(event) => { void end(event); }}>
          {row.reachable === false ? <MayStillCharge row={row} /> : <p className="text-sm text-app-text">It ends at Stripe first, then on Pantopus, at once.{row.reachable === null ? ' Stripe gave no answer just now, so this may not work yet.' : ''}</p>}
          <p className="mt-3 text-sm text-app-text"><strong>No money goes back by this.</strong> If a payment should go back, that is a separate step at Stripe.</p>
          <p className="mt-2 text-sm text-app-text">The member and the creator each get one message that it ended. They don’t see your reason.</p>
          <label htmlFor={reasonId} className="mt-3 block text-sm font-semibold text-app-text">Why does it end?</label>
          <textarea ref={field} id={reasonId} rows={2} maxLength={500} required value={reason} onChange={(event) => { setReason(event.target.value); setProblem(''); }} className={FIELD} />
          <p className="mt-1 text-xs text-app-text-secondary">Kept with your account, so don’t write the member’s name.</p>
          {problem && <p role="alert" className="mt-2 text-sm text-red-600">{problem}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className={`bg-red-600 hover:bg-red-700 ${BUTTON}`}>{busy ? 'Ending…' : 'End this membership'}</button>
            <button type="button" disabled={busy} onClick={() => { setOpen(false); setProblem(''); }} className="min-h-[44px] rounded-lg px-4 text-sm font-semibold text-app-text transition hover:bg-app-hover disabled:opacity-50">Keep it</button>
          </div>
        </form>
      )}
    </li>
  );
}

export default function EndByHand({ number, onDenied }: { number: string; onDenied: () => void }) {
  const router = useRouter();
  const fieldId = useId();
  const [text, setText] = useState(number);
  const [found, setFound] = useState<{ memberships: Membership[]; more: boolean } | null>(null);
  const [problem, setProblem] = useState('');

  const load = useCallback(async () => {
    if (!number || !getAuthToken()) return;
    setProblem('');
    try {
      setFound(await api.admin.findMemberships(number));
    } catch (err) {
      if (statusOf(err) === 403) onDenied(); else setProblem(errorText(err, 'We couldn’t look this up. Please try again.'));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onDenied only sets a state of the page
  }, [number]);
  useEffect(() => { void load(); }, [load]);

  const search = (event: FormEvent) => {
    event.preventDefault();
    const next = text.trim();
    if (!/^(acct|cus|sub)_\w+$/.test(next)) { setProblem('Enter a number from Stripe that begins with acct_, cus_ or sub_.'); return; }
    if (next === number) void load(); else router.replace(`/app/admin/memberships?number=${encodeURIComponent(next)}`);
  };

  return (
    <>
      <form onSubmit={search}>
        <label htmlFor={fieldId} className="block text-sm font-semibold text-app-text">Number from Stripe</label>
        <div className="flex gap-2">
          <input id={fieldId} type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} value={text} onChange={(event) => { setText(event.target.value); setProblem(''); }} className={`${FIELD} min-w-0 flex-1`} />
          <button type="submit" className={`mt-1.5 bg-violet-600 hover:bg-violet-700 ${BUTTON}`}>Find</button>
        </div>
        <p className="mt-1 text-xs text-app-text-secondary">The creator’s account (acct_), the customer (cus_) or the subscription (sub_).</p>
      </form>
      {problem ? <p role="alert" className="text-sm text-red-600">{problem}</p>
        : !number ? null
          : !found ? <div role="status" aria-label="Looking it up" className="h-32 animate-pulse rounded-xl bg-app-surface-sunken motion-reduce:animate-none" />
            : !found.memberships.length ? <p role="status" className="text-sm text-app-text">{number.startsWith('acct_') ? 'Nobody pays for a membership on this account, or it isn’t a creator’s account on Pantopus now.' : 'No membership has this number. Try the creator’s account (acct_).'}</p>
              : (
                <>
                  <ul className="space-y-3" aria-label="Memberships">
                    {found.memberships.map((one) => <OneMembership key={one.id} row={one} onChange={(row) => setFound((was) => was && { ...was, memberships: was.memberships.map((each) => (each.id === row.id ? row : each)) })} />)}
                  </ul>
                  {found.more && <p className="text-sm text-app-text">These are the newest 100. For another one, use the customer’s number.</p>}
                </>
              )}
    </>
  );
}
