'use client';

// ============================================================
// Blueprint Ch. 07 · Interactive Business Owner Introduction (/businesses).
// Lets a bakery, cleaner, outdoor crew or local shop owner inspect one offer using server-owned
// fee rates (GET /api/public/business-fees): buyer total vs merchant-distributed customer net vs
// Pantopus-introduced discovery net, timing, share link, withdrawal and republishing.
// Staff permissions & Business Mode branch/role scope live inside a collapsible <details> disclosure.
// ============================================================

import { useState } from 'react';
import Link from 'next/link';
import { isLaunchCutPath } from '@/lib/featureFlags';
import {
  estimateSellerProceeds,
  FEES_UNREAD,
  formatUsdCents,
  type BusinessFees,
} from '@/lib/site/businessFees';

type OwnerType = 'bakery' | 'cleaner' | 'crew' | 'shop';

interface OwnerScenario {
  label: string;
  saleKey: 'orders' | 'bookings' | 'invoices';
  samplePriceCents: number;
  buyerLine: string;
  title: string;
  accessAndTiming: string;
  shareLinkNote: string;
  republishLine: string;
  extraEconomics: string;
}

const SCENARIOS: Record<OwnerType, OwnerScenario> = {
  bakery: {
    label: 'Bakery',
    saleKey: 'orders',
    samplePriceCents: 1800,
    buyerLine: 'Buyer pays $18.00 total ($0 added buyer fee)',
    title: 'One Saturday sourdough batch and pickup window',
    accessAndTiming: 'Pickup Sat 9–11 AM · Order cutoff Fri 6 PM · Exact quantity capped by you · Pause or edit any time.',
    shareLinkNote: 'Share pantopus.com/b/your-shop on Instagram, email or your counter QR — customers from your own link always count as your own customers.',
    republishLine: 'Republish next Saturday’s batch in one tap, and track fulfilled paid pickups net of refunds and unsold loaves.',
    extraEconomics: 'Orders paid at pickup incur $0 Pantopus card or platform fee when you allow pay-at-pickup for verified buyers.',
  },
  cleaner: {
    label: 'Cleaner',
    saleKey: 'bookings',
    samplePriceCents: 18500,
    buyerLine: 'Buyer pays $185.00 for the initial visit ($0 added buyer fee)',
    title: 'One open slot with clear first-visit and optional repeat terms',
    accessAndTiming: 'Show inclusions, exclusions, cancellation terms and team continuity up front. Repeat cadence stays off until the customer chooses it.',
    shareLinkNote: 'Share your direct booking link with existing clients — returning visits never pay a new-customer introduction fee.',
    republishLine: 'Offer another open slot or invite a satisfied client to rebook directly while tracking net proceeds and travel time.',
    extraEconomics: 'Bookings with no card charge cost $0.',
  },
  crew: {
    label: 'Outdoor crew',
    saleKey: 'invoices',
    samplePriceCents: 12000,
    buyerLine: 'Buyer pays $120.00 if the route qualifies (vs. $145.00 individual)',
    title: 'One compatible extra stop on an existing street route',
    accessAndTiming: 'Set minimum homes, route cap, weather backup and exact scope. Neighbor addresses, attendance lists and crew routes stay private.',
    shareLinkNote: 'Opens only on approved routes where capacity and savings are verified — compare net earnings per crew hour after detour, setup and fees before publishing.',
    republishLine: 'Review settled per-stop proceeds and actual customer savings after completion, then reuse the template on another street.',
    extraEconomics: 'Compare earnings per crew hour net of travel and setup, never gross revenue alone.',
  },
  shop: {
    label: 'Local shop',
    saleKey: 'orders',
    samplePriceCents: 2400,
    buyerLine: 'Buyer pays $24.00 total ($0 added buyer fee)',
    title: 'One ready-to-pick-up item or seasonal offer',
    accessAndTiming: 'Exact branch, variant, quantity, fulfillment method and cutoff — no compulsory full-catalog migration, ad spend or paid tier.',
    shareLinkNote: 'Send your own link to regulars (own-customer rate) while keeping Pantopus-introduced discovery clearly distinguished on every statement.',
    republishLine: 'Restock, adjust quantity or withdraw in one tap — Pantopus measures fulfilled orders after refunds, never treating a click as a sale.',
    extraEconomics: 'Orders paid at pickup cost $0 when enabled for verified local buyers.',
  },
};

