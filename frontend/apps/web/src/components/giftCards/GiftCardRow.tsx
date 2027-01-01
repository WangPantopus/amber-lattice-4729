'use client';

import { useId, useState } from 'react';
import { CreditCard as CardIcon } from 'lucide-react';
import type { OrderPreview } from '@pantopus/api/endpoints/storefrontOrders';
import { useMyGiftCards } from '@/components/loyalty/useRewards';

/** A gift card to pay with: one this person claimed, or the code of one. The code is kept on this screen and nowhere else. */
export interface BagGiftCard { id?: string; code?: string; last4?: string }

/** Paying with a gift card, in the bag. Drawn only while the server says gift cards are on; it says what one covers, or why not. */
export default function GiftCardRow({ businessId, card, answer, checking, signedIn, disabled, onChange }: {
  businessId: string;
  card: BagGiftCard | null;
  /** The server's word on `card`, from the bag's preview. */
  answer: OrderPreview['gift_card'];
  checking: boolean;
  signedIn: boolean;
  disabled?: boolean;
  onChange: (card: BagGiftCard | null) => void;
}) {
  const id = useId();
  const [typing, setTyping] = useState(false);
  const [code, setCode] = useState('');
  const [short, setShort] = useState(false);
  const mine = useMyGiftCards({ enabled: signedIn });
  const here = (mine.data ?? []).filter((one) => one.business.id === businessId);
  const usable = here.filter((one) => one.status === 'active' && one.balance_cents > 0);

  if (card) {
    const applied = answer?.applied === true;
    return (
      <div className={`rounded-xl border p-3 text-sm ${applied || checking ? 'border-violet-200 bg-violet-50' : 'border-amber-200 bg-amber-50'}`} data-testid="bag-gift-card">
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2">
            <CardIcon className={`h-4 w-4 shrink-0 ${applied || checking ? 'text-violet-700' : 'text-amber-700'}`} aria-hidden />
            <span className="min-w-0 break-words font-semibold text-app-text">
              {applied ? `Gift card ending ${answer?.last4} pays ${answer?.applied_text.replace(/^-/, '')}` : checking ? 'Checking your gift card…' : card.last4 ? `Gift card ending ${card.last4}` : 'Your gift card'}
            </span>
          </span>
          <button type="button" disabled={disabled} onClick={() => onChange(null)} className="shrink-0 text-xs font-semibold text-app-text underline">Remove</button>
        </div>
        {applied && answer?.remaining_balance_text && <p className="mt-1 text-xs text-app-text-secondary">{answer.remaining_balance_cents === 0 ? 'This uses it up.' : `${answer.remaining_balance_text} stays on it.`}</p>}
        {!applied && !checking && answer?.error && <p role="status" className="mt-1 text-xs text-app-text">{answer.error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-2" data-testid="bag-gift-cards">
      {usable.map((one) => (
        <div key={one.id} className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-violet-300 bg-violet-50 p-3" data-testid="bag-gift-card-offer">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-violet-700"><CardIcon className="h-3.5 w-3.5" aria-hidden /> Your gift card</p>
            <p className="mt-0.5 text-sm font-semibold text-app-text">{one.balance_text} left · ending {one.last4}</p>
          </div>
          <button type="button" disabled={disabled} onClick={() => onChange({ id: one.id, last4: one.last4 })} aria-label={`Use the gift card ending ${one.last4}`}
            className="h-9 shrink-0 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">Use</button>
        </div>
      ))}
      {here.filter((one) => one.held_note).map((one) => <p key={one.id} className="text-xs text-app-text-secondary" data-testid="bag-gift-card-held">Gift card ending {one.last4}: {one.held_note}</p>)}
      {typing ? (
        <form className="flex items-start gap-2" onSubmit={(event) => {
          event.preventDefault();
          // Asked of the server whole: a wrong one counts as a try.
          if (code.replace(/[^a-z0-9]/gi, '').replace(/^PNT/i, '').length !== 12) { setShort(true); return; }
          onChange({ code: code.trim() });
          setTyping(false);
          setCode('');
        }}>
          <div className="min-w-0 flex-1">
            <label htmlFor={id} className="mb-1 block text-xs font-medium text-app-text-secondary">Gift card code</label>
            <input id={id} value={code} autoFocus onChange={(event) => { setCode(event.target.value); setShort(false); }} autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={40} placeholder="PNT-7K2M-9QX4-B6TR"
              className="h-10 w-full rounded-lg border border-app-border bg-app-surface px-3 text-base uppercase text-app-text placeholder:normal-case sm:text-sm" />
            {short && <p role="alert" className="mt-1 text-xs text-red-600">Enter the whole code: PNT, then 12 letters and numbers.</p>}
          </div>
          <button type="submit" disabled={!code.trim()} className="mt-5 h-10 rounded-lg border border-app-border px-4 text-sm font-semibold text-app-text hover:bg-app-hover disabled:opacity-50">Use</button>
        </form>
      ) : (
        <button type="button" disabled={disabled} onClick={() => setTyping(true)} className="text-sm font-semibold text-violet-700 hover:underline">Have a gift card code?</button>
      )}
    </div>
  );
}

/** In a bag no card can pay for: what became of this person's gift cards here, in the server's words. */
export function GiftCardsNotTaken({ businessId }: { businessId: string }) {
  const mine = useMyGiftCards({ enabled: true });
  const here = (mine.data ?? []).filter((one) => one.business.id === businessId && one.balance_cents > 0 && one.held_note);
  if (!here.length) return null;
  const which = here.length === 1 ? `Your gift card, ${here[0].balance_text}` : `Your ${here.length} gift cards`;
  // Each says the same of the business; one that also has money set aside says more, in Rewards.
  const note = here.map((one) => one.held_note ?? '').sort((a, b) => a.length - b.length)[0];
  return <p className="text-sm text-app-text-secondary" data-testid="bag-gift-card-not-taken">{which}: {note}</p>;
}
