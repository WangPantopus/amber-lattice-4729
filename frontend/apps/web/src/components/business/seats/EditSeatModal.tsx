'use client';

import { useState, useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';
import * as api from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';
import { launchFeatures } from '@/lib/featureFlags';
import Field from '../shared/Field';
import { ROLE_LABELS, ROLE_LINES } from './SeatCard';
import SeatPermissions from './SeatPermissions';
import { ROLE_DEFAULTS, ROLE_PERMISSION_GROUPS, ROLE_PERMISSIONS, type SeatRole } from './rolePermissions';
import type { SeatListItem } from '@pantopus/types';

const ROLES = ['admin', 'editor', 'staff', 'viewer'] as const;

interface EditSeatModalProps {
  open: boolean;
  onClose: () => void;
  businessId: string;
  seat: SeatListItem | null;
  onSuccess: () => void;
}

export default function EditSeatModal({ open, onClose, businessId, seat, onSuccess }: EditSeatModalProps) {
  const [form, setForm] = useState({ display_name: '', role_base: 'viewer' });
  const [saving, setSaving] = useState(false);
  const titleId = useId();
  const plansBusiness = useFeatureFlag('plans_business', { enabled: open });

  // Escape closes the dialog, as its close button does.
  useEffect(() => {
    if (!open || !seat) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, seat, onClose]);

  useEffect(() => {
    if (seat) {
      setForm({
        display_name: seat.display_name || '',
        role_base: seat.role_base || 'viewer',
      });
    }
  }, [seat]);

  // On document.body: AppShell's <main> is its own stacking context (relative z-0), so from inside it the
  // backdrop could not cover the header and sidebar, which stayed clickable behind the dialog.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (!open || !seat || !mounted) return null;

  const handleSave = async () => {
    if (!form.display_name.trim()) {
      toast.error('Give them a name on the team');
      return;
    }
    setSaving(true);
    try {
      await api.businessSeats.updateSeat(businessId, seat.id, {
        display_name: form.display_name.trim(),
        role_base: form.role_base as 'admin' | 'editor' | 'staff' | 'viewer',
      });
      toast.success('Saved');
      onSuccess();
      onClose();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'That couldn’t be saved. Please try again.';
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <>
      <div className="fixed inset-0 z-[70] bg-black/40 backdrop-blur-[2px]" onClick={onClose} />
      <div className="fixed inset-0 z-[71] flex items-center justify-center p-4">
        <div
          className="bg-surface rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between p-5 border-b border-app">
            <h3 id={titleId} className="text-lg font-semibold text-app">Name and role</h3>
            <button onClick={onClose} className="p-1 rounded-lg hover:bg-surface-raised transition" aria-label="Close">
              <X className="w-5 h-5 text-app-secondary" />
            </button>
          </div>

          {/* Body */}
          <div className="p-5 space-y-4">
            <Field
              label="Name on the team *"
              value={form.display_name}
              onChange={(v) => setForm({ ...form, display_name: v })}
              placeholder="e.g. Front Desk"
            />

            <div>
              <label htmlFor="seat-edit-role" className="block text-sm font-medium text-app-strong mb-1">Role</label>
              <select
                id="seat-edit-role"
                value={form.role_base}
                onChange={(e) => setForm({ ...form, role_base: e.target.value })}
                className="w-full rounded-lg border border-app-strong px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500"
              >
                {ROLES.map((role) => (
                  <option key={role} value={role}>{ROLE_LABELS[role]}</option>
                ))}
              </select>
              <p className="mt-1 text-xs text-app-secondary">{ROLE_LINES[form.role_base]}</p>
            </div>

            {/* One person's own switches, over the role they have. Another role is shown as it comes until it is saved. */}
            {seat.invite_status === 'accepted' && form.role_base === seat.role_base
              ? <SeatPermissions businessId={businessId} seatId={seat.id} seatName={seat.display_name || 'this person'} plansBusiness={plansBusiness} />
              : <RoleIncludes role={form.role_base} plansBusiness={plansBusiness} />}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-3 p-5 border-t border-app">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-app-strong text-sm font-medium text-app-strong hover:bg-surface-raised transition"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50 transition"
            >
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}

/** What the picked role holds: for an invite nobody has accepted, or a role not saved yet. */
function RoleIncludes({ role, plansBusiness }: { role: string; plansBusiness: boolean }) {
  const held = ROLE_DEFAULTS[role as SeatRole];
  const headingId = useId();
  if (!held) return null;
  const shown = ROLE_PERMISSIONS.filter((p) => held.has(p.key)
    && (p.needs !== 'plans_business' || plansBusiness)
    && (p.needs !== 'public_scheduling' || launchFeatures.publicScheduling));
  return (
    <section aria-labelledby={headingId} data-testid="seat-role-includes">
      <h4 id={headingId} className="text-sm font-medium text-app-strong mb-2">Included with {ROLE_LABELS[role] ?? role}</h4>
      <div className="space-y-3">
        {ROLE_PERMISSION_GROUPS.map((group) => {
          const rows = shown.filter((p) => p.group === group);
          if (rows.length === 0) return null;
          return (
            <div key={group}>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-app-secondary mb-1">{group}</p>
              <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
                {rows.map((p) => (
                  <li key={p.key} className="flex items-center gap-1.5 text-sm text-app">
                    <Check className="w-3.5 h-3.5 flex-shrink-0 text-violet-600" aria-hidden="true" />
                    {p.label}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
