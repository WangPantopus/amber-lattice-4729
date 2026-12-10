'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import * as api from '@pantopus/api';
import PriceField from '@/components/business/shared/PriceField';
import { centsFromPriceInput, PRICE_INPUT_ERROR } from '@/components/business/shared/catalogPrice';

export default function BusinessCatalogNewPage() {
  const params = useParams();
  const router = useRouter();
  const businessId = String(params.id || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    name: '',
    kind: 'service',
    price: '',
    description: '',
  });
  // One id per intended item, reused when the same item is retried, so a lost reply can't add it twice.
  const pendingCreate = useRef<{ draft: string; id: string } | null>(null);

  const save = async () => {
    if (!form.name.trim()) {
      setError('Name is required.');
      return;
    }
    const priceCents = centsFromPriceInput(form.price);
    if (priceCents === 'invalid') {
      setError(PRICE_INPUT_ERROR);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: form.name.trim(),
        kind: form.kind as 'service' | 'product',
        price_cents: priceCents ?? undefined,
        description: form.description.trim() || undefined,
      };
      const draft = JSON.stringify(payload);
      if (pendingCreate.current?.draft !== draft) pendingCreate.current = { draft, id: crypto.randomUUID() };
      await api.businesses.createCatalogItem(businessId, { ...payload, client_request_id: pendingCreate.current.id });
      pendingCreate.current = null;
      router.push(`/app/business/${businessId}/catalog`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to create item');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-6">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl font-semibold text-app-text">New Catalog Item</h1>
        <Link href={`/app/business/${businessId}/catalog`} className="px-3 py-1.5 rounded-lg border border-app-border text-sm text-app-text-strong hover:bg-app-hover">
          Back
        </Link>
      </div>
      <div className="bg-app-surface border border-app-border rounded-xl p-5 space-y-4">
        <Field label="Name" value={form.name} onChange={(v) => setForm((f) => ({ ...f, name: v }))} />
        <label className="block">
          <div className="text-sm font-medium text-app-text-strong mb-1">Kind</div>
          <select
            value={form.kind}
            onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value }))}
            className="w-full rounded-lg border border-app-border px-3 py-2 text-sm"
          >
            {['service', 'product', 'menu_item', 'class', 'rental', 'membership', 'other'].map((kind) => (
              <option key={kind} value={kind}>{kind}</option>
            ))}
          </select>
        </label>
        <PriceField value={form.price} onChange={(v) => setForm((f) => ({ ...f, price: v }))} className="border-app-border" />
        <Field label="Description" value={form.description} onChange={(v) => setForm((f) => ({ ...f, description: v }))} />
        {error && <div className="text-sm text-red-600">{error}</div>}
        <button onClick={save} disabled={saving} className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50">
          {saving ? 'Saving...' : 'Create Item'}
        </button>
      </div>
    </div>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block">
      <div className="text-sm font-medium text-app-text-strong mb-1">{label}</div>
      <input value={value} onChange={(e) => onChange(e.target.value)} className="w-full rounded-lg border border-app-border px-3 py-2 text-sm" />
    </label>
  );
}
