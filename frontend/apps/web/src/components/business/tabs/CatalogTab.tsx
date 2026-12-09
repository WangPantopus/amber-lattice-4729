import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useQuery } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import Field from '../shared/Field';
import PriceField from '../shared/PriceField';
import { centsFromPriceInput, formatCatalogPrice, PRICE_INPUT_ERROR } from '../shared/catalogPrice';
import { launchFeatures, webFeatureFlags } from '@/lib/featureFlags';

const ServiceBookingSheet = dynamic(() => import('../booking/ServiceBookingSheet'), { ssr: false });

// Launch cut #5 (Public scheduling): while it is off, no service offers online booking.
const bookingAvailable = launchFeatures.publicScheduling && webFeatureFlags.scheduling;
// What customers can book a time for.
const BOOKABLE = new Set(['service', 'class', 'rental']);

interface CatalogTabProps {
  catalog: Record<string, any>[];
  businessId: string;
  onUpdate: () => void;
  canEdit: boolean;
  canManage: boolean;
}

export default function CatalogTab({ catalog: initialCatalog, businessId, onUpdate, canEdit, canManage }: CatalogTabProps) {
  const [items, setItems] = useState<Record<string, any>[]>(initialCatalog);
  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState({ name: '', kind: 'service', price: '', description: '' });
  const [saving, setSaving] = useState(false);
  // One id per intended item, reused when the same item is retried, so a lost reply can't add it twice.
  const pendingCreate = useRef<{ draft: string; id: string } | null>(null);

  useEffect(() => { setItems(initialCatalog); }, [initialCatalog]);

  // Which services are booked online: the catalog's own list says, while scheduling is on.
  const [bookingFor, setBookingFor] = useState<{ id: string; name: string } | null>(null);
  const bookable = bookingAvailable && items.some((item) => BOOKABLE.has(item.kind));
  const bookingList = useQuery({
    queryKey: ['service-booking', businessId, 'list'],
    queryFn: async () => (await api.businesses.getCatalogItems(businessId)).items as unknown as { id: string; booking?: { on: boolean; pay_text: string | null } | null }[],
    enabled: bookable,
    retry: false,
  });
  const bookingOf = (itemId: string) => bookingList.data?.find((item) => item.id === itemId)?.booking;

  const addItem = async () => {
    if (!addForm.name) return;
    const priceCents = centsFromPriceInput(addForm.price);
    if (priceCents === 'invalid') {
      toast.error(PRICE_INPUT_ERROR);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: addForm.name,
        kind: addForm.kind,
        price_cents: priceCents ?? undefined,
        description: addForm.description || undefined,
      };
      const draft = JSON.stringify(payload);
      if (pendingCreate.current?.draft !== draft) pendingCreate.current = { draft, id: crypto.randomUUID() };
      await api.businesses.createCatalogItem(businessId, { ...payload, client_request_id: pendingCreate.current.id });
      pendingCreate.current = null;
      setShowAdd(false);
      setAddForm({ name: '', kind: 'service', price: '', description: '' });
      onUpdate();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed';
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const removeItem = async (itemId: string) => {
    const yes = await confirmStore.open({ title: 'Archive this item?', confirmLabel: 'Archive', variant: 'destructive' });
    if (!yes) return;
    try {
      await api.businesses.deleteCatalogItem(businessId, itemId);
      onUpdate();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed';
      toast.error(msg);
    }
  };

  return (
    <div className="space-y-4">
      {!canManage && !canEdit && <p className="text-sm text-app-secondary">You have view-only access to this section.</p>}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-app">Catalog</h2>
        {canManage && <button
          onClick={() => setShowAdd(!showAdd)}
          className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 transition"
        >
          {showAdd ? 'Cancel' : 'Add item'}
        </button>}
      </div>

      {canManage && showAdd && (
        <div className="rounded-xl border border-violet-200 bg-violet-50 p-5 space-y-3">
          <Field label="Name *" value={addForm.name} onChange={(v) => setAddForm({ ...addForm, name: v })} placeholder="e.g. Haircut, Large Pizza" />
          <div>
            <label htmlFor="catalog-add-type" className="block text-sm font-medium text-app-strong mb-1">Type</label>
            <select
              id="catalog-add-type"
              value={addForm.kind}
              onChange={(e) => setAddForm({ ...addForm, kind: e.target.value })}
              className="w-full rounded-lg border border-app-strong px-3 py-2 text-sm"
            >
              {['service', 'product', 'menu_item', 'class', 'rental', 'membership', 'other'].map((k) => (
                <option key={k} value={k}>{k.replace('_', ' ')}</option>
              ))}
            </select>
          </div>
          <PriceField value={addForm.price} onChange={(v) => setAddForm({ ...addForm, price: v })} />
          <div>
            <label htmlFor="catalog-add-description" className="block text-sm font-medium text-app-strong mb-1">Description</label>
            <textarea
              id="catalog-add-description"
              value={addForm.description}
              onChange={(e) => setAddForm({ ...addForm, description: e.target.value })}
              rows={2}
              className="w-full rounded-lg border border-app-strong px-3 py-2 text-sm resize-none"
            />
          </div>
          <button onClick={addItem} disabled={saving} className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50">
            {saving ? 'Adding…' : 'Add Item'}
          </button>
        </div>
      )}

      {items.length === 0 ? (
        <div className="rounded-xl border border-app bg-surface p-6 text-center text-app-secondary">
          No catalog items yet.{canManage ? ' Add services, products, or menu items.' : ''}
        </div>
      ) : (
        <div className="rounded-xl border border-app bg-surface divide-y divide-app">
          {items.map((item) => (
            <div key={item.id} className="p-4 flex items-center justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-app">{item.name}</span>
                  {item.is_featured && (
                    <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5">
                      Featured
                    </span>
                  )}
                </div>
                <div className="text-xs text-app-secondary">
                  <span className="capitalize">{item.kind?.replace('_', ' ')}</span>
                  {bookingOf(item.id)?.on && <span className="text-emerald-700"> · Booked online{bookingOf(item.id)?.pay_text && <span className="hidden sm:inline">, {bookingOf(item.id)?.pay_text}</span>}</span>}
                </div>
              </div>
              <div className="flex items-center gap-3">
                {item.price_cents != null && (
                  <span className="text-sm font-semibold text-app-strong">{formatCatalogPrice(item.price_cents)}</span>
                )}
                {bookable && BOOKABLE.has(item.kind) && (
                  <button type="button" onClick={() => setBookingFor({ id: item.id, name: item.name })} data-testid={`service-booking-${item.id}`}
                    className="text-xs text-violet-600 hover:text-violet-700" aria-label={`Online booking for ${item.name}`}>
                    Booking
                  </button>
                )}
                {canEdit && <Link
                  href={`/app/business/${businessId}/catalog/${item.id}/edit`}
                  className="text-xs text-violet-600 hover:text-violet-700"
                  aria-label={`Edit ${item.name}`}
                >
                  Edit
                </Link>}
                {canManage && <button onClick={() => removeItem(item.id)} className="text-xs text-red-500 hover:text-red-700">
                  Archive
                </button>}
              </div>
            </div>
          ))}
        </div>
      )}
      {bookingFor && (
        <ServiceBookingSheet businessId={businessId} item={bookingFor} onClose={() => setBookingFor(null)} onChanged={() => { void bookingList.refetch(); }} />
      )}
    </div>
  );
}
