'use client';

// The money of a private visit with a price: the server's sums, and the choice of the card it is held on, for who pays.

import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { payments, type gigRequests } from '@pantopus/api';
import PaymentMethodForm from '@/components/payments/PaymentMethodForm';
import StripeProvider from '@/components/payments/StripeProvider';
import { FILLED_BUTTON, QUIET_BUTTON, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import BottomSheet from '@/components/ui/BottomSheet';
import { useGigListSession } from '@/hooks/useGigListSession';
import { SECONDS } from './money';
import { Fact, Problem } from './parts';
import { moneyOf } from './words';

type Card = gigRequests.GigRequestCard;

/** What one pays, what Pantopus keeps of it and what the other one gets. */
export function SumFacts({ sums, name, helper }: { sums: gigRequests.GigRequestSums; /** The other one. */ name: string; helper: boolean }) {
  return (
    <>
      <Fact label={helper ? `${name} pays` : 'You pay'}>{moneyOf(sums.total)}</Fact>
      <Fact label={<>{sums.repeat ? 'Repeat fee' : 'Pantopus fee'}<span className="block text-[13px]">Out of the price.</span></>}>{moneyOf(sums.fee)}</Fact>
      <Fact label={helper ? 'You get' : `${name} gets`}>{moneyOf(sums.helper_gets)}</Fact>
    </>
  );
}

/** `onChoose` missing: it can't be another one now. */
export function CardFact({ card, onChoose, disabled }: { card: Card | null; onChoose?: () => void; disabled?: boolean }) {
  return (
    <Fact label="Card">
      <span className="flex flex-wrap items-center gap-x-2">
        {card?.name ?? (onChoose ? null : 'None')}
        {onChoose && <button type="button" onClick={onChoose} disabled={disabled} data-testid="again-card" className={`-my-2 -mr-2 ${TEXT_BUTTON}`}>{card ? <>Change<span className="sr-only"> the card</span></> : 'Choose a card'}</button>}
      </span>
    </Fact>
  );
}

const BRANDS: Record<string, string> = { visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', american_express: 'American Express', discover: 'Discover' };
type Saved = Card & { expires: string | null; added: string };
async function savedCards(): Promise<Saved[]> {
  const { paymentMethods } = await payments.getPaymentMethods();
  return (paymentMethods as unknown as Record<string, unknown>[]).filter((row) => row.payment_method_type === 'card').map((row) => {
    const [id, brand, last4] = [String(row.id), BRANDS[String(row.card_brand).toLowerCase()] ?? null, String(row.card_last4 ?? '')];
    const [month, year] = [Number(row.card_exp_month) || 0, Number(row.card_exp_year) || 0];
    return {
      id, brand, last4, name: `${brand ?? 'Card'} ending in ${last4}`, is_default: row.is_default === true, held_at_once_until: null, good_until: null,
      expired: month > 0 && year > 0 && Date.UTC(year, month, 1) <= Date.now(),
      expires: month && year ? `${String(month).padStart(2, '0')}/${String(year % 100).padStart(2, '0')}` : null,
      added: String(row.created_at ?? ''),
    };
  });
}

/** Their saved cards, and the way to add one that Payments has too. It is drawn only while it is open. */
export function CardSheet({ reason, problem, without, chosen, known, button, held, busy, online, onUse, onClose }: {
  /** Why another one is chosen, where something is wrong with the last. */
  reason: string | null;
  /** Why the last answer didn't go. */
  problem: string;
  /** It can't do it: it isn't offered again. */
  without?: string | null;
  chosen: string | null;
  /** What the server said of their cards already. */
  known: Card[];
  button: (card: Card) => string;
  /** What the button leads to, where it asks for the money. */
  held?: (card: Card) => string;
  busy: boolean;
  online: boolean;
  onUse: (card: Card) => void;
  onClose: () => void;
}) {
  const session = useGigListSession();
  const read = useQuery({ queryKey: ['visit-cards', session.key], queryFn: savedCards, enabled: session.active, retry: false, gcTime: 0 });
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const all = (read.data ?? []).map((card) => ({ ...card, ...known.find((one) => one.id === card.id), expired: card.expired }));
  const offered = all.filter((card) => card.id !== without && !card.expired);
  const card = offered.find((one) => one.id === (picked ?? chosen)) ?? offered[0];
  const added = async () => {
    const before = new Set(all.map((one) => one.id));
    setAdding(false);
    const { data } = await read.refetch();
    const fresh = data?.filter((one) => !before.has(one.id)).sort((a, b) => b.added.localeCompare(a.added))[0];
    if (fresh) setPicked(fresh.id);
  };
  const close = () => { if (!busy) onClose(); };

  let body: ReactNode;
  if (adding) body = <StripeProvider><PaymentMethodForm inline onCancel={() => setAdding(false)} onSuccess={() => void added()} /></StripeProvider>;
  else if (read.error) body = <p role="alert" className="text-[15px] text-app-text-strong">We couldn’t load your cards. <button type="button" onClick={() => void read.refetch()} className={TEXT_BUTTON}>Try again</button></p>;
  else if (!read.data) body = <p role="status" className="text-[15px] text-app-text-secondary">Loading your cards…</p>;
  else if (!offered.length) body = <p className="text-[15px] text-app-text-strong">{all.length ? 'You have no other card here yet.' : 'You have no card here yet.'}</p>;
  else {
    body = (
      <>
        <div role="radiogroup" aria-label="Your cards" className="space-y-2">
          {offered.map((one) => (
            <label key={one.id} className={`flex min-h-[52px] cursor-pointer items-center gap-3 rounded-xl border bg-app-surface px-4 py-2 ${card?.id === one.id ? 'border-primary-500 ring-1 ring-primary-500' : 'border-app-border'}`}>
              <input type="radio" name="visit-card" checked={card?.id === one.id} onChange={() => setPicked(one.id)} disabled={busy} className="h-4 w-4 shrink-0 accent-primary-600" />
              <span className="min-w-0">
                <span className="block break-words text-[15px] font-semibold text-app-text">{one.name}</span>
                {one.expires && <span className="block text-[13px] text-app-text-secondary">Expires {one.expires}</span>}
              </span>
            </label>
          ))}
        </div>
        <button type="button" onClick={() => setAdding(true)} disabled={busy || !online} data-testid="visit-card-add" className={TEXT_BUTTON}>Add a card</button>
        {card && held && <p className="text-[14px] leading-5 text-app-text-strong" data-testid="visit-card-held">{held(card)}</p>}
      </>
    );
  }
  return (
    <BottomSheet open onClose={close} title="Choose a card" tall footer={adding ? undefined : (
      <div className="space-y-2">
        {busy && <p role="status" className="text-center text-[14px] font-semibold text-app-text-strong">{SECONDS}</p>}
        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          {card
            ? <button type="button" onClick={() => onUse(card)} disabled={busy || !online} data-testid="visit-card-use" className={`sm:flex-1 ${FILLED_BUTTON}`}>{button(card)}</button>
            : <button type="button" onClick={() => setAdding(true)} disabled={!read.data || !online} data-testid="visit-card-first" className={`sm:flex-1 ${FILLED_BUTTON}`}>Add a card</button>}
          <button type="button" onClick={close} disabled={busy} className={`sm:flex-1 ${QUIET_BUTTON}`}>Not now</button>
        </div>
      </div>
    )}>
      <div className="space-y-3" data-testid="visit-cards">
        {problem ? <Problem>{problem}</Problem> : reason ? <p className="text-[15px] font-semibold leading-6 text-app-text">{reason}</p> : null}
        {body}
        <p className="text-[13px] leading-5 text-app-text-secondary">Some banks want you to confirm a payment yourself. That can’t be done for a visit, so such a card won’t work here.</p>
      </div>
    </BottomSheet>
  );
}
