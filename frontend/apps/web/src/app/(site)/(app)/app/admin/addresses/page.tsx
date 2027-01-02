'use client';

// Addresses we keep for orders (backend/services/businessCommerce/addressRequests.js): somebody asks what we keep, or to have it removed sooner, or a
// delivery is in dispute, or a court or an authority asks, and it has to stay. Every look is written down with why. An address itself shows only for a
// real dispute, or after a second admin said yes.

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';

type Order = api.admin.KeptAddressOrder;
type About = api.admin.AddressRequestAbout;
type Step = Parameters<typeof api.admin.actOnKeptAddress>[1];
type Standing = Awaited<ReturnType<typeof api.admin.getKeptAddresses>>;

const PATH = '/app/admin/addresses';
const statusOf = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode;
const codeOf = (err: unknown) => (err as { code?: string } | null)?.code;
const wordsOf = (err: unknown, other: string) => { const status = statusOf(err); return status && (status < 500 || codeOf(err) === 'UNAVAILABLE') && err instanceof Error && err.message ? err.message : other; };
const day = (at: string) => new Date(at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const BUTTON = 'min-h-[44px] rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text transition hover:bg-app-hover disabled:opacity-50';
const MAIN = 'min-h-[44px] rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:opacity-50';
const INPUT = 'mt-1.5 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-base text-app-text';
const WHY: [About['why'], string][] = [['asked_what_we_keep', 'They ask what we keep'], ['asked_to_remove', 'They ask to have it removed'], ['delivery_dispute', 'The delivery is in dispute'], ['legal', 'A court or an authority asks']];
const NUMBER = /^(EM|CASE|LEGAL)-\d{3,8}$/i;
const STATUS: Record<string, string> = { pending_payment: 'Waiting for payment', placed: 'Waiting for the shop', accepted: 'Accepted', preparing: 'Being prepared', ready: 'Ready', completed: 'Completed', declined: 'Declined', cancelled: 'Cancelled', expired: 'Not accepted in time', no_show: 'Not picked up' };
const KEY: Record<string, string> = { set: 'set', none: 'not set', not_a_key: 'set, but not a usable key' };

export default function AdminAddressesPage() {
  const router = useRouter();
  const id = useId();
  const [denied, setDenied] = useState(false);
  const [standing, setStanding] = useState<Standing | null>(null);
  const [problem, setProblem] = useState('');
  const [find, setFind] = useState('');
  const [why, setWhy] = useState<About['why'] | ''>('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState('');
  // What was found goes with the reason it was looked up for: both stay on record together.
  const [found, setFound] = useState<{ orders: Order[]; notes: number; more: boolean; about: About; text: string } | null>(null);
  const result = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    setProblem('');
    try { setStanding(await api.admin.getKeptAddresses()); } catch (err) {
      if (statusOf(err) === 403) setDenied(true); else setProblem(wordsOf(err, 'We couldn’t read this. Please try again.'));
    }
  }, []);
  useEffect(() => {
    if (!getAuthToken()) { router.push(`/login?redirectTo=${encodeURIComponent(PATH)}`); return; }
    void load();
  }, [router, load]);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !why) return;
    setBusy(true); setRefused(''); setFound(null);
    const about = { why, reference: reference.trim() };
    try {
      setFound({ ...(await api.admin.findKeptAddresses(find.trim(), about)), about, text: find.trim() });
      setTimeout(() => result.current?.focus(), 60);
    } catch (err) { setRefused(wordsOf(err, 'We couldn’t look this up. Please try again.')); } finally { setBusy(false); }
  };

  const kept = found?.orders.filter((order) => order.kept).length ?? 0;
  return (
    <div className="min-h-screen bg-app-surface">
      <div className="flex items-center gap-3 border-b border-app-border bg-app-surface px-4 py-3">
        <button type="button" onClick={() => router.back()} className="rounded-lg p-1.5 transition hover:bg-app-hover" aria-label="Back"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
        <h1 className="flex-1 text-xl font-bold text-app-text">Addresses we keep</h1>
      </div>
      <div className="mx-auto max-w-3xl space-y-6 p-4 pb-40">
        {denied ? (
          <div className="flex flex-col items-center justify-center py-24 text-center" data-testid="admin-addresses-denied">
            <ShieldAlert className="mb-4 h-14 w-14 text-app-text-muted" />
            <p className="text-lg font-semibold text-app-text">Admins only</p>
            <p className="mt-1 text-sm text-app-text-secondary">You do not have admin access.</p>
            <Link href="/app" className="mt-4 rounded-lg border border-app-border px-4 py-2 text-sm font-medium text-app-text transition hover:bg-app-hover">Back to Pantopus</Link>
          </div>
        ) : (
          <>
            <p className="text-sm text-app-text-secondary">The address of a delivery goes by itself 30 days after the order is completed, and 7 days after one that never left the shop was cancelled. One that nobody touched for 90 days starts the same 30, unless it is paid for. Here you answer somebody who asks about theirs. Every look is written down.</p>
            {problem ? <div role="alert" className="rounded-xl border border-app-border p-4 text-sm text-app-text">{problem} <button type="button" onClick={() => void load()} className="font-semibold text-violet-700 hover:underline">Try again</button></div>
              : !standing ? <div role="status" aria-label="Loading" className="h-28 animate-pulse rounded-xl bg-app-surface-sunken motion-reduce:animate-none" /> : <Numbers standing={standing} />}

            <form onSubmit={(event) => void search(event)} className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="admin-addresses-find">
              <h2 className="text-base font-semibold text-app-text">Find an order</h2>
              <label htmlFor={`${id}-find`} className="mt-3 block text-sm font-semibold text-app-text">Order number or the customer’s email</label>
              <input id={`${id}-find`} value={find} onChange={(event) => { setFind(event.target.value); setFound(null); }} autoComplete="off" spellCheck={false} className={INPUT} placeholder="P-104" />
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor={`${id}-why`} className="block text-sm font-semibold text-app-text">Why you look</label>
                  <select id={`${id}-why`} value={why} onChange={(event) => { setWhy(event.target.value as About['why']); setFound(null); }} className={`${INPUT} min-h-[44px]`}>
                    <option value="" disabled>Choose</option>
                    {WHY.map(([key, words]) => <option key={key} value={key}>{words}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor={`${id}-reference`} className="block text-sm font-semibold text-app-text">Number of the email or case</label>
                  <input id={`${id}-reference`} value={reference} onChange={(event) => { setReference(event.target.value); setFound(null); }} autoComplete="off" spellCheck={false} maxLength={14} className={`${INPUT} min-h-[44px]`} placeholder="EM-4411" aria-describedby={`${id}-hint`} />
                </div>
              </div>
              <p id={`${id}-hint`} className="mt-2 text-xs text-app-text-secondary">Write EM- for an email, CASE- for a case or LEGAL- for a court or an authority, then 3 to 8 digits. Both stay on record with your name.</p>
              {refused ? <p role="alert" className="mt-2 text-sm text-app-error">{refused}</p> : null}
              <button type="submit" disabled={busy || !why || find.trim().length < 3 || !NUMBER.test(reference.trim())} className={`mt-3 ${MAIN}`}>{busy ? 'Looking…' : 'Look it up'}</button>
            </form>

            {found ? (
              <section aria-labelledby={`${id}-found`}>
                <h2 id={`${id}-found`} ref={result} tabIndex={-1} className="text-base font-semibold text-app-text outline-none">{found.orders.length === 0 ? `Nothing found for “${found.text}”` : `${kept} ${kept === 1 ? 'address' : 'addresses'} kept, ${found.orders.length - kept} removed`}</h2>
                {found.orders.length === 0 ? <p className="mt-1 text-sm text-app-text-secondary">Check the spelling before you answer. Pickup orders never have an address, and an account’s own home isn’t looked at here.</p>
                  : found.text.includes('@') ? null : <p className="mt-1 text-sm text-app-text">Other shops and other days use the same numbers. Check the shop and the date, and that the order is theirs.</p>}
                {found.more ? <p className="mt-1 text-sm text-app-text-secondary">Only the newest 50 are shown.</p> : null}
                {found.notes > 0 ? <p className="mt-1 text-sm text-app-text-secondary">{found.notes === 1 ? 'One request of this account has' : `${found.notes} requests of this account have`} a sealed note on how to get in. Nobody here can read it. It goes when the work ends, and they can take it back on the request.</p> : null}
                <ul className="mt-3 space-y-4">{found.orders.map((order) => <OneOrder key={order.id} order={order} about={found.about} onStale={() => { setFound(null); void load(); }} onChanged={(next) => { setFound((was) => was && { ...was, orders: was.orders.map((old) => (old.id === next.id ? next : old)) }); void load(); }} />)}</ul>
              </section>
            ) : null}

            {standing ? <Keys /> : null}
          </>
        )}
      </div>
    </div>
  );
}

function Numbers({ standing }: { standing: Standing }) {
  const rows: [string, number, boolean?][] = [
    ['Addresses kept now', standing.kept], ['Kept longer for a refund, a dispute or the law', standing.held], ['Removed in the last 30 days', standing.removed],
    ['On orders open for over 30 days', standing.long, standing.long > 0], ['Should be gone for over a day', standing.late, standing.late > 0],
    ['Notes on how to get in', standing.notes], ['Notes that should be gone', standing.notes_late, standing.notes_late > 0],
  ];
  return (
    <div>
      {!standing.can_keep ? <p className="mb-3 text-sm text-app-text" data-testid="admin-addresses-no-key">This server has no key for addresses, so it takes none and opens none. What it has still goes on time.</p> : null}
      <dl className="grid gap-x-8 gap-y-1 rounded-xl border border-app-border p-4 text-sm sm:grid-cols-2" data-testid="admin-addresses-numbers">
        {rows.map(([words, count, warn]) => <div key={words} className="flex items-baseline justify-between gap-3 py-1"><dt className="text-app-text-secondary">{words}</dt><dd className={`font-semibold tabular-nums ${warn ? 'text-app-warning' : 'text-app-text'}`}>{count.toLocaleString('en-US')}</dd></div>)}
      </dl>
      {standing.waiting_count > 0 ? (
        <section className="mt-3 rounded-xl border border-app-border p-4 text-sm" data-testid="admin-addresses-waiting">
          <h2 className="font-semibold text-app-text">{standing.waiting_count === 1 ? '1 paid order that nobody touched for 90 days' : `${standing.waiting_count.toLocaleString('en-US')} paid orders that nobody touched for 90 days`}</h2>
          <p className="mt-1 text-app-text-secondary">Somebody has to bring these or give the money back. Until then their addresses don’t go by themselves.</p>
          <ul className="mt-2 max-h-64 divide-y divide-app-border overflow-y-auto">{standing.waiting.map((order) => <li key={order.id} className="flex flex-wrap justify-between gap-x-4 py-1.5"><span className="min-w-0 break-words text-app-text">{order.number} · {order.shop}</span><span className="text-app-text-secondary">since {day(order.since)}</span></li>)}</ul>
          {standing.waiting_count > standing.waiting.length ? <p className="mt-2 text-app-text-secondary">The oldest {standing.waiting.length} are shown.</p> : null}
        </section>
      ) : null}
    </div>
  );
}

function OneOrder({ order, about, onChanged, onStale }: { order: Order; about: About; onChanged: (order: Order) => void; onStale: () => void }) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState('');
  const [address, setAddress] = useState<api.admin.KeptAddress | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const go = async (step: Step, said?: (now: Order) => string, ask?: string) => {
    if (busy) return;
    setBusy(true); setRefused('');
    try {
      const now = await api.admin.actOnKeptAddress(order.id, step, about, ask);
      setAddress(now.address ?? null);
      onChanged(now.order);
      if (said) toast.success(said(now.order));
      setTimeout(() => heading.current?.focus(), 60);
    } catch (err) {
      const words = wordsOf(err, 'We couldn’t tell if that was done. Look it up again.');
      // Changed in between, or only the answer was lost: what stands here isn’t true any more.
      if (codeOf(err) !== 'UNAVAILABLE' && (!statusOf(err) || statusOf(err) === 409 || (statusOf(err) ?? 0) >= 500)) { toast.error(words); onStale(); } else setRefused(words);
    } finally { setBusy(false); }
  };
  const remove = async () => {
    if (await confirmStore.open({ title: 'Remove this address?', description: `The address of ${order.number} is deleted now, with the photo of the delivery. Nobody can bring it back, also not for a later dispute.`, confirmLabel: 'Remove it', cancelLabel: 'Leave it', variant: 'destructive' })) await go('remove', () => 'Removed.');
  };
  const keep = async () => {
    const words = about.why === 'legal' ? { title: 'Keep it for a court or an authority?', description: `The address of ${order.number} doesn’t go by itself any more, until an admin says that they don’t need it now. The end of a card dispute doesn’t change that.` }
      : { title: 'Keep it for a dispute?', description: `The address of ${order.number} doesn’t go by itself any more, until the dispute is over: an admin says so, or the card dispute ends.` };
    if (await confirmStore.open({ ...words, confirmLabel: 'Keep it', cancelLabel: 'Not now' })) await go('keep', () => 'It stays until it is let go.');
  };
  const letGo = (now: Order) => (now.goes_at ? `It goes on ${day(now.goes_at)}.` : `It stays for now. ${now.why_kept.join(' ')}`);
  const release = async () => {
    if (await confirmStore.open({ title: 'They don’t need it any more?', description: `The address of ${order.number} is no longer kept for a court or an authority.`, confirmLabel: 'Let it go', cancelLabel: 'Keep it' })) await go('let_go_legal', letGo);
  };
  const allow = async (ask: Order['asks'][number]) => {
    if (await confirmStore.open({ title: `Let ${ask.who} open this address?`, description: `${ask.who} can open the address of ${order.number} for a day. Your yes stays on record with your name.`, confirmLabel: 'Say yes', cancelLabel: 'Not now' })) await go('allow', () => `${ask.who} can open it for a day.`, ask.id);
  };

  return (
    <li className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="admin-address-order" data-kept={order.kept}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 ref={heading} tabIndex={-1} className="min-w-0 break-words text-base font-semibold text-app-text outline-none">{order.number} · {order.shop}</h3>
        <p className="text-sm font-semibold text-app-text-secondary">{order.kept ? 'Address kept' : 'Address removed'}</p>
      </div>
      <p className="mt-1 text-sm text-app-text-secondary">Ordered {day(order.placed_at)} · {STATUS[order.status] ?? order.status} · {order.sent ? 'Parcel' : 'Brought by the shop'}</p>
      <p className="mt-2 text-sm text-app-text">{!order.kept ? `It was removed${order.removed_at ? ` on ${day(order.removed_at)}` : ''}.` : order.goes_at ? `We keep who it is for, the address, and the phone and way in if they gave them. All of it goes by itself on ${day(order.goes_at)}.` : `We keep who it is for, the address, and the phone and way in if they gave them. ${order.why_kept.join(' ')}`}</p>
      {address ? (
        <div className="mt-3 rounded-lg bg-app-surface-sunken p-3 text-sm text-app-text" data-testid="admin-address-shown">
          <p className="break-words">{address.recipient}<br />{address.street}{address.unit ? `, ${address.unit}` : ''}<br />{address.city}, {address.state} {address.zip}</p>
          {address.phone ? <p className="mt-1">Phone: {address.phone}</p> : null}
          {address.way_in ? <p className="mt-1 break-words">Way in: {address.way_in}</p> : null}
          <button type="button" onClick={() => setAddress(null)} className="mt-1 py-2 font-semibold text-violet-700 hover:underline">Hide it</button>
        </div>
      ) : null}
      {order.asks.map((ask) => (
        <div key={ask.id} className="mt-3 rounded-lg border border-app-border p-3 text-sm text-app-text" data-testid="admin-address-ask">
          <p className="break-words"><span className="font-semibold">{ask.who}</span> asks to open this address. {ask.why}, {ask.reference}.</p>
          <button type="button" disabled={busy} onClick={() => void allow(ask)} className={`mt-2 ${BUTTON}`}>Say yes</button>
        </div>
      ))}
      {order.waits ? <p className="mt-2 text-sm text-app-text-secondary" data-testid="admin-address-waits">You asked to open it. Another admin has a day to look up this order here and say yes. Then look it up again with the same reason and number.</p> : null}
      {order.can.ask ? <p className="mt-2 text-sm text-app-text-secondary">To open the address, a second admin has to say yes.{about.why === 'delivery_dispute' ? ' Only a dispute of the card payment, or the customer asking for money back because of the delivery, opens it without one.' : ''}</p> : null}
      {refused ? <p role="alert" className="mt-2 text-sm text-app-error">{refused}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
        {order.can.show && !address ? <button type="button" disabled={busy} onClick={() => void go('show')} className={BUTTON}>Show the address</button> : null}
        {order.can.ask ? <button type="button" disabled={busy} onClick={() => void go('ask', () => 'Asked. Another admin has to say yes.')} className={BUTTON}>Ask to open it</button> : null}
        {order.can.keep ? <button type="button" disabled={busy} onClick={() => void keep()} className={BUTTON}>{about.why === 'legal' ? 'Keep it for them' : 'Keep it for a dispute'}</button> : null}
        {order.can.let_go ? <button type="button" disabled={busy} onClick={() => void go('let_go', letGo)} className={BUTTON}>The dispute is over</button> : null}
        {order.can.let_go_legal ? <button type="button" disabled={busy} onClick={() => void release()} className={BUTTON}>They don’t need it any more</button> : null}
        {order.can.remove ? <button type="button" disabled={busy} onClick={() => void remove()} className={BUTTON}>Remove it now</button> : null}
      </div>
    </li>
  );
}

/** Which key everything is sealed with, looked at on a tap: it opens every sealed text once, here on the server, and answers counts. */
function Keys() {
  const [kinds, setKinds] = useState<api.admin.SealedKind[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const look = async () => {
    setBusy(true); setProblem('');
    try { setKinds((await api.admin.getAddressKeys()).kinds); } catch (err) { setProblem(wordsOf(err, 'We couldn’t check the keys. Please try again.')); } finally { setBusy(false); }
  };
  return (
    <section>
      <h2 className="text-base font-semibold text-app-text">Keys</h2>
      <p className="mt-1 text-sm text-app-text-secondary">After a key was changed, the old one has to stay until nothing is sealed with it.</p>
      <button type="button" disabled={busy} onClick={() => void look()} className={`mt-2 ${BUTTON}`}>{busy ? 'Checking…' : 'Check the keys'}</button>
      {problem ? <p role="alert" className="mt-2 text-sm text-app-error">{problem}</p> : null}
      {kinds ? (
        <ul className="mt-3 space-y-3" data-testid="admin-addresses-keys">{kinds.map((one) => (
          <li key={one.kind} className="rounded-xl border border-app-border p-4 text-sm text-app-text">
            <p className="font-semibold">{one.name}</p>
            <p className="mt-1">{one.current.toLocaleString('en-US')} with the key in use, {one.older.toLocaleString('en-US')} with the old one.{one.unopened ? <span className="font-semibold text-app-warning"> {one.unopened.toLocaleString('en-US')} that no key here opens.</span> : null}</p>
            <p className="mt-1 break-words text-app-text-secondary">{one.key.name}: {KEY[one.key.now]}. Old key: {KEY[one.key.older]}{one.key.older === 'none' ? '.' : one.old_key_may_go ? '; it may go.' : '; it has to stay.'}</p>
          </li>
        ))}</ul>
      ) : null}
    </section>
  );
}
