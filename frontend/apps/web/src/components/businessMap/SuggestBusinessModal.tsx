'use client';

// Lightweight modal for suggesting a missing physical commercial storefront (business-catalog-v2 Step 6a).
// Posts to POST /api/businesses/listings/submissions; server enforces Address Registry + Pantopus Home
// residential blocking and 100 m duplicate detection before queueing for admin approval.

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import * as api from '@pantopus/api';
import type { BusinessMapGroup } from '@pantopus/api';
import { GROUP_CHIPS } from './groups';

const CATEGORY_OPTIONS: { key: BusinessMapGroup; label: string }[] = [
  ...GROUP_CHIPS.map((g) => ({ key: g.key, label: g.label })),
  { key: 'other', label: 'Other business' },
];

export default function SuggestBusinessModal({
  initialName = '',
  onClose,
}: {
  initialName?: string;
  onClose(): void;
}) {
  const [name, setName] = useState(initialName);
  const [categoryGroup, setCategoryGroup] = useState<BusinessMapGroup>('food_drink');
  const [street, setStreet] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [zipcode, setZipcode] = useState('');
  const [phone, setPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedName, setSubmittedName] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ready =
    name.trim().length >= 2 &&
    street.trim().length >= 3 &&
    city.trim().length >= 2 &&
    /^[A-Za-z]{2}$/.test(state.trim()) &&
    /^[0-9]{5}$/.test(zipcode.trim());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || sending) return;
    setSending(true);
    setError(null);
    try {
      await api.businesses.submitMissingBusiness({
        name: name.trim(),
        category_group: categoryGroup,
        street: street.trim(),
        city: city.trim(),
        state: state.trim().toUpperCase(),
        zipcode: zipcode.trim(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(website.trim() ? { website: website.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setSubmittedName(name.trim());
    } catch (err: unknown) {
      const apiErr = err as { data?: { error?: string }; message?: string };
      setError(apiErr?.data?.error || apiErr?.message || 'Could not submit right now. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="bm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bm-missing-title"
      data-covers-shell=""
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bm-modal">
        <div className="bm-modal-head">
          <h2 id="bm-missing-title">Suggest a missing business</h2>
          <button type="button" className="bm-modal-close" aria-label="Close" onClick={onClose}>
            <X size={18} aria-hidden />
          </button>
        </div>

        {submittedName ? (
          <div className="bm-modal-done">
            <p className="bm-modal-done-title">Thanks for suggesting {submittedName}</p>
            <p className="bm-modal-done-body">
              We review every suggestion to confirm it’s a public commercial storefront before adding it to the map.
            </p>
            <button type="button" className="bm-action" data-first="" onClick={onClose}>
              Done
            </button>
          </div>
        ) : (
          <form className="bm-missing-form" onSubmit={handleSubmit}>
            <p className="bm-missing-sub">
              Add a local shop, cafe, restaurant, or storefront that isn’t on the map yet. Residential addresses are not listed.
            </p>

            <label className="bm-field">
              <span>Business name *</span>
              <input
                type="text"
                value={name}
                maxLength={160}
                required
                placeholder="e.g. Riverfront Roasters"
                onChange={(e) => setName(e.target.value)}
              />
            </label>

            <label className="bm-field">
              <span>Category *</span>
              <select
                value={categoryGroup}
                onChange={(e) => setCategoryGroup(e.target.value as BusinessMapGroup)}
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="bm-field">
              <span>Street address *</span>
              <input
                type="text"
                value={street}
                maxLength={200}
                required
                placeholder="e.g. 1700 Main St"
                onChange={(e) => setStreet(e.target.value)}
              />
            </label>

            <div className="bm-field-row">
              <label className="bm-field bm-field-city">
                <span>City *</span>
                <input
                  type="text"
                  value={city}
                  maxLength={120}
                  required
                  placeholder="Washougal"
                  onChange={(e) => setCity(e.target.value)}
                />
              </label>
              <label className="bm-field bm-field-state">
                <span>State *</span>
                <input
                  type="text"
                  value={state}
                  maxLength={2}
                  required
                  placeholder="WA"
                  onChange={(e) => setState(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2))}
                />
              </label>
              <label className="bm-field bm-field-zip">
                <span>ZIP *</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={zipcode}
                  maxLength={5}
                  required
                  placeholder="98671"
                  onChange={(e) => setZipcode(e.target.value.replace(/\D/g, '').slice(0, 5))}
                />
              </label>
            </div>

            <div className="bm-field-row">
              <label className="bm-field">
                <span>Phone (optional)</span>
                <input
                  type="tel"
                  value={phone}
                  maxLength={30}
                  placeholder="(360) 555-0100"
                  onChange={(e) => setPhone(e.target.value)}
                />
              </label>
              <label className="bm-field">
                <span>Website (optional)</span>
                <input
                  type="text"
                  value={website}
                  maxLength={500}
                  placeholder="https://example.com"
                  onChange={(e) => setWebsite(e.target.value)}
                />
              </label>
            </div>

            <label className="bm-field">
              <span>Note (optional)</span>
              <textarea
                rows={2}
                value={note}
                maxLength={500}
                placeholder="Anything helpful (e.g. new opening next to the bakery)"
                onChange={(e) => setNote(e.target.value)}
              />
            </label>

            {error && (
              <p className="bm-missing-error" role="alert">
                {error}
              </p>
            )}

            <div className="bm-missing-actions">
              <button type="button" className="bm-action" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="bm-action" data-first="" disabled={!ready || sending}>
                {sending ? 'Sending…' : 'Submit suggestion'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
