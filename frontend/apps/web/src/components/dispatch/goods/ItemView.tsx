'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, CheckCircle2, KeyRound, Lock, MapPin, MessageCircleQuestion, User } from 'lucide-react';
import * as api from '@pantopus/api';
import type { dispatch, dispatchGoods } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { apiError, formatCents, parseDollars, requestId } from '@/components/money/money';
import { askingAdult } from '@/lib/askingAdult';
import { CLOSED_STATUSES, dispatchKeys, dispatchPath, putRefusalDispatch, windowText } from '@/lib/dispatch';
import { CARD, FIELD, ItemSummary, PRIMARY, QUIET, usePhotoPicker } from './itemParts';
import { askFirst } from '@/components/takenCareOf/useSettling';
import { takeOffer } from '@/components/deals/private/handOffer';
import ChangeAudience from '@/components/deals/private/ChangeAudience';
import PrivateFacts from '@/components/deals/private/PrivateFacts';
import PrivateSell from '@/components/deals/private/PrivateSell';
import { useDealPrivate } from '@/lib/takenCareOf';

const PayWithStripe = dynamic(() => import('@/components/money/PayWithStripe'), { ssr: false });

type Item = dispatchGoods.ItemDispatch;

/** What an offer pays, or null when nothing is paid: something given away or lent (the server still writes "$0.00"). */
function paidAmount(offer: { amount_cents?: number | null; amount_text?: string | null }): string | null {
  return Number(offer.amount_cents) > 0 ? offer.amount_text || formatCents(offer.amount_cents as number) : null;
}

/** The free modes' word for an offer that pays nothing. */
const freeWords = (mode?: string | null) => (mode === 'item_borrow' ? 'Free to borrow' : 'Free');

/** One sentence for the goods refusals whose server words aren't meant for this screen. */
/** `theirs`: an offer on a private match, whose two refusals are read in the server's own words (contract 08, section 7). */
function goodsErrorText(error: unknown, theirs = false): string {
  const e = apiError(error);
  const details = (error as { data?: { details?: { retry_at?: string; need?: string } } } | null)?.data?.details;
  if (theirs && e.message && (e.code === 'OFFER_TOO_SOON' || e.code === 'TERMS_CHANGED')) {
    const from = e.code === 'OFFER_TOO_SOON' && details?.retry_at ? new Date(details.retry_at) : null;
    // One that is over in seconds is said in the sentence itself.
    return from && from.getTime() - Date.now() > 60_000 ? `${e.message} From ${from.toLocaleString('en-US', { weekday: from.toDateString() === new Date().toDateString() ? undefined : 'short', hour: 'numeric', minute: '2-digit' })}.` : e.message;
  }
  switch (e.code) {
    case 'OFFER_TOO_SOON': {
      const at = details?.retry_at ? new Date(details.retry_at) : null;
      return at && Number.isFinite(at.getTime())
        ? `You can make another offer after ${at.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.`
        : 'You can make another offer a little later.';
    }
    case 'VERIFICATION_REQUIRED': return details?.need === 'phone' ? 'Verify your phone first: Settings → Account.' : 'Verify your home first to take this.';
    case 'TERMS_CHANGED': return 'The terms changed since you saw them. Look again and choose again.';
    case 'OFFERS_FULL': return 'This one has as many offers as it can take right now.';
    case 'ACCESS_KEY_MISSING': return 'Your note can’t be kept safely right now. Approve without it, or try again later.';
    case 'PHOTOS_REQUIRED': return 'Add at least one photo first.';
    default: return e.message;
  }
}

/**
 * A thing someone owns (2C): its owner's page to publish it, answer offers with one tap, hand it off and close it;
 * a matched person's page to ask about it, offer and pay; the accepted person's page to collect it and, for a rental,
 * return it. What each of them may do is the server's `actions`; what each reads is the server's role-scoped item.
 */
export default function ItemView({ value }: { value: Item }) {
  const role = value.viewer_role;
  const status = value.status ?? '';
  return (
    <div className="space-y-4" data-testid="item.page" data-role={role} data-status={status}>
      {value.status_text ? <p data-testid="item.statusText" className="text-[15px] font-medium text-app-text">{value.status_text}</p> : null}
      <ItemSummary value={value} />
      {/* What its owner confirmed and what it doesn't say (docs/product/deal-agent/08-private-matches-contract.md, section 6): nothing without `deal_private`. */}
      {value.route_mode === 'item_sale' || value.route_mode === 'item_free' ? <PrivateFacts key={value.id} id={value.id} own={role === 'requester'} category={value.scope?.item_specs?.category ?? null} changeable={['drafting', 'routing', 'offers_ready'].includes(value.status ?? '')} /> : null}
      {role === 'requester' && ['routing', 'offers_ready'].includes(value.status ?? '') && (value.route_mode === 'item_sale' || value.route_mode === 'item_free') ? <><PrivateSell id={value.id} /><ChangeAudience from={{ type: 'private', id: value.id }} /></> : null}
      {role === 'requester' ? <OwnerPart value={value} /> : role === 'fulfiller' ? <AcceptedPart value={value} /> : <ProspectPart value={value} />}
    </div>
  );
}

