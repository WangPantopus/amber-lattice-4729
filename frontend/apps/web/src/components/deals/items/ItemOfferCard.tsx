import type { dealItems, deals } from '@pantopus/api';
import { By, OwnReason } from '../OfferCard';
import { Lines } from '../parts';
import { Receives } from './YouReceive';

/** One offer about an item, whole: who, what changed, the price, how and when, who loads. A yes is only ever under all of this. */
export default function ItemOfferCard({ by, automatic = false, when, offer, why = [], money = null, testId }: { by: string; automatic?: boolean; when?: string; offer: dealItems.ItemTalkOffer; why?: string[]; /** The seller's, of this very offer: what it leaves them stands right under the price. */ money?: { rows: deals.MoneyRow[] } | null; testId?: string }) {
  return (
    <article className="rounded-2xl border-2 border-primary-600 bg-app-surface p-4" data-testid={testId}>
      <div className="flex flex-col">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-[14px] leading-5 text-app-text-secondary"><By automatic={automatic}>{by}</By>{when ? <span>{when}</span> : null}</p>
        {/* Read out before the price, drawn under it. */}
        {offer.changes.length ? <ul className="order-2 mt-0.5 space-y-0.5" aria-label="What changed" data-testid="offer.changes">{offer.changes.map((change) => <li key={change} className="break-words text-[15px] font-semibold leading-6 text-primary-700">{change}</li>)}</ul> : null}
        <h3 className="order-1 mt-1 break-words text-[24px] font-bold leading-8 tracking-tight text-app-text">{offer.price_line}</h3>
        <Receives money={money} className="order-1" />
      </div>
      {why.map((line) => <OwnReason key={line}>{line}</OwnReason>)}
      <div className="mt-3"><Lines rows={offer.rows} testId="offer.rows" /></div>
    </article>
  );
}
