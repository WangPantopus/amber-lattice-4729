'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2 } from 'lucide-react';
import type { Appearance } from '@stripe/stripe-js';
import { getAuthToken, giftCards, type BusinessPageSource } from '@pantopus/api';
import type { GiftCard, GiftCardOffer, GiftCardPurchase } from '@pantopus/api/endpoints/giftCards';
import GuestDetails, { guestEmailOk, type GuestPerson } from '@/components/money/GuestDetails';
import PayWithStripe from '@/components/money/PayWithStripe';
import { apiError, formatCents, parseDollars, requestId } from '@/components/money/money';
import Drawer from '@/components/storefront/Drawer';
import { asMyself } from '@/components/storefront/asMyself';
import { wayInOf } from '@/components/storefront/Storefront';
import { authPageHref } from '@/lib/auth-utils';
import { dropPurchase, keepPurchase, keptPurchase } from '@/lib/guestPurchase';

// Stripe's own form on a dark page (its usual dress is white).
const NIGHT: Appearance = { theme: 'night', variables: { colorPrimary: '#8b5cf6', borderRadius: '8px', spacingUnit: '4px', fontFamily: 'system-ui, -apple-system, sans-serif' } };
const FIELD = 'h-11 w-full rounded-xl border border-app-border bg-app-surface px-3 text-base text-app-text disabled:opacity-60 sm:text-sm';
const dollars = (cents: number) => formatCents(cents).replace(/\.00$/, '');
// The server's last word on a card being bought: there is nothing to check again.
const OVER = ['GIFT_CARD_NOT_FOUND', 'NOT_FOUND'];

/** Where a purchase this tab kept said its code goes: an email, null for the buyer's own, undefined when it can't be read. */
function keptRecipient(what: string | undefined): string | null | undefined {
  try {
    const about = (JSON.parse(what ?? '') as [{ recipient_email?: unknown }])[0];
    return typeof about.recipient_email === 'string' && about.recipient_email ? about.recipient_email : null;
  } catch {
    return undefined;
  }
}

/**
 * Buying a gift card for one business: how much, who it is for, and the card. The code goes by email, to them or to the
 * buyer; it is never shown here. `returned`: the card being bought when a bank's page came back.
 */
