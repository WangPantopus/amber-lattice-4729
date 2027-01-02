'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, CalendarDays, CheckCircle2, KeyRound, MapPin, MessageCircle, User } from 'lucide-react';
import * as api from '@pantopus/api';
import type { dispatch } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import { apiError } from '@/components/money/money';
import { QuoteDialogsProvider } from '@/components/quotes/QuoteContext';
import { CLOSED_STATUSES, dispatchErrorText, dispatchKeys, putDispatch, putRefusalDispatch, useDispatch, windowText } from '@/lib/dispatch';
import CancelRequestSheet from './CancelRequestSheet';
import DispatchPicker from './DispatchPicker';
import QuoteCompare, { AccessFields } from './QuoteCompare';
import ScopeSummary, { BusinessFace } from './ScopeSummary';
import FulfillerActions from './FulfillerActions';
import { HoldOwed, PersonInvite, ReapproveChanged } from './help/HoldParts';
import { CrewQuoteSheet } from './help/CrewDay';
import ItemView from './goods/ItemView';
import WantView from './goods/WantView';
import RunnerPickup from './goods/RunnerPickup';
import RefundNote, { REFUND_CAME_BACK } from '@/components/money/RefundNote';

const QuoteForms = dynamic(() => import('@/components/quotes/QuoteForms'), { ssr: false });

// How a status is coloured; one this page doesn't know is plain.
const TONES: Record<string, string> = {
  offers_ready: 'bg-amber-100 text-amber-800', changed: 'bg-amber-100 text-amber-800', reported_done: 'bg-amber-100 text-amber-800',
  scheduled: 'bg-green-100 text-green-700', in_motion: 'bg-green-100 text-green-700',
  confirmed: 'bg-green-100 text-green-700', recorded: 'bg-green-100 text-green-700',
  needs_attention: 'bg-red-100 text-red-700',
};

/**
 * The page for one dispatch, for whoever may see it (the server serializes it for the caller's role): the person who
 * asked, a business it was sent to (`businessId`: a team member acting for it), one whose invite closed, or the
 * business doing the job.
 */
