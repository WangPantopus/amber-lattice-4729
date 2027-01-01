'use client';

import { useState, type ComponentType } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';
import { showsHouseholdHomeCopy, useAfterRecheck } from '@/lib/householdCopy';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import * as api from '@pantopus/api';
import type { AttomPropertyDetailPayload, CountyRecord } from '@pantopus/api';
import {
  ArrowLeft,
  BedDouble,
  Bath,
  CalendarDays,
  Building2,
  Home,
  Layers3,
  MapPinned,
  Ruler,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { placeHomeQuery } from '@/components/archetypes/place';
import AttomStructuredFields from '@/components/homes/AttomStructuredFields';
import { useHouseholdFacts } from '@/components/homes/HouseholdFacts';

type AttomProperty = Record<string, any>;
type HomeRecord = Record<string, any>;

type StatCard = {
  label: string;
  value: string;
  icon: ComponentType<{ className?: string }>;
  tint: string;
};

function getAttomPropertyFromPayload(payload: AttomPropertyDetailPayload | null | undefined): AttomProperty | null {
  if (!payload) return null;
  const fullResponse = payload.full_response as { property?: unknown[] } | undefined;
  if (Array.isArray(fullResponse?.property) && fullResponse.property[0] && typeof fullResponse.property[0] === 'object') {
    return fullResponse.property[0] as AttomProperty;
  }
  if (payload.property && typeof payload.property === 'object') {
    return payload.property as AttomProperty;
  }
  return null;
}

function formatValue(value: unknown, fallback = '—'): string {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

function formatNumber(value: unknown, suffix = ''): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n.toLocaleString('en-US')}${suffix}`;
}

type HeroFacts = { beds: unknown; baths: unknown; living: unknown; lot: unknown; yearBuilt: unknown; stories: unknown };

// The county record's facts for a verified owner; everyone else sees the Home's own. A county record's year and
// lot stay on top whatever the household says (the rows say so beside them); bedrooms, baths and size are the Home's.
function heroFacts(property: AttomProperty | null, home: HomeRecord | null, countyRecord: CountyRecord | null): HeroFacts {
  if (!property) {
    const row = (id: string) => countyRecord?.sections.flatMap((section) => section.rows).find((candidate) => candidate.id === id)?.value;
    const lot = row('lot_sqft');
    return { beds: home?.bedrooms, baths: home?.bathrooms, living: home?.sq_ft, lot: lot ? lot.replace(/[^\d.]/g, '') : home?.lot_sq_ft,
      yearBuilt: row('year_built') ?? home?.year_built, stories: null };
  }
  const rooms = property.building?.rooms || {};
  const size = property.building?.size || {};
  return { beds: rooms.beds, baths: rooms.bathstotal, living: size.livingsize ?? size.bldgsize,
    lot: property.lot?.lotsize2, yearBuilt: property.summary?.yearbuilt, stories: property.building?.summary?.levels };
}

function buildHeroStats(facts: HeroFacts): StatCard[] {
  const stats: StatCard[] = [];

  if (facts.beds != null) {
    stats.push({ label: 'Beds', value: formatValue(facts.beds), icon: BedDouble, tint: 'bg-indigo-50 text-indigo-600' });
  }
  if (facts.baths != null) {
    stats.push({ label: 'Baths', value: formatValue(facts.baths), icon: Bath, tint: 'bg-sky-50 text-sky-600' });
  }
  if (facts.living != null) {
    stats.push({
      label: 'Living Sqft',
      value: formatNumber(facts.living),
      icon: Ruler,
      tint: 'bg-emerald-50 text-emerald-600',
    });
  }
  if (facts.lot != null) {
    stats.push({
      label: 'Lot Sqft',
      value: formatNumber(facts.lot),
      icon: MapPinned,
      tint: 'bg-amber-50 text-amber-600',
    });
  }
  if (facts.yearBuilt != null) {
    stats.push({
      label: 'Year Built',
      value: formatValue(facts.yearBuilt),
      icon: CalendarDays,
      tint: 'bg-rose-50 text-rose-600',
    });
  }
  if (facts.stories != null) {
    stats.push({
      label: 'Stories',
      value: formatValue(facts.stories),
      icon: Layers3,
      tint: 'bg-violet-50 text-violet-600',
    });
  }

  return stats;
}

function joinText(parts: unknown[], separator: string): string {
  return parts
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(separator);
}

const PROPERTY_DETAILS_FRESH_MS = 10 * 60 * 1000;

export default function HomePropertyDetailsPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const homeId = params.id;
  // Opened from Place's Your home (`?return=place`): back goes there.
  const fromPlace = useSearchParams()?.get('return') === 'place';
  const backHref = fromPlace ? `/app/place/your-home${placeHomeQuery(homeId)}` : `/app/homes/${homeId}/dashboard`;

  // The home's property facts (contract §4, Place: a home's facts, fresh 10 minutes, as iOS), kept in the
  // session's cache so coming back shows them at once. A 403/404 drops them (lib/query-provider) and
  // shows the server's answer; signing out or switching accounts replaces the whole cache.
  // Decision 3: only an owner's or household member's home (no end date) on your kept homes list shows
  // the copy first; a guest's, service provider's or ending access asks again on every visit and
  // shows only that answer.
  const queryClient = useQueryClient();
  const [household] = useState(() => showsHouseholdHomeCopy(queryClient, homeId));
  const detailQuery = useQuery({
    queryKey: queryKeys.homePropertyDetails(homeId),
    queryFn: async () => {
      if (!api.getAuthToken()) throw new Error('Sign in to view this Home.');
      const res = await api.homes.getHomePropertyDetail(homeId);
      // A record that names its source may answer in words this build doesn't know yet.
      if (!res || res.home?.id !== homeId || !(res.provenance || ['home', 'cache', 'attom', 'unavailable'].includes(res.source))
        || !(res.attom_property_detail === null || (typeof res.attom_property_detail === 'object'
          && !Array.isArray(res.attom_property_detail)))
        || (res.source === 'unavailable' && res.attom_property_detail !== null)
        || !(res.county_record == null || Array.isArray(res.county_record.sections))) {
        throw new Error('Property details could not be verified. Please retry.');
      }
      return res;
    },
    enabled: !!homeId,
    staleTime: household ? PROPERTY_DETAILS_FRESH_MS : 0,
  });
  const { data: details } = useAfterRecheck(detailQuery, () => household);
  const home: HomeRecord | null = details?.home ?? null;
  const attomPayload: AttomPropertyDetailPayload | null = details?.attom_property_detail ?? null;
  const countyRecord: CountyRecord | null = details?.county_record ?? null;
  const unavailableReason: string | null = details?.unavailable_reason ?? null;
  // The county record is the verified owner's; everyone else sees the Home's own facts.
  const ownerOnly = unavailableReason === 'OWNER_ONLY';
  const error = !details && detailQuery.isError
    ? (detailQuery.error instanceof Error ? detailQuery.error.message : 'Failed to load property details. Please retry.')
    : '';
  const loading = !details && (!error || detailQuery.isFetching);
  const load = () => detailQuery.refetch();
  const householdPart = details?.household ?? null;
  const facts = useHouseholdFacts({ homeId, household: householdPart, sections: countyRecord?.sections, onChanged: load });

  const property = getAttomPropertyFromPayload(attomPayload);
  const stats = buildHeroStats(heroFacts(property, home, countyRecord));
  const hasRecord = !!property || !!countyRecord?.sections.length;
  const addressLine =
    property?.address?.oneLine ||
    joinText([home?.address, home?.address2], ' ') ||
    'Property details';
  const cityLine =
    property?.address?.line2 ||
    joinText([home?.city, home?.state, home?.zipcode], ', ');
  const propertyType =
    property?.summary?.propertyType ||
    property?.summary?.propclass ||
    home?.home_type ||
    null;
  const yearBuilt = property?.summary?.yearbuilt ?? stats.find((stat) => stat.label === 'Year Built')?.value ?? null;
  const subdivision = property?.area?.subdname ?? null;

  // A first lookup runs on the server meanwhile; the record's arrival re-reads this page (sync signal).
  const lookingUp = unavailableReason === 'LOOKUP_PENDING';
  // No source of county records yet: trying again wouldn't change the answer.
  const noRecordsYet = unavailableReason === 'ATTOM_NOT_CONFIGURED';
  // The county stopped publishing its file, so what it had isn't shown any more.
  const sourceWithdrawn = unavailableReason === 'SOURCE_WITHDRAWN';
  // With no record to wait for, an owner's page shows what the household entered, as everyone else's does.
  const ownFactsOnly = !hasRecord && (noRecordsYet || sourceWithdrawn || unavailableReason === 'NO_PROPERTY_FOUND') && stats.length > 0;
  const emptyDescription =
    lookingUp
      ? "Pantopus is reading this home's county record. It shows here by itself, usually within a few seconds."
      : sourceWithdrawn
      ? 'The county no longer publishes these records. What your household entered stays, and you can change it anytime.'
      : unavailableReason === 'ATTOM_UNAVAILABLE'
      ? 'Public records could not be loaded right now. Try again in a moment.'
      : noRecordsYet
        ? "We can't read county property records yet, so exact details and value aren't shown here."
        : 'Property details from public records will appear here once available for this address.';

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-10">
        <div className="flex items-center justify-center py-24">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-8">
        <button
          type="button"
          onClick={() => router.push(backHref)}
          className="mb-4 inline-flex items-center gap-2 text-sm text-app-text-secondary hover:text-app-text-strong"
        >
          <ArrowLeft className="h-4 w-4" />
          {fromPlace ? 'Back to Your home' : 'Back to Home'}
        </button>
        <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700">
          <p>{error}</p>
          <button type="button" onClick={() => void load()} className="mt-3 rounded-lg border border-red-200 px-3 py-2 font-semibold">Retry</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top,rgba(99,102,241,0.08),transparent_38%),linear-gradient(to_bottom,#f8fafc,#ffffff)] dark:bg-app-bg dark:bg-[radial-gradient(circle_at_top,rgba(99,102,241,0.08),transparent_38%)]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
        <div className="mb-6 flex items-center gap-3">
          <button
            type="button"
            onClick={() => router.push(backHref)}
            className="inline-flex items-center gap-2 rounded-full border border-app-border bg-app-surface px-3 py-2 text-sm font-medium text-app-text-secondary transition hover:text-app-text-strong hover:shadow-sm"
          >
            <ArrowLeft className="h-4 w-4" />
            {fromPlace ? 'Your home' : 'Home'}
          </button>
          <div>
            <p className="text-sm text-app-text-secondary">Home pillar</p>
            <h1 className="text-2xl font-bold text-app-text">Property Details</h1>
          </div>
        </div>

        {!hasRecord && !ownerOnly && !ownFactsOnly ? (
          <div className="rounded-[28px] border border-app-border bg-app-surface px-8 py-16 text-center shadow-sm">
            <div className="mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-full bg-indigo-100 text-indigo-600">
              <Home className="h-10 w-10" />
            </div>
            <h2 className="text-2xl font-bold text-app-text">{lookingUp ? 'Looking up county records' : 'No Property Data Available'}</h2>
            <p className="mx-auto mt-3 max-w-lg text-sm leading-6 text-app-text-secondary">
              {emptyDescription}
            </p>
            {lookingUp || noRecordsYet || sourceWithdrawn ? null : (
              <button type="button" onClick={() => void load()} className="mt-5 rounded-lg border border-app-border px-4 py-2 text-sm font-semibold">Retry property records</button>
            )}
            {householdPart ? <div className="mt-8 space-y-4 text-left">{facts.lead}{facts.after}</div> : null}
          </div>
        ) : (
          <div className="space-y-6">
            <section className="overflow-hidden rounded-[28px] border border-indigo-200/70 bg-white/90 dark:bg-app-surface shadow-[0_18px_60px_-36px_rgba(79,70,229,0.45)] backdrop-blur">
              <div className="px-6 py-8 sm:px-8">
                <div className="flex flex-col items-center text-center">
                  <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-500/25">
                    <Home className="h-7 w-7" />
                  </div>
                  <h2 className="max-w-3xl text-2xl font-bold tracking-tight text-slate-900 dark:text-app-text sm:text-4xl">
                    {addressLine}
                  </h2>
                  {cityLine ? (
                    <p className="mt-2 text-sm font-medium uppercase tracking-[0.18em] text-slate-500 dark:text-app-text-secondary">
                      {cityLine}
                    </p>
                  ) : null}

                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                    {propertyType ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700">
                        <Sparkles className="h-3.5 w-3.5" />
                        {String(propertyType).toUpperCase()}
                      </span>
                    ) : null}
                    {yearBuilt ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">
                        <Building2 className="h-3.5 w-3.5" />
                        Built {yearBuilt}
                      </span>
                    ) : null}
                    {subdivision ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700">
                        <MapPinned className="h-3.5 w-3.5" />
                        {subdivision}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            </section>

            {stats.length > 0 ? (
              <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                {stats.map((stat) => {
                  const Icon = stat.icon;
                  return (
                    <div
                      key={stat.label}
                      className="rounded-3xl border border-app-border bg-app-surface px-4 py-5 text-center shadow-sm"
                    >
                      <div className={`mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full ${stat.tint}`}>
                        <Icon className="h-5 w-5" />
                      </div>
                      <div className="text-2xl font-bold tracking-tight text-app-text">{stat.value}</div>
                      <div className="mt-1 text-xs font-medium text-app-text-secondary">{stat.label}</div>
                    </div>
                  );
                })}
              </section>
            ) : null}

            {ownFactsOnly ? (
              <p className="mx-auto max-w-lg text-center text-sm leading-6 text-app-text-secondary">
                Details your household entered. {emptyDescription}
              </p>
            ) : null}

            {facts.lead}

            {householdPart?.sections.length ? (
              <section className="rounded-[28px] border border-app-border bg-app-surface px-4 py-4 shadow-sm sm:px-6 sm:py-6">
                <AttomStructuredFields sections={householdPart.sections} />
              </section>
            ) : null}

            {hasRecord ? (
              <>
                <div className="flex items-start justify-center gap-2 pl-4 pr-20 text-center text-sm font-semibold text-violet-600 sm:px-0">
                  {countyRecord?.estimate ? null : <ShieldCheck className="h-4 w-4 shrink-0" />}
                  <span>
                    {countyRecord?.footer || details?.provenance?.label || 'Data from public records'}
                    {countyRecord || details?.provenance ? (
                      <>
                        {' · '}
                        <Link href="/about/data-sources" className="underline underline-offset-2">Data sources</Link>
                      </>
                    ) : null}
                  </span>
                </div>

                <section className="rounded-[28px] border border-app-border bg-app-surface px-4 py-4 shadow-sm sm:px-6 sm:py-6">
                  <AttomStructuredFields attomPropertyDetail={attomPayload} sections={countyRecord?.sections} sectionFooter={facts.sectionFooter} />
                </section>
              </>
            ) : null}

            {facts.after}
          </div>
        )}
        {facts.dialogs}
      </div>
    </div>
  );
}
