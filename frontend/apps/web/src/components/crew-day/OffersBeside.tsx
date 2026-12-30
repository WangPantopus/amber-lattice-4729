import type { crewDays } from '@pantopus/api';
import { Card } from './parts';

type Beside = crewDays.CrewDayBeside;

/** One row of what differs: beside each other where there is room, under each other on a phone. Each value names its crew: to the eye on a phone, to a screen reader everywhere. */
function Row({ row, offers }: { row: Beside['differs'][number]; offers: Beside['offers'] }) {
  const said = (id: string) => row.values.find((value) => value.offer_id === id)?.text ?? 'Not said';
  return (
    <tr className="block border-t border-app-border py-3 md:table-row md:py-0">
      <th scope="row" className="block pb-1 text-left text-[0.8125rem] font-semibold leading-5 text-app-text-secondary md:table-cell md:py-3 md:pr-4 md:align-top">{row.label}</th>
      {offers.map((offer) => <td key={offer.id} className="flex flex-wrap gap-x-3 py-0.5 text-[0.9375rem] leading-6 text-app-text md:table-cell md:py-3 md:pr-4 md:align-top"><span className="w-28 flex-none break-words text-sm leading-6 text-app-text-secondary md:sr-only">{offer.name}<span className="sr-only">: </span></span><span className="min-w-[min(100%,9rem)] flex-1 break-words tabular-nums">{said(offer.id)}</span></td>)}
    </tr>
  );
}

/**
 * Two or three running offers, side by side: what differs in the server's own words, and once what is the same. In the server's
 * order, and none of them is called the best. Choosing stays with each offer below.
 */
export default function OffersBeside({ beside }: { beside: Beside | null | undefined }) {
  if (!beside || beside.offers.length < 2) return null;
  return (
    <Card title="Side by side">
      <p className="text-sm leading-5 text-app-text-secondary">{beside.text}</p>
      {beside.differs.length > 0 && (
        <table className="mt-3 block w-full table-fixed text-left md:table"><caption className="sr-only">What differs between the offers</caption>
          <thead className="sr-only md:not-sr-only"><tr><th scope="col" className="w-32 py-2 pr-4 text-[0.8125rem] font-semibold text-app-text-secondary"><span className="sr-only">What</span></th>{beside.offers.map((offer) => <th key={offer.id} scope="col" className="break-words py-2 pr-4 text-[0.9375rem] font-semibold leading-6 text-app-text">{offer.name}</th>)}</tr></thead>
          <tbody className="block md:table-row-group">{beside.differs.map((row) => <Row key={row.key} row={row} offers={beside.offers} />)}</tbody>
        </table>
      )}
      {beside.same.length > 0 && <div className="mt-3 border-t border-app-border pt-3"><h3 className="text-sm font-semibold leading-5 text-app-text">The same in {beside.offers.length === 2 ? 'both' : 'all'}</h3>
        <dl className="mt-1.5 space-y-1 text-sm leading-5">{beside.same.map((row) => <div key={row.key} className="flex flex-wrap gap-x-3"><dt className="w-28 flex-none text-app-text-secondary">{row.label}</dt><dd className="min-w-[min(100%,9rem)] flex-1 break-words text-app-text">{row.text}</dd></div>)}</dl></div>}
      {beside.words_text && <p className="mt-3 text-[0.8125rem] leading-5 text-app-text-secondary">{beside.words_text}</p>}
    </Card>
  );
}
