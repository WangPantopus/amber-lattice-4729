'use client';

import { useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarDays, HandHeart } from 'lucide-react';
import * as api from '@pantopus/api';
import type { dispatch } from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import { apiError, formatCents, requestId } from '@/components/money/money';
import { dispatchErrorText, putDispatch, putRefusalDispatch } from '@/lib/dispatch';
import ScopeSummary from '../ScopeSummary';

const PayWithStripe = dynamic(() => import('@/components/money/PayWithStripe'), { ssr: false });
const CARD = 'rounded-2xl border border-app bg-surface p-5 dark:bg-surface-dark';
const PRIMARY = 'min-h-[44px] rounded-xl bg-primary-600 px-4 text-[15px] font-semibold text-white hover:bg-primary-700 disabled:opacity-60';

/** A card hold on the dispatch rail (2B.6), with Stripe's own form; the server is asked once Stripe has it. */
export function HoldSheet({ dispatchId, sheet, onClose }: { dispatchId: string; sheet: dispatch.PaymentSheet; onClose: () => void }) {
  const queryClient = useQueryClient();
  const amount = sheet.amount_text || formatCents(sheet.amount_cents);
  return (
    <BottomSheet open onClose={onClose} title={`Hold ${amount} on your card`} subhead="Charged only after the work is done. Called off before that, it’s released in full.">
      <div data-testid="dispatch.hold">
        <PayWithStripe
          sheet={{ client_secret: sheet.client_secret, publishable_key: sheet.publishable_key as string, quote: { total_text: amount } }}
          returnUrl={typeof window === 'undefined' ? '' : window.location.href}
          payLabel={`Hold ${amount}`}
          confirm={() => api.dispatch.payConfirm(dispatchId)}
          onPaid={(answer) => { putDispatch(queryClient, (answer as { dispatch?: dispatch.DispatchDTO } | null)?.dispatch); toast.success('Held.'); onClose(); }}
          onCancel={onClose}
          overCodes={['HOLD_EXPIRED']}
        />
      </div>
    </BottomSheet>
  );
}