export default function DispatchView({ id, businessId = null }: { id: string; businessId?: string | null }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  // Set when a deposit was just paid here: a short, bounded re-read until the server has booked it.
  const [pollUntil, setPollUntil] = useState(0);
  const read = useDispatch(id, businessId, true, pollUntil);
  const pending = Boolean(read.data?.dispatch?.pending_approval);
  const wasPending = useRef(pending);
  useEffect(() => {
    // Booked (or let go) since it waited for its deposit: Today's Needs you and Orders & payments read again too.
    if (wasPending.current && !pending) {
      void queryClient.invalidateQueries({ queryKey: ['dispatch', 'mine'] });
      void queryClient.invalidateQueries({ queryKey: ['today', 'needs-you'] });
      setPollUntil(0);
    }
    wasPending.current = pending;
  }, [pending, queryClient]);
  const afterDeposit = () => {
    setPollUntil(Date.now() + 60_000);
    void read.refetch();
    void queryClient.invalidateQueries({ queryKey: ['dispatch', 'mine'] });
    void queryClient.invalidateQueries({ queryKey: ['today', 'needs-you'] });
  };
  const value = read.isError ? null : read.data?.dispatch ?? null;
  const notFound = read.isError && apiError(read.error).status === 404;
  const business = value?.dispatch_kind !== 'item' && (businessId !== null || (value?.viewer_role && value.viewer_role !== 'requester'));

  const header = (
    <div className="mb-4 flex items-center gap-3">
      <button aria-label="Back" onClick={() => router.back()} className="rounded-lg p-1.5 transition hover:bg-app-hover"><ArrowLeft className="h-5 w-5 text-app-text" /></button>
      <h1 className="min-w-0 flex-1 truncate text-xl font-bold text-app-text">
        {value?.dispatch_kind === 'item' ? 'Item' : headerTitle(value, business)}
      </h1>
      {value?.status && value.status !== 'drafting' ? (
        <span data-testid="dispatch.status" data-status={value.status}
          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${TONES[value.status] || 'bg-app-surface-sunken text-app-text-secondary'}`}>
          {CLOSED_STATUSES.has(value.status) ? 'Closed' : value.status === 'needs_attention' ? 'Paused' : 'Open'}
        </span>
      ) : null}
    </div>
  );

  let body: React.ReactNode;
  if (read.isPending) {
    body = <div className="flex min-h-[40vh] items-center justify-center" aria-label="Loading"><div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-600 border-t-transparent" /></div>;
  } else if (notFound) {
    body = (
      <div className="py-16 text-center" data-testid="dispatch.gone">
        <AlertCircle className="mx-auto mb-3 h-12 w-12 text-app-text-muted" />
        <p className="text-sm text-app-text-secondary">This isn’t available.</p>
        <Link href={businessId ? `/app/businesses/${encodeURIComponent(businessId)}/dashboard?tab=quotes` : '/app/today'}
          className="mt-4 inline-block text-sm font-semibold text-primary-600 hover:underline">
          {businessId ? 'Go to Quotes' : 'Go to Today'}
        </Link>
      </div>
    );
  } else if (!value) {
    body = (
      <div className="py-16 text-center" role="alert">
        <AlertCircle className="mx-auto mb-3 h-12 w-12 text-app-text-muted" />
        <p className="text-sm text-app-text-secondary">{apiError(read.error).message}</p>
        <button onClick={() => void read.refetch()} className="mt-4 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700">Try again</button>
      </div>
    );
  } else if (value.dispatch_kind === 'item') {
    // A thing, not a service (2C): someone looking for one, or the item itself, for whoever may read it.
    const item = value as unknown as api.dispatchGoods.ItemDispatch;
    const extras = read.data as unknown as { matches?: api.dispatchGoods.ItemCard[]; watch_offer?: api.dispatchGoods.WatchOffer | null; goods_next?: string } | undefined;
    body = item.scope?.side === 'want'
      ? <WantView value={item} initial={extras ?? null} />
      : <ItemView value={item} />;
  } else if ((value.viewer_role === 'invited' || value.viewer_role === 'released') && PERSON_POOLS.has(value.route_mode ?? '')) {
    body = <PersonInvite value={value} />;
  } else if (value.viewer_role === 'invited' || value.viewer_role === 'released') {
    body = <InvitedBody value={value} businessId={businessId} />;
  } else {
    body = <Body value={value} answer={read.data ?? null} businessId={businessId} />;
  }

  return (
    <QuoteDialogsProvider onSent={() => void read.refetch()} onPaid={afterDeposit}>
      <div className="mx-auto max-w-3xl px-4 py-6" data-testid="dispatch.page" data-role={value?.viewer_role}>
        {header}
        {body}
      </div>
    </QuoteDialogsProvider>
  );
}

const CARD = 'rounded-2xl border border-app bg-surface p-5 dark:bg-surface-dark';
// Requests asked of people who opted in to help (2B), not of businesses.
const PERSON_POOLS = new Set(['favor', 'individual_paid']);

/** The page's title for this viewer: a person asked to help is never sent a "quote request". */
function headerTitle(value: dispatch.DispatchDTO | null, business: boolean | '' | null | undefined): string {
  const person = PERSON_POOLS.has(value?.route_mode ?? '');
  if (value?.viewer_role === 'fulfiller') return person ? 'You’re helping' : 'Job';
  if (person && (value?.viewer_role === 'invited' || value?.viewer_role === 'released')) return 'Asked of you';
  return business ? 'Quote request' : 'Your request';
}

function Body({ value, answer, businessId }: {
  value: dispatch.DispatchDTO;
  answer: (Partial<dispatch.DispatchDraftAnswer> & { dispatch: dispatch.DispatchDTO }) | null;
  businessId: string | null;
}) {
  const status = value.status ?? '';
  const fulfiller = value.viewer_role === 'fulfiller';
  return (
    <div className="space-y-4">
      {value.status_text ? <p data-testid="dispatch.statusText" className="text-[15px] font-medium text-app-text">{value.status_text}</p> : null}
      {value.confirm_note || value.support_note || value.money_note ? <p data-testid="dispatch.note" className="text-sm text-app-text-secondary">{value.confirm_note || value.support_note || value.money_note}</p> : null}

      {status === 'drafting' && !fulfiller ? (
        <>
          <div className={CARD}><ScopeSummary scope={value.scope} areaLabel={value.area_label} licenseRequired={value.license_required && value.scope?.category !== 'home_other'} hideSummary={value.actions?.route === true && !(answer?.candidates_preview ?? []).some(api.dispatch.isPeopleCount)} /></div>
          <DispatchPicker answer={{ ...(answer ?? {}), dispatch: value }} />
        </>
      ) : (
        <>
          {value.crew_day?.text ? <p data-testid="dispatch.crewDayText" className="text-[15px] text-app-text">{value.crew_day.text}</p> : null}
          {value.actions?.approve ? <ReapproveChanged value={value} /> : null}
          <HoldOwed value={value} />
          {!fulfiller && status === 'routing' && PERSON_POOLS.has(value.route_mode ?? '') ? (
            <div data-testid="dispatch.asked" className={CARD}>
              <p className="text-[15px] font-semibold text-app-text">Asked privately.</p>
              <p className="mt-1 text-[13px] leading-[18px] text-app-text-secondary">You’ll hear as soon as someone can help.</p>
            </div>
          ) : !fulfiller && status === 'routing' && (value.quotes ?? []).length === 0 ? (
            <div data-testid="dispatch.asked" className={CARD}>
              <p className="text-[15px] font-semibold text-app-text">Sent privately.</p>
              <p className="mt-1 text-[13px] leading-[18px] text-app-text-secondary">Quotes show up here and in Needs you on Today as they come in.</p>
              {(value.invited_businesses ?? []).length > 0 ? (
                <p className="mt-2 text-[13px] text-app-text-secondary">{`You asked ${(value.invited_businesses ?? []).map((b) => b.name).join(', ')}.`}</p>
              ) : null}
            </div>
          ) : null}

          {!fulfiller && (status === 'routing' || status === 'offers_ready') ? <QuoteCompare key={`${value.id}:${value.home_id ?? ''}`} value={value} /> : null}

          {fulfiller ? <RunnerPickup value={value} /> : null}
          <JobCard key={`${value.id}:${value.home_id ?? ''}`} value={value} />
          <Proof value={value} />
          <div className={CARD}><ScopeSummary scope={value.scope} areaLabel={value.area_label} distanceText={value.distance_text} licenseRequired={value.license_required} /></div>

          {fulfiller ? <FulfillerActions value={value} businessId={businessId} /> : <RequesterActions value={value} />}
        </>
      )}
    </div>
  );
}

/** A business's view of a request it was sent: the area and the allowed facts; Send a quote or Not this time. */
function InvitedBody({ value, businessId }: { value: dispatch.DispatchDTO; businessId: string | null }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const invite = value.invite ?? null;
  const actions = value.actions ?? {};
  const forBusiness = businessId || invite?.business_id || null;
  const back = forBusiness ? `/app/businesses/${encodeURIComponent(forBusiness)}/dashboard?tab=quotes` : '/app/today';

  const decline = async () => {
    if (busy || !invite) return;
    setBusy(true);
    try {
      await api.dispatch.declineInvite(invite.id, forBusiness);
      void queryClient.invalidateQueries({ queryKey: ['dispatch', 'invites'] });
      void queryClient.invalidateQueries({ queryKey: ['today', 'needs-you'] });
      router.push(back);
    } catch (error) {
      toast.error(apiError(error).message);
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {invite?.status_text ? <p data-testid="dispatch.invite.status" className="text-[15px] font-medium text-app-text">{invite.status_text}</p> : null}
      {invite?.quote_text ? (
        <p className="text-sm text-app-text-secondary">
          {`Your quote: ${invite.quote_text}`}{windowText(invite.proposed_window) ? ` · ${windowText(invite.proposed_window)}` : ''}
        </p>
      ) : null}
      <div className={CARD}>
        <ScopeSummary scope={value.scope} areaLabel={value.area_label} distanceText={value.distance_text} licenseRequired={value.license_required} testId="dispatch.invite.scope" />
      </div>
      {value.viewer_role === 'invited' ? (
        <p className="text-xs text-app-text-secondary">Sent to you privately. You see the area, not the address or who asked, until they pick your quote.</p>
      ) : null}
      {(actions.quote || actions.decline) && invite && forBusiness ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          {actions.quote ? (
            <button type="button" data-testid="dispatch.invite.quote" disabled={busy} onClick={() => setQuoting(true)}
              className="min-h-[44px] flex-1 rounded-xl bg-violet-600 px-4 text-[15px] font-semibold text-white hover:bg-violet-700 disabled:opacity-60">
              {invite.status === 'quoted' ? 'Change quote' : 'Send a quote'}
            </button>
          ) : null}
          {actions.decline ? (
            <button type="button" data-testid="dispatch.invite.decline" disabled={busy} onClick={() => void decline()}
              className="min-h-[44px] flex-1 rounded-xl border border-app-border px-4 text-[15px] font-semibold text-app-text hover:bg-app-hover disabled:opacity-60">
              Not this time
            </button>
          ) : null}
        </div>
      ) : null}
      {quoting && invite && forBusiness && value.route_mode === 'crew_day' ? (
        <CrewQuoteSheet businessId={forBusiness} onClose={() => setQuoting(false)}
          invite={{ id: invite.id, quote_cents: invite.quote_cents, category_label: value.scope?.category_label, area_label: value.area_label,
            crew_day: { window: value.crew_day?.window ?? value.scope?.preferred_window ?? null } }}
          onSent={() => {
            void queryClient.invalidateQueries({ queryKey: dispatchKeys.one(value.id, businessId) });
            void queryClient.invalidateQueries({ queryKey: ['dispatch', 'invites'] });
          }} />
      ) : quoting && invite && forBusiness ? (
        <QuoteForms
          dialog={{
            kind: 'invite', businessId: forBusiness,
            invite: {
              id: invite.id,
              subhead: [value.scope?.category_label, value.area_label].filter(Boolean).join(' · '),
              quoteId: invite.status === 'quoted' ? invite.quote_id : null,
              wantedText: windowText(value.scope?.preferred_window),
            },
          }}
          onClose={() => setQuoting(false)}
          onSent={() => {
            void queryClient.invalidateQueries({ queryKey: dispatchKeys.one(value.id, businessId) });
            void queryClient.invalidateQueries({ queryKey: ['dispatch', 'invites'] });
            // The Quotes tab lists the Wave C quote this sent: it reads again on the way back.
            void queryClient.invalidateQueries({ queryKey: ['business-quotes', forBusiness] });
          }}
        />
      ) : null}
    </div>
  );
}

function addressText(address: dispatch.DispatchAddress | null | undefined): string | null {
  if (!address?.line1) return null;
  const cityLine = [address.city, [address.state, address.postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [address.line1, address.line2, cityLine].filter(Boolean).join(', ');
}

function dayTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isFinite(at.getTime()) ? at.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null;
}

// While the job is on: the address can open for the business, and the requester can lock it or give access again.
const BOOKED = new Set(['scheduled', 'changed', 'in_motion']);

/** An access window that has not ended (it may not have started yet): the business can, or will, read the address. */
function accessWindowOpen(access: dispatch.DispatchAccess | null | undefined): boolean {
  if (!access?.expires_at) return false;
  const ends = Date.parse(access.expires_at);
  return Number.isFinite(ends) && ends > Date.now();
}

// While the money is held or paid the taker still gets their part; once it went back, nothing is said about it.
const PAYEE_GETS = new Set(['authorized', 'capture_pending', 'captured', 'refunded_part']);

// The card hold's state, in words (2B.6).
const HOLD_WORDS: Record<string, string> = {
  authorized: 'Held on the card, charged after the work', capture_pending: 'Being charged', captured: 'Paid',
  released: 'Hold released', refund_pending: 'Refund asked for, not confirmed yet', refunded: 'Refunded', refunded_part: 'Partly refunded', frozen: 'Held while Pantopus looks into it',
};

/** Who does it, when, where and how they get in: what the server unlocked for this viewer, nothing more. */
function JobCard({ value }: { value: dispatch.DispatchDTO }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const fulfiller = value.viewer_role === 'fulfiller';
  const who = fulfiller ? null : value.fulfiller ?? value.fulfiller_person ?? null;
  const when = windowText(value.scheduled_window);
  const address = addressText(value.address);
  const closed = CLOSED_STATUSES.has(value.status ?? '');
  const access = value.access ?? null;
  const payment = api.dispatch.pricePayment(value.payment);
  const name = value.fulfiller?.name || value.fulfiller_person?.name || 'the business';
  const booked = BOOKED.has(value.status ?? '');
  // The address and note can be shown or given again while the job is on (POST /:id/access), not only before it starts.
  const canEditNote = value.viewer_role === 'requester' && booked && !!value.home_id && !!access;
  // An open window is what lets the business read the address, whatever the access kind (a quote accepted in the chat
  // opens one with no kind and no note).
  const windowOpen = booked && accessWindowOpen(access);
  if (!who && !when && !address && !value.price_text && !value.customer && !access?.kind && !windowOpen && !canEditNote) return null;
  const from = dayTime(access?.valid_from);
  const until = dayTime(access?.expires_at);
  return (
    <section data-testid="dispatch.job" className={CARD}>
      {who ? <BusinessFace business={who} /> : null}
      {fulfiller && value.customer ? <p className="flex items-center gap-2 text-[15px] font-semibold text-app-text"><User aria-hidden className="h-4 w-4 text-app-text-secondary" />{value.customer.name}</p> : null}
      <ul className="mt-3 space-y-2 text-[15px] text-app-text">
        {value.price_text ? <li className="font-semibold tabular-nums">{value.price_text}{value.deposit_text ? <span className="font-normal text-app-text-secondary">{` · ${value.deposit_text} deposit`}</span> : null}</li> : null}
        {payment?.state && HOLD_WORDS[payment.state] ? <li data-testid="dispatch.paymentState" className="text-sm text-app-text-secondary">{payment.refund_note ? REFUND_CAME_BACK : payment.state === 'captured' && ['scheduled', 'in_motion', 'reported_done'].includes(value.status ?? '') ? 'Charged, and kept back until the work is confirmed' : HOLD_WORDS[payment.state]}{fulfiller && payment.payee_gets_text && PAYEE_GETS.has(payment.state) ? ` · you get ${payment.payee_gets_text}` : ''}</li> : null}
        {payment?.refund_note ? <li><RefundNote note={payment.refund_note} className="text-sm" /></li> : null}
        {when ? <li className="flex items-start gap-2"><CalendarDays aria-hidden className="mt-1 h-4 w-4 shrink-0 text-app-text-secondary" />{when}</li> : null}
        {address && !closed ? <li data-testid="dispatch.address" className="flex items-start gap-2"><MapPin aria-hidden className="mt-1 h-4 w-4 shrink-0 text-app-text-secondary" />{address}</li> : null}
        {access?.instructions && !closed ? <li data-testid="dispatch.accessNote" className="flex items-start gap-2"><KeyRound aria-hidden className="mt-1 h-4 w-4 shrink-0 text-app-text-secondary" /><span className="whitespace-pre-wrap break-words">{access.instructions}</span></li> : null}
        {fulfiller && access?.has_instructions && !access.instructions && !closed ? (
          <li className="flex items-start gap-2 text-sm text-app-text-secondary"><KeyRound aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />{from ? `Their note for you shows from ${from}.` : 'Their note for you shows closer to the job.'}</li>
        ) : null}
      </ul>
      {!fulfiller && !closed && windowOpen && from && until ? (
        <p data-testid="dispatch.accessWindow" className="mt-2 text-xs leading-[18px] text-app-text-secondary">
          {`${name} sees your address${access?.has_instructions ? ' and note' : ''} from ${from} until ${until}, or until the job is done.`}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        {value.room_id && !closed ? (
          <Link href={`/app/chat/${encodeURIComponent(value.room_id)}`} data-testid="dispatch.chat"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-primary-700 hover:bg-app-hover dark:text-primary-300">
            <MessageCircle aria-hidden className="h-4 w-4" /> Open chat
          </Link>
        ) : null}
        {canEditNote ? (
          <button type="button" data-testid="dispatch.access.edit" onClick={() => setEditing(true)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-primary-700 hover:bg-app-hover dark:text-primary-300">
            <KeyRound aria-hidden className="h-4 w-4" /> {access?.has_instructions ? 'Change the note' : windowOpen ? 'Add a note for them' : 'Give access again'}
          </button>
        ) : null}
      </div>
      {editing && canEditNote ? <AccessSheet value={value} name={name} onClose={() => setEditing(false)} onSaved={(next) => putDispatch(queryClient, next)} /> : null}
    </section>
  );
}

/** Adding or changing the access note once the job is booked (POST /:id/access). */
function AccessSheet({ value, name, onClose, onSaved }: { value: dispatch.DispatchDTO; name: string; onClose: () => void; onSaved: (next: dispatch.DispatchDTO) => void }) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<dispatch.DispatchAccessKind>(value.access?.kind || 'person_present');
  const [note, setNote] = useState(value.access?.instructions || '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      onSaved((await api.dispatch.setAccess(value.id, { access_kind: kind, access_instructions: note.trim() || null })).dispatch);
      toast.success('Saved.');
      onClose();
    } catch (error) {
      putRefusalDispatch(queryClient, error);
      const e = apiError(error);
      if (e.status === 403 || e.status === 404) {
        onClose();
        void queryClient.resetQueries({ queryKey: dispatchKeys.one(value.id), exact: true });
        toast.error(e.message);
        return;
      }
      setProblem(dispatchErrorText(e.code, e.message));
      setBusy(false);
    }
  };
  return (
    <BottomSheet open onClose={() => { if (!busy) onClose(); }} title="How they get in">
      <div className="space-y-4" data-testid="dispatch.access.sheet">
        <AccessFields kind={kind} note={note} onKind={setKind} onNote={setNote} name={name} />
        {problem ? <p role="alert" className="text-sm text-red-600 dark:text-red-400">{problem}</p> : null}
        <button type="button" data-testid="dispatch.access.save" disabled={busy} onClick={() => void save()}
          className="min-h-[44px] w-full rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700 disabled:opacity-60">
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </BottomSheet>
  );
}

function Proof({ value }: { value: dispatch.DispatchDTO }) {
  const proof = value.completion_proof;
  const media = (proof?.media ?? []).filter((m) => m?.url);
  if (!proof || (!proof.notes && media.length === 0)) return null;
  return (
    <section data-testid="dispatch.proof" className={CARD}>
      <h2 className="text-[15px] font-bold text-app-text">What was done</h2>
      {proof.notes ? <p className="mt-2 whitespace-pre-wrap break-words text-[15px] text-app-text">{proof.notes}</p> : null}
      {media.length > 0 ? (
        <ul className="mt-3 flex gap-2 overflow-x-auto" aria-label="Photos of the work">
          {media.map((m, i) => (
            <li key={m.id || m.url} className="h-28 w-28 shrink-0 overflow-hidden rounded-xl bg-app-surface-sunken">
              <a href={m.url} target="_blank" rel="noreferrer noopener" className="block h-full w-full">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={m.url} alt={`Photo ${i + 1} of the work`} className="h-full w-full object-cover" />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function SaveToHome({ value }: { value: dispatch.DispatchDTO }) {
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<dispatch.DispatchHomePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState(false);
  const address = addressText(value.address);
  const refresh = () => queryClient.invalidateQueries({ queryKey: dispatchKeys.one(value.id) });
  if (!address || !value.home_id) return null;

  const choose = async () => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const result = preview
        ? await api.dispatch.saveToHome(value.id, preview.review)
        : await api.dispatch.previewHomeSave(value.id);
      if (result.saved) {
        setSaved(true);
        setPreview(null);
        toast.success('Saved to your Home’s maintenance history.');
        void refresh();
      } else if (result.home_id === value.home_id) {
        setPreview(result);
      } else {
        setMessage('The Home changed. Check the job again.');
        void refresh();
      }
    } catch (error) {
      setPreview(null);
      const { code } = apiError(error);
      if (code === 'HOME_REVIEW_CHANGED') {
        setMessage('Who can see this entry may have changed. Review it again before saving.');
      } else if (code === 'HOME_RECORD_DENIED' || code === 'NOT_FOUND') {
        toast.error('This Home entry is unavailable. Your receipt is still private.');
      } else {
        setMessage('We couldn’t confirm the Home entry. Check again before retrying.');
      }
      void refresh();
    } finally {
      setBusy(false);
    }
  };

  if (saved) return null;
  const count = preview?.other_readers ?? 0;
  return (
    <div className="space-y-2 text-sm text-app-text-secondary" data-testid="dispatch.homeSave">
      {preview ? (
        <div className="space-y-2 rounded-xl border border-app-border p-3" aria-live="polite">
          <h3 className="font-semibold text-app-text">Add to this Home’s maintenance history?</h3>
          <p>{address}</p>
          <p className="font-medium text-app-text">{preview.service} · Confirmed {new Date(preview.confirmed_at).toLocaleDateString()}</p>
          <p>{count === 0 ? 'Only you can read it now.' : `You and ${count} other ${count === 1 ? 'person' : 'people'} can read it now.`} People who gain access to this Home’s history later can read it too.</p>
          <p>Only the service and date are shared. Your receipt, price, notes, photos and entry instructions stay private.</p>
        </div>
      ) : <p>Your receipt is private.</p>}
      {message ? <p role="status">{message}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void choose()}
          className="min-h-[44px] rounded-xl border border-app-border px-4 font-semibold text-app-text hover:bg-app-hover disabled:opacity-60">
          {busy ? (preview ? 'Saving…' : 'Checking…') : preview ? 'Save to this Home' : 'Review Home entry'}
        </button>
        {preview ? (
          <button type="button" disabled={busy} onClick={() => setPreview(null)}
            className="min-h-[44px] rounded-xl px-4 font-semibold text-app-text hover:bg-app-hover disabled:opacity-60">
            Keep private
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** The person who asked: Confirm complete, Something's wrong, Cancel; each only when the server offers it. */
function RequesterActions({ value }: { value: dispatch.DispatchDTO }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<'confirm' | 'attention' | 'cancel' | 'revoke' | null>(null);
  const [cancelling, setCancelling] = useState(false);
  // A paid deposit: the business calls the job off and refunds it. The server's own words, and its two doors.
  const [depositPaid, setDepositPaid] = useState<{ message: string; roomId: string | null } | null>(null);
  const actions = value.actions ?? {};
  const name = value.fulfiller?.name || value.fulfiller_person?.name || 'the business';

  const run = async (kind: Exclude<typeof busy, null>, call: () => Promise<{ dispatch: dispatch.DispatchDTO }>, done: string) => {
    setBusy(kind);
    try {
      putDispatch(queryClient, (await call()).dispatch);
      toast.success(done);
    } catch (error) {
      putRefusalDispatch(queryClient, error);
      const e = apiError(error);
      if (e.code === 'DEPOSIT_PAID') {
        setDepositPaid({ message: e.message, roomId: (error as { data?: { room_id?: string | null } } | null)?.data?.room_id ?? null });
        return;
      }
      toast.error(dispatchErrorText(e.code, e.message));
      void queryClient.invalidateQueries({ queryKey: dispatchKeys.one(value.id) });
    } finally {
      setBusy(null);
    }
  };

  const confirmComplete = async () => {
    // What confirming does depends on who did it: a favor moves no money, paid help charges the card hold, a business bills.
    const held = api.dispatch.pricePayment(value.payment);
    const description = value.route_mode === 'favor'
      ? 'This was a favor. No payment is due.'
      : value.route_mode === 'individual_paid'
        ? `The ${held?.amount_text || value.price_text || 'amount'} held on your card goes to ${name}${name.endsWith('.') ? '' : '.'}`
        : `${name} sends the final bill as agreed.`;
    if (!(await confirmStore.open({
      title: value.route_mode === 'favor' || value.route_mode === 'individual_paid' ? 'Is it done?' : 'Is the job done?',
      description,
      confirmLabel: 'Confirm complete', cancelLabel: 'Not yet',
    }))) return;
    await run('confirm', () => api.dispatch.confirm(value.id), 'Work confirmed.');
  };
  // One tap (addendum, 13:47): the job pauses and the team is told; the words go by the support link it then shows.
  const somethingWrong = () => run('attention', () => api.dispatch.attention(value.id), 'The job is paused and the Pantopus team is told.');
  const cancel = (reason: dispatch.DispatchCancelReason | null) => {
    setCancelling(false);
    void run('cancel', () => api.dispatch.cancel(value.id, null, reason), 'Request cancelled.');
  };

  const revoke = async () => {
    if (!(await confirmStore.open({
      title: 'Lock your address now?',
      description: `${name} can’t see your address or note from now on. The job isn’t cancelled; you can give access again.`,
      confirmLabel: 'Lock it', cancelLabel: 'Back',
    }))) return;
    await run('revoke', () => api.dispatch.setAccess(value.id, { revoke: true }), 'Locked.');
  };
  const accessOpen = BOOKED.has(value.status ?? '') && accessWindowOpen(value.access);

  const done = value.status === 'recorded' || value.status === 'confirmed';
  const supportUrl = value.status === 'needs_attention' ? value.attention?.support_url ?? null : null;
  return (
    <div className="space-y-2" data-testid="dispatch.requesterActions">
      {done ? (
        <p data-testid="dispatch.done" className="flex items-center gap-2 text-[15px] text-app-text"><CheckCircle2 aria-hidden className="h-5 w-5 text-app-success" />Done.{value.home_log_id ? ' It’s on your home’s record.' : ''}</p>
      ) : null}
      {done && !value.home_log_id && actions.review_home_save ? (
        <SaveToHome key={`${value.id}:${value.home_id}`} value={value} />
      ) : null}
      {supportUrl ? (
        <p className="text-sm text-app-text">
          Payments not yet paid out are held while the team looks.{' '}
          <a href={supportUrl} target="_blank" rel="noreferrer noopener" data-testid="dispatch.support" className="font-semibold text-primary-700 hover:underline dark:text-primary-300">Tell them what happened</a>
        </p>
      ) : null}
      {actions.confirm ? (
        <button type="button" data-testid="dispatch.confirm" disabled={!!busy} onClick={() => void confirmComplete()}
          className="min-h-[44px] w-full rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700 disabled:opacity-60">
          {busy === 'confirm' ? 'Saving…' : 'Confirm complete'}
        </button>
      ) : null}
      {actions.attention || actions.cancel ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          {actions.attention ? (
            <button type="button" data-testid="dispatch.attention" disabled={!!busy} onClick={() => void somethingWrong()}
              className="min-h-[44px] flex-1 rounded-xl border border-app-border px-4 text-[15px] font-semibold text-app-text hover:bg-app-hover disabled:opacity-60">
              {busy === 'attention' ? 'Sending…' : 'Something’s wrong'}
            </button>
          ) : null}
          {actions.cancel ? (
            <button type="button" data-testid="dispatch.cancel" disabled={!!busy} onClick={() => setCancelling(true)}
              className="min-h-[44px] flex-1 rounded-xl px-4 text-[15px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60 dark:hover:bg-red-950/30">
              {busy === 'cancel' ? 'Cancelling…' : 'Cancel request'}
            </button>
          ) : null}
        </div>
      ) : null}
      {cancelling && actions.cancel ? (
        <CancelRequestSheet line={value.fulfiller ? `${name} is told.` : 'Nobody is asked anything more.'} onClose={() => setCancelling(false)} onCancel={cancel} />
      ) : null}
      {accessOpen ? (
        <button type="button" data-testid="dispatch.access.revoke" disabled={!!busy} onClick={() => void revoke()}
          className="min-h-[40px] w-full text-center text-sm font-semibold text-app-text-secondary hover:text-app-text disabled:opacity-50">
          {busy === 'revoke' ? 'Locking…' : 'Lock my address now'}
        </button>
      ) : null}
      {depositPaid ? (
        <div role="alert" data-testid="dispatch.depositPaid" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          <p>{depositPaid.message}</p>
          <div className="mt-2 flex flex-wrap gap-3">
            {depositPaid.roomId ? (
              <Link href={`/app/chat/${encodeURIComponent(depositPaid.roomId)}`} className="inline-flex items-center gap-1.5 font-semibold underline">
                <MessageCircle aria-hidden className="h-4 w-4" /> {`Message ${name}`}
              </Link>
            ) : null}
            {actions.attention ? <button type="button" onClick={() => { setDepositPaid(null); void somethingWrong(); }} className="font-semibold underline">Something’s wrong</button> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
