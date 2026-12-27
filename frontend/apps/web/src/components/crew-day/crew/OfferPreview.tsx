'use client';

import type { crewDays } from '@pantopus/api';
import { Checks, Rows, StateCard, When, dollars } from '../parts';
import { keeps } from './DayForm';

export interface PreviewOffer {
  service_label: string; street_label: string; city: string; service_date: string; window_start: string; window_end: string; date_text: string | null; window_text: string | null; crew_name: string | null;
  commitment: string; min_homes: number | null; decide_by_text: string | null; included: string[]; excluded: string[]; prep_note: string | null; outside_only: boolean; tax_rate_bp: number;
  price_options: crewDays.CrewDayPriceInput[]; add_ons: crewDays.CrewDayPriceInput[];
}

const clock = (time: string) => new Date(`2026-01-01T${time}:00`).toLocaleTimeString('en-US', { hour: 'numeric', ...(time.endsWith(':00') ? {} : { minute: '2-digit' }) });

/** The offer as every home will read it, before anyone can open it, with what the crew keeps of each price. */
export default function OfferPreview({ offer, feePct }: { offer: PreviewOffer; feePct: number | null }) {
  const date = offer.date_text ?? new Date(`${offer.service_date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
  const hours = offer.window_text ?? `${clock(offer.window_start)} to ${clock(offer.window_end)}`;
  const priced = [...offer.price_options, ...offer.add_ons.map((o) => ({ ...o, label: `Extra: ${o.label}` }))].filter((o) => o.label.trim());
  return (
    <div className="space-y-4">
      <div><p className="text-sm font-semibold text-app-text-secondary">{offer.street_label}, {offer.city}</p><p className="text-xl font-bold leading-7 text-app-text">{offer.service_label}</p><When>{date}, {hours}</When></div>
      <StateCard tone={offer.commitment === 'guaranteed' ? 'good' : 'info'} title={offer.commitment === 'guaranteed' ? 'The crew is coming' : `Goes ahead with ${offer.min_homes} homes`}
        body={offer.commitment === 'guaranteed' ? 'Every booking is guaranteed, even if no one else joins.' : `If it falls short${offer.decide_by_text ? ` by ${offer.decide_by_text}` : ''}, nobody pays.`} />
      <Rows rows={priced.map((o) => ({ label: o.label, value: o.needs_look || !o.price_cents ? 'Private quote' : <>{dollars(o.price_cents)}{feePct !== null && <span className="block text-[0.8125rem] font-normal text-app-text-secondary">You keep {dollars(keeps(o.price_cents, offer.tax_rate_bp, feePct))}</span>}</> }))} />
      <Checks items={offer.included.filter((line) => line.trim())} />
      {offer.excluded.some((line) => line.trim()) && <p className="text-sm leading-5 text-app-text-secondary"><strong className="font-semibold text-app-text">Extra:</strong> {offer.excluded.filter((line) => line.trim()).join('. ')}.</p>}
      {offer.prep_note && <p className="text-sm leading-5 text-app-text-secondary"><strong className="font-semibold text-app-text">Before the visit:</strong> {offer.prep_note}</p>}
      {offer.outside_only && <p className="text-sm leading-5 text-app-text-secondary">Outside only. Homes don&apos;t need to be there.</p>}
    </div>
  );
}