/** A hold still owed on this dispatch (`dispatch_pay` in Needs you): its sheet, read again from the server. */
export function HoldOwed({ value }: { value: dispatch.DispatchDTO }) {
  const queryClient = useQueryClient();
  const [sheet, setSheet] = useState<dispatch.PaymentSheet | null>(null);
  const [busy, setBusy] = useState(false);
  const payment = api.dispatch.pricePayment(value.payment);
  // The server says when a hold of the caller's wants its card (2B.9), also when one lapsed on booked work (2B.11).
  if (value.viewer_role !== 'requester' || !value.actions?.pay || value.status === 'drafting') return null;
  const lapsed = payment?.state === 'released';
  const open = async () => {
    setBusy(true);
    try {
      const answer = await api.dispatch.pay(value.id);
      putDispatch(queryClient, answer.dispatch);
      if (answer.pay?.client_secret) setSheet(answer.pay);
    } catch (error) {
      toast.error(apiError(error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section data-testid="dispatch.holdOwed" className="rounded-2xl border border-primary-300 bg-primary-50 p-5 dark:border-primary-700 dark:bg-primary-900/20">
      <h2 className="text-[15px] font-bold text-app-text">
        {payment?.amount_cents ? `${lapsed ? 'Hold' : 'Hold'} ${payment.amount_text || formatCents(payment.amount_cents)} on your card ${lapsed ? 'again' : 'to book it'}` : 'Your card is needed to book it'}
      </h2>
      <p className="mt-1 text-[13px] text-app-text-secondary">{lapsed ? 'The last hold ran out. It’s charged when you confirm the work, or if you don’t answer after it’s marked done.' : 'Charged when you confirm the work, or if you don’t answer after it’s marked done.'}</p>
      <button type="button" data-testid="dispatch.holdOwed.pay" disabled={busy} onClick={() => void open()} className={`${PRIMARY} mt-3`}>{busy ? 'Opening…' : 'Continue'}</button>
      {sheet ? <HoldSheet dispatchId={value.id} sheet={sheet} onClose={() => setSheet(null)} /> : null}
    </section>
  );
}

/** A moved date (a Crew Day's weather, 2B.7): approve the new terms, or call it off (the hold is released). */
export function ReapproveChanged({ value }: { value: dispatch.DispatchDTO }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<dispatch.PaymentSheet | null>(null);
  const attempt = useRef<{ digest: string; id: string } | null>(null);
  if (value.viewer_role !== 'requester' || value.status !== 'changed' || !value.terms_digest) return null;
  const approve = async () => {
    const digest = value.terms_digest as string;
    if (!attempt.current || attempt.current.digest !== digest) attempt.current = { digest, id: requestId() };
    setBusy(true);
    try {
      const answer = await api.dispatch.approve(value.id, { terms_digest: digest, client_request_id: attempt.current.id });
      putDispatch(queryClient, answer.dispatch);
      if (api.dispatch.isPaymentSheet(answer.pay)) setSheet(answer.pay);
      else toast.success('Approved.');
    } catch (error) {
      putRefusalDispatch(queryClient, error);
      const e = apiError(error);
      toast.error(dispatchErrorText(e.code, e.message));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section data-testid="dispatch.changed" className="rounded-2xl border border-amber-300 bg-amber-50 p-5 dark:border-amber-700 dark:bg-amber-950/30">
      <h2 className="text-[15px] font-bold text-app-text">New date to approve</h2>
      <ul className="mt-2 space-y-1 text-[15px] text-app-text">
        {value.scheduled_window?.label ? <li className="flex items-center gap-2"><CalendarDays aria-hidden className="h-4 w-4 text-app-text-secondary" />{value.scheduled_window.label}</li> : null}
        {value.price_text ? <li className="font-semibold tabular-nums">{value.price_text}</li> : null}
      </ul>
      {value.crew_day?.approve_by ? (
        <p data-testid="dispatch.changed.approveBy" className="mt-1 text-[13px] font-semibold text-app-text">
          {`Approve by ${new Date(value.crew_day.approve_by).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} to keep your spot.`}
        </p>
      ) : null}
      <p className="mt-1 text-[13px] text-app-text-secondary">Nothing changes unless you approve. You can also call it off below; any hold is released.</p>
      <button type="button" data-testid="dispatch.changed.approve" disabled={busy} onClick={() => void approve()} className={`${PRIMARY} mt-3`}>{busy ? 'Approving…' : 'Approve the new date'}</button>
      {sheet ? <HoldSheet dispatchId={value.id} sheet={sheet} onClose={() => setSheet(null)} /> : null}
    </section>
  );
}

/**
 * A person asked privately to help (2B.4): what it is, the area, the time, for paid help what they'd get. "I can help"
 * takes it if nobody did first; "Not this time" is one tap and nobody is told.
 */
export function PersonInvite({ value }: { value: dispatch.DispatchDTO }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const invite = value.invite ?? null;
  const open = value.actions?.accept ?? invite?.status === 'sent';
  // Before a yes the amount comes on the invite (the dispatch's payment is the requester's and the taker's to read).
  const payeeGets = api.dispatch.pricePayment(value.payment)?.payee_gets_text;
  const amount = value.price_text || value.offer_text || invite?.offer_text || null;
  const gets = payeeGets ? `You’d get ${payeeGets}` : value.what_you_get_text || invite?.what_you_get_text || null;
  const accept = async () => {
    if (!invite) return;
    setBusy(true);
    try {
      const answer = await api.dispatch.acceptInvite(invite.id);
      putDispatch(queryClient, answer.dispatch);
      void queryClient.invalidateQueries({ queryKey: ['dispatch', 'invites'] });
      toast.success('It’s yours. Thank you!');
    } catch (error) {
      const e = apiError(error);
      toast.error(e.code === 'INVITE_CLOSED' ? e.message || 'Someone else already took this one. Thank you!' : e.code === 'MONTHLY_CAP_REACHED' ? 'You’ve reached your limit for this month.' : e.message);
      void queryClient.invalidateQueries({ queryKey: ['dispatch'] });
    } finally {
      setBusy(false);
    }
  };
  const decline = async () => {
    if (!invite) return;
    setBusy(true);
    try {
      await api.dispatch.declineInvite(invite.id);
      void queryClient.invalidateQueries({ queryKey: ['dispatch', 'invites'] });
      void queryClient.invalidateQueries({ queryKey: ['today', 'needs-you'] });
      router.push('/app/settings/ways-i-can-help');
    } catch (error) {
      toast.error(apiError(error).message);
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4" data-testid="dispatch.personInvite">
      <section className={CARD}>
        <h2 className="flex items-center gap-2 text-[15px] font-bold text-app-text"><HandHeart aria-hidden className="h-4 w-4 text-primary-600" />{open ? 'Can you help?' : invite?.status_text || 'This one is taken care of.'}</h2>
        {amount ? <p className="mt-1 text-lg font-bold tabular-nums text-app-text" data-testid="dispatch.personInvite.amount">{amount}</p> : null}
        {gets ? <p className="text-[13px] text-app-text-secondary">{gets}</p> : null}
      </section>
      <div className={CARD}><ScopeSummary scope={value.scope} areaLabel={value.area_label} distanceText={value.distance_text} testId="dispatch.personInvite.scope" /></div>
      {open ? (
        <>
          <p className="text-xs text-app-text-secondary">Asked of you privately. You see the area, not the address or who asked, until you say yes.</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" data-testid="dispatch.personInvite.accept" disabled={busy} onClick={() => void accept()} className={`${PRIMARY} flex-1`}>I can help</button>
            <button type="button" data-testid="dispatch.personInvite.decline" disabled={busy} onClick={() => void decline()}
              className="min-h-[44px] flex-1 rounded-xl border border-app-border px-4 text-[15px] font-semibold text-app-text hover:bg-app-hover disabled:opacity-60">Not this time</button>
          </div>
        </>
      ) : null}
    </div>
  );
}
