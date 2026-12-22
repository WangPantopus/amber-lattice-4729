'use client';

import { useState, type FormEvent } from 'react';
import * as api from '@pantopus/api';
import QRCode from '@/components/ui/QRCode';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import { apiError, parseDollars } from '@/components/money/money';
import { printQrCard } from '@/components/money/printQrCard';

type CrewDay = api.admin.CrewDay;
type Link = api.admin.CrewDayLink;

const FIELD = 'mt-1 w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm text-app-text';
const QUIET = 'px-3 py-1.5 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover disabled:opacity-50 transition';

/** A month from today, where the admin is: long enough for a rained-off day and a slow payer. */
const inAMonth = () => {
  const day = new Date();
  day.setDate(day.getDate() + 30);
  return [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
};

/** The street's payment links: one address and price that every house pays, with no account, at the rate of a marked house. */
export default function PaymentLinks({ day, busy, onBusy, onChange }: {
  day: CrewDay;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onChange: (day: CrewDay) => void;
}) {
  const [what, setWhat] = useState('');
  const [price, setPrice] = useState('');
  const [tax, setTax] = useState('');
  const [where, setWhere] = useState('');
  const [lastDay, setLastDay] = useState(inAMonth);
  const [problem, setProblem] = useState('');
  const crew = day.crew.username || '';
  const crewName = day.crew.name || 'the crew';
  // A server from before the links answers none.
  const links = day.links ?? [];

  const make = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const [priceCents, taxCents] = [parseDollars(price), tax.trim() ? parseDollars(tax) : 0];
    if (priceCents === null || taxCents === null) {
      setProblem(priceCents === null ? 'Enter the price in dollars, like 160 or 160.00.' : 'Enter the sales tax in dollars, like 14.08.');
      return;
    }
    onBusy(true);
    setProblem('');
    try {
      onChange(await api.admin.makeCrewDayLink(crew, { what: what.trim(), price_cents: priceCents, tax_cents: taxCents, where: where.trim(), last_day: lastDay || null }));
      // The next street is often the same job at the same price.
      setWhere('');
      toast.success('Link made');
    } catch (err) {
      setProblem(apiError(err).message);
    } finally {
      onBusy(false);
    }
  };

  const stop = async (link: Link) => {
    const sure = await confirmStore.open({
      title: 'Stop this link?',
      description: 'Houses that haven’t paid can’t use it any more. A payment someone has already started can still finish. It can’t be opened again, but you can make a new one.',
      confirmLabel: 'Stop link',
      variant: 'destructive',
    });
    if (!sure) return;
    onBusy(true);
    try {
      onChange(await api.admin.stopCrewDayLink(crew, link.id));
    } catch (err) {
      toast.error(apiError(err).message);
    } finally {
      onBusy(false);
    }
  };

  const copy = (link: Link) => navigator.clipboard?.writeText(link.url).then(() => toast.success('Link copied'), () => toast.error('Couldn’t copy it. Select the address instead.'));
  const print = (link: Link) => printQrCard({
    codeId: `crew-day-code-${link.id}`,
    title: `Pay ${crewName}`,
    above: [`${link.what}: ${link.price_text}`, ...(link.where ? [link.where] : [])],
    below: ['Scan with your phone camera. No account or app needed.', 'Apple Pay · Google Pay · Card'],
  });

  return (
    <section className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="admin-crew-days-links">
      <h2 className="text-base font-semibold text-app-text">Payment link for the street</h2>
      <p className="text-sm text-app-text-secondary mt-1">
        One link and one price for every house, with no account needed. Each house gives its number and pays by card. Pantopus keeps the same as on a marked
        house&rsquo;s invoice.
      </p>
      {day.links_missing ? (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800" role="status" data-testid="admin-crew-days-links-missing">{day.links_missing}</p>
      ) : (
        <form onSubmit={make} className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium text-app-text sm:col-span-2">What each house pays for
            <input value={what} onChange={(e) => setWhat(e.target.value)} maxLength={120} placeholder="Gutter cleaning, one house" className={FIELD} data-testid="crew-day-link-what" />
          </label>
          <label className="text-sm font-medium text-app-text">Price per house
            <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="$160.00" className={FIELD} data-testid="crew-day-link-price" />
          </label>
          <label className="text-sm font-medium text-app-text">Sales tax per house <span className="font-normal text-app-text-secondary">(if the crew collects it)</span>
            <input value={tax} onChange={(e) => setTax(e.target.value)} inputMode="decimal" placeholder="$0.00" className={FIELD} data-testid="crew-day-link-tax" />
          </label>
          <label className="text-sm font-medium text-app-text">Street and day <span className="font-normal text-app-text-secondary">(houses see it)</span>
            <input value={where} onChange={(e) => setWhere(e.target.value)} maxLength={120} placeholder="Maple Street, Saturday, February 20" className={FIELD} data-testid="crew-day-link-where" />
          </label>
          <label className="text-sm font-medium text-app-text">Last day to pay
            <input type="date" value={lastDay} onChange={(e) => setLastDay(e.target.value)} className={FIELD} data-testid="crew-day-link-last-day" />
          </label>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={busy || !what.trim() || !price.trim()}
              className="px-3 py-2 rounded-lg text-sm font-semibold bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50 transition"
              data-testid="crew-day-link-make"
            >
              Make the link
            </button>
            <p className="mt-2 text-xs text-app-text-secondary">{crewName} gets a notice with the price and what Pantopus keeps.</p>
          </div>
        </form>
      )}
      {problem && <p className="mt-3 text-sm text-red-600" role="alert">{problem}</p>}

      {links.length > 0 && (
        <ul className="mt-4 divide-y divide-app-border-subtle border-t border-app-border-subtle" data-testid="crew-day-links">
          {links.map((link) => (
            <li key={link.id} className="py-4">
              <div className="flex items-start gap-4">
                {link.open && <div id={`crew-day-code-${link.id}`} className="flex-shrink-0"><QRCode value={link.url} size={112} label={`QR code to pay ${crewName}`} /></div>}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-app-text">{link.what} · {link.price_text}</p>
                  {link.where && <p className="text-sm text-app-text-secondary">{link.where}</p>}
                  <p className="text-sm text-app-text-secondary">{link.state_text}</p>
                  {link.open && <p className="mt-1 break-all text-xs text-app-text-secondary">{link.url}</p>}
                </div>
              </div>
              {link.open && (
                <>
                  <p className="mt-2 text-sm text-app-text-secondary">{link.keeps_text}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => void copy(link)} className={QUIET}>Copy link</button>
                    <button type="button" onClick={() => print(link)} className={QUIET}>Print card</button>
                    <button type="button" onClick={() => void stop(link)} disabled={busy} className={QUIET} aria-label={`Stop the link for ${link.where || link.what}`}>Stop</button>
                  </div>
                </>
              )}
              <p className="mt-3 text-sm font-medium text-app-text">{link.paid_text}</p>
              {link.paid.length > 0 && (
                <ul className="mt-1 space-y-1">
                  {link.paid.map((house) => (
                    <li key={house.id} className="text-sm break-words text-app-text-secondary">
                      <span className="font-medium text-app-text">{house.who}</span> {house.on && `${house.on}. `}{house.text}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
