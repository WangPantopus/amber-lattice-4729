'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import * as api from '@pantopus/api';
import type { EntityType } from '@pantopus/types';
import BusinessAddressFlow from '@/components/business/BusinessAddressFlow';
import PriceField from '@/components/business/shared/PriceField';
import { centsFromPriceInput, priceInputFromCents, PRICE_INPUT_ERROR } from '@/components/business/shared/catalogPrice';
import { BUSINESS_TYPE_CHOICES } from '@/components/business/businessCategories';
import {
  refusalOf,
  type ClaimResult, type EnrichPreview, type FindResult, type PrefillField, type ProofKind,
} from './claimApi';
import { Notice, PrimaryButton, SecondaryButton, SourceBadge, TextButton, websiteUrl } from './parts';
import { StepHeading } from './ProveStep';
import { placeLine } from './FindStep';
import TrustLinesList from './TrustLines';

// K4 · Proved, then Confirm or fix: every prefilled field with its source and date, the weekly hours, category
// chips, where the business is (a home's street is never shown), optional starter services, and Publish.

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const CATALOG_KINDS = ['service', 'product', 'menu_item', 'class', 'rental', 'membership', 'other'];

type Hour = { day_of_week: number; open_time: string; close_time: string; is_closed: boolean };
type TextKey = 'name' | 'description' | 'public_phone' | 'public_email' | 'website';

interface FieldState {
  value: string;
  /** The owner hid this line in their business file: it stays off the page unless they fill it here. */
  hidden?: boolean;
  /** The suggestion the value came from; null once the owner typed their own. */
  from: PrefillField | null;
  options: PrefillField[];
}

function asText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return '';
}

function fieldsFor(enrich: EnrichPreview | null, key: string): PrefillField[] {
  return (enrich?.fields || []).filter((f) => f.key === key && asText(f.value).trim() !== '');
}

function initialField(enrich: EnrichPreview | null, key: TextKey, fallback: string, own?: string | null, hidden = false): FieldState {
  const options = fieldsFor(enrich, key);
  // Several sources can carry one key; the server orders them (official record, newest listing, website, AI draft).
  const seen = new Set<string>();
  const distinct = options.filter((o) => {
    const v = asText(o.value).trim();
    if (seen.has(v)) return false;
    seen.add(v);
    return true;
  });
  // An existing business's own words stay, and so does a line its owner hid; what the records say is offered beside them.
  if (hidden) return { value: '', from: null, options: distinct, hidden: true };
  if (own && own.trim()) return { value: own, from: null, options: distinct };
  return distinct[0] ? { value: asText(distinct[0].value), from: distinct[0], options: distinct } : { value: fallback, from: null, options: [] };
}

interface OwnValues {
  loaded: boolean;
  name?: string;
  description?: string;
  public_phone?: string;
  public_email?: string;
  website?: string;
  categories?: string[];
  business_type?: string;
  is_published?: boolean;
  hidden?: string[];
}

