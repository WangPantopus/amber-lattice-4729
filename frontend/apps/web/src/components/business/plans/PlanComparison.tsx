'use client';

import { useId, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { currentLocationPlan, type BusinessLocation, type BusinessLocationPlan, type LocationPlanTier } from '@pantopus/api/endpoints/businesses';
import type { PlanComparison as Comparison, PlanComparisonLocation, PlanMonth } from '@pantopus/api/endpoints/planComparison';

const CARD = 'rounded-xl border border-app-border bg-app-surface p-4 sm:p-5';
const TIERS: { key: LocationPlanTier; title: string; note: string }[] = [
  { key: 'core', title: 'Core stays free', note: 'Free, with no plan to choose.' },
  { key: 'growth', title: 'Growth would add', note: 'Planned. It can’t be bought.' },
  { key: 'pro', title: 'Pro would add', note: 'Planned, on top of Growth. It can’t be bought.' },
];
const NAMES: Record<LocationPlanTier, string> = { core: 'Core', growth: 'Growth', pro: 'Pro' };

/** The plan as the server sent it, or none when it is missing, another location's or of a revision this page doesn't know. */
const planOf = (location: PlanComparisonLocation) => currentLocationPlan(location as unknown as BusinessLocation);

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-2 text-base font-semibold text-app-text">{title}</h2>
      {children}
    </section>
  );
}

