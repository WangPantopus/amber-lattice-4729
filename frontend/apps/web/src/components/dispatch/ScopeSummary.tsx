'use client';

import { BadgeCheck, CalendarDays, MapPin, Zap } from 'lucide-react';
import type { dispatch } from '@pantopus/api';
import { windowText } from '@/lib/dispatch';

const URGENCY: Record<string, string> = { emergency: 'Urgent', soon: 'Soon', flexible: 'Flexible' };

/** The home facts a business may read, in words; never an address. */
function homeFacts(facts: dispatch.ScopePacket['home_facts']): { label: string; value: string }[] {
  if (!facts) return [];
  const rows: { label: string; value: string }[] = [];
  if (facts.home_type) rows.push({ label: 'Home', value: facts.home_type.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) });
  // A business reads the decade and a rounded size; the person who asked reads their own exact values.
  if (typeof facts.year_built === 'number' && facts.year_built > 0) rows.push({ label: 'Built', value: String(facts.year_built) });
  else if (facts.built_decade) rows.push({ label: 'Built', value: `In the ${facts.built_decade}` });
  if (typeof facts.stories === 'number' && facts.stories > 0) rows.push({ label: 'Stories', value: String(facts.stories) });
  if (typeof facts.sqft === 'number' && facts.sqft > 0) rows.push({ label: 'Size', value: `${facts.sqft.toLocaleString('en-US')} sq ft` });
  else if (typeof facts.sqft_about === 'number' && facts.sqft_about > 0) rows.push({ label: 'Size', value: `About ${facts.sqft_about.toLocaleString('en-US')} sq ft` });
  return rows;
}

/**
 * The job in the words a business reads before it quotes: what kind of job, the person's words, the home facts the
 * server allows, photos without their location, the wanted time and the area. Never a name, a street or a home
 * (D2-INV-2): what the server sends is all there is to draw.
 */
export default function ScopeSummary({ scope, areaLabel, distanceText, licenseRequired, hideSummary = false, testId = 'dispatch.scope' }: {
  scope: dispatch.ScopePacket | null | undefined;
  /** The words are drawn elsewhere on the page (the picker's "What they'll read"). */
  hideSummary?: boolean;
  areaLabel?: string | null;
  distanceText?: string | null;
  licenseRequired?: boolean;
  testId?: string;
}) {
  const facts = homeFacts(scope?.home_facts);
  const photos = (scope?.photos ?? []).filter((photo) => photo?.url);
  const where = [areaLabel, distanceText].filter(Boolean).join(' · ');
  const urgency = scope?.urgency ? URGENCY[scope.urgency] : null;
  return (
    <div data-testid={testId} className="space-y-3">
      {scope?.category_label ? <h2 className="text-[17px] font-bold leading-6 text-app-text">{scope.category_label}</h2> : null}
      {scope?.summary && !hideSummary ? <p className="whitespace-pre-wrap break-words text-[15px] leading-6 text-app-text">{scope.summary}</p> : null}
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-app-text-secondary">
        {where ? <span className="inline-flex items-center gap-1.5"><MapPin aria-hidden className="h-3.5 w-3.5" />{where}</span> : null}
        {windowText(scope?.preferred_window) ? <span className="inline-flex items-center gap-1.5"><CalendarDays aria-hidden className="h-3.5 w-3.5" />{windowText(scope?.preferred_window)}</span> : null}
        {urgency ? <span className="inline-flex items-center gap-1.5"><Zap aria-hidden className="h-3.5 w-3.5" />{urgency}</span> : null}
        {licenseRequired ? <span className="inline-flex items-center gap-1.5 text-app-text"><BadgeCheck aria-hidden className="h-3.5 w-3.5 text-emerald-600" />Licensed pros only</span> : null}
      </div>
      {facts.length > 0 ? (
        <dl className="grid grid-cols-[minmax(0,7rem)_1fr] gap-x-3 gap-y-1 rounded-xl bg-app-surface-sunken px-3.5 py-3 text-[13px] leading-5">
          {facts.map((fact) => (
            <div key={fact.label} className="contents">
              <dt className="text-app-text-secondary">{fact.label}</dt>
              <dd className="break-words text-app-text">{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {photos.length > 0 ? (
        <ul className="flex gap-2 overflow-x-auto" aria-label="Photos">
          {photos.map((photo, index) => (
            <li key={photo.id || photo.url} className="h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-app-surface-sunken">
              <a href={photo.url} target="_blank" rel="noreferrer noopener" className="block h-full w-full">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.url} alt={`Photo ${index + 1}`} className="h-full w-full object-cover" />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** A business's face in a list: picture or initial, name, licence, rating, distance. */
export function BusinessFace({ business, rating, reviewCount, licensed, distanceText, extra }: {
  business: dispatch.BusinessRef;
  rating?: number | null;
  reviewCount?: number | null;
  licensed?: boolean;
  distanceText?: string | null;
  extra?: string | null;
}) {
  const facts = [
    typeof rating === 'number' && rating > 0 ? `★ ${rating.toFixed(1)}${reviewCount ? ` (${reviewCount})` : ''}` : null,
    distanceText || null,
  ].filter(Boolean).join(' · ');
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-app-business-bg text-app-business" aria-hidden>
        {business.avatar_url
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={business.avatar_url} alt="" className="h-full w-full object-cover" />
          : <span className="text-sm font-bold">{(business.name || '?')[0]?.toUpperCase()}</span>}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-semibold text-app-text">{business.name}</span>
        {facts || licensed ? (
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-app-text-secondary">
            {licensed ? <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400"><BadgeCheck aria-hidden className="h-3.5 w-3.5" />Licensed</span> : null}
            {facts ? <span>{facts}</span> : null}
          </span>
        ) : null}
        {extra ? <span className="mt-0.5 block text-xs text-app-text">{extra}</span> : null}
      </span>
    </span>
  );
}
