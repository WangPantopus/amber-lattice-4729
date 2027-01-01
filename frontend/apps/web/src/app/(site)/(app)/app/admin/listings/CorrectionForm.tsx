'use client';

import { useState, type FormEvent } from 'react';
import * as api from '@pantopus/api';
import { buttonClass, errorOf, inputClass, phoneLine, type Listing, type Override } from './shared';

type Correction = api.admin.ListingCorrection;

const text = (value: string | null | undefined) => String(value ?? '').trim();
const POINT = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;

/**
 * The fields a correction may change, filled with what is live now. Only what differs from the listing's own values is
 * sent, so a later catalog that fixes the rest still shows. The address goes as one; without a map point the server
 * places it from the address records.
 */
export default function CorrectionForm({ listing, override, submitLabel, onSubmit, onCancel }: {
  listing: Listing | null;
  override: Override | null;
  submitLabel: string;
  onSubmit: (correction: Correction) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(text(override?.name || listing?.name));
  const [street, setStreet] = useState(text(override?.street || listing?.street));
  const [city, setCity] = useState(text(override?.city || listing?.city));
  const [state, setState] = useState(text(override?.state || listing?.state));
  const [zipcode, setZipcode] = useState(text(override?.zipcode || listing?.zipcode));
  const [phone, setPhone] = useState(phoneLine(override?.phone_e164 || listing?.phone_e164) || '');
  const [website, setWebsite] = useState(text(override?.website || listing?.website));
  const [servesArea, setServesArea] = useState(override?.serves_area ?? listing?.serves_area ?? false);
  const [point, setPoint] = useState(override?.lat != null && override?.lng != null ? `${override.lat}, ${override.lng}` : '');
  const [note, setNote] = useState(text(override?.note));
  const [storefront, setStorefront] = useState(false);
  const [askStorefront, setAskStorefront] = useState(false);
  const [askPoint, setAskPoint] = useState(Boolean(override?.lat != null));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // A new address needs a new point: the old one is let go as soon as the address changes.
  const changeAddress = (set: (value: string) => void) => (value: string) => {
    set(value);
    setPoint('');
    setStorefront(false);
    setAskStorefront(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const correction: Correction = {};
    if (text(name) && text(name) !== text(listing?.name)) correction.name = text(name);
    if (servesArea !== (listing?.serves_area ?? false)) correction.serves_area = servesArea;
    if (!servesArea) {
      const moved = text(street) !== text(listing?.street) || text(city) !== text(listing?.city)
        || text(state) !== text(listing?.state) || text(zipcode) !== text(listing?.zipcode);
      if (moved) {
        if (!text(street) || !text(city) || !text(state) || !text(zipcode)) {
          setError('Fill in the whole address: street, city, state and ZIP.');
          return;
        }
        Object.assign(correction, { street: text(street), city: text(city), state: text(state).toUpperCase(), zipcode: text(zipcode) });
      }
      if (text(point)) {
        const m = point.match(POINT);
        if (!m) {
          setError('Write the map point as latitude, longitude: 45.6045, -122.3769');
          return;
        }
        correction.lat = Number(m[1]);
        correction.lng = Number(m[2]);
      }
    }
    if (text(phone) && text(phone) !== text(phoneLine(listing?.phone_e164))) correction.phone_e164 = text(phone);
    if (text(website) && text(website) !== text(listing?.website)) correction.website = text(website);
    if (!Object.keys(correction).length) {
      setError('Nothing is different from the listing yet.');
      return;
    }
    if (text(note)) correction.note = text(note);
    if (storefront) correction.confirm_storefront = true;
    setError(null);
    setSaving(true);
    try {
      await onSubmit(correction);
    } catch (err) {
      const { message, code } = errorOf(err, 'Could not save the correction. Please try again.');
      setError(code === 'geocode_required' ? 'We couldn’t place that address. Check it, or add its map point.' : message);
      if (code === 'geocode_required') setAskPoint(true);
      if (code === 'confirm_storefront') setAskStorefront(true);
      setSaving(false);
    }
  };

  const label = 'text-xs text-app-text-muted flex flex-col gap-1';
  return (
    <form onSubmit={submit} className="mt-3 rounded-xl border border-app-border p-3 space-y-3" data-testid="listing-correction-form">
      <label className={label}>Name<input className={inputClass} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} /></label>
      <label className="flex items-center gap-2 text-sm text-app-text">
        <input type="checkbox" checked={servesArea} onChange={(e) => setServesArea(e.target.checked)} />
        Serves an area (run from home or with no place to visit): no address or pin is shown
      </label>
      {!servesArea && (
        <>
          <label className={label}>Street<input className={inputClass} value={street} maxLength={200} onChange={(e) => changeAddress(setStreet)(e.target.value)} /></label>
          <div className="flex flex-wrap gap-3">
            <label className={`${label} flex-1 min-w-[10rem]`}>City<input className={inputClass} value={city} maxLength={120} onChange={(e) => changeAddress(setCity)(e.target.value)} /></label>
            <label className={`${label} w-20`}>State<input className={inputClass} value={state} maxLength={2} onChange={(e) => changeAddress(setState)(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} /></label>
            <label className={`${label} w-28`}>ZIP<input className={inputClass} value={zipcode} maxLength={5} inputMode="numeric" onChange={(e) => changeAddress(setZipcode)(e.target.value.replace(/\D/g, ''))} /></label>
          </div>
          {askPoint ? (
            <label className={label}>
              Map point (latitude, longitude)
              <input className={inputClass} value={point} placeholder="Leave empty to place it from the address" onChange={(e) => setPoint(e.target.value)} />
            </label>
          ) : (
            <button type="button" className="text-xs text-app-text-secondary underline" onClick={() => setAskPoint(true)}>Set the map point by hand</button>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-3">
        <label className={`${label} flex-1 min-w-[10rem]`}>Phone<input className={inputClass} value={phone} maxLength={30} inputMode="tel" onChange={(e) => setPhone(e.target.value)} /></label>
        <label className={`${label} flex-1 min-w-[14rem]`}>Website<input className={inputClass} value={website} maxLength={500} onChange={(e) => setWebsite(e.target.value)} /></label>
      </div>
      <label className={label}>How you know (kept with the correction, never shown)<input className={inputClass} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
      {askStorefront && (
        <label className="flex items-start gap-2 text-sm text-app-text">
          <input type="checkbox" className="mt-1" checked={storefront} onChange={(e) => setStorefront(e.target.checked)} />
          I checked: this is a public storefront or office people visit, not somebody’s home
        </label>
      )}
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className={buttonClass.primary} disabled={saving}>{saving ? 'Saving…' : submitLabel}</button>
        <button type="button" className={buttonClass.quiet} onClick={onCancel} disabled={saving}>Cancel</button>
      </div>
    </form>
  );
}
