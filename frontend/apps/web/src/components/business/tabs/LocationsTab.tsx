import { useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import * as api from '@pantopus/api';
import type { BusinessLocation } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { confirmStore } from '@/components/ui/confirm-store';
import LocationEditor, { locationUse, type OwnLocation } from '../shared/LocationEditor';
import MailingAddress from '../shared/MailingAddress';
import { streetLine } from '../shared/streetLine';

interface LocationsTabProps {
  locations: BusinessLocation[];
  businessId: string;
  onUpdate: () => void;
  /** locations.manage: add and remove. */
  canManage: boolean;
  /** locations.edit: change one. */
  canEdit: boolean;
  canEditHours: boolean;
}

export default function LocationsTab({ locations, businessId, onUpdate, canManage, canEdit, canEditHours }: LocationsTabProps) {
  // The editor, on a location or (null) on a new one.
  const [editing, setEditing] = useState<{ location: OwnLocation | null } | null>(null);

  const queryClient = useQueryClient();
  const removeLocation = async (locationId: string) => {
    const main = locations.length > 1 && locations.find((loc) => loc.id === locationId)?.is_primary;
    const yes = await confirmStore.open({ title: 'Remove this location?', ...(main ? { description: 'It is your main location. The next one takes its place.' } : {}), confirmLabel: 'Remove', variant: 'destructive' });
    if (!yes) return;
    try {
      const { items_sold_nowhere: unsold, open_orders: waiting } = await api.businesses.deleteLocation(businessId, locationId);
      if (unsold) toast.info(`${unsold} ${unsold === 1 ? 'item was' : 'items were'} sold only there. Choose where in Catalog, or archive ${unsold === 1 ? 'it' : 'them'}.`);
      if (waiting) toast.info(`${waiting} open ${waiting === 1 ? 'order is' : 'orders are'} still to be picked up at this location. ${waiting === 1 ? 'Its buyer still sees' : 'Their buyers still see'} this address. Hand ${waiting === 1 ? 'it' : 'them'} over there, or cancel in Orders.`);
      if (waiting === null) toast.info('We couldn’t check whether orders are still to be picked up at this location. Look in Orders.');
      void queryClient.invalidateQueries({ queryKey: ['business-other-locations', businessId] });
      onUpdate();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed';
      toast.error(msg);
    }
  };

  return (
    <div className="space-y-4">
      {!canManage && !canEdit && !canEditHours && <p className="text-sm text-app-secondary">You have view-only access to this section.</p>}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-app">Locations & Hours</h2>
        {canManage && <button
          onClick={() => setEditing({ location: null })}
          className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 transition"
        >
          Add location
        </button>}
      </div>

      {/* Locations list */}
      {locations.length === 0 ? (
        <div className="rounded-xl border border-app bg-surface p-6 text-center text-app-secondary">
          No locations yet.{canManage ? ' Add your first location to show on your profile.' : ''}
        </div>
      ) : (
        <div className="space-y-3">
          {(locations as OwnLocation[]).map((loc) => (
            <div key={loc.id} className="rounded-xl border border-app bg-surface p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-app">{loc.label}</span>
                    {loc.is_primary && (
                      <span className="text-[10px] font-semibold text-violet-700 bg-violet-50 border border-violet-200 rounded-full px-2 py-0.5">
                        Primary
                      </span>
                    )}
                    {loc.location_type === 'home_based_private' && (
                      <span className="text-[10px] font-semibold text-app-secondary bg-surface-muted border border-app rounded-full px-2 py-0.5">
                        {loc.show_exact_location ? 'Address shown' : 'Address private'}
                      </span>
                    )}
                  </div>
                  <div className="text-sm text-app-secondary mt-0.5">{streetLine(loc)}</div>
                  <div className="text-sm text-app-secondary">
                    {[loc.city, loc.state, loc.zipcode].filter(Boolean).join(', ')}
                  </div>
                  {locationUse(loc) && <div className="text-xs text-app-muted mt-1">{locationUse(loc)}</div>}
                  {loc.phone && <div className="text-xs text-app-muted mt-1">{loc.phone}</div>}
                  {/* A place added on a phone has no pin until its owner says what it is (it may be a home), and nobody told them. */}
                  {!loc.location && loc.location_type !== 'mailing_only' && (
                    <p className="mt-2 text-xs text-amber-800" data-testid={`location-off-map-${loc.id}`}>
                      Not on the map yet, so customers nearby won’t find it there.{' '}
                      {canEdit && <button type="button" onClick={() => setEditing({ location: loc })} className="font-semibold underline">Say how you use this place</button>}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  {canEdit && <button type="button" onClick={() => setEditing({ location: loc })} aria-label={`Edit ${loc.label || 'this location'}`}
                    className="text-xs font-medium text-violet-600 hover:underline">
                    Edit
                  </button>}
                  {/* The weekly and special hours editor (the Overview checklist's "Set business hours" lands here). */}
                  {canEditHours && <Link
                    href={`/app/business/${businessId}/locations/${loc.id}/hours`}
                    className="text-xs font-medium text-violet-600 hover:underline"
                  >
                    Hours
                  </Link>}
                  {canManage && <button
                    onClick={() => removeLocation(loc.id)}
                    className="text-xs text-red-500 hover:text-red-700"
                  >
                    Remove
                  </button>}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {canManage && <MailingAddress businessId={businessId} />}
      {editing && (
        <LocationEditor key={editing.location?.id || 'new'} businessId={businessId} location={editing.location} first={locations.length === 0}
          onClose={() => setEditing(null)} onSaved={onUpdate} />
      )}
    </div>
  );
}