function useItemRun(value: Item) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const privateOn = useDealPrivate().on;
  const run = async (kind: string, call: () => Promise<{ dispatch?: Item } | unknown>, done?: string) => {
    setBusy(kind);
    try {
      const answer = await call() as { dispatch?: Item };
      if (answer?.dispatch?.id) queryClient.setQueryData(dispatchKeys.one(value.id), { dispatch: answer.dispatch });
      else void queryClient.invalidateQueries({ queryKey: dispatchKeys.one(value.id) });
      void queryClient.invalidateQueries({ queryKey: ['dispatch', 'goods'] });
      if (done) toast.success(done);
      return true;
    } catch (error) {
      putRefusalDispatch(queryClient, error);
      toast.error(goodsErrorText(error, privateOn && kind === 'offer' && (value.route_mode === 'item_sale' || value.route_mode === 'item_free')));
      void queryClient.invalidateQueries({ queryKey: dispatchKeys.one(value.id) });
      return false;
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

function when(iso?: string | null): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isFinite(at.getTime()) ? at.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null;
}

function addressText(a: dispatch.DispatchAddress | null | undefined): string | null {
  if (!a?.line1) return null;
  return [a.line1, a.line2, [a.city, [a.state, a.postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean).join(', ');
}

/** Where and when, for the two people of a scheduled deal (the address only inside its window, as the server sends it). */
function PickupCard({ value }: { value: Item }) {
  const pickupLabel = windowText(value.pickup?.window) || windowText(value.scheduled_window);
  const address = addressText(value.address);
  const closed = CLOSED_STATUSES.has(value.status ?? '');
  const unlocks = when(value.pickup?.unlocks_at);
  const rental = value.rental;
  if (!pickupLabel && !address && !value.other_party?.name && !rental) return null;
  return (
    <section data-testid="item.pickup" className={CARD}>
      {value.other_party?.name ? <p className="flex items-center gap-2 text-[15px] font-semibold text-app-text"><User aria-hidden className="h-4 w-4 text-app-text-secondary" />{value.other_party.name}</p> : null}
      <ul className="mt-2 space-y-2 text-[15px] text-app-text first:mt-0">
        {pickupLabel ? <li className="flex items-start gap-2"><CalendarDays aria-hidden className="mt-1 h-4 w-4 shrink-0 text-app-text-secondary" />{`Pickup ${pickupLabel}`}</li> : null}
        {rental?.return_due_at ? <li className="flex items-start gap-2"><CalendarDays aria-hidden className="mt-1 h-4 w-4 shrink-0 text-app-text-secondary" />{`Back by ${when(rental.return_due_at)}`}</li> : null}
        {address && !closed ? <li data-testid="item.address" className="flex items-start gap-2"><MapPin aria-hidden className="mt-1 h-4 w-4 shrink-0 text-app-text-secondary" />{address}</li> : null}
        {value.access?.instructions && !closed ? <li data-testid="item.accessNote" className="flex items-start gap-2"><KeyRound aria-hidden className="mt-1 h-4 w-4 shrink-0 text-app-text-secondary" /><span className="whitespace-pre-wrap break-words">{value.access.instructions}</span></li> : null}
      </ul>
      {/* Only before the pickup: once it is collected (or back) the address is locked for good, not "coming". */}
      {!address && !closed && value.viewer_role === 'fulfiller' && value.status === 'scheduled' && !value.pickup?.handoff_recorded ? (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-app-text-secondary"><Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />{unlocks ? `The address shows from ${unlocks}.` : 'The address shows closer to pickup.'}</p>
      ) : null}
      {value.money ? (
        <dl className="mt-3 grid grid-cols-[minmax(0,8rem)_1fr] gap-x-3 gap-y-1 text-[13px]">
          {value.money.price_text ? <><dt className="text-app-text-secondary">{value.route_mode === 'item_rent' ? 'Rental' : 'Price'}</dt><dd className="text-app-text">{value.money.price_text}</dd></> : null}
          {value.money.deposit_text ? <><dt className="text-app-text-secondary">Deposit</dt><dd className="text-app-text">{value.money.deposit_text}</dd></> : null}
          {value.money.payee_gets_text ? <><dt className="text-app-text-secondary">You get</dt><dd className="text-app-text">{value.money.payee_gets_text}</dd></> : null}
        </dl>
      ) : null}
    </section>
  );
}

// ── The owner ────────────────────────────────────────────────────────────

/** Where the sell page leaves the reason an item it saved could not be listed (payouts not set up). */
export const notListedKey = (id: string) => ['dispatch', 'goods', 'not-listed', id] as const;

function OwnerPart({ value }: { value: Item }) {
  const { busy, run } = useItemRun(value);
  const actions = value.actions ?? {};
  const status = value.status ?? '';
  const [floor, setFloor] = useState(value.floor_cents ? String(value.floor_cents / 100) : '');
  const [approving, setApproving] = useState<dispatchGoods.Offer | null>(null);
  const [handing, setHanding] = useState(false);
  const [proposing, setProposing] = useState(false);
  const offers = (value.offers ?? []).filter((o) => o?.id);
  const sale = value.route_mode === 'item_sale';
  const floorCents = floor.trim() ? parseDollars(floor) : null;
  const queryClient = useQueryClient();
  // Why it isn't listed yet, when listing was refused for payouts (here or on the sell page just before).
  const [payoutsNote, setPayoutsNote] = useState<string | null>(() => queryClient.getQueryData<string>(notListedKey(value.id)) ?? null);
  const publish = async () => {
    try {
      await askingAdult(() => api.dispatchGoods.publish(value.id, floorCents ? { floor_cents: floorCents } : {})).then((answer) => {
        if (answer?.dispatch?.id) queryClient.setQueryData(dispatchKeys.one(value.id), { dispatch: answer.dispatch });
      });
      queryClient.removeQueries({ queryKey: notListedKey(value.id) });
      setPayoutsNote(null);
      void queryClient.invalidateQueries({ queryKey: ['dispatch', 'goods'] });
      toast.success('Listed. You’ll hear when someone wants it.');
    } catch (error) {
      const e = apiError(error);
      if (e.code === 'PAYEE_NOT_READY') setPayoutsNote(e.message);
      else toast.error(goodsErrorText(error));
    }
  };

  return (
    <>
      {status === 'drafting' ? (
        <section data-testid="item.publish" className={CARD}>
          <h3 className="text-[15px] font-bold text-app-text">Ready to list it?</h3>
          <p className="mt-1 text-[13px] text-app-text-secondary">It isn’t a public listing: Pantopus shows it only to people near you who are looking for something like it.</p>
          {sale ? (
            <div className="mt-3">
              <label htmlFor="item-floor" className="mb-1 block text-sm font-semibold text-app-text">Lowest offer you’ll take (optional)</label>
              <input id="item-floor" data-testid="item.floor" inputMode="decimal" value={floor} onChange={(e) => setFloor(e.target.value)} placeholder="$80" className={`${FIELD} sm:max-w-40`} />
              <p className="mt-1 text-xs text-app-text-secondary">Offers under it are turned down kindly for you; nobody but you ever sees it.</p>
            </div>
          ) : null}
          {actions.publish ? (
            <button type="button" data-testid="item.publish.send" disabled={!!busy || (floor.trim() !== '' && !floorCents)}
              onClick={() => void run('publish', publish)}
              className={`${PRIMARY} mt-4 w-full sm:w-auto`}>
              {busy === 'publish' ? 'Listing…' : 'List it'}
            </button>
          ) : null}
          {payoutsNote ? (
            <p role="alert" data-testid="item.publish.payouts" className="mt-3 text-[13px] text-app-text">
              {payoutsNote}{' '}<Link href="/app/settings/payments" className="font-semibold text-primary-700 hover:underline dark:text-primary-300">Payment settings</Link>
            </p>
          ) : null}
        </section>
      ) : null}

      {(status === 'routing' || status === 'offers_ready') ? (
        <section data-testid="item.offers" className={CARD}>
          <h3 className="text-[15px] font-bold text-app-text">{offers.length > 0 ? 'Offers' : 'Listed privately'}</h3>
          {offers.length === 0 ? (
            <p className="mt-1 text-[13px] text-app-text-secondary">People near you who are looking for this can find it. Offers show up here and in Needs you.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {offers.map((offer) => (
                <li key={offer.id} data-testid={`item.offer.${offer.id}`} className="rounded-xl border border-app-border p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-lg font-bold tabular-nums text-app-text">{paidAmount(offer) || (value.route_mode === 'item_free' ? 'Wants it' : 'Wants to borrow it')}</span>
                    {offer.state === 'approved_pay_now' || offer.state === 'approved_waiting_payment' ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">{offer.state_text || 'Approved · paying'}</span> : null}
                  </div>
                  <p className="mt-1 text-[13px] text-app-text-secondary">
                    {[windowText(offer.window), offer.from?.verified_resident ? 'Verified home' : null, offer.from?.distance_text || offer.from?.distance_label].filter(Boolean).join(' · ')}
                  </p>
                  {offer.you_get_text ? <p className="text-xs text-app-text-secondary">{`You get ${offer.you_get_text}`}</p> : null}
                  {offer.can?.approve || offer.can?.decline ? (
                    <div className="mt-3 flex gap-2">
                      {offer.can?.approve ? <button type="button" data-testid={`item.offer.approve.${offer.id}`} disabled={!!busy} onClick={() => setApproving(offer)} className={`${PRIMARY} flex-1`}>Approve</button> : null}
                      {offer.can?.decline ? (
                        <button type="button" data-testid={`item.offer.decline.${offer.id}`} disabled={!!busy}
                          onClick={() => void run(`decline-${offer.id}`, () => api.dispatchGoods.declineOffer(value.id, offer.id as string))}
                          className={`${QUIET} flex-1`}>No thanks</button>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {sale && value.floor_cents !== undefined ? (
            <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-app-border-subtle pt-3">
              <div>
                <label htmlFor="item-floor-edit" className="mb-1 block text-xs text-app-text-secondary">Lowest offer you’ll take</label>
                <input id="item-floor-edit" inputMode="decimal" value={floor} onChange={(e) => setFloor(e.target.value)} placeholder="$80" className={`${FIELD} w-32`} />
              </div>
              <button type="button" disabled={!!busy || !floorCents} data-testid="item.floor.save"
                onClick={() => void run('floor', () => api.dispatchGoods.setFloor(value.id, floorCents as number), 'Saved.')}
                className="min-h-[44px] rounded-xl px-3 text-sm font-semibold text-primary-700 hover:bg-app-hover disabled:opacity-50 dark:text-primary-300">Save</button>
            </div>
          ) : null}
          <button type="button" data-testid="item.unpublish" disabled={!!busy}
            onClick={async () => {
              if (!(await confirmStore.open({ title: 'Take it down?', description: 'Anyone with an open offer is told kindly.', confirmLabel: 'Take it down', cancelLabel: 'Keep it', variant: 'destructive' }))) return;
              await run('unpublish', () => api.dispatchGoods.unpublish(value.id), 'Taken down.');
            }}
            className="mt-3 min-h-[40px] text-sm font-semibold text-app-text-secondary hover:text-app-text">Take it down</button>
        </section>
      ) : null}

      <PickupCard value={value} />
      <ProofCard value={value} />

      <div className="space-y-2">
        {actions.handed_off ? <button type="button" data-testid="item.handedOff" disabled={!!busy} onClick={() => setHanding(true)} className={`${PRIMARY} w-full`}>Handed off</button> : null}
        {actions.confirm_return ? (
          <button type="button" data-testid="item.confirmReturn" disabled={!!busy}
            onClick={() => void run('return', () => api.dispatchGoods.handoff(value.id, { step: 'return_confirmed', client_request_id: requestId() }), (value.rental?.deposit?.cents ?? value.deposit_cents ?? 0) > 0 ? 'Back with you. The deposit goes back to them.' : 'Back with you.')}
            className={`${PRIMARY} w-full`}>Returned fine</button>
        ) : null}
        {value.rental?.deposit?.proposal ? (
          <p data-testid="item.deposit.asked" className="text-[15px] text-app-text">
            {`You asked to keep ${value.rental.deposit.proposal.kept_text || formatCents(value.rental.deposit.proposal.kept_cents)}${value.rental.deposit.proposal.back_text ? `; ${value.rental.deposit.proposal.back_text} goes back` : ''}. Waiting for their answer.`}
          </p>
        ) : null}
        {actions.propose_deposit || (actions.propose_deposit === undefined && value.status === 'needs_attention' && value.route_mode === 'item_rent') ? (
          <button type="button" data-testid="item.proposeDeposit" disabled={!!busy} onClick={() => setProposing(true)} className={`${QUIET} w-full`}>
            {value.rental?.deposit?.keep_part === false ? 'Keep the deposit' : 'Keep part of the deposit'}
          </button>
        ) : null}
        <ResolveButtons value={value} busy={busy} run={run} />
        {actions.refund ? (
          <button type="button" data-testid="item.refund" disabled={!!busy}
            onClick={async () => {
              if (!(await confirmStore.open({ title: 'Refund in full?', description: 'They get all of it back.', confirmLabel: 'Refund', cancelLabel: 'Back', givesUp: true }))) return;
              await run('refund', () => api.dispatchGoods.refund(value.id, requestId()), 'The refund was sent to the bank.');
            }}
            className={`${QUIET} w-full`}>Refund</button>
        ) : null}
        <CloseButtons value={value} busy={busy} run={run} owner />
      </div>

      {approving ? <ApproveOfferSheet value={value} offer={approving} onClose={() => setApproving(null)} /> : null}
      {handing ? <HandoffSheet value={value} step="handed_off" title="Handed off" body="They’re asked to confirm. If they don’t, it’s confirmed for them after a day." onClose={() => setHanding(false)} /> : null}
      {proposing ? <DepositSheet value={value} onClose={() => setProposing(false)} /> : null}
    </>
  );
}

function ApproveOfferSheet({ value, offer, onClose }: { value: Item; offer: dispatchGoods.Offer; onClose: () => void }) {
  const { busy, run } = useItemRun(value);
  const [note, setNote] = useState('');
  const attempt = useRef<string | null>(null);
  const paid = value.route_mode === 'item_sale' || value.route_mode === 'item_rent';
  const approve = async () => {
    if (!offer.terms_digest) return;
    attempt.current = attempt.current || requestId();
    const ok = await run('approve', () => api.dispatchGoods.approveOffer(value.id, offer.id as string, {
      terms_digest: offer.terms_digest as string, ...(note.trim() ? { access_instructions: note.trim() } : {}), client_request_id: attempt.current as string,
    }), paid ? 'Approved. They have a day to pay.' : 'Approved.');
    if (ok) onClose();
  };
  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title="Approve this offer?" subhead={[paidAmount(offer), windowText(offer.window)].filter(Boolean).join(' · ') || undefined}>
      <div className="space-y-4" data-testid="item.approve">
        {paid ? <p className="text-sm text-app-text">Their card is held when they pay, and charged only once they’ve picked it up.</p> : null}
        <div>
          <label htmlFor="item-access-note" className="mb-1 block text-sm font-semibold text-app-text">Pickup note (optional)</label>
          <textarea id="item-access-note" data-testid="item.approve.note" value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)}
            placeholder="On the porch by the bench" className={`${FIELD} resize-none`} />
          <p className="mt-1.5 flex items-start gap-1.5 text-xs text-app-text-secondary"><Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />{paid ? 'Your address and this note show to them only once they’ve paid, around the pickup time.' : 'Your address and this note show to them only around the pickup time.'}</p>
        </div>
        <button type="button" data-testid="item.approve.send" disabled={!!busy || !offer.terms_digest} onClick={() => void approve()} className={`${PRIMARY} w-full`}>
          {busy ? 'Approving…' : 'Approve'}
        </button>
      </div>
    </BottomSheet>
  );
}

function HandoffSheet({ value, step, title, body, needsPhotos, onClose }: {
  value: Item; step: dispatchGoods.HandoffStep; title: string; body: string; needsPhotos?: boolean; onClose: () => void;
}) {
  const { busy, run } = useItemRun(value);
  const picker = usePhotoPicker(6);
  const [notes, setNotes] = useState('');
  const attempt = useRef<string>(requestId());
  const send = async () => {
    let ids: string[] = [];
    try { ids = await picker.upload(); } catch (error) { toast.error(apiError(error).message); return; }
    const ok = await run('handoff', () => api.dispatchGoods.handoff(value.id, {
      step, ...(ids.length ? { media_file_ids: ids } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}), client_request_id: attempt.current,
    }), 'Done.');
    if (ok) { picker.clear(); onClose(); }
  };
  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title={title} subhead={body}>
      <div className="space-y-3" data-testid={`item.handoff.${step}`}>
        {picker.view(!!busy, needsPhotos ? 'Add photos (at least one)' : 'Add photos')}
        <textarea value={notes} maxLength={500} rows={2} onChange={(e) => setNotes(e.target.value)} placeholder="Anything to note (optional)" aria-label="Note" className={`${FIELD} resize-none`} />
        <button type="button" data-testid={`item.handoff.${step}.send`} disabled={!!busy || (needsPhotos && picker.count === 0)} onClick={() => void send()} className={`${PRIMARY} w-full`}>
          {busy ? 'Sending…' : title}
        </button>
      </div>
    </BottomSheet>
  );
}

function DepositSheet({ value, onClose }: { value: Item; onClose: () => void }) {
  const { busy, run } = useItemRun(value);
  const picker = usePhotoPicker(6);
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const max = value.rental?.deposit?.cents ?? value.deposit_cents ?? 0;
  // Kept whole or not at all between the two while `keep_part` is false (2C.14): no amount to type.
  const whole = value.rental?.deposit?.keep_part === false;
  const cents = whole ? max : parseDollars(amount);
  const send = async () => {
    if (!cents) return;
    let ids: string[] = [];
    try { ids = await picker.upload(); } catch (error) { toast.error(apiError(error).message); return; }
    const ok = await run('deposit', () => api.dispatchGoods.proposeDeposit(value.id, { kept_cents: cents, media_file_ids: ids, notes: notes.trim() || null }), 'Sent to them.');
    if (ok) onClose();
  };
  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title={whole ? 'Keep the deposit' : 'Keep part of the deposit'} subhead={max ? (whole ? formatCents(max) : `Up to ${formatCents(max)}`) : undefined}>
      <div className="space-y-3" data-testid="item.deposit.propose">
        {!whole ? <input inputMode="decimal" aria-label="Amount to keep" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="$20" className={`${FIELD} sm:max-w-40`} /> : null}
        {picker.view(!!busy, 'Add photos of the damage')}
        <textarea value={notes} maxLength={500} rows={2} onChange={(e) => setNotes(e.target.value)} placeholder="What happened" aria-label="What happened" className={`${FIELD} resize-none`} />
        <p className="text-xs text-app-text-secondary">They can accept it, or the Pantopus team decides.</p>
        <button type="button" data-testid="item.deposit.send" disabled={!!busy || !cents || (!whole && picker.count === 0) || (max > 0 && cents > max)} onClick={() => void send()} className={`${PRIMARY} w-full`}>
          {busy ? 'Sending…' : 'Send'}
        </button>
      </div>
    </BottomSheet>
  );
}

/** Cancel and Something's wrong, for either person, where the server offers them. */
function CloseButtons({ value, busy, run, owner = false }: { value: Item; busy: string | null; run: ReturnType<typeof useItemRun>['run']; owner?: boolean }) {
  const actions = value.actions ?? {};
  const [problem, setProblem] = useState(false);
  if (!actions.cancel && !actions.attention) return null;
  const scheduled = ['scheduled', 'changed', 'in_motion'].includes(value.status ?? '');
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      {actions.attention ? <button type="button" data-testid="item.attention" disabled={!!busy} onClick={() => setProblem(true)} className={`${QUIET} flex-1`}>There’s a problem</button> : null}
      {actions.cancel ? (
        <button type="button" data-testid="item.cancel" disabled={!!busy}
          onClick={async () => {
            const theirs = owner && scheduled;
            // From the pickup time on it may be gone already: the server asks the owner before a hold goes (goods/handoff.js).
            const asksOwner = !owner && scheduled && ['item_sale', 'item_rent'].includes(value.route_mode ?? '') && Date.parse(value.scheduled_window?.start_at ?? '') <= Date.now();
            if (!(await askFirst({ title: 'Call it off?', description: asksOwner ? 'The pickup time has begun, so we ask the owner first whether they still have it. The hold on your card is released as soon as they say so.' : `Any hold on ${theirs ? 'their' : 'a'} card is released in full.`, confirmLabel: 'Call it off', cancelLabel: 'Keep it', variant: 'destructive' }))) return;
            const relist = theirs ? await askFirst({ title: 'List it again for others?', confirmLabel: 'List it again', cancelLabel: 'Don’t list it' }) : false;
            await run('cancel', () => api.dispatchGoods.cancel(value.id, { ...(owner ? { relist } : {}), client_request_id: requestId() }), 'Called off.');
          }}
          className="min-h-[44px] flex-1 rounded-xl px-4 text-[15px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60 dark:hover:bg-red-950/30">Call it off</button>
      ) : null}
      {problem ? <ProblemSheet value={value} onClose={() => setProblem(false)} /> : null}
    </div>
  );
}

const PROBLEMS: { key: 'not_as_described' | 'no_show' | 'damaged' | 'not_returned' | 'other'; label: string }[] = [
  { key: 'not_as_described', label: 'Not as described' },
  { key: 'no_show', label: 'They didn’t show' },
  { key: 'damaged', label: 'It came back damaged' },
  { key: 'not_returned', label: 'It wasn’t returned' },
  { key: 'other', label: 'Something else' },
];

function ProblemSheet({ value, onClose }: { value: Item; onClose: () => void }) {
  const { busy, run } = useItemRun(value);
  const picker = usePhotoPicker(6);
  const [kind, setKind] = useState<(typeof PROBLEMS)[number]['key']>('other');
  const [notes, setNotes] = useState('');
  const send = async () => {
    let ids: string[] = [];
    try { ids = await picker.upload(); } catch (error) { toast.error(apiError(error).message); return; }
    const ok = await run('attention', () => api.dispatchGoods.attention(value.id, { kind, notes: notes.trim() || null, ...(ids.length ? { media_file_ids: ids } : {}) }), 'The Pantopus team is on it.');
    if (ok) onClose();
  };
  const kinds = PROBLEMS.filter((p) => value.route_mode === 'item_rent' || (p.key !== 'damaged' && p.key !== 'not_returned'));
  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title="There’s a problem" subhead="Money not yet paid out is held while the Pantopus team looks.">
      <div className="space-y-3" data-testid="item.problem">
        <div className="flex flex-wrap gap-2" role="group" aria-label="What happened">
          {kinds.map((p) => (
            <button key={p.key} type="button" aria-pressed={kind === p.key} onClick={() => setKind(p.key)}
              className={`h-9 rounded-full border px-3 text-sm font-semibold ${kind === p.key ? 'border-primary-600 bg-primary-600 text-white' : 'border-app-border text-app-text hover:bg-app-hover'}`}>{p.label}</button>
          ))}
        </div>
        <textarea value={notes} maxLength={500} rows={3} onChange={(e) => setNotes(e.target.value)} placeholder="What happened" aria-label="What happened" className={`${FIELD} resize-none`} />
        {picker.view(!!busy)}
        <button type="button" data-testid="item.problem.send" disabled={!!busy} onClick={() => void send()} className={`${PRIMARY} w-full`}>{busy ? 'Sending…' : 'Tell Pantopus'}</button>
      </div>
    </BottomSheet>
  );
}

const PROOF_STEPS: { key: 'before' | 'handoff' | 'after'; label: string }[] = [
  { key: 'before', label: 'When it went out' }, { key: 'handoff', label: 'Handed off' }, { key: 'after', label: 'When it came back' },
];

/** The handoff record: photos and notes at pickup, handoff and return, as each person left them. */
function ProofCard({ value }: { value: Item }) {
  const proof = value.completion_proof ?? null;
  const steps = PROOF_STEPS.map((step) => ({ ...step, data: proof?.[step.key] ?? null }))
    .filter((step) => step.data && (step.data.notes || (step.data.media ?? []).some((m) => m?.url)));
  if (steps.length === 0) return null;
  return (
    <section data-testid="item.proof" className={CARD}>
      <h3 className="text-[15px] font-bold text-app-text">Photos and notes</h3>
      {steps.map((step) => (
        <div key={step.key} className="mt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-app-text-muted">{step.label}</p>
          {step.data?.notes ? <p className="mt-1 whitespace-pre-wrap text-[15px] text-app-text">{step.data.notes}</p> : null}
          {(step.data?.media ?? []).filter((m) => m?.url).length > 0 ? (
            <ul className="mt-2 flex gap-2 overflow-x-auto">
              {(step.data?.media ?? []).filter((m) => m?.url).map((m, i) => (
                <li key={m.id || m.url} className="h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-app-surface-sunken">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={m.url} alt={`${step.label}, photo ${i + 1}`} className="h-full w-full object-cover" />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}
    </section>
  );
}

/** Ending a problem between the two, without the team (2C.14 resolve): who may is the server's `actions`. */
function ResolveButtons({ value, busy, run }: { value: Item; busy: string | null; run: ReturnType<typeof useItemRun>['run'] }) {
  const actions = value.actions ?? {};
  if (!actions.resolve_sorted && !actions.resolve_give_back) return null;
  return (
    <div className="flex flex-col gap-2 sm:flex-row" data-testid="item.resolve">
      {actions.resolve_sorted ? (
        <button type="button" data-testid="item.resolve.sorted" disabled={!!busy}
          onClick={() => void run('sorted', () => api.dispatchGoods.resolve(value.id, 'sorted'), 'Sorted.')} className={`${PRIMARY} flex-1`}>It’s fine after all</button>
      ) : null}
      {actions.resolve_give_back ? (
        <button type="button" data-testid="item.resolve.giveBack" disabled={!!busy}
          onClick={async () => {
            if (!(await confirmStore.open({ title: 'Call it off and give it all back?', description: 'Every hold is released and anything charged is refunded in full.', confirmLabel: 'Give it back', cancelLabel: 'Back', variant: 'destructive' }))) return;
            await run('give_back', () => api.dispatchGoods.resolve(value.id, 'give_back'), 'Everything goes back to them.');
          }} className={`${QUIET} flex-1`}>Call it off and give it back</button>
      ) : null}
    </div>
  );
}

// ── A person it was matched to, or who offered ───────────────────────────

function ProspectPart({ value }: { value: Item }) {
  const { busy, run } = useItemRun(value);
  const actions = value.actions ?? {};
  const mine = value.my_offer ?? null;
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [offering, setOffering] = useState(false);
  const [paying, setPaying] = useState(false);
  /** "Review offer" in a search leads here with the owner's own time chosen. */
  const [start, setStart] = useState<string | null>(null);
  const mayOffer = !!actions.offer;
  useEffect(() => { const handed = mayOffer ? takeOffer(value.id) : null; if (handed) { setStart(handed.window.start_at); setOffering(true); } }, [mayOffer, value.id]);

  const ask = async () => {
    const q = question.trim();
    if (!q) return;
    try {
      const reply = await api.dispatchGoods.ask(value.id, q);
      setAnswer(reply.answer || 'The owner hasn’t said. You can still make an offer.');
    } catch (error) {
      toast.error(goodsErrorText(error));
    }
  };

  return (
    <>
      {mine ? (
        <section data-testid="item.myOffer" data-state={mine.state} className={CARD}>
          <h3 className="text-[15px] font-bold text-app-text">Your offer</h3>
          <p className="mt-1 text-[15px] text-app-text">{[paidAmount(mine) || freeWords(value.route_mode), windowText(mine.window)].filter(Boolean).join(' · ') || mine.state_text || 'Sent'}</p>
          {mine.message ? <p className="mt-1 text-[13px] text-app-text-secondary">{mine.message}</p> : null}
          {mine.state === 'approved_pay_now' ? (
            <p className="mt-1 text-[13px] text-app-text">{`Approved. Pay by ${when(mine.pay_by) || 'tomorrow'} to keep it; your card is charged only once you’ve picked it up.`}</p>
          ) : null}
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            {mine.can?.pay || actions.pay ? <button type="button" data-testid="item.pay" disabled={!!busy} onClick={() => setPaying(true)} className={`${PRIMARY} flex-1`}>Pay now</button> : null}
            {mine.can?.withdraw || actions.withdraw ? (
              <button type="button" data-testid="item.withdraw" disabled={!!busy}
                onClick={() => void run('withdraw', () => api.dispatchGoods.withdrawOffer(value.id), 'Offer taken back.')} className={`${QUIET} flex-1`}>Take back my offer</button>
            ) : null}
          </div>
        </section>
      ) : null}

      {actions.offer && !(mine && ['waiting', 'approved_pay_now'].includes(mine.state ?? '')) ? (
        <button type="button" data-testid="item.offer" disabled={!!busy} onClick={() => setOffering(true)} className={`${PRIMARY} w-full`}>
          {value.route_mode === 'item_sale' ? 'Make an offer' : value.route_mode === 'item_rent' ? 'Rent it' : value.route_mode === 'item_borrow' ? 'Ask to borrow it' : 'Ask for it'}
        </button>
      ) : null}

      {value.viewer_role === 'invited' ? (
        <section data-testid="item.ask" className={CARD}>
          <h3 className="flex items-center gap-2 text-[15px] font-bold text-app-text"><MessageCircleQuestion aria-hidden className="h-4 w-4 text-primary-600" />Ask about it</h3>
          <div className="mt-2 flex gap-2">
            <input value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void ask(); }}
              placeholder="Does it fold flat?" aria-label="Your question" data-testid="item.ask.input" className={FIELD} />
            <button type="button" onClick={() => void ask()} disabled={!question.trim()} data-testid="item.ask.send" className={`${QUIET} shrink-0`}>Ask</button>
          </div>
          {answer ? <p data-testid="item.ask.answer" className="mt-2 text-[15px] text-app-text">{answer}</p> : null}
          <p className="mt-2 text-xs text-app-text-secondary">Answered from what the owner wrote. Your question isn’t sent to them.</p>
        </section>
      ) : null}

      {offering ? <OfferSheet value={value} start={start} onClose={() => setOffering(false)} /> : null}
      {paying && mine?.terms_digest ? <PaySheet value={value} digest={mine.terms_digest} onClose={() => setPaying(false)} /> : null}
    </>
  );
}

function OfferSheet({ value, start = null, onClose }: { value: Item; /** A time to begin with. */ start?: string | null; onClose: () => void }) {
  const { busy, run } = useItemRun(value);
  const slots = useQuery({ queryKey: ['dispatch', 'goods', 'slots', value.id], queryFn: () => api.dispatchGoods.getSlots(value.id), retry: false, staleTime: 60_000 });
  const ask = value.scope?.terms?.ask_cents ?? value.price_cents ?? null;
  const [amount, setAmount] = useState(ask ? String(ask / 100) : '');
  const [picked, setSlot] = useState<number | null>(null);
  const maxDays = value.scope?.terms?.max_days ?? value.max_days ?? 1;
  const lending = value.route_mode === 'item_rent' || value.route_mode === 'item_borrow';
  const [days, setDays] = useState(1);
  const attempt = useRef<string>(requestId());
  const sale = value.route_mode === 'item_sale';
  const cents = sale ? parseDollars(amount) : null;
  const choices = slots.data?.slots ?? [];
  const given = start ? choices.findIndex((one) => Date.parse(one.start_at ?? '') === Date.parse(start)) : -1;
  const slot = picked ?? (given >= 0 ? given : null);
  const send = async () => {
    const picked = slot !== null ? choices[slot] : null;
    if (!picked?.start_at || !picked?.end_at || (sale && !cents)) return;
    let under: string | null = null;
    const ok = await run('offer', async () => {
      const answer = await askingAdult(() => api.dispatchGoods.makeOffer(value.id, {
        ...(sale ? { amount_cents: cents } : {}), window: { start_at: picked.start_at as string, end_at: picked.end_at as string },
        ...(lending ? { days } : {}), client_request_id: attempt.current,
      }));
      // Under the floor: answered kindly at once; nothing was written and the owner never hears of it.
      if (!answer.offer?.id) under = answer.offer?.message || 'The seller isn’t taking offers at that price.';
      return answer;
    });
    if (under) toast.info(under);
    if (ok) onClose();
  };
  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title={sale ? 'Make an offer' : 'When can you pick it up?'}>
      <div className="space-y-4" data-testid="item.offerSheet">
        {sale ? (
          <div>
            <label htmlFor="item-offer-amount" className="mb-1 block text-sm font-semibold text-app-text">Your offer</label>
            <input id="item-offer-amount" data-testid="item.offer.amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${FIELD} sm:max-w-40`} />
            {ask ? <p className="mt-1 text-xs text-app-text-secondary">{`Asking ${formatCents(ask)}.`}</p> : null}
          </div>
        ) : null}
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-app-text">Pickup</legend>
          {slots.isPending ? <div className="h-20 animate-pulse rounded-xl bg-app-surface-sunken" /> : choices.length === 0 ? (
            <p className="text-sm text-app-text-secondary">No pickup times in the next few days. Try again later.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {choices.map((c, i) => (
                <label key={`${c.start_at}-${i}`} className={`flex cursor-pointer items-center gap-2 rounded-xl border p-3 text-sm ${slot === i ? 'border-primary-500 bg-primary-50/60 dark:bg-primary-900/20' : 'border-app-border'}`}>
                  <input type="radio" name="item-slot" checked={slot === i} onChange={() => setSlot(i)} />
                  <span className="text-app-text">{windowText(c)}</span>
                </label>
              ))}
            </div>
          )}
        </fieldset>
        {lending && maxDays > 1 ? (
          <label className="block">
            <span className="mb-1 block text-sm font-semibold text-app-text">For how long</span>
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} className={`${FIELD} sm:max-w-40`}>
              {Array.from({ length: maxDays }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d === 1 ? '1 day' : `${d} days`}</option>)}
            </select>
          </label>
        ) : null}
        <p className="text-xs text-app-text-secondary">The owner sees your offer and that you’re verified, not your name, until a pickup is booked.</p>
        <button type="button" data-testid="item.offer.send" disabled={!!busy || slot === null || (sale && !cents)} onClick={() => void send()} className={`${PRIMARY} w-full`}>
          {busy ? 'Sending…' : sale && cents ? `Offer ${formatCents(cents)}` : 'Send'}
        </button>
      </div>
    </BottomSheet>
  );
}

/**
 * Holds on the card (2C.14): the next hold that still wants a card, with Stripe's own form, then the next, until the
 * server answers none (a sale: the price; a rental: the rent, then the deposit). Charged only once it's picked up.
 */
function PaySheet({ value, digest, onClose }: { value: Item; digest: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [sheet, setSheet] = useState<(api.dispatch.PaymentSheet & { role?: string }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const roleWords: Record<string, string> = { price: 'the price', rent_fee: 'the rental', deposit: 'the refundable deposit' };
  const finish = (next: Item | undefined) => {
    if (next?.id) queryClient.setQueryData(dispatchKeys.one(value.id), { dispatch: next });
    else void queryClient.invalidateQueries({ queryKey: dispatchKeys.one(value.id) });
    toast.success('Held. The address shows around pickup time.');
    onClose();
  };
  const next = async () => {
    setLoading(true);
    setProblem(null);
    try {
      const answer = await api.dispatchGoods.pay(value.id, { terms_digest: digest });
      if (answer.pay?.client_secret) setSheet(answer.pay);
      else finish(answer.dispatch);
    } catch (error) {
      setProblem(goodsErrorText(error));
    } finally {
      setLoading(false);
    }
  };
  const started = useRef(false);
  if (!started.current) { started.current = true; void next(); }
  const amount = sheet ? sheet.amount_text || formatCents(sheet.amount_cents) : '';
  return (
    <BottomSheet open onClose={onClose} title="Hold on your card" subhead="Charged only once you’ve picked it up. Called off before that, it’s released in full.">
      <div className="space-y-3" data-testid="item.paySheet">
        {problem ? <p role="alert" className="text-sm text-red-600">{problem}</p> : null}
        {loading && !sheet ? <div className="h-40 animate-pulse rounded-xl bg-app-surface-sunken" role="status" aria-label="Loading the payment form" /> : null}
        {sheet ? (
          <>
            {sheet.role ? <p className="text-sm text-app-text">{`Hold ${roleWords[sheet.role] || 'the amount'}: ${amount}`}</p> : null}
            <PayWithStripe
              key={sheet.payment_id}
              sheet={{ client_secret: sheet.client_secret, publishable_key: sheet.publishable_key as string, quote: { total_text: amount } }}
              returnUrl={typeof window === 'undefined' ? '' : window.location.href}
              payLabel={`Hold ${amount}`}
              confirm={() => api.dispatchGoods.pay(value.id, { terms_digest: digest })}
              onPaid={(answer) => {
                const reply = answer as { dispatch?: Item; pay?: (api.dispatch.PaymentSheet & { role?: string }) | null } | null;
                if (reply?.pay?.client_secret) setSheet(reply.pay);
                else finish(reply?.dispatch);
              }}
              onCancel={onClose}
              overCodes={['PAY_WINDOW_PASSED', 'OFFER_NOT_OPEN']}
            />
          </>
        ) : null}
      </div>
    </BottomSheet>
  );
}

// ── The accepted person ──────────────────────────────────────────────────

function AcceptedPart({ value }: { value: Item }) {
  const { busy, run } = useItemRun(value);
  const actions = value.actions ?? {};
  const [step, setStep] = useState<dispatchGoods.HandoffStep | null>(null);
  const [runner, setRunner] = useState(false);
  // Watched, not fetched: set by the runner sheet once a helper is being asked.
  const openRun = useQuery<string | null>({ queryKey: runKey(value.id), queryFn: async () => null, enabled: false, staleTime: Infinity }).data ?? null;
  const [windowing, setWindowing] = useState(false);
  const proposal = value.rental?.deposit?.proposal ?? null;
  const rental = value.route_mode === 'item_rent' || value.route_mode === 'item_borrow';
  return (
    <>
      <PickupCard value={value} />
      <ProofCard value={value} />
      {proposal ? (
        <section data-testid="item.depositProposal" className={CARD}>
          <h3 className="text-[15px] font-bold text-app-text">{`The owner asks to keep ${proposal.kept_text || formatCents(proposal.kept_cents)} of the deposit`}</h3>
          {proposal.notes ? <p className="mt-1 text-[15px] text-app-text">{proposal.notes}</p> : null}
          {proposal.back_text ? <p className="mt-1 text-[13px] text-app-text-secondary">{/^\$/.test(proposal.back_text) ? `${proposal.back_text} comes back to you.` : proposal.back_text}</p> : null}
          {actions.answer_deposit !== false ? (
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              {proposal.terms_digest || value.terms_digest ? (
                <button type="button" data-testid="item.deposit.accept" disabled={!!busy}
                  onClick={() => void run('accept-deposit', () => api.dispatchGoods.answerDeposit(value.id, { accept: true, terms_digest: (proposal.terms_digest || value.terms_digest) as string }), 'Done.')}
                  className={`${PRIMARY} flex-1`}>Accept</button>
              ) : null}
              <button type="button" data-testid="item.deposit.leave" disabled={!!busy}
                onClick={() => void run('leave-deposit', () => api.dispatchGoods.answerDeposit(value.id, { accept: false }), 'The Pantopus team decides.')}
                className={`${QUIET} flex-1`}>Leave it to Pantopus</button>
            </div>
          ) : null}
        </section>
      ) : null}
      <ResolveButtons value={value} busy={busy} run={run} />
      <div className="space-y-2">
        {actions.picked_up ? <button type="button" data-testid="item.pickedUp" disabled={!!busy} onClick={() => setStep('picked_up')} className={`${PRIMARY} w-full`}>Picked up</button> : null}
        {actions.returned ? <button type="button" data-testid="item.returned" disabled={!!busy} onClick={() => setStep('returned')} className={`${PRIMARY} w-full`}>Returned</button> : null}
        {actions.ask_window ? <button type="button" data-testid="item.askWindow" disabled={!!busy} onClick={() => setWindowing(true)} className={`${QUIET} w-full`}>Ask for another pickup time</button> : null}
        {openRun ? (
          <p data-testid="item.pickupRun.asked" className="text-[13px] text-app-text">
            A helper near you is being asked to collect it.{' '}
            <Link href={dispatchPath(openRun)} className="font-semibold text-primary-700 hover:underline dark:text-primary-300">Open</Link>
          </p>
        ) : actions.pickup_run ? <button type="button" data-testid="item.pickupRun" disabled={!!busy} onClick={() => setRunner(true)} className={`${QUIET} w-full`}>Have someone pick it up for me</button> : null}
        <CloseButtons value={value} busy={busy} run={run} />
      </div>
      {step === 'picked_up' ? (
        <HandoffSheet value={value} step="picked_up" title="Picked up" needsPhotos={value.route_mode === 'item_rent'}
          body={rental ? 'A photo or two of how it looks now protects you both.' : value.route_mode === 'item_free' ? 'It’s yours now. Nothing is paid: it was free.' : 'Your card is charged now, and the owner is paid.'} onClose={() => setStep(null)} />
      ) : null}
      {step === 'returned' ? (
        <HandoffSheet value={value} step="returned" title="Returned" needsPhotos={value.route_mode === 'item_rent'}
          body={(value.rental?.deposit?.cents ?? value.deposit_cents ?? 0) > 0 ? 'A photo of how you left it. The owner confirms, and the deposit is released.' : 'A photo of how you left it. The owner confirms.'} onClose={() => setStep(null)} />
      ) : null}
      {windowing ? <WindowSheet value={value} onClose={() => setWindowing(false)} /> : null}
      {runner ? <RunnerSheet value={value} onClose={() => setRunner(false)} /> : null}
    </>
  );
}

function WindowSheet({ value, onClose }: { value: Item; onClose: () => void }) {
  const { busy, run } = useItemRun(value);
  const slots = useQuery({ queryKey: ['dispatch', 'goods', 'slots', value.id], queryFn: () => api.dispatchGoods.getSlots(value.id), retry: false });
  const [slot, setSlot] = useState<number | null>(null);
  const choices = slots.data?.slots ?? [];
  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title="Another pickup time" subhead="The owner approves it or keeps the old one.">
      <div className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-2">
          {choices.map((c, i) => (
            <label key={`${c.start_at}-${i}`} className={`flex cursor-pointer items-center gap-2 rounded-xl border p-3 text-sm ${slot === i ? 'border-primary-500' : 'border-app-border'}`}>
              <input type="radio" name="item-window" checked={slot === i} onChange={() => setSlot(i)} /><span className="text-app-text">{windowText(c)}</span>
            </label>
          ))}
        </div>
        <button type="button" disabled={!!busy || slot === null}
          onClick={async () => { if (slot !== null && await run('window', () => api.dispatchGoods.askWindow(value.id, choices[slot]), 'Asked.')) onClose(); }}
          className={`${PRIMARY} w-full`}>Ask</button>
      </div>
    </BottomSheet>
  );
}

/** The pickup run the buyer asked for from this page (the item's view doesn't name it). */
const runKey = (id: string) => ['dispatch', 'goods', 'run', id] as const;

function RunnerSheet({ value, onClose }: { value: Item; onClose: () => void }) {
  const { busy, run } = useItemRun(value);
  const queryClient = useQueryClient();
  const attempt = useRef<string>(requestId());
  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title="Have someone pick it up" subhead="A verified helper near you collects it for you, as a free favor.">
      <div className="space-y-3">
        <p className="text-sm text-app-text">{windowText(value.pickup?.window ?? value.scheduled_window) ? `At the pickup time, ${windowText(value.pickup?.window ?? value.scheduled_window)}.` : 'At the pickup time.'}</p>
        <button type="button" data-testid="item.pickupRun.send" disabled={!!busy}
          onClick={async () => {
            const asked = await run('runner', async () => {
              const answer = await api.dispatchGoods.pickupRun(value.id, attempt.current);
              // The run is a request of the buyer's own; this page points to it while it is open.
              if (answer.run?.id) queryClient.setQueryData(runKey(value.id), answer.run.id);
              return answer;
            }, 'Asked. You’ll hear when someone takes it.');
            if (asked) onClose();
          }}
          className={`${PRIMARY} w-full`}>{busy ? 'Asking…' : 'Ask for a helper'}</button>
        <p className="text-xs text-app-text-secondary">If nobody can, you can still collect it yourself.</p>
      </div>
    </BottomSheet>
  );
}

export function ItemDone({ value }: { value: Item }) {
  if (!CLOSED_STATUSES.has(value.status ?? '')) return null;
  return <p className="flex items-center gap-2 text-[15px] text-app-text"><CheckCircle2 aria-hidden className="h-5 w-5 text-app-success" />{value.status_text || 'Closed.'}</p>;
}
