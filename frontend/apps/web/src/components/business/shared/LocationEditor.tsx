'use client';

import { useId, useState } from 'react';
import * as api from '@pantopus/api';
import type { BusinessLocation } from '@pantopus/api';
import type { LocationIntent } from '@pantopus/types';
import BottomSheet from '@/components/ui/BottomSheet';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import AddressField from './AddressField';
import Field from './Field';
import { INTENT_OPTIONS } from './locationIntents';

/** The location as the business's own read answers it, with the fields the public type leaves out. */
export type OwnLocation = BusinessLocation & {
  location_type?: string | null;
  show_exact_location?: boolean | null;
  service_area?: { radius_miles?: number; center_lat?: number; center_lng?: number } | null;
};

const TYPE_INTENT: Record<string, LocationIntent> = {
  storefront: 'CUSTOMER_FACING', office: 'OFFICE_NOT_PUBLIC', warehouse: 'WAREHOUSE',
  home_based_private: 'HOME_BASED_PRIVATE', service_area_only: 'SERVICE_AREA_ONLY', mailing_only: 'MAILING_ONLY',
};
// A mailing address has its own place in the tab.
const OFFERED = INTENT_OPTIONS.filter((option) => option.value !== 'MAILING_ONLY');

/** "I work from home", "Customers visit this location"; null for a place whose use was never said. */
export function locationUse(location: OwnLocation): string | null {
  const intent = TYPE_INTENT[location.location_type || ''];
  return INTENT_OPTIONS.find((option) => option.value === intent)?.label || null;
}

interface Form {
  label: string;
  address: string;
  address2: string;
  city: string;
  state: string;
  zipcode: string;
  country: string;
  phone: string;
  email: string;
  intent: LocationIntent | '';
  exact: boolean;
  miles: string;
  main: boolean;
}

const formOf = (location: OwnLocation | null, first: boolean): Form => ({
  label: location?.label || '',
  address: location?.address || '',
  address2: location?.address2 || '',
  city: location?.city || '',
  state: location?.state || '',
  zipcode: location?.zipcode || '',
  country: location?.country || 'US',
  phone: location?.phone || '',
  email: location?.email || '',
  intent: TYPE_INTENT[location?.location_type || ''] || '',
  exact: location?.show_exact_location === true,
  miles: location?.service_area?.radius_miles ? String(location.service_area.radius_miles) : '',
  main: location ? location.is_primary : first,
});

const ADDRESS = ['address', 'address2', 'city', 'state', 'zipcode', 'country'] as const;

/**
 * Adds a location or changes one. The server checks the address each time it could newly show one, and its sentence is
 * shown as it is. Working from home keeps the street private unless the owner asks twice for it to be shown.
 */