function Features({ plan }: { plan: BusinessLocationPlan }) {
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      {TIERS.map(({ key, title, note }) => (
        <div key={key} className={CARD} data-testid={`plan-${key}`}>
          <h3 className="text-sm font-semibold text-app-text">{title}</h3>
          <p className="mt-0.5 text-xs text-app-text-secondary">{note}</p>
          <ul className="mt-3 space-y-2">
            {plan.features.filter((one) => one.tier === key).map((one) => (
              <li key={one.key} className="flex gap-2 text-sm leading-5 text-app-text">
                {key === 'core'
                  ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-app-success" aria-hidden />
                  : <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-app-text-muted" aria-hidden />}
                {one.label}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Month({ month }: { month: PlanMonth }) {
  if (month.products.length === 0) return <p className="mt-3 text-sm text-app-text-secondary">No card sales this month.</p>;
  const row = (label: string, sum: PlanMonth['total'], strong = false) => (
    <li key={label} className="flex items-start justify-between gap-4 py-2.5">
      <span className="min-w-0">
        <span className={`block text-sm text-app-text ${strong ? 'font-semibold' : ''}`}>{label}</span>
        <span className="block text-xs leading-5 text-app-text-secondary">
          {[`${sum.payments} ${sum.payments === 1 ? 'payment' : 'payments'}`, `${sum.paid_text} paid`, sum.refunded_cents > 0 && `${sum.refunded_text} refunded`,
            `${sum.fee_text} Pantopus fees`, `${sum.card_fee_text} card fees`, sum.disputed_cents > 0 && `${sum.disputed_text} held in a dispute`].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className={`shrink-0 text-sm tabular-nums text-app-text ${strong ? 'font-semibold' : ''}`}>{sum.kept_text}</span>
    </li>
  );
  return (
    <>
      <p className="mt-3 flex justify-between text-xs text-app-text-secondary"><span>From</span><span>After refunds and fees</span></p>
      <ul className="divide-y divide-app-border-subtle">
        {month.products.map((one) => row(one.label, one))}
        {month.products.length > 1 ? row('Together', month.total, true) : null}
      </ul>
    </>
  );
}

/**
 * What stays free, what Growth and Pro would add, and what that would be worth to this business by its own numbers (V2.2 M13). The features are
 * the server's (businessMoney/locationPlan). It has no price and no button: nothing can be bought, tried or started from here.
 */
export default function PlanComparison({ found, monthText }: { found: Comparison; monthText: string }) {
  const plan = found.locations.map(planOf).find(Boolean);
  const { terms } = found;
  const ends = terms?.ends_at ? new Date(terms.ends_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: found.time_zone }) : null;
  return (
    <div className="space-y-6">
      <Section title="What each plan holds">
        {plan ? (
          <>
            <p className="mb-3 text-sm text-app-text">One plan covers one location, with its shop, its bookings and its Crew Days.</p>
            <Features plan={plan} />
            <p className="mt-3 text-xs leading-5 text-app-text-secondary">Parts of Growth and Pro already work today without a plan. What of them stays free is still open.</p>
          </>
        ) : (
          <p role="status" className={`${CARD} text-sm text-app-text`} data-testid="plan-unread">
            {found.locations.length === 0 ? 'This business has no location yet, so there is no plan to show.' : 'We couldn’t read the plans. Nothing is assumed about what this business has.'}
          </p>
        )}
      </Section>

      <Section title="What a paid plan would be worth here">
        <div className="grid gap-3 sm:grid-cols-2">
          {found.worth.map((one) => (
            <div key={one.key} className={CARD} data-testid={`worth-${one.key}`}>
              <h3 className="text-sm text-app-text-secondary">{one.label}</h3>
              <p className="mt-0.5 text-lg font-semibold text-app-text">{one.text}</p>
              <ul className="mt-2 space-y-1 text-xs leading-5 text-app-text-secondary">{one.missing.map((why) => <li key={why}>{why}</li>)}</ul>
            </div>
          ))}
        </div>
      </Section>

      {terms && (
        <Section title={terms.kind !== 'founding' ? 'A rate agreed with Pantopus: it stays' : terms.in_year ? 'Founding business: its own terms stay' : 'Founding business: its first year is over'}>
          <div className={`${CARD} text-sm leading-6 text-app-text`} data-testid="terms">
            {ends && <p className="font-semibold">{terms.in_year ? `Until ${ends}` : `Ended ${ends}`}</p>}
            <p className="text-app-text-secondary">Its Money page tells the business:</p>
            <p>{terms.text}</p>
            <p>{terms.orders_text}</p>
            <p className="mt-2 text-app-text-secondary">Everybody else reads:</p>
            <p>{terms.standard_text}</p>
            <p className="mt-2 text-app-text-secondary">These are today’s fees, and sales of an earlier time keep theirs. A plan never changes them.</p>
          </div>
        </Section>
      )}

      <Section title={`${monthText}, by location`}>
        <div className="space-y-3">
          {found.locations.map((location) => {
            const its = planOf(location);
            return (
              <div key={location.id} className={CARD} data-testid="plan-location">
                <h3 className="text-sm font-semibold text-app-text">{location.name}</h3>
                <p className="mt-0.5 text-xs text-app-text-secondary">{its ? NAMES[its.tier] : 'We couldn’t read this location’s plan.'}</p>
                <Month month={location.month} />
              </div>
            );
          })}
          {([['closed', 'At a location that is closed now', 'Sold where the business isn’t any more.'],
            ['elsewhere', 'Not tied to a location', 'These payments don’t say where the sale was made.']] as const).map(([key, title, note]) => {
            const month = found[key];
            return month && (
              <div key={key} className={CARD} data-testid={`plan-${key}`}>
                <h3 className="text-sm font-semibold text-app-text">{title}</h3>
                <p className="mt-0.5 text-xs text-app-text-secondary">{note}</p>
                <Month month={month} />
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs leading-5 text-app-text-secondary">
          {found.locations.length + (found.elsewhere ? 1 : 0) + (found.closed ? 1 : 0) > 1 ? `The whole business: ${found.total.kept_text} after refunds and fees, of ${found.total.paid_text} paid. ` : ''}
          These are payments, not finished jobs: a deposit and its final bill are two for one visit. Tips, and the sales tax you send in yourself, are in these numbers; what the goods cost isn’t taken off. Cash and anything else paid outside Pantopus isn’t in them. A gift card counts when it is bought, not when it is used.
        </p>
      </Section>
    </div>
  );
}
