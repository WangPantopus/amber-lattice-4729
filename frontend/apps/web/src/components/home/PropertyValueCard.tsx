'use client';

import { Home, TrendingUp, TrendingDown, ArrowRight } from 'lucide-react';
import type { HomeValueCard, PropertyValueData } from '@pantopus/types';

interface PropertyValueCardProps {
  data: PropertyValueData | null;
  loading: boolean;
}

// ── Formatting helpers ──────────────────────────────────────────

function fmtValue(value: number): string {
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  });
}

function fmtCompact(value: number): string {
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `$${Math.round(value / 1_000)}K`;
  return fmtValue(value);
}

function fmtSqft(sqft: number): string {
  return `${sqft.toLocaleString()} sqft`;
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

// ── Trend config ────────────────────────────────────────────────

function trendMeta(trend: 'up' | 'down' | 'flat' | null) {
  switch (trend) {
    case 'up':
      return {
        icon: TrendingUp,
        colorClass: 'text-green-600 dark:text-green-400',
        label: 'Trending up in your ZIP',
      };
    case 'down':
      return {
        icon: TrendingDown,
        colorClass: 'text-red-600 dark:text-red-400',
        label: 'Trending down in your ZIP',
      };
    case 'flat':
      return {
        icon: ArrowRight,
        colorClass: 'text-app-text-secondary',
        label: 'Flat trend in your ZIP',
      };
    default:
      return null;
  }
}

// ── The server's card: each number says what it is ──────────────

export function HomeValueCardRows({ card }: { card: HomeValueCard }) {
  const trend = card.area_trend ? trendMeta(card.area_trend.direction) : null;
  return (
    <>
      {card.rows.length > 0 && (
        <dl className="mt-2 flex flex-col gap-1">
          {card.rows.map((row) => (
            <div key={row.id} className="flex items-baseline justify-between gap-3 text-[13px]">
              <dt className="text-app-text-secondary">{row.label}</dt>
              <dd className="text-right font-medium text-app-text-primary">{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {card.notes.map((note) => (
        <p key={note} className="mt-1.5 text-xs text-app-text-secondary">{note}</p>
      ))}
      {card.area_trend && trend && (
        <div className="mt-2 flex items-start gap-1">
          <trend.icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${trend.colorClass}`} />
          <div>
            <p className={`text-xs font-medium ${trend.colorClass}`}>{card.area_trend.label}</p>
            <p className="mt-0.5 text-[11px] text-app-text-muted">{card.area_trend.note}</p>
          </div>
        </div>
      )}
    </>
  );
}

function RecordValueCard({ data, card }: { data: PropertyValueData; card: HomeValueCard }) {
  const details: string[] = [];
  if (data.year_built) details.push(`Built ${data.year_built}`);
  if (data.sqft) details.push(fmtSqft(data.sqft));
  return (
    <div className="rounded-xl border border-app-border bg-app-surface shadow-sm p-5">
      <div className="flex items-center gap-1.5">
        <Home className="h-4 w-4 text-primary-600" />
        <span className="text-[13px] font-semibold text-app-text-secondary">{card.title}</span>
      </div>
      {card.value ? (
        <p className="mt-2 text-[28px] font-bold leading-tight text-app-text-primary">{card.value}</p>
      ) : (
        <p className="mt-2 text-sm text-app-text-secondary">{card.empty_message}</p>
      )}
      <HomeValueCardRows card={card} />
      {details.length > 0 && (
        <p className="mt-2 text-xs text-app-text-secondary">{details.join(' \u2022 ')}</p>
      )}
      {card.source && <p className="mt-1.5 text-[11px] text-app-text-muted">{card.source}</p>}
    </div>
  );
}

// ── Component ───────────────────────────────────────────────────

export default function PropertyValueCard({ data, loading }: PropertyValueCardProps) {
  // ── Loading skeleton ────────────────────────────────────────
  if (loading) {
    return (
      <div className="rounded-xl border border-app-border bg-app-surface shadow-sm p-5 animate-pulse">
        <div className="flex items-center gap-1.5">
          <div className="h-4 w-4 rounded-full bg-gray-200 dark:bg-gray-700" />
          <div className="h-3 w-[55%] rounded bg-gray-200 dark:bg-gray-700" />
        </div>
        <div className="mt-2.5 h-7 w-[40%] rounded bg-gray-200 dark:bg-gray-700" />
        <div className="mt-2 h-2.5 w-[35%] rounded bg-gray-200 dark:bg-gray-700" />
        <div className="mt-2 h-2.5 w-[50%] rounded bg-gray-200 dark:bg-gray-700" />
      </div>
    );
  }

  if (data?.value_card) return <RecordValueCard data={data} card={data.value_card} />;

  // ── Null / unavailable state ────────────────────────────────
  if (!data || data.estimated_value == null) {
    if (!data) return null;

    return (
      <div className="rounded-xl border border-app-border bg-app-surface shadow-sm p-5">
        <div className="flex flex-col items-center gap-1 py-4">
          <TrendingUp className="h-7 w-7 text-primary-600" />
          <p className="mt-1 text-sm font-medium text-app-text-primary">
            No estimate available
          </p>
          <p className="text-xs text-app-text-secondary text-center">
            No property estimate is available for this Home right now.
          </p>
        </div>
      </div>
    );
  }

  const trend = trendMeta(data.zip_median_sale_price_trend);

  // Property details chips
  const details: string[] = [];
  if (data.year_built) details.push(`Built ${data.year_built}`);
  if (data.sqft) details.push(fmtSqft(data.sqft));

  return (
    <div className="rounded-xl border border-app-border bg-app-surface shadow-sm p-5">
      {/* Title */}
      <div className="flex items-center gap-1.5">
        <Home className="h-4 w-4 text-primary-600" />
        <span className="text-[13px] font-semibold text-app-text-secondary">
          {data.value_title || 'Estimated Home Value'}
        </span>
      </div>

      {/* Main value */}
      <p className="mt-2 text-[28px] font-bold leading-tight text-app-text-primary">
        {fmtValue(data.estimated_value)}
      </p>

      {/* Value range */}
      {data.value_range_low != null && data.value_range_high != null && (
        <p className="mt-0.5 text-[13px] text-app-text-secondary">
          {fmtCompact(data.value_range_low)} &ndash; {fmtCompact(data.value_range_high)}
        </p>
      )}

      {/* Trend indicator */}
      {trend && (
        <div className="mt-2 flex items-center gap-1">
          <trend.icon className={`h-3.5 w-3.5 ${trend.colorClass}`} />
          <span className={`text-xs font-medium ${trend.colorClass}`}>{trend.label}</span>
        </div>
      )}

      {/* Property details */}
      {details.length > 0 && (
        <p className="mt-2 text-xs text-app-text-secondary">
          {details.join(' \u2022 ')}
        </p>
      )}

      {/* Where it came from, or when it was last updated */}
      {data.provenance?.label ? (
        <p className="mt-1.5 text-[11px] text-app-text-muted">{data.provenance.label}</p>
      ) : data.last_updated ? (
        <p className="mt-1.5 text-[11px] text-app-text-muted">
          Updated {fmtDate(data.last_updated)}
        </p>
      ) : null}
    </div>
  );
}