export default function LocationEditor({ businessId, location, first, onClose, onSaved }: {
  businessId: string;
  /** The one to change; null adds one. */
  location: OwnLocation | null;
  /** The business has no location yet: this one is its main one. */
  first: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const id = useId();
  const [saved] = useState(() => formOf(location, first));
  const [form, setForm] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const patch = (change: Partial<Form>) => { setError(''); setForm((now) => ({ ...now, ...change })); };
  const atHome = form.intent === 'HOME_BASED_PRIVATE';
  const travels = form.intent === 'SERVICE_AREA_ONLY';

  const showExact = async (on: boolean) => {
    if (on && !(await confirmStore.open({
      title: 'Show your exact address?',
      description: 'Anyone can see your street and the exact point on the map, signed in or not.',
      confirmLabel: 'Show it', cancelLabel: 'Keep it private', variant: 'destructive',
    }))) return;
    patch({ exact: on });
  };

  const save = async () => {
    const text = Object.fromEntries([...ADDRESS, 'label', 'phone', 'email'].map((key) => [key, String(form[key as keyof Form]).trim()])) as Record<string, string>;
    if (!text.address || !text.city) { setError('Address and city are required.'); return; }
    if (!form.intent && !location) { setError('Choose what this place is.'); return; }
    const miles = form.miles.trim();
    if (travels && miles && !(/^\d+(\.\d+)?$/.test(miles) && Number(miles) >= 1 && Number(miles) <= 500)) { setError('Miles you travel must be a number from 1 to 500.'); return; }
    const area = travels && miles ? { radius_miles: Number(miles) } : null;

    setSaving(true);
    setError('');
    try {
      if (!location) {
        await api.businesses.createLocationWithDecision(businessId, {
          label: text.label || 'Main',
          address: text.address, address2: text.address2 || undefined, city: text.city, state: text.state || undefined,
          zipcode: text.zipcode || undefined, country: text.country || 'US', phone: text.phone || undefined, email: text.email || undefined,
          is_primary: form.main,
          location_intent: form.intent || undefined,
          is_customer_facing: form.intent === 'CUSTOMER_FACING',
          ...(atHome && form.exact ? { show_exact_location: true } : {}),
          ...(area ? { service_area: area } : {}),
        } as Parameters<typeof api.businesses.createLocationWithDecision>[1]);
      } else {
        // Only what changed: an address sent again would be checked again.
        const changes: Record<string, unknown> = {};
        for (const key of [...ADDRESS, 'label', 'phone', 'email'] as const) if (text[key] !== String(saved[key]).trim()) changes[key] = text[key];
        if (changes.label === '') changes.label = 'Main';
        if (changes.country === '') changes.country = 'US';
        if (form.intent && form.intent !== saved.intent) changes.location_intent = form.intent;
        // Sent with the new use as well, so a place is never left showing a point its owner meant to hide.
        const exact = atHome && form.exact;
        if (exact !== saved.exact || (changes.location_intent && atHome)) changes.show_exact_location = exact;
        if (form.main && !saved.main) changes.is_primary = true;
        if (travels && miles !== saved.miles) changes.service_area = area && { ...(changes.address ? {} : location.service_area || {}), ...area };
        if (Object.keys(changes).length === 0) { onClose(); return; }
        await api.businesses.updateLocation(businessId, location.id, changes);
      }
      toast.success(location ? 'Location saved.' : 'Location added.');
      onSaved();
      onClose();
    } catch (e: unknown) {
      setError(e instanceof Error && e.message ? e.message : 'That didn’t go through. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet open onClose={() => { if (!saving) onClose(); }} title={location ? `Edit ${location.label || 'location'}` : 'Add a location'}
      footer={(
        <div className="space-y-2">
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <button type="button" onClick={() => void save()} disabled={saving} data-testid="location-save"
            className="h-11 w-full rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
            {saving ? 'Checking the address…' : location ? 'Save' : 'Add location'}
          </button>
        </div>
      )}>
      <div className="space-y-3" data-testid="location-editor">
        <Field label="Label" value={form.label} onChange={(v) => patch({ label: v })} placeholder="e.g. Downtown, Main Office" maxLength={100} />
        <div>
          <label htmlFor={`${id}-use`} className="block text-sm font-medium text-app-strong mb-1">What is this place? *</label>
          <select id={`${id}-use`} value={form.intent} onChange={(e) => patch({ intent: e.target.value as LocationIntent })}
            className="w-full rounded-lg border border-app-strong bg-surface px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500">
            {!saved.intent && <option value="">Choose one</option>}
            {OFFERED.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            {saved.intent === 'MAILING_ONLY' && <option value="MAILING_ONLY">Mailing address only</option>}
          </select>
          {atHome && !form.exact && <p className="mt-1 text-xs text-app-muted">Customers see your city and a point nearby, never your street.</p>}
          {atHome && (
            <label className="mt-2 flex items-start gap-2 text-sm text-app">
              <input type="checkbox" checked={form.exact} onChange={(e) => void showExact(e.target.checked)} className="mt-0.5 h-4 w-4" />
              Show my exact address to everyone
            </label>
          )}
        </div>
        {travels && <Field label="Miles you travel" value={form.miles} onChange={(v) => patch({ miles: v })} inputMode="decimal" placeholder="15" maxLength={5} />}
        <AddressField label="Address *" quietUntilTyped={Boolean(location)} value={form.address} onChange={(v) => patch({ address: v })}
          onPick={(n) => patch({ city: n.city || form.city, state: n.state || form.state, zipcode: n.zipcode || form.zipcode })} />
        <Field label="Suite or unit" value={form.address2} onChange={(v) => patch({ address2: v })} placeholder="Suite 200" maxLength={255} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="City *" value={form.city} onChange={(v) => patch({ city: v })} maxLength={100} />
          <Field label="State" value={form.state} onChange={(v) => patch({ state: v })} maxLength={50} />
          <Field label="ZIP" value={form.zipcode} onChange={(v) => patch({ zipcode: v })} maxLength={20} />
          <Field label="Country" value={form.country} onChange={(v) => patch({ country: v })} maxLength={50} />
          <Field label="Phone" value={form.phone} onChange={(v) => patch({ phone: v })} type="tel" maxLength={20} />
          <Field label="Email" value={form.email} onChange={(v) => patch({ email: v })} type="email" />
        </div>
        {!first && (saved.main
          ? <p className="text-sm text-app-secondary">This is your main location. To change it, open another one and make it the main one.</p>
          : (
            <label className="flex items-center gap-2 text-sm text-app">
              <input type="checkbox" checked={form.main} onChange={(e) => patch({ main: e.target.checked })} className="h-4 w-4" />
              Make this the main location
            </label>
          ))}
      </div>
    </BottomSheet>
  );
}
