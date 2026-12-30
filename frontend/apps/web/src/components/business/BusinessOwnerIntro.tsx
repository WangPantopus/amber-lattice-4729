'use client';

// ============================================================
// Blueprint Ch. 07 · Interactive Business Owner Introduction (#for-businesses on /businesses).
// Lets a bakery, cleaner, outdoor crew or local shop owner preview one offer, transparent server-fee terms,
// return evidence, and a role-gated Business Mode cancellation workflow without promising unapproved tiers.
// ============================================================

import { useState } from 'react';
import Link from 'next/link';
import { isLaunchCutPath } from '@/lib/featureFlags';

type OwnerType = 'bakery' | 'cleaner' | 'crew' | 'shop';

const EXAMPLES: Record<
  OwnerType,
  { label: string; title: string; preview: string; money: string; returnLine: string }
> = {
  bakery: {
    label: 'Bakery',
    title: 'Share one Saturday batch and pickup window',
    preview: 'Public link · $18 total · Pickup Sat 9–11 AM · Order cutoff Fri 6 PM · Edit or withdraw any time.',
    money: 'Separates price, applicable fees, adjustments, estimated proceeds and refunds. Distinguishes your own shared link from a new customer introduced by Pantopus.',
    returnLine: 'Publish next week’s batch in one tap — measure paid pickups net of refunds, unsold units and time spent.',
  },
  cleaner: {
    label: 'Cleaner',
    title: 'Offer one time with clear setup and regular terms',
    preview: 'Public link · Initial visit and ongoing cadence shown clearly · Repeat visits stay optional until chosen.',
    money: 'Shows estimated vs. settled proceeds before you confirm. Never charges a new-customer introduction fee on returning visits.',
    returnLine: 'Invite customers to choose their next visit — track completed repeats, provider proceeds and travel time.',
  },
  crew: {
    label: 'Outdoor crew',
    title: 'Compare one compatible extra stop on a route',
    preview: 'Nearby street window cleaning · Shows individual vs. conditional group savings, minimum and rain backup without exposing neighbor addresses.',
    money: 'Compare net per crew hour after detour, setup, fees and weather backup before publishing. Opens only where route and approval gates are cleared.',
    returnLine: 'Review settled per-stop proceeds and actual customer savings after completion.',
  },
  shop: {
    label: 'Local shop',
    title: 'Choose one item or offer and preview the link',
    preview: 'Exact branch, variant, cutoff and pickup window — works without a compulsory catalog migration or ad spend.',
    money: 'Every line shows price, server fees, estimated net proceeds and refunds transparently.',
    returnLine: 'Restock or withdraw in one tap — track fulfilled sales and voluntary repeat buyers, never counting clicks as sales.',
  },
};