export default function BuyGiftCard({ businessId, businessName, username, offer, returned = null, getSource, onClose }: {
  businessId: string;
  businessName: string;
  username: string;
  offer: GiftCardOffer;
  returned?: string | null;
  /** What opened the business's page, for the purchase to say (as an order does). */
  getSource?: () => BusinessPageSource | null;
  onClose: () => void;
}) {
  const id = useId();
  const [guest] = useState(() => getAuthToken() === null);
  const presets = (offer.preset_cents ?? []).filter((cents) => cents >= offer.min_cents && cents <= offer.max_cents);
  const [cents, setCents] = useState<number | null>(presets[1] ?? presets[0] ?? null);
  const [other, setOther] = useState(presets.length === 0);
  const [otherText, setOtherText] = useState('');
  const [forMe, setForMe] = useState(false);
  const [to, setTo] = useState({ email: '', name: '', note: '' });
  const [person, setPerson] = useState<GuestPerson>({ email: '', name: '' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field?: string; text: string } | null>(null);
  const [buying, setBuying] = useState<GiftCardPurchase | null>(null);
  const [cardBusy, setCardBusy] = useState(false);
  const [bought, setBought] = useState<GiftCard | null>(null);
  const scope = `gift-card:${businessId}`;

  // Back from a bank's page: the server asks Stripe whether the card was charged.
  const asked = useRef(false);
  const [checking, setChecking] = useState(returned !== null);
  // It couldn't be told yet (the bank is still settling, the connection dropped): asked again from here, never from an
  // empty form. The address no longer says which card it was.
  const [unsure, setUnsure] = useState<string | null>(null);
  // Where the code went, as this tab kept it before the bank's page (the form's fields are empty after it); undefined when
  // nothing kept says. Null for a card bought from the form, which says it itself.
  const [returnedTo, setReturnedTo] = useState<string | null | undefined>(null);
  const check = useCallback((cardId: string) => {
    setChecking(true);
    setUnsure(null);
    const kept = keptPurchase(scope);
    setReturnedTo(keptRecipient(kept?.what));
    // A guest's purchase is theirs by its receipt token.
    giftCards.confirmGiftCard(cardId, kept?.receiptToken).then(({ gift_card: card }) => { dropPurchase(scope); setBought(card); }, (error) => {
      const refused = apiError(error);
      if (refused.code && OVER.includes(refused.code)) { dropPurchase(scope); setProblem({ text: refused.message }); } else setUnsure(refused.message);
    }).finally(() => setChecking(false));
  }, [scope]);
  useEffect(() => {
    if (!returned || asked.current) return;
    asked.current = true;
    check(returned);
  }, [returned, check]);

  const amount = other ? parseDollars(otherText) : cents;
  const amountOk = amount !== null && amount >= offer.min_cents && amount <= offer.max_cents;
  const toOk = forMe || guestEmailOk(to.email);
  const ready = amountOk && toOk && (!guest || (guestEmailOk(person.email) && person.name.trim() !== ''));
  const wrong = (field: string) => (problem?.field === field ? <p role="alert" className="mt-1 text-xs text-red-600">{problem.text}</p> : null);

  const buy = async () => {
    if (!ready || amount === null || busy) return;
    setBusy(true);
    setProblem(null);
    // A new purchase: who the card from before the bank's page was for says nothing about this one.
    setReturnedTo(null);
    const about = {
      amount_cents: amount,
      ...(forMe ? {} : { recipient_email: to.email.trim(), recipient_name: to.name.trim() || null, personal_note: to.note.trim() || null }),
    };
    // One id for this very card, kept through a reload: a retry is the same purchase, never a second charge.
    const what = JSON.stringify([about, guest ? person.email.trim().toLowerCase() : '']);
    const kept = keptPurchase(scope);
    const purchase = kept?.what === what ? kept : { requestId: requestId(), what, email: person.email.trim(), name: person.name.trim() };
    keepPurchase(scope, purchase);
    try {
      const answer = await asMyself(() => giftCards.buyGiftCard(businessId, {
        ...about, client_request_id: purchase.requestId,
        ...(guest ? { guest_email: person.email.trim(), guest_name: person.name.trim(), guest_request_id: purchase.requestId } : {}),
        way_in: wayInOf(getSource?.()),
      }));
      // What opens a guest's purchase stays in this tab, for a bank's page that comes back to it.
      if (answer.guest_receipt_token) keepPurchase(scope, { ...purchase, receiptToken: answer.guest_receipt_token });
      // Paid already (the tab closed before it heard): that one is done.
      if (answer.gift_card.status !== 'pending_payment') { dropPurchase(scope); setBought(answer.gift_card); } else setBuying(answer);
    } catch (error) {
      const refused = apiError(error);
      if (refused.status && refused.status < 500) dropPurchase(scope);
      setProblem({ field: (error as { data?: { field?: string } } | null)?.data?.field, text: refused.message });
    } finally {
      setBusy(false);
    }
  };

  if (checking) {
    return <Drawer title="Gift card" onClose={onClose} locked><p role="status" className="py-16 text-center text-sm text-app-text-secondary">Checking your payment…</p></Drawer>;
  }
  if (returned && unsure) {
    return (
      <Drawer title="Gift card" onClose={onClose} footer={(
        <div className="space-y-2">
          <button type="button" onClick={() => check(returned)} data-testid="gift-card-check-again" className="h-12 w-full rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700">Check payment again</button>
          {/* A card the bank turned down never will be confirmed: the form is one tap away. */}
          <button type="button" onClick={() => setUnsure(null)} className="h-11 w-full rounded-xl border border-app-border text-sm font-semibold text-app-text hover:bg-app-hover">Start again</button>
        </div>
      )}>
        <div className="py-10 text-center" role="alert" data-testid="gift-card-unsure">
          <p className="text-base font-semibold text-app-text">We couldn’t confirm your payment yet</p>
          <p className="mx-auto mt-2 max-w-xs text-sm text-app-text-secondary">{unsure}</p>
          <p className="mx-auto mt-2 max-w-xs text-sm text-app-text-secondary">If your card was charged, the code goes out by email once the payment is confirmed. Check again before you buy another.</p>
        </div>
      </Drawer>
    );
  }
  if (bought) {
    const sentTo = to.email.trim() && !forMe ? to.email.trim() : returnedTo || null;
    // After a bank's page, with nothing kept to say who it was for: it went by email, without saying whose.
    return (
      <Drawer title="Gift card" onClose={onClose} footer={<button type="button" onClick={onClose} className="h-12 w-full rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700">Done</button>}>
        <div className="py-10 text-center" role="status" data-testid="gift-card-bought">
          <CheckCircle2 className="mx-auto h-12 w-12 text-green-600" aria-hidden />
          <p className="mt-3 text-lg font-bold text-app-text">{bought.initial_text} for {businessName}</p>
          <p className="mt-1 text-sm text-app-text">{sentTo ? `The code is on its way to ${sentTo}.` : bought.recipient_name ? `The code is on its way to ${bought.recipient_name}.` : returnedTo === undefined ? 'The code is on its way by email.' : 'The code is on its way to your email.'}</p>
          <p className="mx-auto mt-3 max-w-xs text-sm text-app-text-secondary">
            {sentTo || bought.recipient_name ? 'They add it with its code in Orders, bookings & rewards, under Rewards, or use it straight from the bag.'
              : 'It’s added with its code in Orders, bookings & rewards, under Rewards, or used straight from the bag.'}
            {!guest && !sentTo && !bought.recipient_name && <> <Link href="/app/rewards" className="font-semibold text-app-text underline">Open Rewards</Link></>}
          </p>
        </div>
      </Drawer>
    );
  }
  if (buying) {
    const dark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    return (
      <Drawer title="Pay for the gift card" onBack={() => setBuying(null)} onClose={onClose} locked={cardBusy}>
        <div className="space-y-4" data-testid="gift-card-pay">
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-app-text-secondary">{businessName} · Gift card</span>
            <span className="text-lg font-bold tabular-nums text-app-text">{buying.amount_text}</span>
          </div>
          <PayWithStripe
            sheet={{ client_secret: buying.payment.payment_intent_client_secret, publishable_key: buying.payment.publishable_key, quote: { total_text: buying.amount_text } }}
            appearance={dark ? NIGHT : undefined}
            returnUrl={`${window.location.origin}/b/${encodeURIComponent(username)}?gift_card=${buying.gift_card.id}`}
            purchaseScope={scope}
            overCodes={OVER}
            confirm={() => giftCards.confirmGiftCard(buying.gift_card.id, buying.guest_receipt_token)}
            onPaid={({ gift_card: card }) => { dropPurchase(scope); setBought(card); }}
            onBusy={setCardBusy}
            onOver={() => dropPurchase(scope)}
            onCancel={() => setBuying(null)}
          />
        </div>
      </Drawer>
    );
  }

  const chip = (on: boolean) => `h-11 rounded-lg border text-sm font-semibold ${on ? 'border-violet-600 bg-violet-50 text-violet-700' : 'border-app-border text-app-text hover:bg-app-hover'}`;
  return (
    <Drawer title="Buy a gift card" onClose={onClose} locked={busy} footer={(
      <>
        {problem && !['amount_cents', 'recipient_email', 'recipient_name', 'personal_note'].includes(problem.field ?? '') && <p role="alert" className="mb-3 text-sm text-red-600" data-testid="gift-card-problem">{problem.text}</p>}
        <button type="button" disabled={!ready || busy} onClick={() => void buy()} data-testid="gift-card-continue" className="h-12 w-full rounded-xl bg-violet-600 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50">
          {busy ? 'One moment…' : amountOk ? `Continue to payment · ${formatCents(amount)}` : 'Continue to payment'}
        </button>
      </>
    )}>
      <div className="space-y-5" data-testid="buy-gift-card">
        <div className="space-y-1 text-sm">
          <p className="text-app-text">A gift card for {businessName}. {offer.works_text ?? 'It pays for orders here on Pantopus, and works only here.'}</p>
          {offer.back_text && <p className="text-app-text-secondary">{offer.back_text}</p>}
        </div>
        <fieldset disabled={busy}>
          <legend className="mb-2 text-sm font-semibold text-app-text">Amount</legend>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
            {presets.map((value) => <button key={value} type="button" aria-pressed={!other && cents === value} onClick={() => { setOther(false); setCents(value); setProblem(null); }} className={chip(!other && cents === value)}>{dollars(value)}</button>)}
            <button type="button" aria-pressed={other} onClick={() => { setOther(true); setProblem(null); }} className={chip(other)}>Other</button>
          </div>
          {other && (
            <div className="mt-2">
              <label htmlFor={`${id}-amount`} className="mb-1 block text-xs font-medium text-app-text-secondary">{dollars(offer.min_cents)} to {dollars(offer.max_cents)}</label>
              <input id={`${id}-amount`} inputMode="decimal" autoFocus placeholder="$0.00" value={otherText} onChange={(event) => { setOtherText(event.target.value); setProblem(null); }} className={FIELD} />
              {otherText.trim() !== '' && !amountOk && <p className="mt-1 text-xs text-red-600">Enter an amount from {dollars(offer.min_cents)} to {dollars(offer.max_cents)}.</p>}
            </div>
          )}
          {wrong('amount_cents')}
        </fieldset>
        <div>
          <p id={`${id}-for`} className="mb-2 text-sm font-semibold text-app-text">Who is it for?</p>
          <div role="radiogroup" aria-labelledby={`${id}-for`} className="grid grid-cols-2 gap-1 rounded-xl bg-app-surface-sunken p-1">
            {([[false, 'Someone else'], [true, 'Me']] as const).map(([mine, label]) => (
              <button key={label} type="button" role="radio" aria-checked={forMe === mine} disabled={busy} onClick={() => setForMe(mine)}
                className={`min-h-[44px] rounded-lg px-2 text-sm font-semibold ${forMe === mine ? 'bg-app-surface text-app-text shadow-sm' : 'text-app-text-secondary hover:text-app-text'}`}>{label}</button>
            ))}
          </div>
        </div>
        {forMe ? <p className="text-sm text-app-text-secondary">The code comes to your email.</p> : (
          <div className="space-y-3">
            <div>
              <label htmlFor={`${id}-email`} className="mb-1 block text-sm font-medium text-app-text">Their email</label>
              <input id={`${id}-email`} type="email" inputMode="email" autoComplete="off" maxLength={320} placeholder="friend@example.com" value={to.email} disabled={busy} onChange={(event) => setTo({ ...to, email: event.target.value })} className={FIELD} />
              <p className="mt-1 text-xs text-app-text-secondary">The code goes there as soon as it’s paid.</p>
              {wrong('recipient_email')}
            </div>
            <div>
              <label htmlFor={`${id}-name`} className="mb-1 block text-sm font-medium text-app-text">Their name <span className="font-normal text-app-text-secondary">(optional)</span></label>
              <input id={`${id}-name`} autoComplete="off" maxLength={100} value={to.name} disabled={busy} onChange={(event) => setTo({ ...to, name: event.target.value })} className={FIELD} />
              {wrong('recipient_name')}
            </div>
            <div>
              <label htmlFor={`${id}-note`} className="mb-1 block text-sm font-medium text-app-text">Your note <span className="font-normal text-app-text-secondary">(optional)</span></label>
              <textarea id={`${id}-note`} rows={3} maxLength={300} value={to.note} disabled={busy} onChange={(event) => setTo({ ...to, note: event.target.value })}
                className="w-full resize-none rounded-xl border border-app-border bg-app-surface px-3 py-2 text-base text-app-text sm:text-sm" />
              {wrong('personal_note')}
            </div>
          </div>
        )}
        {guest && (
          <div className="border-t border-app-border-subtle pt-4">
            <GuestDetails value={person} onChange={setPerson} disabled={busy} signInHref={authPageHref('/login', `/b/${encodeURIComponent(username)}`)} nameRequired />
          </div>
        )}
      </div>
    </Drawer>
  );
}
