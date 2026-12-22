import type { ReactNode } from 'react';
import { CheckCircle } from 'lucide-react';
import * as api from '@pantopus/api';
import { formatDate } from '@pantopus/ui-utils';

export type Listing = api.admin.AdminListing;
export type Override = api.admin.ListingOverride;

export const buttonClass = {
  primary: 'px-3 py-1.5 rounded-lg text-sm font-semibold bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50 transition',
  danger: 'px-3 py-1.5 rounded-lg text-sm font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition',
  plain: 'px-3 py-1.5 rounded-lg text-sm font-medium border border-app-border text-app-text hover:bg-app-hover disabled:opacity-50 transition',
  quiet: 'px-3 py-1.5 rounded-lg text-sm font-medium text-app-text-secondary hover:bg-app-hover disabled:opacity-50 transition',
};

export const inputClass = 'rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm text-app-text focus:outline-none focus:ring-2 focus:ring-violet-500';

export function errorOf(err: unknown, fallback: string): { message: string; code: string | null; status: number | null } {
  const e = err as { message?: string; code?: string; statusCode?: number; status?: number; data?: { error?: string; code?: string } } | null;
  return {
    message: e?.data?.error || e?.message || fallback,
    code: e?.data?.code || e?.code || null,
    status: e?.statusCode ?? e?.status ?? null,
  };
}

type Place = Pick<Listing, 'street' | 'city' | 'state' | 'zipcode'>;

/** "4011 W 4th St, Washougal, WA 98671" */
export function addressLine(place: Place): string {
  const region = [place.state, place.zipcode].filter(Boolean).join(' ');
  return [place.street, place.city, region].filter(Boolean).join(', ');
}

/** "(360) 555-0100" */
export function phoneLine(phone: string | null | undefined): string | null {
  const m = String(phone || '').match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : phone || null;
}

export function mapHref(lat: number, lng: number): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=19/${lat}/${lng}`;
}

export function Badge({ tone = 'slate', children }: { tone?: 'slate' | 'red' | 'amber' | 'violet'; children: ReactNode }) {
  const tones = {
    slate: 'bg-slate-100 text-slate-700',
    red: 'bg-red-50 text-red-700',
    amber: 'bg-amber-50 text-amber-800',
    violet: 'bg-violet-50 text-violet-700',
  };
  return <span className={`text-[10px] font-semibold uppercase px-2 py-1 rounded ${tones[tone]}`}>{children}</span>;
}

/** What the listing says today, before any correction of ours. */
export function ListingSummary({ listing, id }: { listing: Listing | null; id: string }) {
  if (!listing) {
    return (
      <p className="text-sm text-app-text-secondary">
        This listing is no longer in the catalog. <span className="font-mono text-xs text-app-text-muted">{id}</span>
      </p>
    );
  }
  const where = listing.serves_area
    ? `Serves an area${listing.city ? ` around ${[listing.city, listing.state].filter(Boolean).join(', ')}` : ''}`
    : addressLine(listing);
  const source = [listing.source_label, listing.source_date ? `checked ${formatDate(listing.source_date)}` : null].filter(Boolean).join(' · ');
  return (
    <div className="space-y-0.5">
      <p className="text-sm font-semibold text-app-text">
        {listing.name}
        {listing.open_status === 'closed' ? <span className="font-normal text-app-text-muted"> · closed</span> : null}
      </p>
      <p className="text-sm text-app-text-secondary">{[listing.category, where].filter(Boolean).join(' · ')}</p>
      <p className="text-xs text-app-text-muted break-words">
        {[phoneLine(listing.phone_e164), source].filter(Boolean).join(' · ')}
        {listing.website ? (
          <>
            {phoneLine(listing.phone_e164) || source ? ' · ' : ''}
            <a href={listing.website} target="_blank" rel="noopener noreferrer" className="underline hover:text-app-text">Website</a>
          </>
        ) : null}
        {listing.lat !== null && listing.lng !== null ? (
          <>
            {' · '}
            <a href={mapHref(listing.lat, listing.lng)} target="_blank" rel="noopener noreferrer" className="underline hover:text-app-text">See its pin</a>
          </>
        ) : null}
      </p>
    </div>
  );
}

/** What a correction changes, one line per part. */
export function CorrectionSummary({ override, label }: { override: Override; label: string }) {
  const address = override.serves_area === true ? 'Serves an area, with no address shown' : addressLine(override);
  const rows = [override.name, address, phoneLine(override.phone_e164), override.website].filter(Boolean);
  return (
    <div className="mt-2 rounded-lg bg-app-surface-sunken px-3 py-2">
      <p className="text-xs font-semibold text-app-text-secondary">{label}</p>
      {rows.map((row) => <p key={row} className="text-sm text-app-text break-words">{row}</p>)}
      {override.lat !== null && override.lng !== null && override.serves_area !== true ? (
        <a href={mapHref(override.lat, override.lng)} target="_blank" rel="noopener noreferrer" className="text-xs text-app-text-muted underline hover:text-app-text">
          See the new pin
        </a>
      ) : null}
    </div>
  );
}

export function StatusChips<T extends string>({ value, options, onChange }: {
  value: T;
  options: { key: T; label: string }[];
  onChange: (next: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2 mb-4">
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          aria-pressed={value === option.key}
          onClick={() => onChange(option.key)}
          className={`px-3 py-1 rounded-full text-xs font-medium border transition ${value === option.key ? 'border-violet-600 text-violet-700 bg-violet-50' : 'border-app-border text-app-text-secondary hover:bg-app-hover'}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Loading() {
  return <div className="flex items-center justify-center py-24"><div className="animate-spin h-8 w-8 border-2 border-violet-600 border-t-transparent rounded-full" /></div>;
}

export function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-24 text-center">
      <CheckCircle className="w-14 h-14 text-emerald-500 mb-4" />
      <p className="text-lg font-semibold text-app-text">{title}</p>
      <p className="text-sm text-app-text-secondary mt-1">{body}</p>
    </div>
  );
}