export default function BusinessOwnerIntro({ feeSummary }: { feeSummary?: string }) {
  const [kind, setKind] = useState<OwnerType>('bakery');
  const [withdrawn, setWithdrawn] = useState(false);
  const [role, setRole] = useState<'owner' | 'staff'>('owner');
  const gigsOpen = !isLaunchCutPath('/gigs');
  const item = EXAMPLES[kind];

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
          gap: 18,
          alignItems: 'start',
        }}
      >
        {/* Left: 4-owner offer & return preview */}
        <div
          style={{
            padding: 20,
            borderRadius: 18,
            background: 'rgba(7, 13, 28, 0.8)',
            border: '1px solid rgba(160, 195, 255, 0.22)',
            display: 'grid',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="tablist" aria-label="Business examples">
            {(Object.keys(EXAMPLES) as OwnerType[]).map((key) => (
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
                  minHeight: 38,
                  padding: '6px 13px',
                  borderRadius: 999,
                  border: kind === key ? '1px solid #ffc867' : '1px solid rgba(160, 195, 255, 0.24)',
                  background: kind === key ? 'rgba(255, 200, 103, 0.16)' : 'rgba(255, 255, 255, 0.04)',
                  color: kind === key ? '#f4f1e8' : '#c4cee6',
                  fontWeight: 600,
                  fontSize: 13,
                  cursor: 'pointer',
                }}
              >
                {EXAMPLES[key].label}
              </button>
            ))}
          </div>

          <div
            role="tabpanel"
            aria-live="polite"
            style={{
              padding: 14,
              borderRadius: 14,
              background: 'rgba(4, 8, 20, 0.74)',
              border: withdrawn ? '1px solid rgba(245, 158, 11, 0.44)' : '1px solid rgba(160, 195, 255, 0.16)',
              display: 'grid',
              gap: 9,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase', color: '#ffc867', fontFamily: 'ui-monospace, monospace' }}>
                Illustrative owner workflow · {withdrawn ? 'Withdrawn' : 'Draft preview'}
              </span>
              <span style={{ fontSize: 12, color: withdrawn ? '#fcd34d' : '#86efac' }}>
                {withdrawn ? 'Removed from public view' : 'Owner controls publication'}
              </span>
            </div>
            <strong style={{ fontSize: 17, color: '#f4f1e8' }}>{item.title}</strong>
            <p style={{ margin: 0, fontSize: 13.5, color: '#c4cee6', lineHeight: 1.5 }}>{item.preview}</p>
            <p style={{ margin: 0, fontSize: 13, color: '#94a2c4', lineHeight: 1.5 }}>
              <strong style={{ color: '#f4f1e8' }}>Money:</strong> {item.money}
              {feeSummary ? ` ${feeSummary}` : ''}
            </p>
            <p style={{ margin: 0, fontSize: 13, color: '#94a2c4', lineHeight: 1.5 }}>
              <strong style={{ color: '#f4f1e8' }}>Return:</strong> {item.returnLine}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
              <Link
                href="/list-your-business"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  minHeight: 38,
                  padding: '6px 14px',
                  borderRadius: 999,
                  background: '#ffc867',
                  color: '#211502',
                  fontWeight: 700,
                  fontSize: 13,
                  textDecoration: 'none',
                }}
              >
                Start a real listing →
              </Link>
              <button
                type="button"
                onClick={() => setWithdrawn((v) => !v)}
                style={{
                  minHeight: 38,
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
                {withdrawn ? 'Restore example' : 'Test withdraw'}
              </button>
              <Link
                href="/pricing#businesses"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  minHeight: 38,
                  padding: '6px 10px',
                  color: '#5cc8ff',
                  fontWeight: 600,
                  fontSize: 13,
                  textDecoration: 'none',
                }}
              >
                See fees →
              </Link>
            </div>
          </div>
        </div>

        {/* Right: Business Mode cancellation & role check */}
        <div
          style={{
            padding: 20,
            borderRadius: 18,
            background: 'rgba(7, 13, 28, 0.8)',
            border: '1px solid rgba(160, 195, 255, 0.22)',
            display: 'grid',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <span style={{ fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase', color: '#5cc8ff', fontFamily: 'ui-monospace, monospace' }}>
              Business Mode · Sample role check
            </span>
            <div style={{ display: 'inline-flex', gap: 4, padding: 3, borderRadius: 999, background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(160,195,255,0.18)' }}>
              <button
                type="button"
                aria-pressed={role === 'owner'}
                onClick={() => setRole('owner')}
                style={{
                  minHeight: 32,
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
                  minHeight: 32,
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

          <strong style={{ fontSize: 18, color: '#f4f1e8' }}>“I have a cancellation Friday morning.”</strong>

          <div
            aria-live="polite"
            style={{
              padding: 14,
              borderRadius: 14,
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
                  Drafted a free waitlist notice for 3 opted-in customers for Friday 10:00 AM. You review recipients,
                  expected proceeds and terms before anything sends.
                </p>
                <p style={{ margin: 0, fontSize: 12.5, color: '#94a2c4', lineHeight: 1.45 }}>
                  Business Mode derives scope from your selected business, branch and role — switching businesses clears
                  the previous business context and never reads private household records.
                </p>
              </>
            ) : (
              <>
                <span style={{ fontSize: 12, color: '#fcd34d', fontWeight: 600 }}>
                  Downtown branch · Staff role without finance/outreach rights
                </span>
                <p style={{ margin: 0, fontSize: 13.5, color: '#f4f1e8', lineHeight: 1.5 }}>
                  Friday 10:00 AM shows as open on the assigned schedule. Pricing margins, payouts and outbound waitlist
                  sends stay hidden and blocked without permission.
                </p>
              </>
            )}
          </div>

          {gigsOpen ? (
            <p style={{ margin: 0, fontSize: 13, color: '#94a2c4' }}>
              Looking for individual paid Tasks instead of running a business?{' '}
              <Link href="/gigs" style={{ color: '#5cc8ff', textDecoration: 'underline' }}>
                Use Find work →
              </Link>
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