export default function BusinessOwnerIntro({ fees }: { fees: BusinessFees | null }) {
  const [kind, setKind] = useState<OwnerType>('bakery');
  const [withdrawn, setWithdrawn] = useState(false);
  const [role, setRole] = useState<'owner' | 'staff'>('owner');
  const gigsOpen = !isLaunchCutPath('/gigs');

  const item = SCENARIOS[kind];
  const estimate = estimateSellerProceeds(fees, item.saleKey, item.samplePriceCents);

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div
        style={{
          padding: 20,
          borderRadius: 18,
          background: 'rgba(7, 13, 28, 0.84)',
          border: '1px solid rgba(160, 195, 255, 0.24)',
          display: 'grid',
          gap: 14,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="tablist" aria-label="Business examples">
          {(Object.keys(SCENARIOS) as OwnerType[]).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={kind === key}
              onClick={() => {
                setKind(key);
                setWithdrawn(false);
              }}
              style={{
                minHeight: 40,
                padding: '6px 14px',
                borderRadius: 999,
                border: kind === key ? '1px solid #ffc867' : '1px solid rgba(160, 195, 255, 0.24)',
                background: kind === key ? 'rgba(255, 200, 103, 0.16)' : 'rgba(255, 255, 255, 0.04)',
                color: kind === key ? '#f4f1e8' : '#c4cee6',
                fontWeight: 600,
                fontSize: 13.5,
                cursor: 'pointer',
              }}
            >
              {SCENARIOS[key].label}
            </button>
          ))}
        </div>

        <div
          role="tabpanel"
          aria-live="polite"
          style={{
            padding: 16,
            borderRadius: 14,
            background: 'rgba(4, 8, 20, 0.78)',
            border: withdrawn ? '1px solid rgba(245, 158, 11, 0.48)' : '1px solid rgba(160, 195, 255, 0.16)',
            display: 'grid',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase', color: '#ffc867', fontFamily: 'ui-monospace, monospace' }}>
              Illustrative example · {withdrawn ? 'Offer withdrawn' : 'Before you publish'}
            </span>
            <span style={{ fontSize: 12, color: withdrawn ? '#fcd34d' : '#86efac', fontWeight: 600 }}>
              {withdrawn ? 'Removed from public view — existing orders stay honored' : 'You control timing, stock & withdrawal'}
            </span>
          </div>

          <strong style={{ fontSize: 18, color: '#f4f1e8', lineHeight: 1.3 }}>{item.title}</strong>

          {withdrawn ? (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 12,
                background: 'rgba(245, 158, 11, 0.1)',
                border: '1px solid rgba(245, 158, 11, 0.34)',
                fontSize: 13.5,
                color: '#fde68a',
                lineHeight: 1.5,
              }}
            >
              Withdrawing stops new public orders immediately without deleting your page. Already accepted orders keep
              their receipts and pickup details, and you can publish a fresh offer whenever you’re ready.
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
                gap: 12,
              }}
            >
              {/* Buyer context */}
              <div
                style={{
                  padding: 13,
                  borderRadius: 12,
                  background: 'rgba(255, 255, 255, 0.04)',
                  border: '1px solid rgba(160, 195, 255, 0.16)',
                  display: 'grid',
                  gap: 6,
                  alignContent: 'start',
                }}
              >
                <span style={{ fontSize: 11, letterSpacing: '0.09em', textTransform: 'uppercase', color: '#94a2c4', fontFamily: 'ui-monospace, monospace' }}>
                  What your customer pays
                </span>
                <strong style={{ fontSize: 15.5, color: '#f4f1e8' }}>{item.buyerLine}</strong>
                <p style={{ margin: 0, fontSize: 13, color: '#c4cee6', lineHeight: 1.48 }}>{item.accessAndTiming}</p>
              </div>

              {/* Seller estimated proceeds from server-owned fees */}
              <div
                style={{
                  padding: 13,
                  borderRadius: 12,
                  background: 'rgba(16, 185, 129, 0.07)',
                  border: '1px solid rgba(52, 211, 153, 0.28)',
                  display: 'grid',
                  gap: 6,
                  alignContent: 'start',
                }}
              >
                <span style={{ fontSize: 11, letterSpacing: '0.09em', textTransform: 'uppercase', color: '#6ee7b7', fontFamily: 'ui-monospace, monospace' }}>
                  Estimated seller proceeds (server rates)
                </span>
                {estimate ? (
                  <>
                    <div style={{ fontSize: 13.5, color: '#f4f1e8', lineHeight: 1.48 }}>
                      <strong>Your own shared link:</strong> est. net{' '}
                      <b style={{ color: '#86efac' }}>{formatUsdCents(estimate.ownStandard.netCents)}</b> standard
                      {estimate.ownFounding.netCents > estimate.ownStandard.netCents ? (
                        <>
                          {' '}
                          (<b style={{ color: '#86efac' }}>{formatUsdCents(estimate.ownFounding.netCents)}</b> founding first year)
                        </>
                      ) : null}
                      <span style={{ display: 'block', fontSize: 12, color: '#94a2c4', marginTop: 2 }}>
                        {estimate.ownText} ({estimate.cardFeeText} card processing).
                      </span>
                    </div>
                    {estimate.pantopusStandard ? (
                      <div style={{ fontSize: 13.5, color: '#f4f1e8', lineHeight: 1.48, marginTop: 4 }}>
                        <strong>New customer Pantopus brings:</strong> est. net{' '}
                        <b style={{ color: '#ffc867' }}>{formatUsdCents(estimate.pantopusStandard.netCents)}</b>
                        {estimate.pantopusFounding && estimate.pantopusFounding.netCents > estimate.pantopusStandard.netCents ? (
                          <>
                            {' '}
                            ({formatUsdCents(estimate.pantopusFounding.netCents)} founding)
                          </>
                        ) : null}
                        <span style={{ display: 'block', fontSize: 12, color: '#94a2c4', marginTop: 2 }}>
                          {estimate.pantopusText}.
                        </span>
                      </div>
                    ) : null}
                    <span style={{ fontSize: 12, color: '#94a2c4', marginTop: 2 }}>{estimate.payoutText}</span>
                  </>
                ) : (
                  <p style={{ margin: 0, fontSize: 13, color: '#c4cee6', lineHeight: 1.48 }}>
                    {FEES_UNREAD}{' '}
                    <Link href="/pricing#businesses" style={{ color: '#5cc8ff', textDecoration: 'underline' }}>
                      Read current fee schedule →
                    </Link>
                  </p>
                )}
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gap: 6, fontSize: 13, color: '#c4cee6', lineHeight: 1.5 }}>
            <p style={{ margin: 0 }}>
              <strong style={{ color: '#f4f1e8' }}>Your link vs. discovery:</strong> {item.shareLinkNote}
            </p>
            <p style={{ margin: 0 }}>
              <strong style={{ color: '#f4f1e8' }}>Publishing again:</strong> {item.republishLine}
            </p>
            <p style={{ margin: 0, color: '#94a2c4' }}>{item.extraEconomics}</p>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 2 }}>
            <a
              href="#find-business"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                minHeight: 40,
                padding: '6px 15px',
                borderRadius: 999,
                background: '#ffc867',
                color: '#211502',
                fontWeight: 700,
                fontSize: 13.5,
                textDecoration: 'none',
              }}
            >
              Find or claim my business
            </a>
            <Link
              href="/list-your-business"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                minHeight: 40,
                padding: '6px 14px',
                borderRadius: 999,
                border: '1px solid rgba(160, 195, 255, 0.28)',
                background: 'rgba(255, 255, 255, 0.05)',
                color: '#f4f1e8',
                fontWeight: 600,
                fontSize: 13.5,
                textDecoration: 'none',
              }}
            >
              List my business free
            </Link>
            <button
              type="button"
              onClick={() => setWithdrawn((v) => !v)}
              style={{
                minHeight: 40,
                padding: '6px 13px',
                borderRadius: 999,
                border: '1px solid rgba(160, 195, 255, 0.24)',
                background: 'rgba(255, 255, 255, 0.04)',
                color: '#c4cee6',
                fontWeight: 600,
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              {withdrawn ? 'Show active offer' : 'What if I need to withdraw it?'}
            </button>
            <Link
              href="/pricing#businesses"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                minHeight: 40,
                padding: '6px 10px',
                color: '#5cc8ff',
                fontWeight: 600,
                fontSize: 13,
                textDecoration: 'none',
              }}
            >
              Full fee schedule →
            </Link>
          </div>
        </div>

        {/* Staff permissions & Business Mode scope kept out of the first read inside a collapsible <details> */}
        <details
          style={{
            padding: '12px 14px',
            borderRadius: 14,
            background: 'rgba(255, 255, 255, 0.03)',
            border: '1px solid rgba(160, 195, 255, 0.16)',
          }}
        >
          <summary style={{ cursor: 'pointer', fontSize: 14, fontWeight: 600, color: '#5cc8ff' }}>
            Team access, branch scope &amp; Business Mode permissions
          </summary>
          <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span style={{ fontSize: 12, color: '#c4cee6' }}>
                Example: handling a Friday 10:00 AM cancellation in Business Mode
              </span>
              <div style={{ display: 'inline-flex', gap: 4, padding: 3, borderRadius: 999, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(160,195,255,0.18)' }}>
                <button
                  type="button"
                  aria-pressed={role === 'owner'}
                  onClick={() => setRole('owner')}
                  style={{
                    minHeight: 34,
                    padding: '4px 11px',
                    borderRadius: 999,
                    border: 0,
                    background: role === 'owner' ? '#ffc867' : 'transparent',
                    color: role === 'owner' ? '#211502' : '#c4cee6',
                    fontWeight: 650,
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  Owner role
                </button>
                <button
                  type="button"
                  aria-pressed={role === 'staff'}
                  onClick={() => setRole('staff')}
                  style={{
                    minHeight: 34,
                    padding: '4px 11px',
                    borderRadius: 999,
                    border: 0,
                    background: role === 'staff' ? '#ffc867' : 'transparent',
                    color: role === 'staff' ? '#211502' : '#c4cee6',
                    fontWeight: 650,
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  Staff (schedule only)
                </button>
              </div>
            </div>

            <div
              aria-live="polite"
              style={{
                padding: 13,
                borderRadius: 12,
                background: 'rgba(4, 8, 20, 0.74)',
                border: role === 'owner' ? '1px solid rgba(52, 211, 153, 0.36)' : '1px solid rgba(245, 158, 11, 0.4)',
                display: 'grid',
                gap: 6,
              }}
            >
              {role === 'owner' ? (
                <>
                  <span style={{ fontSize: 12, color: '#86efac', fontWeight: 600 }}>
                    Downtown branch · Owner permissions checked
                  </span>
                  <p style={{ margin: 0, fontSize: 13.5, color: '#f4f1e8', lineHeight: 1.5 }}>
                    Review an opted-in waitlist notice for Friday 10:00 AM with recipients, expected proceeds and terms
                    checked before anything sends.
                  </p>
                  <p style={{ margin: 0, fontSize: 12.5, color: '#94a2c4', lineHeight: 1.45 }}>
                    Business Mode enforces real business, branch and role scope — switching businesses clears prior
                    business context and never reads private household records.
                  </p>
                </>
              ) : (
                <>
                  <span style={{ fontSize: 12, color: '#fcd34d', fontWeight: 600 }}>
                    Downtown branch · Staff role without finance or outreach rights
                  </span>
                  <p style={{ margin: 0, fontSize: 13.5, color: '#f4f1e8', lineHeight: 1.5 }}>
                    Friday 10:00 AM appears open on the assigned branch schedule. Pricing margins, payouts, other
                    branches and outbound waitlist sends remain hidden and blocked without permission.
                  </p>
                </>
              )}
            </div>
          </div>
        </details>

        {gigsOpen ? (
          <p style={{ margin: 0, fontSize: 13, color: '#94a2c4' }}>
            Looking for individual paid work instead of running a business?{' '}
            <Link href="/gigs" style={{ color: '#5cc8ff', textDecoration: 'underline' }}>
              Use Find work →
            </Link>
          </p>
        ) : null}
      </div>
    </div>
  );
}