export default function ConfirmStep({ mode, businessId, candidate, enrich, enrichFailed, proof, documentSent, onDone }: {
  mode: 'create' | 'claim';
  businessId: string;
  candidate: FindResult;
  enrich: EnrichPreview | null;
  enrichFailed: boolean;
  proof: { result: ClaimResult; method: ProofKind } | null;
  documentSent: boolean;
  onDone: (published: boolean) => void;
}) {
  const [fields, setFields] = useState<Record<TextKey, FieldState> | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [categoryChoices, setCategoryChoices] = useState<string[]>([]);
  const [newCategory, setNewCategory] = useState('');
  const [entityType, setEntityType] = useState<EntityType>('for_profit');
  const [hours, setHours] = useState<Hour[]>([]);
  const [hoursSource, setHoursSource] = useState<{ source: string; label: string } | null>(null);
  const [where, setWhere] = useState<'visit' | 'go'>('visit');
  const [items, setItems] = useState<{ on: boolean; name: string; kind: string; price: string; description: string; source_label: string }[]>([]);
  const [existingLocationId, setExistingLocationId] = useState<string | null>(null);
  const [addingAddress, setAddingAddress] = useState(false);
  const [saving, setSaving] = useState<null | 'draft' | 'publish'>(null);
  const [error, setError] = useState('');
  const createdLocation = useRef<string | null>(null);
  const createdItems = useRef<Record<number, string>>({});
  const itemRequestIds = useRef<Record<number, string>>({});
  const [own, setOwn] = useState<OwnValues>({ loaded: false });

  // In claim mode the business already has a page: its owner's values stay unless they pick the record's.
  useEffect(() => {
    let live = true;
    api.businesses.getBusiness(businessId)
      .then((res) => {
        if (!live) return;
        const p = (res.profile || {}) as Record<string, unknown>;
        setOwn({
          loaded: true,
          name: res.business?.name,
          description: asText(p.description),
          public_phone: asText(p.public_phone),
          public_email: asText(p.public_email),
          website: asText(p.website),
          categories: Array.isArray(p.categories) ? (p.categories as unknown[]).map(asText).filter(Boolean) : [],
          business_type: asText(p.business_type),
          is_published: p.is_published === true,
          hidden: Object.entries(((p.attributes as Record<string, unknown> | undefined)?.file_overrides || {}) as Record<string, { state?: string }>)
            .filter(([, o]) => o?.state === 'hidden').map(([key]) => key),
        });
      })
      .catch(() => { if (live) setOwn({ loaded: true }); });
    return () => { live = false; };
  }, [businessId]);

  // Wait for the prefill (it was asked for on "This is my business"); without it the step still works.
  const ready = (!!enrich || enrichFailed) && own.loaded;
  useEffect(() => {
    if (!ready || fields) return;
    const website = candidate.website_domain ? `https://${candidate.website_domain}` : '';
    const mine = mode === 'claim' ? own : {} as OwnValues;
    const hid = (key: TextKey) => (mine.hidden || []).includes(key);
    setFields({
      name: initialField(enrich, 'name', candidate.name, mine.name),
      description: initialField(enrich, 'description', '', mine.description),
      public_phone: initialField(enrich, 'public_phone', candidate.phone_masked ? '' : candidate.phone_display || '', mine.public_phone, hid('public_phone')),
      public_email: initialField(enrich, 'public_email', '', mine.public_email, hid('public_email')),
      website: initialField(enrich, 'website', website, mine.website, hid('website')),
    });
    const fromFields = fieldsFor(enrich, 'categories').flatMap((f) => (Array.isArray(f.value) ? f.value.map(asText) : [asText(f.value)]));
    const cuisine = fieldsFor(enrich, 'cuisine').flatMap((f) => (Array.isArray(f.value) ? f.value.map(asText) : asText(f.value).split(',')));
    const choices = Array.from(new Set([...fromFields, ...(enrich?.suggested_categories || []), candidate.category || '', ...cuisine]
      .map((c) => c.trim()).filter((c) => c && c.length <= 50)));
    const ownCategories = mine.categories || [];
    setCategoryChoices(Array.from(new Set([...ownCategories, ...choices])));
    setCategories(ownCategories.length ? ownCategories : choices.slice(0, Math.max(1, Math.min(3, fromFields.length || 1))));
    const suggestedType = mine.business_type || asText(fieldsFor(enrich, 'entity_type')[0]?.value) || enrich?.suggested_entity_type || '';
    if (BUSINESS_TYPE_CHOICES.some((c) => c.value === suggestedType)) setEntityType(suggestedType as EntityType);
    else if (candidate.kind === 'nonprofit') setEntityType('nonprofit_501c3');
    else if (candidate.kind === 'contractor_licence') setEntityType('home_service');
    const suggested = enrich?.suggested_hours || [];
    if (suggested.length) {
      setHours(DAY_NAMES.map((_, day) => {
        const h = suggested.find((s) => s.day_of_week === day);
        return h && !h.is_closed && h.open_time && h.close_time
          ? { day_of_week: day, open_time: h.open_time.slice(0, 5), close_time: h.close_time.slice(0, 5), is_closed: false }
          : { day_of_week: day, open_time: '', close_time: '', is_closed: true };
      }));
      setHoursSource({ source: suggested[0].source, label: suggested[0].source_label });
    }
    const loc = enrich?.location;
    setWhere(loc?.home_like || loc?.service_area_suggested || !(loc?.street || candidate.street) ? 'go' : 'visit');
    setItems((enrich?.suggested_catalog_items || []).slice(0, 6).map((it) => ({
      on: false,
      name: it.name,
      kind: CATALOG_KINDS.includes(it.kind) ? it.kind : 'service',
      price: priceInputFromCents(it.price_cents),
      description: it.description || '',
      source_label: it.source_label,
    })));
  }, [ready, enrich, candidate, fields, mode, own]);

  // A location the business already has (made earlier, or with "Add an address" below).
  useEffect(() => {
    let live = true;
    api.businesses.getLocations(businessId)
      .then((res) => { if (live) setExistingLocationId((res.locations || []).find((l) => l.is_primary)?.id || res.locations?.[0]?.id || null); })
      .catch(() => {});
    return () => { live = false; };
  }, [businessId, addingAddress]);

  const location = enrich?.location || null;
  const street = location?.home_like ? null : (location?.street || candidate.street);
  const city = location?.city || candidate.city;
  const state = location?.state || candidate.state;
  const zipcode = location?.zipcode || candidate.zipcode;
  const homeLike = !!location?.home_like;

  const sourceSummary = useMemo(() => {
    const labels = Array.from(new Set((enrich?.fields || []).map((f) => f.source_label)));
    return labels.length ? labels.join(', ') : candidate.source === 'map_place' ? 'the map' : candidate.source_label;
  }, [enrich, candidate]);

  if (!fields) {
    return (
      <div>
        <ProofBanner candidate={candidate} proof={proof} documentSent={documentSent} />
        <p className="mt-4 text-sm text-app-text-secondary" data-testid="claim-prefill-loading">Filling in your page…</p>
      </div>
    );
  }

  const setText = (key: TextKey, value: string) => setFields((f) => f && ({ ...f, [key]: { ...f[key], value, from: null } }));
  const pickOption = (key: TextKey, option: PrefillField) => setFields((f) => f && ({ ...f, [key]: { ...f[key], value: asText(option.value), from: option } }));

  const save = async (publish: boolean) => {
    setError('');
    const priced = items.map((it) => (it.on ? centsFromPriceInput(it.price) : null));
    if (priced.some((p) => p === 'invalid')) {
      setError(PRICE_INPUT_ERROR);
      return;
    }
    if (!fields.name.value.trim()) {
      setError('Your business needs a name.');
      return;
    }
    setSaving(publish ? 'publish' : 'draft');
    try {
      const goesToCustomers = where === 'go' && !existingLocationId && !createdLocation.current;
      await api.businesses.updateBusiness(businessId, {
        name: fields.name.value.trim(),
        description: fields.description.value.trim(),
        categories,
        business_type: entityType,
        public_phone: fields.public_phone.value.trim(),
        public_email: fields.public_email.value.trim(),
        website: websiteUrl(fields.website.value),
        ...(goesToCustomers && city && location?.lat != null && location?.lng != null
          ? { service_area: { radius_miles: 15, center_lat: location.lat, center_lng: location.lng, city, state: state || null } }
          : {}),
      });

      // Only what this screen showed is saved: nothing the owner didn't see reaches the page (plan rule 4).
      // Where customers find it: a street the owner keeps public goes through the address checks of the location route.
      let locationId = existingLocationId || createdLocation.current;
      if (!locationId && where === 'visit' && street && city) {
        const created = await api.businesses.createLocationWithDecision(businessId, {
          address: street,
          city,
          state: state || undefined,
          zipcode: zipcode || undefined,
          is_primary: true,
          location_intent: 'CUSTOMER_FACING',
        });
        locationId = created.location?.id || null;
        createdLocation.current = locationId;
      }

      if (locationId && hours.length) {
        await api.businesses.setLocationHours(businessId, locationId, {
          hours: hours.map((h) => ({
            day_of_week: h.day_of_week,
            open_time: h.is_closed ? undefined : h.open_time || undefined,
            close_time: h.is_closed ? undefined : h.close_time || undefined,
            is_closed: h.is_closed || !h.open_time || !h.close_time,
          })),
        });
      }

      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        if (!it.on || createdItems.current[i] || !it.name.trim()) continue;
        itemRequestIds.current[i] ||= crypto.randomUUID();
        const cents = priced[i];
        const made = await api.businesses.createCatalogItem(businessId, {
          name: it.name.trim(),
          kind: it.kind as 'service',
          ...(typeof cents === 'number' ? { price_cents: cents } : {}),
          ...(it.description.trim() ? { description: it.description.trim() } : {}),
          client_request_id: itemRequestIds.current[i],
        });
        createdItems.current[i] = (made as { item?: { id?: string } })?.item?.id || 'done';
      }

      if (publish) await api.businesses.publishBusiness(businessId);
      onDone(publish);
    } catch (e) {
      setError(refusalOf(e).message);
    } finally {
      setSaving(null);
    }
  };

  const fieldsBySource = (enrich?.fields || []).length > 0;

  return (
    <div data-testid="claim-confirm">
      <ProofBanner candidate={candidate} proof={proof} documentSent={documentSent} />

      <div className="mt-5">
        <StepHeading title={fieldsBySource ? 'We filled in your page' : 'Your page'}>
          {fieldsBySource ? `From ${sourceSummary}. Change anything before you publish.` : 'Check what your page says before you publish.'}
        </StepHeading>
      </div>

      {enrich?.website && !enrich.website.fetched && enrich.website.url && (
        <div className="mb-4"><Notice tone="info">We couldn&apos;t read {enrich.website.url} just now, so nothing came from your website.</Notice></div>
      )}

      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Details</h2>
      <div className="space-y-4 rounded-xl border border-app-border bg-app-surface p-4">
        <TextField label="Business name" state={fields.name} onChange={(v) => setText('name', v)} onUse={(o) => pickOption('name', o)} testId="claim-field-name" />

        <div>
          <span className="block text-sm font-medium text-app-text-strong mb-1">What you do</span>
          <div className="flex flex-wrap gap-2" data-testid="claim-categories">
            {Array.from(new Set([...categoryChoices, ...categories])).map((c) => {
              const on = categories.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setCategories((cur) => (on ? cur.filter((x) => x !== c) : [...cur, c].slice(0, 10)))}
                  className={`px-3 py-1.5 rounded-full text-sm border transition ${on ? 'bg-violet-600 text-white border-violet-600' : 'bg-app-surface text-app-text-strong border-app-border hover:border-gray-400'}`}
                >
                  {c}
                </button>
              );
            })}
            <span className="inline-flex items-center gap-1">
              <input
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newCategory.trim()) {
                    e.preventDefault();
                    const c = newCategory.trim().slice(0, 50);
                    setCategoryChoices((cur) => (cur.includes(c) ? cur : [...cur, c]));
                    setCategories((cur) => (cur.includes(c) ? cur : [...cur, c].slice(0, 10)));
                    setNewCategory('');
                  }
                }}
                placeholder="Add your own"
                aria-label="Add a category"
                className="w-36 rounded-full border border-dashed border-app-border bg-transparent px-3 py-1.5 text-sm"
              />
            </span>
          </div>
        </div>

        <label className="block">
          <span className="block text-sm font-medium text-app-text-strong mb-1">Business type</span>
          <select
            value={entityType}
            onChange={(e) => setEntityType(e.target.value as EntityType)}
            data-testid="claim-entity-type"
            className="w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm"
          >
            {BUSINESS_TYPE_CHOICES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          <span className="mt-1 block text-xs text-app-text-secondary">{BUSINESS_TYPE_CHOICES.find((t) => t.value === entityType)?.description}</span>
        </label>

        <TextField label="About" state={fields.description} onChange={(v) => setText('description', v)} onUse={(o) => pickOption('description', o)} multiline testId="claim-field-description" placeholder="What you do, for whom, where" />
        <TextField label="Phone" state={fields.public_phone} onChange={(v) => setText('public_phone', v)} onUse={(o) => pickOption('public_phone', o)} testId="claim-field-phone" />
        <TextField label="Email on your page" state={fields.public_email} onChange={(v) => setText('public_email', v)} onUse={(o) => pickOption('public_email', o)} testId="claim-field-email" placeholder="Optional" />
        <TextField label="Website" state={fields.website} onChange={(v) => setText('website', v)} onUse={(o) => pickOption('website', o)} testId="claim-field-website" />

        <div data-testid="claim-where">
          <span className="block text-sm font-medium text-app-text-strong mb-1">Where</span>
          {existingLocationId ? (
            <p className="text-sm text-app-text">Your address is saved. You can change it in Locations &amp; Hours.</p>
          ) : addingAddress ? (
            <BusinessAddressFlow businessId={businessId} onComplete={() => setAddingAddress(false)} onSkip={() => setAddingAddress(false)} />
          ) : (
            <>
              <p className="text-base font-medium text-app-text">{street && where === 'visit' ? `${street}, ` : ''}{placeLine({ city, state }) || 'Not found'}</p>
              {homeLike ? (
                <p className="mt-1 flex items-center gap-1.5 text-sm text-app-text-secondary"><Lock className="h-3.5 w-3.5" aria-hidden="true" />Home-based. Your street is never shown.</p>
              ) : street ? (
                <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Where customers find you">
                  {([['visit', 'Customers visit us here'], ['go', 'We go to customers']] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={where === value}
                      onClick={() => setWhere(value)}
                      data-testid={`claim-where-${value}`}
                      className={`px-3 py-1.5 rounded-full text-sm border ${where === value ? 'bg-violet-600 text-white border-violet-600' : 'bg-app-surface text-app-text-strong border-app-border'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : null}
              {where === 'go' && !homeLike && <p className="mt-1 text-xs text-app-text-secondary">Your page shows the area you serve, not a street.</p>}
              <div className="mt-2"><TextButton onClick={() => setAddingAddress(true)} testId="claim-add-address">{street ? 'Use another address' : 'Add an address'}</TextButton></div>
            </>
          )}
          {location && <div className="mt-2"><SourceBadge source={candidate.source} label={candidate.source === 'map_place' ? 'On the map' : candidate.source_label} date={candidate.checked_on} /></div>}
        </div>
      </div>

      {enrich?.official && enrich.official.length > 0 && (
        <>
          <h2 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Shown on your page</h2>
          <TrustLinesList lines={enrich.official} />
        </>
      )}

      <h2 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Hours</h2>
      <div className="rounded-xl border border-app-border bg-app-surface p-4" data-testid="claim-hours">
        {hours.length === 0 ? (
          <div>
            <p className="text-sm text-app-text">No public record has your hours.</p>
            <TextButton onClick={() => setHours(DAY_NAMES.map((_, i) => ({ day_of_week: i, open_time: i >= 1 && i <= 5 ? '09:00' : '', close_time: i >= 1 && i <= 5 ? '17:00' : '', is_closed: i === 0 || i === 6 })))} testId="claim-add-hours">Add your hours</TextButton>
          </div>
        ) : (
          <div className="space-y-2">
            {hours.map((h, idx) => (
              <div key={h.day_of_week} className="grid grid-cols-12 items-center gap-2">
                <div className="col-span-2 text-sm text-app-text-strong">{DAY_NAMES[h.day_of_week]}</div>
                <label className="col-span-3 inline-flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={h.is_closed} onChange={(e) => setHours((cur) => cur.map((x, i) => (i === idx ? { ...x, is_closed: e.target.checked } : x)))} />
                  Closed
                </label>
                <input type="time" aria-label={`${DAY_NAMES[h.day_of_week]} opening time`} value={h.open_time} disabled={h.is_closed}
                  onChange={(e) => setHours((cur) => cur.map((x, i) => (i === idx ? { ...x, open_time: e.target.value } : x)))}
                  className="col-span-3 rounded border border-app-border px-2 py-1 text-sm" />
                <input type="time" aria-label={`${DAY_NAMES[h.day_of_week]} closing time`} value={h.close_time} disabled={h.is_closed}
                  onChange={(e) => setHours((cur) => cur.map((x, i) => (i === idx ? { ...x, close_time: e.target.value } : x)))}
                  className="col-span-3 rounded border border-app-border px-2 py-1 text-sm" />
              </div>
            ))}
            {hoursSource && <div className="pt-1"><SourceBadge source={hoursSource.source} label={hoursSource.source === 'website_ai_draft' ? 'Suggested from your website — review before saving' : hoursSource.label} /></div>}
            {!existingLocationId && !(where === 'visit' && street) && (
              <p className="text-xs text-app-text-secondary">Hours belong to an address. Add one above, or later in Locations &amp; Hours, and they&apos;ll show.</p>
            )}
          </div>
        )}
      </div>

      {items.length > 0 && (
        <>
          <h2 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-app-text-secondary">Starter services (optional)</h2>
          <div className="space-y-3 rounded-xl border border-app-border bg-app-surface p-4" data-testid="claim-starter-items">
            <p className="text-sm text-app-text-secondary">Tick the ones to add to your catalog. You can change them any time.</p>
            {items.map((it, i) => (
              <div key={i} className="rounded-lg border border-app-border p-3">
                <label className="flex items-center gap-2 text-sm font-medium text-app-text">
                  <input type="checkbox" checked={it.on} onChange={(e) => setItems((cur) => cur.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
                  <input
                    value={it.name}
                    onChange={(e) => setItems((cur) => cur.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    aria-label="Item name"
                    className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 hover:border-app-border focus:border-app-border"
                  />
                </label>
                {it.on && (
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <select value={it.kind} onChange={(e) => setItems((cur) => cur.map((x, j) => (j === i ? { ...x, kind: e.target.value } : x)))} aria-label="Kind" className="rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm">
                      {CATALOG_KINDS.map((k) => <option key={k} value={k}>{k.replace('_', ' ')}</option>)}
                    </select>
                    <PriceField value={it.price} onChange={(v) => setItems((cur) => cur.map((x, j) => (j === i ? { ...x, price: v } : x)))} className="border-app-border" placeholder="Optional" />
                  </div>
                )}
                <div className="mt-2"><SourceBadge source="website_ai_draft" label="Suggested from your website — review before saving" /></div>
              </div>
            ))}
          </div>
        </>
      )}

      {error && <div className="mt-5"><Notice tone="error" testId="claim-save-error">{error}</Notice></div>}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {own.is_published ? (
          <PrimaryButton onClick={() => void save(false)} disabled={!!saving} testId="claim-save">{saving ? 'Saving…' : 'Save'}</PrimaryButton>
        ) : (
          <>
            <PrimaryButton onClick={() => void save(true)} disabled={!!saving} testId="claim-publish">{saving === 'publish' ? 'Publishing…' : 'Publish'}</PrimaryButton>
            <SecondaryButton onClick={() => void save(false)} disabled={!!saving} testId="claim-save-draft">{saving === 'draft' ? 'Saving…' : 'Save draft'}</SecondaryButton>
          </>
        )}
      </div>
    </div>
  );
}

/** A phone as people write it ("+15035550142" → "(503) 555-0142"); anything else as it is. */
function shownValue(value: string): string {
  const m = value.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : value;
}

function TextField({ label, state, onChange, onUse, multiline, testId, placeholder }: {
  label: string;
  state: FieldState;
  onChange: (v: string) => void;
  onUse: (o: PrefillField) => void;
  multiline?: boolean;
  testId?: string;
  placeholder?: string;
}) {
  const others = state.options.filter((o) => asText(o.value) !== state.value);
  const cls = 'w-full rounded-lg border border-app-border px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500';
  return (
    <div>
      <label className="block">
        <span className="block text-sm font-medium text-app-text-strong mb-1">{label}</span>
        {multiline
          ? <textarea value={state.value} onChange={(e) => onChange(e.target.value)} rows={3} placeholder={placeholder} data-testid={testId} className={`${cls} resize-y`} />
          : <input value={state.value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} data-testid={testId} className={cls} />}
      </label>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        {state.hidden && !state.value ? (
          <span className="text-xs text-app-text-secondary">You hid this in your business file</span>
        ) : state.from ? (
          <SourceBadge
            source={state.from.source}
            label={state.from.source === 'website_ai_draft' ? 'Suggested from your website — review before saving' : state.from.source_label}
            date={state.from.checked_on}
          />
        ) : state.options.length > 0 ? (
          <span className="text-xs text-app-text-secondary">Your own words</span>
        ) : null}
        {others.slice(0, 2).map((o) => (
          <button key={`${o.source}-${asText(o.value)}`} type="button" onClick={() => onUse(o)} className="text-left text-xs text-violet-700 hover:underline dark:text-violet-300">
            {multiline ? `Use the ${o.source_label} version` : `Use “${shownValue(asText(o.value)).slice(0, 40)}” (${o.source_label})`}
          </button>
        ))}
      </div>
    </div>
  );
}

function ProofBanner({ candidate, proof, documentSent }: {
  candidate: FindResult;
  proof: { result: ClaimResult; method: ProofKind } | null;
  documentSent: boolean;
}) {
  if (proof?.result.verified) {
    const how = proof.method === 'dns_txt' ? 'The code on your website matched.'
      : proof.method === 'mail_code' ? "The postcard's code matched."
        : proof.method === 'domain_email' ? 'The code we emailed matched.'
          : 'The code matched.';
    const by = proof.method === 'registry_phone' ? candidate.source_label : proof.method === 'catalog_phone' ? 'its business listing' : proof.method === 'domain_email' ? 'your domain email' : proof.method === 'dns_txt' ? 'your website' : 'a mailed code';
    return (
      <div className="flex items-center gap-3 rounded-xl border border-green-200 bg-green-50 p-4 dark:border-green-500/30 dark:bg-green-500/10" data-testid="claim-verified-banner">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-green-700 text-white"><ShieldCheck className="h-5 w-5" aria-hidden="true" /></span>
        <div>
          <div className="text-sm font-semibold text-green-900 dark:text-green-200">Verified with {by}</div>
          <div className="text-sm text-green-800 dark:text-green-300">{how} {proof.result.business?.name || candidate.name} is yours.</div>
          {proof.result.nonprofit_verified && (
            <div className="text-sm text-green-800 dark:text-green-300" data-testid="claim-nonprofit-verified">The IRS exempt organizations list confirms it&apos;s a 501(c)(3) nonprofit.</div>
          )}
        </div>
      </div>
    );
  }
  if (documentSent) {
    return <Notice tone="info" testId="claim-pending-banner">Your document is with a person at Pantopus. Your page shows Verified once they approve it.</Notice>;
  }
  return <Notice tone="info" testId="claim-unverified-banner">Not verified yet. You can prove it&apos;s yours from your dashboard any time.</Notice>;
}
