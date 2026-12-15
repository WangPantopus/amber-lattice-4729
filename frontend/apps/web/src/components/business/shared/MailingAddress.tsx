'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import BottomSheet from '@/components/ui/BottomSheet';
import { toast } from '@/components/ui/toast-store';
import AddressField from './AddressField';
import Field from './Field';

const EMPTY = { address: '', address2: '', city: '', state: '', zipcode: '', country: 'US' };

/**
 * Where the business gets its mail: a PO box or a mailbox store is fine here, since it is never on the page. For whoever
 * manages locations, who are the only ones the server answers.
 */
export default function MailingAddress({ businessId }: { businessId: string }) {
  const read = useQuery({
    queryKey: ['business-mailing-address', businessId],
    queryFn: async () => (await api.businesses.getMailingAddress(businessId)).mailing_address,
    staleTime: 0,
    retry: false,
  });
  const saved = read.data;
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const patch = (change: Partial<typeof EMPTY>) => { setError(''); setForm((now) => now && { ...now, ...change }); };

  const open = () => {
    setError('');
    setForm(saved ? {
      address: saved.address_line1, address2: saved.address_line2 || '', city: saved.city, state: saved.state, zipcode: saved.postal_code, country: saved.country || 'US',
    } : EMPTY);
  };

  const save = async () => {
    if (!form) return;
    const text = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, value.trim()])) as typeof EMPTY;
    if (!text.address || !text.city || !text.state || !text.zipcode) { setError('Enter the address, city, state and ZIP.'); return; }
    setSaving(true);
    setError('');
    try {
      await api.businesses.createMailingAddress(businessId, { ...text, address2: text.address2 || undefined, country: text.country || 'US' });
      await read.refetch();
      toast.success('Mailing address saved.');
      setForm(null);
    } catch (e: unknown) {
      setError(e instanceof Error && e.message ? e.message : 'That didn’t go through. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-label="Mailing address" className="rounded-xl border border-app bg-surface p-4" data-testid="mailing-address">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-app">Mailing address</h3>
          <p className="text-xs text-app-muted mt-0.5">Where you get your mail. Never shown on your page.</p>
          {read.isPending ? <div className="mt-2 h-5 w-48 animate-pulse rounded bg-surface-muted" role="status" aria-label="Loading the mailing address" />
            : read.isError ? (
              <p role="alert" className="mt-2 text-sm text-app-secondary">We couldn&apos;t load it. <button type="button" onClick={() => void read.refetch()} className="font-medium text-violet-600 hover:underline">Try again</button></p>
            ) : saved ? (
              <div className="mt-2 text-sm text-app-secondary [overflow-wrap:anywhere]">
                <div>{[saved.address_line1, saved.address_line2].filter(Boolean).join(', ')}</div>
                <div>{[saved.city, saved.state, saved.postal_code].filter(Boolean).join(', ')}</div>
              </div>
            ) : <p className="mt-2 text-sm text-app-secondary">None yet.</p>}
        </div>
        {read.isSuccess && (
          <button type="button" onClick={open} aria-label={saved ? 'Change the mailing address' : 'Add a mailing address'} className="shrink-0 text-xs font-medium text-violet-600 hover:underline">{saved ? 'Change' : 'Add'}</button>
        )}
      </div>
      {form && (
        <BottomSheet open onClose={() => { if (!saving) setForm(null); }} title="Mailing address" subhead="A PO box is fine here."
          footer={(
            <div className="space-y-2">
              {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
              <button type="button" onClick={() => void save()} disabled={saving} data-testid="mailing-save"
                className="h-11 w-full rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
            </div>
          )}>
          <div className="space-y-3">
            <AddressField label="Address *" quietUntilTyped={Boolean(saved)} value={form.address} onChange={(v) => patch({ address: v })}
              onPick={(n) => patch({ city: n.city || form.city, state: n.state || form.state, zipcode: n.zipcode || form.zipcode })} />
            <Field label="Suite, unit or box" value={form.address2} onChange={(v) => patch({ address2: v })} maxLength={255} />
            <div className="grid grid-cols-2 gap-3">
              <Field label="City *" value={form.city} onChange={(v) => patch({ city: v })} maxLength={100} />
              <Field label="State *" value={form.state} onChange={(v) => patch({ state: v })} maxLength={50} />
              <Field label="ZIP *" value={form.zipcode} onChange={(v) => patch({ zipcode: v })} maxLength={20} />
              <Field label="Country" value={form.country} onChange={(v) => patch({ country: v })} maxLength={50} />
            </div>
          </div>
        </BottomSheet>
      )}
    </section>
  );
}
