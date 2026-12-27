import { Gift } from 'lucide-react';
import type { PreviewLoyalty } from '@pantopus/api/endpoints/storefrontOrders';
import { rewardsText } from './loyaltyWords';

/** The person's loyalty reward, in the bag: one tap takes it off, in place of a coupon. The server says what it takes off. */
export default function RewardRow({ loyalty, using, checking, hasCoupon, disabled, onChange }: {
  loyalty: PreviewLoyalty;
  using: boolean;
  checking: boolean;
  hasCoupon: boolean;
  disabled?: boolean;
  onChange: (using: boolean) => void;
}) {
  if (using) {
    const refused = !loyalty.applied && !checking;
    return (
      <div className={`rounded-xl border p-3 text-sm ${refused ? 'border-amber-200 bg-amber-50' : 'border-violet-200 bg-violet-50'}`} data-testid="bag-reward">
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2">
            <Gift className={`h-4 w-4 shrink-0 ${refused ? 'text-amber-700' : 'text-violet-700'}`} aria-hidden />
            <span className="min-w-0 break-words font-semibold text-app-text">{loyalty.applied ? `Your reward is applied: ${loyalty.reward_text}` : checking ? 'Applying your reward…' : 'Your reward'}</span>
          </span>
          <button type="button" disabled={disabled} onClick={() => onChange(false)} className="shrink-0 text-xs font-semibold text-app-text underline">Remove</button>
        </div>
        {refused && loyalty.error && <p role="status" className="mt-1 text-xs text-app-text">{loyalty.error}</p>}
      </div>
    );
  }
  if (loyalty.rewards_available <= 0) return null;
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-violet-300 bg-violet-50 p-3" data-testid="bag-reward-offer">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-violet-700"><Gift className="h-3.5 w-3.5" aria-hidden /> {rewardsText(loyalty.rewards_available)}</p>
        <p className="mt-0.5 break-words text-sm font-semibold text-app-text">{loyalty.reward_text}</p>
        {hasCoupon && <p className="text-xs text-app-text-secondary">Takes the place of your coupon.</p>}
      </div>
      <button type="button" disabled={disabled} onClick={() => onChange(true)} aria-label={`Use your reward: ${loyalty.reward_text}`}
        className="h-9 shrink-0 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">Use</button>
    </div>
  );
}

/** What this order does for the card: "This order adds a stamp. You have 3 of 9 orders." */
export function EarnsLine({ loyalty }: { loyalty: PreviewLoyalty | null | undefined }) {
  if (!loyalty?.earns) return null;
  return (
    <p className="flex items-start gap-2 text-sm text-app-text-secondary" data-testid="bag-earns">
      <Gift className="mt-0.5 h-4 w-4 shrink-0 text-violet-700" aria-hidden />
      <span>{loyalty.program_kind === 'stamps' ? 'This order adds a stamp to your card' : 'This order counts towards your reward'} ({loyalty.progress_text} so far).</span>
    </p>
  );
}
