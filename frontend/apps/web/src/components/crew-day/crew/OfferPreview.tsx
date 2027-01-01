'use client';

import type { crewDays } from '@pantopus/api';
import StreetPicture from '../StreetPicture';
import { Checks, Rows, StateCard, Term, When, dollars, ENOUGH_WORK, publicMinimum } from '../parts';
import { keeps } from './DayForm';

export interface PreviewOffer {
  service_label: string; street_label: string; city: string; service_date: string; window_start: string; window_end: string; date_text: string | null; window_text: string | null; crew_name: string | null;
  public_standing?: crewDays.CrewDayStanding | null;
  commitment: string; min_homes: number | null; decide_by_text: string | null; included: string[]; excluded: string[]; prep_note: string | null; outside_only: boolean; tax_rate_bp: number;
  price_options: crewDays.CrewDayPriceInput[]; add_ons: crewDays.CrewDayPriceInput[]; rain_date?: crewDays.CrewDayForm['rain_date'];
}

// Copy only invitation fields. A day detail also contains private trip terms, customer groups and amounts.
export function previewForHomes(offer: PreviewOffer): PreviewOffer {
  const price = ({ label, price_cents, needs_look }: crewDays.CrewDayPriceInput) => ({ label, price_cents, needs_look });
  return {
    service_label: offer.service_label, street_label: offer.street_label, city: offer.city, service_date: offer.service_date,
    window_start: offer.window_start, window_end: offer.window_end, date_text: offer.date_text, window_text: offer.window_text,
    crew_name: offer.crew_name, public_standing: offer.public_standing, commitment: offer.commitment,
    min_homes: publicMinimum(offer), decide_by_text: offer.decide_by_text, included: offer.included, excluded: offer.excluded,
    prep_note: offer.prep_note, outside_only: offer.outside_only, tax_rate_bp: offer.tax_rate_bp, rain_date: offer.rain_date,
    price_options: offer.price_options.map(price), add_ons: offer.add_ons.map(price),
  };
}

export const clock = (time: string) => new Date(`2026-01-01T${time}:00`).toLocaleTimeString('en-US', { hour: 'numeric', ...(time.endsWith(':00') ? {} : { minute: '2-digit' }) });

/** The offer as every home will read it, before anyone can open it, with what the crew keeps of each price. */
export default function OfferPreview({ offer, feePct, picture = false }: { offer: PreviewOffer; feePct: number | null; picture?: boolean }) {
  const minimum = publicMinimum(offer);
  const trip = minimum === null ? offer.public_standing?.text?.trim() || ENOUGH_WORK : `Goes ahead with ${minimum} homes`;
  const date = offer.date_text ?? new Date(`${offer.service_date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
  const hours = offer.window_text ?? `${clock(offer.window_start)} to ${clock(offer.window_end)}`;
  const priced = [...offer.price_options, ...offer.add_ons.map((o) => ({ ...o, label: `Extra: ${o.label}` }))].filter((o) => o.label.trim());
  return (
    <div className="space-y-4">
      {picture && <div className="overflow-hidden rounded-2xl bg-[#d7eafa]"><StreetPicture className="block h-28 w-full sm:h-36" /></div>}
      <div><p className="text-sm font-semibold text-app-text-secondary">{offer.street_label}, {offer.city}</p><p className="text-xl font-bold leading-7 text-app-text">{offer.service_label}</p><When>{date}, {hours}</When></div>
      <StateCard tone={offer.commitment === 'guaranteed' ? 'good' : 'info'} title={offer.commitment === 'guaranteed' ? 'Every booking is guaranteed' : trip}
        body={offer.commitment === 'guaranteed' ? 'One home is enough.' : `If it falls short${offer.decide_by_text ? ` by ${offer.decide_by_text}` : ''}, nobody pays.`} />
      <Rows rows={priced.map((o) => ({ label: o.label, value: o.needs_look ? 'Private quote' : !o.price_cents ? 'No price yet' : <>{dollars(o.price_cents)}{feePct !== null && <span className="block text-[0.8125rem] font-normal text-app-text-secondary">You keep, from a new customer, {dollars(keeps(o.price_cents, offer.tax_rate_bp, feePct))}</span>}</> }))} />
      <Checks items={offer.included.filter((line) => line.trim())} />
      {offer.excluded.some((line) => line.trim()) && <Term name="Extra">{offer.excluded.filter((line) => line.trim()).join('. ')}.</Term>}
      {offer.prep_note && <Term name="Before the visit">{offer.prep_note}</Term>}
      {offer.rain_date?.date && <Term name="Rain date">{new Date(`${offer.rain_date.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}{offer.rain_date.window_start && offer.rain_date.window_end ? `, ${clock(offer.rain_date.window_start)} to ${clock(offer.rain_date.window_end)}` : ''}. Each home chooses it or cancels free.</Term>}
      {offer.outside_only && <p className="text-sm leading-5 text-app-text-secondary">Outside only. Homes don&apos;t need to be there.</p>}
    </div>
  );
}
