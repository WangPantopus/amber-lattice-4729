import { useId, useState } from 'react';
import type { crewDays } from '@pantopus/api';
import { Card } from './parts';

type Beside = crewDays.CrewDayBeside;

/** Order only what is shown. The request, reservation candidates and all action handlers keep the original offers. */
export function useOfferOrder(scope: string, fit: crewDays.CrewDayFitOrder | null | undefined) {
  const group = useId();
  const [choice, setChoice] = useState<{ scope: string; key: string } | null>(null);
  const orders = Array.isArray(fit?.orders) ? fit.orders.filter((entry) => entry?.key && entry.label && Array.isArray(entry.ids)) : [];
  const selected = choice?.scope === scope ? orders.find((order) => order.key === choice.key) : undefined;
  // A refresh can remove an option, e.g. when another home joins or an offer ends.
  if (choice && !selected) setChoice(null);
  const ordered = <T extends { id: string },>(offers: T[]) => {
    if (!selected) return offers;
    const rank = new Map(selected.ids.map((id, i) => [id, i]));
    const at = (one: T) => rank.get(one.id) ?? selected.ids.length;
    return [...offers].sort((a, b) => at(a) - at(b));
  };
  const controls = fit && orders.length > 0 && (
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-sm font-semibold text-app-text">Order offers by</legend>
      <div className="flex flex-wrap gap-2">
        {orders.map((order) => (
          <label key={order.key} className={`flex min-h-12 min-w-0 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold text-app-text ${selected === order ? 'border-primary-600 bg-app-info-bg' : 'border-app-border-strong bg-app-surface hover:bg-app-hover'}`}>
            <input type="radio" name={group} value={order.key} checked={selected === order}
              className="h-5 w-5 flex-none accent-primary-600" onChange={() => setChoice({ scope, key: order.key })} />
            <span className="break-words">{order.label}</span>
          </label>
        ))}
      </div>
      <p role="status" aria-atomic="true" className="text-sm leading-5 text-app-text">{selected?.text}</p>
      <p className="text-sm leading-5 text-app-text-secondary">{fit.text}</p>
    </fieldset>
  );
  return { ordered, controls, selected, reasons: Array.isArray(fit?.reasons) ? fit.reasons : undefined };
}

/** One row of what differs: beside each other where the card itself has room, under each other where it is narrow (a phone, or the column beside the offers on a small laptop). Each value names its crew: to the eye where it is narrow, to a screen reader everywhere. */
function Row({ row, offers }: { row: Beside['differs'][number]; offers: Beside['offers'] }) {
  const said = (id: string) => row.values.find((value) => value.offer_id === id)?.text ?? 'Not said';
  return (
    <tr className="block border-t border-app-border py-3 [@container(min-width:28rem)]:table-row [@container(min-width:28rem)]:py-0">
      <th scope="row" className="block pb-1 text-left text-[0.8125rem] font-semibold leading-5 text-app-text-secondary [@container(min-width:28rem)]:table-cell [@container(min-width:28rem)]:py-3 [@container(min-width:28rem)]:pr-4 [@container(min-width:28rem)]:align-top">{row.label}</th>
      {offers.map((offer) => <td key={offer.id} className="flex flex-wrap gap-x-3 py-0.5 text-[0.9375rem] leading-6 text-app-text [@container(min-width:28rem)]:table-cell [@container(min-width:28rem)]:py-3 [@container(min-width:28rem)]:pr-4 [@container(min-width:28rem)]:align-top"><span className="w-28 flex-none break-words text-sm leading-6 text-app-text-secondary [@container(min-width:28rem)]:sr-only">{offer.name}<span className="sr-only">: </span></span><span className="min-w-[min(100%,9rem)] flex-1 break-words tabular-nums">{said(offer.id)}</span></td>)}
    </tr>
  );
}

/**
 * Two or three running offers, side by side: what differs in the server's own words, and once what is the same. In the server's
 * order, and none of them is called the best. Choosing stays with each offer below.
 */
export default function OffersBeside({ beside, ordered }: {
  beside: Beside | null | undefined; ordered: ReturnType<typeof useOfferOrder>['ordered'];
}) {
  if (!beside || beside.offers.length < 2) return null;
  const offers = ordered(beside.offers);
  return (
    <Card title="Side by side">
      <p className="text-sm leading-5 text-app-text-secondary">{beside.text}</p>
      {beside.differs.length > 0 && (
        <div className="[container-type:inline-size]"><table className="mt-3 block w-full table-fixed text-left [@container(min-width:28rem)]:table"><caption className="sr-only">What differs between the offers</caption>
          <thead className="sr-only [@container(min-width:28rem)]:not-sr-only"><tr><th scope="col" className="w-32 py-2 pr-4 text-[0.8125rem] font-semibold text-app-text-secondary"><span className="sr-only">What</span></th>{offers.map((offer) => <th key={offer.id} scope="col" className="break-words py-2 pr-4 text-[0.9375rem] font-semibold leading-6 text-app-text">{offer.name}</th>)}</tr></thead>
          <tbody className="block [@container(min-width:28rem)]:table-row-group">{beside.differs.map((row) => <Row key={row.key} row={row} offers={offers} />)}</tbody>
        </table></div>
      )}
      {beside.same.length > 0 && <div className="mt-3 border-t border-app-border pt-3"><h3 className="text-sm font-semibold leading-5 text-app-text">The same in {beside.offers.length === 2 ? 'both' : 'all'}</h3>
        <dl className="mt-1.5 space-y-1 text-sm leading-5">{beside.same.map((row) => <div key={row.key} className="flex flex-wrap gap-x-3"><dt className="w-28 flex-none text-app-text-secondary">{row.label}</dt><dd className="min-w-[min(100%,9rem)] flex-1 break-words text-app-text">{row.text}</dd></div>)}</dl></div>}
      {beside.words_text && <p className="mt-3 text-[0.8125rem] leading-5 text-app-text-secondary">{beside.words_text}</p>}
    </Card>
  );
}
